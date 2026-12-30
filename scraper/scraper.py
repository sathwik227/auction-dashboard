#!/usr/bin/env python3
"""Scrape Commercial, Residential, and Land bank auctions for TG & AP from BAANKNET & FindAuction."""

from __future__ import annotations

import argparse
import hashlib
import json
import logging
import os
import re
import sys
import time
from pathlib import Path
from typing import Any
from urllib.parse import urljoin

import requests
from bs4 import BeautifulSoup
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry

SCRAPER_DIR = Path(__file__).resolve().parent
ROOT = SCRAPER_DIR.parent
DATA_FILE = ROOT / "data" / "auctions.json"

sys.path.insert(0, str(SCRAPER_DIR))

from notifier import notify_if_configured  # noqa: E402
from utils import (  # noqa: E402
    ALLOWED_SOURCES,
    USER_AGENT,
    dedupe_against_baanknet,
    filter_records,
    is_ap_or_telangana,
    is_upcoming,
    make_record,
    merge_records,
    normalize_category,
    parse_auction_date,
    parse_inr_price,
)

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(message)s",
)
logger = logging.getLogger("scraper")

FINDAUCTION_BASE = "https://findauction.in"
BAANKNET_FILTER_URL = "https://baanknet.com/api/v1/property/detail/property-filter"
BAANKNET_STATES_URL = "https://baanknet.com/api/v1/common/states"
BAANKNET_STATE_IDS_FALLBACK = {"Andhra Pradesh": 2, "Telangana": 32}

TARGET_STATES = ["Telangana", "Andhra Pradesh"]
TARGET_STATE_SLUGS: dict[str, str] = {
    "Telangana": "telangana",
    "Andhra Pradesh": "andhra+pradesh",
}
TARGET_CATEGORIES: list[tuple[str, str, str]] = [
    ("Industrial", "bank-property", "industrial"),
    ("Industrial", "bank-property", "factory"),
    ("Commercial", "commercial", "commercial"),
    ("Machinery", "bank-property", "machinery"),
    ("Vehicle", "cars", "vehicle"),
    ("Residential", "bank-property", "residential"),
    ("Residential", "bank-property", "flat"),
    ("Land", "bank-property", "land"),
]


def _session(*, baanknet: bool = False) -> requests.Session:
    retry = Retry(
        total=5,
        connect=5,
        read=5,
        backoff_factor=1.5,
        status_forcelist=(429, 500, 502, 503, 504),
        allowed_methods=frozenset({"GET", "POST", "HEAD"}),
        raise_on_status=False,
    )
    adapter = HTTPAdapter(max_retries=retry)
    s = requests.Session()
    s.mount("https://", adapter)
    s.mount("http://", adapter)

    if baanknet:
        s.headers.update(
            {
                "User-Agent": USER_AGENT,
                "Accept": "application/json",
                "Accept-Language": "en-IN,en;q=0.9",
                "Referer": "https://baanknet.com/",
                "Origin": "https://baanknet.com",
            }
        )
        try:
            s.get("https://baanknet.com/", timeout=30)
        except requests.RequestException as exc:
            logger.debug("BAANKNET homepage warm-up failed: %s", exc)
    else:
        s.headers.update(
            {
                "User-Agent": USER_AGENT,
                "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
                "Accept-Language": "en-IN,en;q=0.9",
            }
        )
    return s


def _clean_text(text: str | None) -> str:
    if not text:
        return ""
    return re.sub(r"\s+", " ", text).strip()


def _baanknet_detail_url(property_detail_id: int | str) -> str:
    """BAANKNET SPA links use SHA-1 of `/property-detail/{id}` as the second path segment."""
    path = f"/property-detail/{property_detail_id}"
    route_hash = hashlib.sha1(path.encode("utf-8")).hexdigest()
    return f"https://baanknet.com{path}/{route_hash}"


def _baanknet_state_ids(session: requests.Session) -> dict[str, int]:
    try:
        resp = session.get(BAANKNET_STATES_URL, params={"countryId": 101}, timeout=30)
        if resp.ok:
            mapping: dict[str, int] = {}
            for row in resp.json().get("data") or []:
                name = row.get("name")
                if name in TARGET_STATES:
                    mapping[name] = int(row["id"])
            if mapping:
                return mapping
    except requests.RequestException as exc:
        logger.warning("BAANKNET state list failed (%s); using fallback IDs", exc)
    return dict(BAANKNET_STATE_IDS_FALLBACK)


def _map_baanknet_category(prop_type: str, sub_type: str, heading: str) -> str | None:
    pt_low = prop_type.lower()
    st_low = sub_type.lower()
    combined = f"{pt_low} {st_low} {heading.lower()}".strip()

    if any(
        k in combined
        for k in (
            "vehicle",
            "car ",
            " cars",
            "truck",
            "bus ",
            "scooter",
            "motorcycle",
            "two wheeler",
            "auto rickshaw",
            "tractor",
        )
    ):
        return "Vehicle"
    if any(k in combined for k in ("machinery", "plant", "equipment")):
        return "Machinery"
    if any(k in f"{pt_low} {st_low}" for k in ("industrial", "factory", "shed", "warehouse", "godown", "mill")):
        return "Industrial"
    if "commercial" in pt_low:
        return "Commercial"
    if "agriculture" in pt_low or any(k in st_low for k in ("land", "plot", "site")):
        return "Land"
    if "residential" in pt_low:
        return "Residential"
    if "other" in pt_low or not pt_low:
        if any(k in combined for k in ("industrial", "factory", "shed", "warehouse", "godown", "mill")):
            return "Industrial"
        if any(k in combined for k in ("machinery", "plant")):
            return "Machinery"
        if any(k in combined for k in ("commercial", "office", "shop", "hotel")):
            return "Commercial"
        if any(k in combined for k in ("land", "plot", "site", "agri")):
            return "Land"
        if any(k in combined for k in ("flat", "house", "apartment", "villa", "residential")):
            return "Residential"
        return "Commercial" if combined else None
    return "Commercial"


def _format_baanknet_area(area_val: Any, unit_abb: Any) -> str | None:
    if not isinstance(area_val, (int, float)) or area_val <= 0:
        return None
    unit = _clean_text(str(unit_abb or ""))
    num_str = str(int(area_val)) if float(area_val).is_integer() else f"{float(area_val):.2f}".rstrip("0").rstrip(".")
    return f"{num_str} {unit}".strip()


def _format_officer_phone(raw: Any) -> str | None:
    if not raw:
        return None
    digits = re.sub(r"[^\d+]", "", str(raw).strip())
    if len(re.sub(r"\D", "", digits)) < 7:
        return None
    return digits


def _parse_baanknet_hit(hit: dict[str, Any], state_name: str) -> dict[str, Any] | None:
    src = hit.get("_source") if isinstance(hit, dict) else None
    if not isinstance(src, dict):
        return None
    if not src.get("isAuctionAvailable"):
        return None

    auction_date = parse_auction_date(str(src.get("auctionStartTime") or ""))
    if not is_upcoming(auction_date):
        return None

    detail_id = src.get("propertyDetailId")
    if detail_id is None:
        return None

    prop_type = _clean_text(str(src.get("propertyType") or ""))
    sub_type = _clean_text(str(src.get("propertySubType") or ""))
    heading = _clean_text(str(src.get("propertyHeading") or ""))
    category = _map_baanknet_category(prop_type, sub_type, heading)
    if category is None:
        return None

    city = _clean_text(str(src.get("cityName") or ""))
    district = _clean_text(str(src.get("districtName") or ""))
    locality = _clean_text(str(src.get("locality") or ""))
    if heading and len(heading) <= 140:
        title = heading
    else:
        loc_text = ", ".join(p for p in (locality, city) if p) or district or state_name
        title = f"{sub_type or prop_type or category} in {loc_text}"

    poss_raw = _clean_text(str(src.get("propertyPossessionType") or ""))
    possession: str | None = None
    if poss_raw:
        possession = poss_raw if "possession" in poss_raw.lower() else f"{poss_raw} Possession"

    officer_raw = _clean_text(str(src.get("inspectionName") or ""))
    officer_name = officer_raw.title() if officer_raw.isupper() else (officer_raw or None)
    officer_phone = _format_officer_phone(src.get("inspectionMobileNo"))
    emd_deadline = parse_auction_date(str(src.get("emdEndTime") or ""))

    price = src.get("propertyPrice")
    reserve = float(price) if isinstance(price, (int, float)) and price > 0 else None
    auction_id = str(src.get("propertyUniqueId") or detail_id)

    rec = make_record(
        source="baanknet",
        category=category,
        auction_id=auction_id,
        bank_name=_clean_text(str(src.get("bankName") or "")) or "Unknown",
        property_type=sub_type or prop_type or category,
        city=city,
        district=district,
        state=_clean_text(str(src.get("stateName") or "")) or state_name,
        reserve_price=reserve,
        auction_date=auction_date,
        detail_url=_baanknet_detail_url(detail_id),
        listing_portal="BaankNet",
        title=title,
        area=_format_baanknet_area(src.get("area"), src.get("measurementAbb")),
        possession=possession,
        emd_deadline=emd_deadline,
        officer_name=officer_name,
        officer_phone=officer_phone,
        first_seen_at=str(src.get("createdOn") or "") or None,
    )
    return rec if is_ap_or_telangana(rec) else None


def scrape_baanknet(
    states: list[str] | None = None,
    page_size: int = 25,
    max_pages: int | None = None,
) -> list[dict[str, Any]]:
    """Scrape public BAANKNET listings (all 12 PSBs) for Telangana & Andhra Pradesh."""
    target_states = states or TARGET_STATES
    if max_pages is None:
        max_pages = int(os.environ.get("BAANKNET_MAX_PAGES", "8"))
    if max_pages <= 0:
        max_pages = 100

    session = _session(baanknet=True)
    session.headers["Content-Type"] = "application/json"
    state_ids = _baanknet_state_ids(session)

    records: list[dict[str, Any]] = []
    seen_ids: set[str] = set()

    for state in target_states:
        state_id = state_ids.get(state)
        if not state_id:
            continue

        for page in range(1, max_pages + 1):
            body = {
                "search": {"stateId": state_id},
                "range": {},
                "sort": {"type": "mostrecent", "postedSince": ""},
                "page": page,
                "limit": page_size,
            }
            try:
                resp = session.post(BAANKNET_FILTER_URL, json=body, timeout=60)
                if not resp.ok:
                    logger.warning("BAANKNET %s page %s HTTP %s", state, page, resp.status_code)
                    break
            except requests.RequestException as exc:
                logger.warning("BAANKNET %s page %s failed: %s", state, page, exc)
                break

            payload = resp.json().get("data") or {}
            hits = payload.get("data") or []
            total_pages = int(payload.get("totalPages") or 1)

            added = 0
            for hit in hits:
                rec = _parse_baanknet_hit(hit, state)
                if rec and rec["id"] not in seen_ids:
                    seen_ids.add(rec["id"])
                    records.append(rec)
                    added += 1

            logger.info(
                "BAANKNET %s page %s/%s -> %s hits (%s upcoming added, total %s)",
                state,
                page,
                total_pages,
                len(hits),
                added,
                len(records),
            )
            if page >= total_pages or not hits:
                break
            time.sleep(0.3)

    return records


def _parse_title_parts(title: str, default_type: str = "Commercial") -> tuple[str, str, str]:
    """Extract (property_type, city, district) from a FindAuction title."""
    parts = re.split(r"\s+in\s+", title, maxsplit=1, flags=re.IGNORECASE)
    if len(parts) == 2:
        prop_type = parts[0].strip() or default_type
        location = parts[1].strip()
    else:
        prop_type = default_type
        location = ""

    if not location:
        return prop_type, "", ""

    if "," in location:
        loc_parts = [p.strip() for p in location.split(",") if p.strip()]
        city = loc_parts[0] if loc_parts else ""
        district_raw = loc_parts[-1] if loc_parts else ""
    else:
        city = location
        district_raw = location

    district = re.sub(r"\s+District$", "", district_raw, flags=re.IGNORECASE).strip()
    city = re.sub(r"\s+District$", "", city, flags=re.IGNORECASE).strip()
    return prop_type, city, district


def _format_emd(text: str) -> str:
    cleaned = _clean_text(text)
    match = re.match(r"^EMD\s*(?:₹|Rs\.?)?\s*([\d,]+(?:\.\d+)?)$", cleaned, flags=re.IGNORECASE)
    if match:
        return f"EMD ₹{match.group(1)}"
    return cleaned


def parse_findauction_page(
    html_text: str,
    state_name: str,
    category: str = "Commercial",
) -> tuple[list[dict[str, Any]], str | None]:
    """Parse a FindAuction listing HTML page into normalized records and next URL."""
    soup = BeautifulSoup(html_text, "html.parser")
    cards = soup.select("div.property-list-detail")
    records: list[dict[str, Any]] = []
    norm_category = normalize_category(category)

    for card in cards:
        link_el = card.select_one("a.linklist")
        if not link_el or not link_el.get("href"):
            continue

        detail_url = urljoin(FINDAUCTION_BASE, str(link_el["href"]).strip())
        title = _clean_text(link_el.get_text(" ", strip=True))
        property_type, city, district = _parse_title_parts(title, default_type=norm_category)

        id_match = re.search(r"-(\d+)/?$", detail_url)
        auction_id = (
            id_match.group(1)
            if id_match
            else hashlib.sha1(detail_url.encode("utf-8")).hexdigest()[:12]
        )

        bank_el = card.select_one(".property-title h5 small")
        bank_name = _clean_text(bank_el.get_text(" ", strip=True)) if bank_el else "Unknown"
        if not bank_name:
            bank_name = "Unknown"
        elif bank_name.islower():
            bank_name = bank_name.title()

        # Only read the first <div> inside <h6>; subsequent divs contain price-drop badges.
        price_div = card.select_one(".property-title h6 > div")
        reserve_price = (
            parse_inr_price(_clean_text(price_div.get_text(" ", strip=True)))
            if price_div
            else None
        )

        auction_date: str | None = None
        emd: str | None = None
        possession: str | None = None
        area: str | None = None

        for li in card.select("ul.ul_subdesc > li"):
            txt = _clean_text(li.get_text(" ", strip=True))
            if not txt:
                continue
            li_classes = li.get("class") or []
            if auction_date is None:
                parsed_date = parse_auction_date(txt)
                if parsed_date:
                    auction_date = parsed_date
                    continue
            if "emd" in li_classes or txt.lower().startswith("emd"):
                emd = _format_emd(txt)
                continue
            if "possession" in txt.lower():
                possession = txt
                continue
            if area is None:
                area = txt

        if not is_upcoming(auction_date):
            continue

        rec = make_record(
            source="findauction",
            category=norm_category,
            auction_id=auction_id,
            bank_name=bank_name,
            property_type=property_type,
            city=city,
            district=district,
            state=state_name,
            reserve_price=reserve_price,
            auction_date=auction_date,
            detail_url=detail_url,
            listing_portal="FindAuction",
            title=title,
            area=area,
            emd=emd,
            possession=possession,
        )
        if is_ap_or_telangana(rec):
            records.append(rec)

    next_url: str | None = None
    next_link = soup.select_one('head link[rel="next"]')
    if next_link and next_link.get("href"):
        next_url = urljoin(FINDAUCTION_BASE, str(next_link["href"]).strip())
    else:
        pager_next = soup.select_one('ul.pagination a[aria-label="Next"]')
        if pager_next and pager_next.get("href"):
            next_url = urljoin(FINDAUCTION_BASE, str(pager_next["href"]).strip())

    return records, next_url


def _build_page_url(
    path_prefix: str,
    state_slug: str,
    category_slug: str,
    page: int,
    sort_by: str,
) -> str:
    base = f"{FINDAUCTION_BASE}/{path_prefix}/{state_slug}/all/{category_slug}/{page}"
    return f"{base}/sortby:{sort_by}" if sort_by else base


def scrape_findauction(
    states: dict[str, str] | None = None,
    max_pages: int | None = None,
    other_max_pages: int | None = None,
    sort_by: str = "newest",
) -> list[dict[str, Any]]:
    """Scrape public FindAuction Commercial, Residential & Land pages for TG & AP."""
    state_map = states or TARGET_STATE_SLUGS
    if max_pages is None:
        max_pages = int(os.environ.get("SCRAPER_MAX_PAGES", "5"))
    if max_pages <= 0:
        max_pages = 100

    if other_max_pages is None:
        other_max_pages = int(os.environ.get("SCRAPER_OTHER_MAX_PAGES", "4"))
    if other_max_pages <= 0:
        other_max_pages = 100

    session = _session()
    all_records: list[dict[str, Any]] = []
    seen_ids: set[str] = set()

    for category_name, path_prefix, category_slug in TARGET_CATEGORIES:
        cat_max_pages = max_pages if category_name in ("Commercial", "Industrial") else other_max_pages
        for state_name, state_slug in state_map.items():
            page = 1
            while page <= cat_max_pages:
                url = _build_page_url(path_prefix, state_slug, category_slug, page, sort_by)
                try:
                    resp = session.get(url, timeout=45)
                    if not resp.ok:
                        logger.warning(
                            "FindAuction %s (%s) %s page %s HTTP %s",
                            category_name,
                            category_slug,
                            state_name,
                            page,
                            resp.status_code,
                        )
                        break
                except requests.RequestException as exc:
                    logger.warning(
                        "FindAuction %s (%s) %s page %s failed: %s",
                        category_name,
                        category_slug,
                        state_name,
                        page,
                        exc,
                    )
                    break

                page_records, next_url = parse_findauction_page(
                    resp.text, state_name, category=category_name
                )
                added = 0
                for rec in page_records:
                    rid = rec["id"]
                    if rid not in seen_ids:
                        seen_ids.add(rid)
                        all_records.append(rec)
                        added += 1

                logger.info(
                    "FindAuction %s (%s) %s page %s -> %s upcoming (%s new in run, total %s)",
                    category_name,
                    category_slug,
                    state_name,
                    page,
                    len(page_records),
                    added,
                    len(all_records),
                )

                if not next_url or not page_records or page >= cat_max_pages:
                    break

                page += 1
                time.sleep(0.5)

    return all_records


def load_existing() -> list[dict[str, Any]]:
    if not DATA_FILE.exists():
        return []
    with DATA_FILE.open(encoding="utf-8") as fh:
        data = json.load(fh)
    return data if isinstance(data, list) else []


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Scrape BAANKNET & FindAuction Commercial, Residential & Land properties for TG & AP."
    )
    parser.add_argument("--no-notify", action="store_true", help="Skip sending Telegram notifications.")
    parser.add_argument("--baanknet-only", action="store_true", help="Only scrape BAANKNET (keeps existing FindAuction records in data/auctions.json).")
    parser.add_argument("--findauction-only", action="store_true", help="Only scrape FindAuction (keeps existing BAANKNET records in data/auctions.json).")
    parser.add_argument("--baanknet-max-pages", type=int, default=None, help="Override BAANKNET_MAX_PAGES.")
    parser.add_argument("--max-pages", type=int, default=None, help="Override SCRAPER_MAX_PAGES (FindAuction Commercial).")
    parser.add_argument(
        "--other-max-pages",
        type=int,
        default=None,
        help="Override SCRAPER_OTHER_MAX_PAGES (FindAuction Residential & Land).",
    )
    args = parser.parse_args()

    existing: list[dict[str, Any]] = []
    for r in load_existing():
        if r.get("source") in ALLOWED_SOURCES:
            item = dict(r)
            item["category"] = normalize_category(item.get("category"))
            if not item.get("firstSeenAt") and item.get("scrapedAt"):
                item["firstSeenAt"] = item["scrapedAt"]
            existing.append(item)

    scraped: list[dict[str, Any]] = []
    if not args.findauction_only:
        try:
            bn = scrape_baanknet(max_pages=args.baanknet_max_pages)
            scraped.extend(bn)
            logger.info("BAANKNET total scraped: %s", len(bn))
        except Exception as exc:
            logger.exception("BAANKNET scrape failed: %s", exc)

    if not args.baanknet_only:
        try:
            fa = scrape_findauction(
                max_pages=args.max_pages,
                other_max_pages=args.other_max_pages,
            )
            scraped.extend(fa)
            logger.info("FindAuction total scraped: %s", len(fa))
        except Exception as exc:
            logger.exception("FindAuction scrape failed: %s", exc)

    print("Fetched", len(scraped), "raw normalized results")
    merged = dedupe_against_baanknet(filter_records(merge_records(existing, scraped)))

    DATA_FILE.parent.mkdir(parents=True, exist_ok=True)
    with DATA_FILE.open("w", encoding="utf-8") as fh:
        json.dump(merged, fh, ensure_ascii=False, indent=2)
        fh.write("\n")

    logger.info("Wrote %s deduplicated records to %s", len(merged), DATA_FILE)

    if not args.no_notify:
        notify_if_configured(existing, merged)

    if merged:
        if not scraped:
            logger.warning(
                "Fetch returned no new rows (upstream error or empty); kept %s upcoming records from existing data",
                len(merged),
            )
        return 0

    logger.error("No auction records after merge; check upstream sources")
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
