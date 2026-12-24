#!/usr/bin/env python3
"""Scrape Commercial, Residential, and Land bank auctions for TG & AP from FindAuction."""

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
TARGET_STATE_SLUGS: dict[str, str] = {
    "Telangana": "telangana",
    "Andhra Pradesh": "andhra+pradesh",
}
TARGET_CATEGORIES: list[tuple[str, str, str]] = [
    ("Commercial", "commercial", "commercial"),
    ("Residential", "bank-property", "residential"),
    ("Residential", "bank-property", "flat"),
    ("Land", "bank-property", "land"),
]
_EXCLUDED_VEHICLE_RE = re.compile(
    r"\b(car|cars|vehicle|vehicles|two\s*wheeler|scooter|motorcycle|truck|bus|auto\s*rickshaw)\b",
    re.IGNORECASE,
)


def _session() -> requests.Session:
    retry = Retry(
        total=5,
        connect=5,
        read=5,
        backoff_factor=1.5,
        status_forcelist=(429, 500, 502, 503, 504),
        allowed_methods=frozenset({"GET", "HEAD"}),
        raise_on_status=False,
    )
    adapter = HTTPAdapter(max_retries=retry)
    s = requests.Session()
    s.mount("https://", adapter)
    s.mount("http://", adapter)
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

        if _EXCLUDED_VEHICLE_RE.search(property_type):
            continue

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
        cat_max_pages = max_pages if category_name == "Commercial" else other_max_pages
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
        description="Scrape FindAuction Commercial, Residential & Land properties for TG & AP."
    )
    parser.add_argument("--no-notify", action="store_true", help="Skip sending Telegram notifications.")
    parser.add_argument("--max-pages", type=int, default=None, help="Override SCRAPER_MAX_PAGES (Commercial).")
    parser.add_argument(
        "--other-max-pages",
        type=int,
        default=None,
        help="Override SCRAPER_OTHER_MAX_PAGES (Residential & Land).",
    )
    args = parser.parse_args()

    existing: list[dict[str, Any]] = []
    for r in load_existing():
        if r.get("source") in ALLOWED_SOURCES:
            item = dict(r)
            item["category"] = normalize_category(item.get("category"))
            existing.append(item)

    scraped: list[dict[str, Any]] = []
    try:
        scraped = scrape_findauction(
            max_pages=args.max_pages,
            other_max_pages=args.other_max_pages,
        )
        logger.info("FindAuction total scraped: %s", len(scraped))
    except Exception as exc:
        logger.exception("FindAuction scrape failed: %s", exc)

    print("Fetched", len(scraped), "normalized results")
    for row in scraped[:10]:
        print(
            row.get("category"),
            row.get("bankName"),
            row.get("state"),
            row.get("reservePrice"),
            row.get("auctionDate"),
        )

    merged = filter_records(merge_records(existing, scraped))
    DATA_FILE.parent.mkdir(parents=True, exist_ok=True)
    with DATA_FILE.open("w", encoding="utf-8") as fh:
        json.dump(merged, fh, ensure_ascii=False, indent=2)
        fh.write("\n")

    logger.info("Wrote %s records to %s", len(merged), DATA_FILE)

    if not args.no_notify:
        notify_if_configured(existing, merged)

    if merged:
        if not scraped:
            logger.warning(
                "Fetch returned no new rows (upstream error or empty); kept %s upcoming records from existing data",
                len(merged),
            )
        return 0

    logger.error("No auction records after merge; check upstream FindAuction pages")
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
