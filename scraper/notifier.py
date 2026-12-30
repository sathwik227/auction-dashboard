#!/usr/bin/env python3
"""Telegram group notifier for FindAuction listings (Commercial detailed + Residential/Land summary)."""

from __future__ import annotations

import argparse
import html
import logging
import os
import sys
import time
from collections import defaultdict
from datetime import datetime
from pathlib import Path
from typing import Any
from urllib.parse import urlencode

import requests

SCRAPER_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(SCRAPER_DIR))

from utils import (  # noqa: E402
    ALLOWED_SOURCES,
    IST,
    format_inr_short,
    normalize_category,
    record_dedupe_key,
)

logger = logging.getLogger("notifier")

TELEGRAM_API_BASE = "https://api.telegram.org"
MAX_MESSAGE_CHARS = 3800
STATE_ORDER = ("Telangana", "Andhra Pradesh")
DEFAULT_DASHBOARD_URL = "https://bank-auction-list.vercel.app"


def _send_telegram_message(bot_token: str, chat_id: str, text: str) -> bool:
    """Send a single HTML-formatted message to a Telegram chat or group."""
    url = f"{TELEGRAM_API_BASE}/bot{bot_token}/sendMessage"
    payload = {
        "chat_id": chat_id,
        "text": text,
        "parse_mode": "HTML",
        "disable_web_page_preview": True,
    }
    try:
        resp = requests.post(url, json=payload, timeout=30)
    except requests.RequestException as exc:
        logger.error("Telegram request failed: %s", exc)
        return False

    if not resp.ok:
        logger.error("Telegram API error %s: %s", resp.status_code, resp.text)
        return False
    return True


def _format_item(rec: dict[str, Any]) -> str:
    """Format a single auction record as an HTML block for Telegram."""
    title_raw = rec.get("title") or rec.get("propertyType") or "Commercial Property"
    title_esc = html.escape(str(title_raw))
    url = rec.get("detailUrl")
    if url:
        headline = f'<a href="{html.escape(str(url), quote=True)}"><b>{title_esc}</b></a>'
    else:
        headline = f"<b>{title_esc}</b>"

    bank = html.escape(str(rec.get("bankName") or "Unknown"))
    source_label = "BAANKNET" if rec.get("source") == "baanknet" else "FindAuction"
    price = html.escape(format_inr_short(rec.get("reservePrice")))
    loc_parts = [p for p in (rec.get("city"), rec.get("district"), rec.get("state")) if p]
    location = html.escape(", ".join(dict.fromkeys(str(p) for p in loc_parts)) or "N/A")
    auction_date = html.escape(str(rec.get("auctionDate") or "Check Listing"))

    date_line = f"  📍 {location} | 📅 Auction: {auction_date}"
    emd_deadline = rec.get("emdDeadline")
    if emd_deadline:
        date_line += f" | ⏳ EMD by: {html.escape(str(emd_deadline))}"

    lines = [
        f"• {headline}",
        f"  🏦 {bank} <i>({source_label})</i> | 💰 Reserve: <b>{price}</b>",
        date_line,
    ]

    meta_parts = [
        html.escape(str(val))
        for val in (rec.get("possession"), rec.get("area"), rec.get("emd"))
        if val
    ]
    if meta_parts:
        lines.append(f"  🏷️ {' · '.join(meta_parts)}")

    officer_name = str(rec.get("officerName") or "").strip()
    officer_phone = str(rec.get("officerPhone") or "").strip()
    if officer_name and officer_phone:
        lines.append(
            f"  📞 Officer: <b>{html.escape(officer_name)}</b> — {html.escape(officer_phone)}"
        )
    elif officer_phone:
        lines.append(f"  📞 Officer: {html.escape(officer_phone)}")
    elif officer_name:
        lines.append(f"  📞 Officer: {html.escape(officer_name)}")

    return "\n".join(lines)


def _group_and_sort(records: list[dict[str, Any]]) -> list[tuple[str, list[dict[str, Any]]]]:
    """Group records by state (Telangana first, then Andhra Pradesh) and sort."""
    by_state: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for rec in records:
        by_state[rec.get("state") or "Other"].append(rec)

    ordered_states = [s for s in STATE_ORDER if s in by_state]
    ordered_states.extend(sorted(s for s in by_state if s not in STATE_ORDER))

    result: list[tuple[str, list[dict[str, Any]]]] = []
    for state in ordered_states:
        items = sorted(
            by_state[state],
            key=lambda r: (
                r.get("auctionDate") or "9999-99-99",
                -(r.get("reservePrice") or 0),
                r.get("id") or "",
            ),
        )
        result.append((state, items))
    return result


def format_run_stamp(now: datetime | None = None) -> str:
    """Format the current IST date, Morning/Afternoon/Evening period, and time."""
    dt = now.astimezone(IST) if now is not None else datetime.now(IST)
    if dt.hour < 12:
        period = "Morning"
    elif dt.hour < 16:
        period = "Afternoon"
    else:
        period = "Evening"
    return f"{dt.strftime('%d %b %Y')} · {period} ({dt.strftime('%I:%M %p')} IST)"


def _category_dashboard_link(
    dashboard_url: str,
    category: str,
    state: str | None = None,
) -> str:
    base = (dashboard_url or DEFAULT_DASHBOARD_URL).strip().rstrip("/")
    params: dict[str, str] = {"category": category}
    if state:
        params["state"] = state
    return f"{base}/?{urlencode(params)}"


def _build_other_categories_summary(
    by_category: dict[str, list[dict[str, Any]]],
    dashboard_url: str = "",
) -> str:
    """Build a compact 1-line-per-category summary for Residential, Land, Machinery & Vehicles."""
    ordered = (
        ("Residential", "Residential", by_category.get("Residential") or []),
        ("Land &amp; Plot", "Land", by_category.get("Land") or []),
        ("Machinery", "Machinery", by_category.get("Machinery") or []),
        ("Vehicles", "Vehicle", by_category.get("Vehicle") or []),
    )
    if not any(items for _, _, items in ordered):
        return ""

    base_url = dashboard_url.strip() or DEFAULT_DASHBOARD_URL
    lines = ["📊 <b>Also added in this run:</b>"]

    for label, cat, items in ordered:
        if not items:
            continue
        tg_n = sum(1 for r in items if r.get("state") == "Telangana")
        ap_n = sum(1 for r in items if r.get("state") == "Andhra Pradesh")
        tg_url = html.escape(_category_dashboard_link(base_url, cat, "Telangana"), quote=True)
        ap_url = html.escape(_category_dashboard_link(base_url, cat, "Andhra Pradesh"), quote=True)
        lines.append(
            f'• {label}: <b>{len(items)} new</b> '
            f'(<a href="{tg_url}">TG: {tg_n}</a> · <a href="{ap_url}">AP: {ap_n}</a>)'
        )

    return "\n".join(lines)


def build_alert_messages(
    new_records: list[dict[str, Any]],
    *,
    max_items: int = 50,
    dashboard_url: str = "",
    extra_summary: str = "",
    now: datetime | None = None,
) -> list[str]:
    """Build chunked HTML Telegram messages (each <= MAX_MESSAGE_CHARS)."""
    if not new_records:
        return []

    total_new = len(new_records)
    capped = new_records[:max_items] if max_items > 0 else new_records
    omitted = total_new - len(capped)

    stamp = html.escape(format_run_stamp(now))
    header = (
        f"🏢 <b>{total_new} New Commercial &amp; Industrial Auction{'s' if total_new != 1 else ''} (TG &amp; AP)</b>\n"
        f"🕒 {stamp}"
    )
    blocks: list[str] = [header]

    for state, items in _group_and_sort(capped):
        blocks.append(f"\n📍 <b>{html.escape(state)} ({len(items)})</b>")
        for rec in items:
            blocks.append(_format_item(rec))

    footer_lines: list[str] = []
    if omitted > 0:
        footer_lines.append(
            f"<i>+{omitted} more new listing{'s' if omitted != 1 else ''} on the dashboard.</i>"
        )
    if extra_summary.strip():
        footer_lines.append(extra_summary.strip())
    if dashboard_url.strip():
        safe_url = html.escape(dashboard_url.strip(), quote=True)
        footer_lines.append(f'🔗 <a href="{safe_url}">Open Auction Dashboard</a>')
    if footer_lines:
        blocks.append("\n\n".join(footer_lines))

    messages: list[str] = []
    current = ""
    for block in blocks:
        candidate = f"{current}\n\n{block}" if current else block
        if len(candidate) <= MAX_MESSAGE_CHARS:
            current = candidate
        else:
            if current:
                messages.append(current)
            if len(block) <= MAX_MESSAGE_CHARS:
                current = block
            else:
                messages.append(block[: MAX_MESSAGE_CHARS - 3] + "...")
                current = ""

    if current:
        messages.append(current)
    return messages


def build_initial_summary_message(
    merged_records: list[dict[str, Any]],
    *,
    dashboard_url: str = "",
    now: datetime | None = None,
) -> str:
    """Build a single initialization message to avoid flooding on first seed run."""
    high_sig = [
        r for r in merged_records
        if normalize_category(r.get("category")) in ("Commercial", "Industrial")
    ]
    res_count = sum(1 for r in merged_records if normalize_category(r.get("category")) == "Residential")
    land_count = sum(1 for r in merged_records if normalize_category(r.get("category")) == "Land")
    mach_count = sum(1 for r in merged_records if normalize_category(r.get("category")) == "Machinery")
    veh_count = sum(1 for r in merged_records if normalize_category(r.get("category")) == "Vehicle")
    tg_count = sum(1 for r in high_sig if r.get("state") == "Telangana")
    ap_count = sum(1 for r in high_sig if r.get("state") == "Andhra Pradesh")
    stamp = html.escape(format_run_stamp(now))
    lines = [
        "🏢 <b>FindAuction &amp; BAANKNET Alerts Initialized</b>",
        f"🕒 {stamp}",
        f"Tracking <b>{len(high_sig)}</b> Commercial &amp; Industrial (TG: <b>{tg_count}</b>, AP: <b>{ap_count}</b>)",
        f"Website also tracks <b>{res_count}</b> Residential · <b>{land_count}</b> Land · <b>{mach_count}</b> Machinery · <b>{veh_count}</b> Vehicles.",
        "",
        "Future runs will send detailed Commercial &amp; Industrial alerts plus a compact summary for other categories.",
    ]
    if dashboard_url.strip():
        safe_url = html.escape(dashboard_url.strip(), quote=True)
        lines.append(f'🔗 <a href="{safe_url}">Open Auction Dashboard</a>')
    return "\n".join(lines)


def build_no_new_message(
    merged_records: list[dict[str, Any]],
    *,
    dashboard_url: str = "",
    extra_summary: str = "",
    now: datetime | None = None,
) -> str:
    """Build a concise status message when a check finds no new Commercial/Industrial listings."""
    high_sig = [
        r for r in merged_records
        if normalize_category(r.get("category")) in ("Commercial", "Industrial")
    ]
    res_count = sum(1 for r in merged_records if normalize_category(r.get("category")) == "Residential")
    land_count = sum(1 for r in merged_records if normalize_category(r.get("category")) == "Land")
    mach_count = sum(1 for r in merged_records if normalize_category(r.get("category")) == "Machinery")
    veh_count = sum(1 for r in merged_records if normalize_category(r.get("category")) == "Vehicle")
    tg_count = sum(1 for r in high_sig if r.get("state") == "Telangana")
    ap_count = sum(1 for r in high_sig if r.get("state") == "Andhra Pradesh")
    stamp = html.escape(format_run_stamp(now))
    lines = [
        "ℹ️ <b>No new commercial or industrial auctions</b> found in this check.",
        f"🕒 {stamp}",
        f"Tracking <b>{len(high_sig)}</b> Comm./Ind. (TG: <b>{tg_count}</b>, AP: <b>{ap_count}</b>)"
        f" · <b>{res_count}</b> Res · <b>{land_count}</b> Land · <b>{mach_count}</b> Mach · <b>{veh_count}</b> Veh.",
    ]
    if extra_summary.strip():
        lines.append("")
        lines.append(extra_summary.strip())
    if dashboard_url.strip():
        safe_url = html.escape(dashboard_url.strip(), quote=True)
        lines.append(f'🔗 <a href="{safe_url}">Open Auction Dashboard</a>')
    return "\n".join(lines)


def notify_if_configured(
    existing_records: list[dict[str, Any]],
    merged_records: list[dict[str, Any]],
) -> int:
    """Send Telegram alerts for newly discovered FindAuction listings if configured.

    Commercial listings are sent in full detail; Residential & Land are summarized in 1 line each.
    """
    bot_token = os.environ.get("TELEGRAM_BOT_TOKEN", "").strip()
    chat_id = os.environ.get("TELEGRAM_CHAT_ID", "").strip()
    if not bot_token or not chat_id:
        logger.info("Telegram credentials not configured; skipping notifications.")
        return 0

    notify_initial = os.environ.get("TELEGRAM_NOTIFY_INITIAL", "false").strip().lower() == "true"
    notify_empty = os.environ.get("TELEGRAM_NOTIFY_EMPTY", "true").strip().lower() == "true"
    dashboard_url = os.environ.get("DASHBOARD_URL", "").strip() or DEFAULT_DASHBOARD_URL
    try:
        max_items = int(os.environ.get("TELEGRAM_MAX_ITEMS", "50"))
    except ValueError:
        max_items = 50

    existing_ids_by_cat: dict[str, set[str]] = defaultdict(set)
    existing_ids_by_source: dict[str, set[str]] = defaultdict(set)
    existing_dedupe_keys = set()
    for r in existing_records:
        src = r.get("source")
        rid = r.get("id")
        if src in ALLOWED_SOURCES and rid:
            cat = normalize_category(r.get("category"))
            existing_ids_by_cat[cat].add(rid)
            existing_ids_by_source[src].add(rid)
            dk = record_dedupe_key(r)
            if dk is not None:
                existing_dedupe_keys.add(dk)

    all_existing_ids = set().union(*existing_ids_by_cat.values()) if existing_ids_by_cat else set()
    active_merged = [r for r in merged_records if r.get("source") in ALLOWED_SOURCES]

    if not all_existing_ids and not notify_initial:
        if not active_merged:
            return 0
        msg = build_initial_summary_message(active_merged, dashboard_url=dashboard_url)
        return 1 if _send_telegram_message(bot_token, chat_id, msg) else 0

    def _is_truly_new(r: dict[str, Any]) -> bool:
        rid = r.get("id")
        src = r.get("source")
        if not rid or rid in all_existing_ids:
            return False
        if not notify_initial and src == "baanknet" and not existing_ids_by_source.get("baanknet"):
            return False
        dk = record_dedupe_key(r)
        if dk is not None and dk in existing_dedupe_keys:
            return False
        return True

    new_high_signal = [
        r
        for r in active_merged
        if normalize_category(r.get("category")) in ("Commercial", "Industrial")
        and (
            normalize_category(r.get("category")) == "Commercial"
            or bool(existing_ids_by_cat.get("Industrial"))
            or notify_initial
        )
        and _is_truly_new(r)
    ]
    other_by_cat: dict[str, list[dict[str, Any]]] = {}
    for cat in ("Residential", "Land", "Machinery", "Vehicle"):
        other_by_cat[cat] = [
            r
            for r in active_merged
            if normalize_category(r.get("category")) == cat
            and (bool(existing_ids_by_cat.get(cat)) or notify_initial)
            and _is_truly_new(r)
        ]

    extra_summary = _build_other_categories_summary(
        other_by_cat, dashboard_url=dashboard_url
    )

    if not new_high_signal:
        if notify_empty or any(other_by_cat.values()):
            msg = build_no_new_message(
                active_merged,
                dashboard_url=dashboard_url,
                extra_summary=extra_summary,
            )
            ok = _send_telegram_message(bot_token, chat_id, msg)
            if ok:
                logger.info("Sent no-new-commercial/industrial update to Telegram.")
                return 1
            return 0
        logger.info("No new commercial or industrial listings to notify.")
        return 0

    messages = build_alert_messages(
        new_high_signal,
        max_items=max_items,
        dashboard_url=dashboard_url,
        extra_summary=extra_summary,
    )
    sent = 0
    for idx, msg in enumerate(messages):
        if idx > 0:
            time.sleep(1.2)
        if _send_telegram_message(bot_token, chat_id, msg):
            sent += 1

    logger.info(
        "Sent %s/%s Telegram message(s) for %s new Comm./Ind. (+%s Res, +%s Land, +%s Mach, +%s Veh).",
        sent,
        len(messages),
        len(new_high_signal),
        len(other_by_cat["Residential"]),
        len(other_by_cat["Land"]),
        len(other_by_cat["Machinery"]),
        len(other_by_cat["Vehicle"]),
    )
    return sent


def main() -> int:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    parser = argparse.ArgumentParser(description="Telegram notifier for FindAuction alerts.")
    parser.add_argument("--test", action="store_true", help="Send a test ping to the configured Telegram group.")
    args = parser.parse_args()

    if not args.test:
        parser.print_help()
        return 0

    bot_token = os.environ.get("TELEGRAM_BOT_TOKEN", "").strip()
    chat_id = os.environ.get("TELEGRAM_CHAT_ID", "").strip()
    if not bot_token or not chat_id:
        logger.error("TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID must be set.")
        return 1

    ok = _send_telegram_message(
        bot_token,
        chat_id,
        "✅ <b>FindAuction Telegram Alert Test</b>\nThis group is connected for TG &amp; AP auction alerts.",
    )
    if ok:
        logger.info("Test message sent successfully.")
        return 0
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
