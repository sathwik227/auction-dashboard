import { formatInrShort } from "./auctions";
import type { AuctionRecord } from "./types";

export type BotCommand = "all" | "tg" | "ap" | "refresh" | "help";

const MAX_MESSAGE_CHARS = 3800;
const STATE_ORDER = ["Telangana", "Andhra Pradesh"];

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function formatIstRunStamp(date: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  }).formatToParts(date);

  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value ?? "";

  const hour24 = Number(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Kolkata",
      hour: "2-digit",
      hour12: false,
    }).format(date),
  );

  const period =
    hour24 < 12 ? "Morning" : hour24 < 16 ? "Afternoon" : "Evening";
  const dayPeriod = get("dayPeriod").toUpperCase();
  return `${get("day")} ${get("month")} ${get("year")} · ${period} (${get("hour")}:${get("minute")} ${dayPeriod} IST)`;
}

export function parseCommand(text: string | undefined): BotCommand | null {
  if (!text) return null;
  const trimmed = text.trim();
  const match = trimmed.match(/^\/([a-zA-Z0-9_]+)(?:@[a-zA-Z0-9_]+)?(?:\s|$)/);
  if (!match) return null;

  const cmd = match[1].toLowerCase();
  if (cmd === "start" || cmd === "help") return "help";
  if (cmd === "tg" || cmd === "ap" || cmd === "all" || cmd === "refresh") {
    return cmd;
  }
  return null;
}

export function isAllowedChat(
  chatId: number | string | undefined,
  allowedRaw: string | undefined,
): boolean {
  if (chatId === undefined || chatId === null || !allowedRaw) return false;
  const target = String(chatId).trim();
  if (!target) return false;

  const allowed = allowedRaw
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
  return allowed.includes(target);
}

function formatItem(rec: AuctionRecord): string {
  const titleRaw = rec.title || rec.propertyType || "Commercial Property";
  const titleEsc = escapeHtml(titleRaw);
  const headline = rec.detailUrl
    ? `<a href="${escapeHtml(rec.detailUrl)}"><b>${titleEsc}</b></a>`
    : `<b>${titleEsc}</b>`;

  const bank = escapeHtml(rec.bankName || "Unknown");
  const price = escapeHtml(formatInrShort(rec.reservePrice));

  const seenLoc = new Set<string>();
  const locParts: string[] = [];
  for (const part of [rec.city, rec.district, rec.state]) {
    const clean = part?.trim();
    if (clean && !seenLoc.has(clean)) {
      seenLoc.add(clean);
      locParts.push(clean);
    }
  }
  const location = escapeHtml(locParts.join(", ") || "N/A");
  const auctionDate = escapeHtml(rec.auctionDate || "Check Listing");

  const lines = [
    `• ${headline}`,
    `  Bank: ${bank} | Reserve: <b>${price}</b>`,
    `  ${location} | Auction: ${auctionDate}`,
  ];

  const metaParts = [rec.possession, rec.area, rec.emd]
    .filter((v): v is string => Boolean(v && v.trim()))
    .map((v) => escapeHtml(v.trim()));
  if (metaParts.length > 0) {
    lines.push(`  ${metaParts.join(" · ")}`);
  }

  return lines.join("\n");
}

function groupAndSort(
  records: AuctionRecord[],
): Array<{ state: string; items: AuctionRecord[] }> {
  const byState = new Map<string, AuctionRecord[]>();
  for (const rec of records) {
    const state = rec.state || "Other";
    const list = byState.get(state) ?? [];
    list.push(rec);
    byState.set(state, list);
  }

  const orderedStates = [
    ...STATE_ORDER.filter((s) => byState.has(s)),
    ...[...byState.keys()]
      .filter((s) => !STATE_ORDER.includes(s))
      .sort((a, b) => a.localeCompare(b)),
  ];

  return orderedStates.map((state) => {
    const items = [...(byState.get(state) ?? [])].sort((a, b) => {
      const dateCmp = (a.auctionDate || "9999-99-99").localeCompare(
        b.auctionDate || "9999-99-99",
      );
      if (dateCmp !== 0) return dateCmp;
      const priceCmp = (b.reservePrice ?? 0) - (a.reservePrice ?? 0);
      if (priceCmp !== 0) return priceCmp;
      return a.id.localeCompare(b.id);
    });
    return { state, items };
  });
}

export function buildListingMessages(
  records: AuctionRecord[],
  options: { heading: string; dashboardUrl?: string; now?: Date },
): string[] {
  const stamp = escapeHtml(formatIstRunStamp(options.now));
  const header = `${options.heading}\n🕒 ${stamp}`;

  if (records.length === 0) {
    return [`${header}\n\nNo upcoming commercial auctions found.`];
  }

  const blocks: string[] = [
    `${header}\nTotal: <b>${records.length}</b> upcoming listing${records.length === 1 ? "" : "s"}`,
  ];

  for (const { state, items } of groupAndSort(records)) {
    blocks.push(`\n📍 <b>${escapeHtml(state)} (${items.length})</b>`);
    for (const rec of items) {
      blocks.push(formatItem(rec));
    }
  }

  const dashboardUrl = options.dashboardUrl?.trim();
  if (dashboardUrl) {
    blocks.push(
      `\n🔗 <a href="${escapeHtml(dashboardUrl)}">Open Auction Dashboard</a>`,
    );
  }

  const messages: string[] = [];
  let current = "";
  for (const block of blocks) {
    const candidate = current ? `${current}\n\n${block}` : block;
    if (candidate.length <= MAX_MESSAGE_CHARS) {
      current = candidate;
    } else {
      if (current) messages.push(current);
      if (block.length <= MAX_MESSAGE_CHARS) {
        current = block;
      } else {
        messages.push(`${block.slice(0, MAX_MESSAGE_CHARS - 3)}...`);
        current = "";
      }
    }
  }
  if (current) messages.push(current);

  return messages;
}

export function buildHelpMessage(): string {
  return [
    "🤖 <b>FindAuction Commercial Bot Commands</b>",
    "",
    "• /tg — All upcoming Telangana commercial auctions",
    "• /ap — All upcoming Andhra Pradesh commercial auctions",
    "• /all — All upcoming TG &amp; AP commercial auctions",
    "• /refresh — Run live FindAuction scrape now",
    "• /help — Show this command list",
  ].join("\n");
}
