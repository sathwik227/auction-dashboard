"""Shared scraper utilities."""

from __future__ import annotations

from collections import Counter
import re
from datetime import date, datetime, timedelta, timezone
from typing import Any

ALLOWED_SOURCES = frozenset({"baanknet", "findauction"})
VALID_CATEGORIES = ("Commercial", "Residential", "Land")
IST = timezone(timedelta(hours=5, minutes=30))

_PSB_ALIASES = {
    "sbi": "statebankofindia",
    "pnb": "punjabnationalbank",
    "bob": "bankofbaroda",
    "boi": "bankofindia",
    "ubi": "unionbankofindia",
    "cbi": "centralbankofindia",
    "iob": "indianoverseasbank",
    "psb": "punjabandsindbank",
    "bom": "bankofmaharashtra",
}

AP_TS_STATES = {
    "andhra pradesh",
    "ap",
    "telangana",
    "ts",
    "tg",
}

AP_TS_DISTRICT_HINTS = {
    "anantapur",
    "chittoor",
    "east godavari",
    "guntur",
    "krishna",
    "kurnool",
    "nellore",
    "srikakulam",
    "visakhapatnam",
    "vizianagaram",
    "west godavari",
    "kadapa",
    "ysr",
    "adilabad",
    "hyderabad",
    "karimnagar",
    "khammam",
    "mahbubnagar",
    "medak",
    "nalgonda",
    "nizamabad",
    "rangareddy",
    "warangal",
    "bhadradri",
    "jagtial",
    "jangaon",
    "jayashankar",
    "jogulamba",
    "kamareddy",
    "komaram bheem",
    "mahabubabad",
    "mancherial",
    "medchal",
    "mulugu",
    "nagarkurnool",
    "narayanpet",
    "nirmal",
    "peddapalli",
    "rajanna",
    "sangareddy",
    "siddipet",
    "suryapet",
    "vikarabad",
    "wanaparthy",
    "yadadri",
}

USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
)


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def today_ist() -> date:
    return datetime.now(IST).date()


def is_upcoming(auction_date: str | None, *, today: date | None = None) -> bool:
    if not auction_date:
        return False
    parsed = parse_auction_date(auction_date)
    if not parsed:
        return False
    ref = today if today is not None else today_ist()
    return date.fromisoformat(parsed) >= ref


def filter_records(records: list[dict[str, Any]]) -> list[dict[str, Any]]:
    kept = [
        item
        for item in records
        if item.get("source") in ALLOWED_SOURCES
        and is_upcoming(item.get("auctionDate"))
    ]
    return sorted(kept, key=lambda x: (x.get("auctionDate") or "", x.get("id") or ""))


def normalize_state(state: str | None) -> str:
    if not state:
        return ""
    s = state.strip()
    low = s.lower()
    if low in ("ap", "andhra pradesh"):
        return "Andhra Pradesh"
    if low in ("ts", "tg", "telangana"):
        return "Telangana"
    return s


def is_ap_or_telangana(record: dict[str, Any]) -> bool:
    state = normalize_state(record.get("state") or "")
    if state.lower() in AP_TS_STATES or state in ("Andhra Pradesh", "Telangana"):
        return True
    district = (record.get("district") or "").lower()
    city = (record.get("city") or "").lower()
    for hint in AP_TS_DISTRICT_HINTS:
        if hint in district or hint in city:
            return True
    return False


def parse_inr_price(text: str | None) -> float | None:
    if not text:
        return None
    cleaned = text.replace(",", "").strip()
    low = cleaned.lower()
    multiplier = 1.0
    if "crore" in low or "cr" in low:
        multiplier = 1e7
        cleaned = re.sub(r"(?i)(crore|cr\.?)", "", cleaned)
    elif "lakh" in low or "lac" in low:
        multiplier = 1e5
        cleaned = re.sub(r"(?i)(lakh|lac\.?)", "", cleaned)
    match = re.search(r"(\d+(?:\.\d+)?)", cleaned)
    if not match:
        return None
    return float(match.group(1)) * multiplier


def parse_auction_date(text: str | None) -> str | None:
    if not text:
        return None
    cleaned = re.sub(r"\s+", " ", text).strip()
    match = re.search(r"(\d{4}-\d{2}-\d{2})", cleaned)
    if match:
        return match.group(1)
    for fmt in ("%d %b %Y", "%d %B %Y", "%d-%m-%Y", "%d/%m/%Y"):
        try:
            return datetime.strptime(cleaned, fmt).date().isoformat()
        except ValueError:
            continue
    try:
        return datetime.strptime(cleaned[:19], "%Y-%m-%d %H:%M:%S").date().isoformat()
    except ValueError:
        return None


def format_inr_short(value: float | None) -> str:
    if value is None:
        return "N/A"
    if value >= 1e7:
        cr = value / 1e7
        return f"₹{int(cr)} Cr" if cr.is_integer() else f"₹{cr:.2f} Cr"
    if value >= 1e5:
        lakh = value / 1e5
        return f"₹{int(lakh)} Lakh" if lakh.is_integer() else f"₹{lakh:.2f} Lakh"
    return f"₹{int(round(value)):,}"


def normalize_category(category: str | None) -> str:
    if not category:
        return "Commercial"
    low = category.strip().lower()
    if low == "residential":
        return "Residential"
    if low == "land":
        return "Land"
    return "Commercial"


def normalize_bank_key(bank_name: str | None) -> str:
    if not bank_name:
        return ""
    cleaned = re.sub(r"[^a-z0-9]", "", bank_name.lower())
    cleaned = re.sub(r"(limited|ltd)$", "", cleaned)
    return _PSB_ALIASES.get(cleaned, cleaned)


def record_dedupe_key(rec: dict[str, Any]) -> tuple[str, str, str, int] | None:
    bank_key = normalize_bank_key(rec.get("bankName"))
    state_key = normalize_state(rec.get("state"))
    auction_date = rec.get("auctionDate")
    price = rec.get("reservePrice")
    if not bank_key or not state_key or not auction_date:
        return None
    if not isinstance(price, (int, float)) or price <= 0:
        return None
    return (bank_key, state_key, str(auction_date), round(float(price) / 10000))


def dedupe_against_baanknet(records: list[dict[str, Any]]) -> list[dict[str, Any]]:
    bn_counts: Counter[tuple[str, str, str, int]] = Counter()
    for rec in records:
        if rec.get("source") == "baanknet":
            key = record_dedupe_key(rec)
            if key is not None:
                bn_counts[key] += 1

    kept: list[dict[str, Any]] = []
    for rec in records:
        if rec.get("source") == "findauction":
            key = record_dedupe_key(rec)
            if key is not None and bn_counts[key] > 0:
                bn_counts[key] -= 1
                continue
        kept.append(rec)
    return sorted(kept, key=lambda x: (x.get("auctionDate") or "", x.get("id") or ""))


def make_record(
    *,
    source: str,
    auction_id: str,
    bank_name: str,
    property_type: str,
    city: str,
    district: str,
    state: str,
    reserve_price: float | None,
    auction_date: str | None,
    detail_url: str | None,
    category: str = "Commercial",
    listing_portal: str | None = None,
    title: str | None = None,
    area: str | None = None,
    emd: str | None = None,
    possession: str | None = None,
    emd_deadline: str | None = None,
    officer_name: str | None = None,
    officer_phone: str | None = None,
) -> dict[str, Any]:
    portal_id = auction_id
    record: dict[str, Any] = {
        "id": f"{source}:{portal_id}",
        "source": source,
        "category": normalize_category(category),
        "auctionId": portal_id,
        "bankName": bank_name.strip(),
        "propertyType": property_type.strip() or "Unknown",
        "city": city.strip(),
        "district": district.strip(),
        "state": normalize_state(state),
        "reservePrice": reserve_price,
        "auctionDate": auction_date,
        "detailUrl": detail_url,
        "scrapedAt": utc_now_iso(),
    }
    if listing_portal and listing_portal.strip():
        record["listingPortal"] = listing_portal.strip()
    if title and title.strip():
        record["title"] = title.strip()
    if area and area.strip():
        record["area"] = area.strip()
    if emd and emd.strip():
        record["emd"] = emd.strip()
    if possession and possession.strip():
        record["possession"] = possession.strip()
    if emd_deadline and emd_deadline.strip():
        record["emdDeadline"] = emd_deadline.strip()
    if officer_name and officer_name.strip():
        record["officerName"] = officer_name.strip()
    if officer_phone and officer_phone.strip():
        record["officerPhone"] = officer_phone.strip()
    return record


def merge_records(existing: list[dict], incoming: list[dict]) -> list[dict]:
    by_id: dict[str, dict] = {}
    for item in existing:
        rid = item.get("id")
        if not rid:
            continue
        norm = dict(item)
        norm["category"] = normalize_category(norm.get("category"))
        by_id[rid] = norm

    for item in incoming:
        rid = item.get("id")
        if not rid:
            continue
        norm_in = dict(item)
        norm_in["category"] = normalize_category(norm_in.get("category"))
        prev = by_id.get(rid)
        if not prev:
            by_id[rid] = norm_in
            continue
        if (norm_in.get("scrapedAt") or "") >= (prev.get("scrapedAt") or ""):
            if prev.get("category") == "Commercial" and norm_in.get("category") != "Commercial":
                norm_in["category"] = "Commercial"
            by_id[rid] = norm_in
    return sorted(by_id.values(), key=lambda x: (x.get("auctionDate") or "", x.get("id") or ""))
