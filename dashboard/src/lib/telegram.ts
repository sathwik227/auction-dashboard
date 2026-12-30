import { formatInrShort } from "./auctions";
import type { AuctionRecord, PropertyCategory } from "./types";

export type BotCommandName =
  | "all"
  | "tg"
  | "ap"
  | "industrial"
  | "residential"
  | "land"
  | "machinery"
  | "vehicle"
  | "refresh"
  | "help";

export interface ParsedCommand {
  command: BotCommandName;
  arg: string;
}

export type InlineKeyboardButton =
  | { text: string; callback_data: string }
  | { text: string; url: string };

export interface InlineKeyboardMarkup {
  inline_keyboard: InlineKeyboardButton[][];
}

const MAX_MESSAGE_CHARS = 3800;
const STATE_ORDER = ["Telangana", "Andhra Pradesh"];
const DEFAULT_DASHBOARD_URL = "https://bank-auction-list.vercel.app";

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

export function parseCommand(text: string | undefined): ParsedCommand | null {
  if (!text) return null;
  const trimmed = text.trim();
  const match = trimmed.match(
    /^\/([a-zA-Z0-9_]+)(?:@[a-zA-Z0-9_]+)?(?:\s+([\s\S]+))?$/,
  );
  if (!match) return null;

  const cmd = match[1].toLowerCase();
  const arg = (match[2] ?? "").trim();

  if (cmd === "start" || cmd === "help" || cmd === "menu") {
    return { command: "help", arg };
  }
  if (cmd === "commercial") {
    return { command: "all", arg };
  }
  if (cmd === "industrial" || cmd === "factory") {
    return { command: "industrial", arg };
  }
  if (cmd === "machinery" || cmd === "plant") {
    return { command: "machinery", arg };
  }
  if (cmd === "vehicle" || cmd === "vehicles" || cmd === "car" || cmd === "cars") {
    return { command: "vehicle", arg };
  }
  if (
    cmd === "tg" ||
    cmd === "ap" ||
    cmd === "all" ||
    cmd === "residential" ||
    cmd === "land" ||
    cmd === "refresh"
  ) {
    return { command: cmd, arg };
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

export function filterByQueryArg(
  records: AuctionRecord[],
  arg: string,
): { records: AuctionRecord[]; label: string; stateParam?: string } {
  const clean = arg.trim();
  if (!clean) {
    return { records, label: "TG & AP" };
  }

  const low = clean.toLowerCase();
  if (low === "tg" || low === "ts" || low === "telangana") {
    return {
      records: records.filter((r) => r.state === "Telangana"),
      label: "Telangana",
      stateParam: "Telangana",
    };
  }
  if (low === "ap" || low === "andhra" || low === "andhra pradesh") {
    return {
      records: records.filter((r) => r.state === "Andhra Pradesh"),
      label: "Andhra Pradesh",
      stateParam: "Andhra Pradesh",
    };
  }

  const filtered = records.filter((r) =>
    [r.city, r.district, r.state, r.title ?? "", r.bankName]
      .join(" ")
      .toLowerCase()
      .includes(low),
  );
  return { records: filtered, label: clean };
}

export function buildDashboardCategoryUrl(
  dashboardUrl: string | undefined,
  category?: PropertyCategory,
  state?: string,
): string {
  const base = (dashboardUrl?.trim() || DEFAULT_DASHBOARD_URL).replace(
    /\/+$/,
    "",
  );
  const params = new URLSearchParams();
  if (category) params.set("category", category);
  if (state) params.set("state", state);
  const qs = params.toString();
  return qs ? `${base}/?${qs}` : base;
}

function formatItem(rec: AuctionRecord): string {
  const titleRaw = rec.title || rec.propertyType || "Property";
  const titleEsc = escapeHtml(titleRaw);
  const headline = rec.detailUrl
    ? `<a href="${escapeHtml(rec.detailUrl)}"><b>${titleEsc}</b></a>`
    : `<b>${titleEsc}</b>`;

  const bank = escapeHtml(rec.bankName || "Unknown");
  const sourceLabel = rec.source === "baanknet" ? "BAANKNET" : "FindAuction";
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

  let dateLine = `  📍 ${location} | 📅 Auction: ${auctionDate}`;
  if (rec.emdDeadline) {
    dateLine += ` | ⏳ EMD by: ${escapeHtml(rec.emdDeadline)}`;
  }

  const lines = [
    `• ${headline}`,
    `  🏦 ${bank} <i>(${sourceLabel})</i> | 💰 Reserve: <b>${price}</b>`,
    dateLine,
  ];

  const metaParts = [rec.possession, rec.area, rec.emd]
    .filter((v): v is string => Boolean(v && v.trim()))
    .map((v) => escapeHtml(v.trim()));
  if (metaParts.length > 0) {
    lines.push(`  🏷️ ${metaParts.join(" · ")}`);
  }

  const officerName = rec.officerName?.trim() || "";
  const officerPhone = rec.officerPhone?.trim() || "";
  if (officerName && officerPhone) {
    lines.push(
      `  📞 Officer: <b>${escapeHtml(officerName)}</b> — ${escapeHtml(officerPhone)}`,
    );
  } else if (officerPhone) {
    lines.push(`  📞 Officer: ${escapeHtml(officerPhone)}`);
  } else if (officerName) {
    lines.push(`  📞 Officer: ${escapeHtml(officerName)}`);
  }

  return lines.join("\n");
}

function sortRecords(records: AuctionRecord[]): AuctionRecord[] {
  return [...records].sort((a, b) => {
    const dateCmp = (a.auctionDate || "9999-99-99").localeCompare(
      b.auctionDate || "9999-99-99",
    );
    if (dateCmp !== 0) return dateCmp;
    const priceCmp = (b.reservePrice ?? 0) - (a.reservePrice ?? 0);
    if (priceCmp !== 0) return priceCmp;
    return a.id.localeCompare(b.id);
  });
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

  return orderedStates.map((state) => ({
    state,
    items: sortRecords(byState.get(state) ?? []),
  }));
}

export function buildListingMessages(
  records: AuctionRecord[],
  options: {
    heading: string;
    dashboardUrl?: string;
    dashboardLink?: string;
    maxItems?: number;
    now?: Date;
  },
): string[] {
  const stamp = escapeHtml(formatIstRunStamp(options.now));
  const header = `${options.heading}\n🕒 ${stamp}`;

  if (records.length === 0) {
    return [`${header}\n\nNo upcoming auctions found.`];
  }

  const total = records.length;
  const sorted = sortRecords(records);
  const capped =
    options.maxItems && options.maxItems > 0
      ? sorted.slice(0, options.maxItems)
      : sorted;
  const truncated = capped.length < total;

  const blocks: string[] = [
    `${header}\nTotal: <b>${total}</b> upcoming listing${total === 1 ? "" : "s"}` +
      (truncated ? ` (showing top ${capped.length})` : ""),
  ];

  for (const { state, items } of groupAndSort(capped)) {
    blocks.push(`\n📍 <b>${escapeHtml(state)} (${items.length})</b>`);
    for (const rec of items) {
      blocks.push(formatItem(rec));
    }
  }

  const link = options.dashboardLink?.trim() || options.dashboardUrl?.trim();
  const footerParts: string[] = [];
  if (truncated) {
    footerParts.push(
      `<i>Showing ${capped.length} of ${total} upcoming listings.</i>`,
    );
  }
  if (link) {
    const label = truncated
      ? `View all ${total} on Dashboard`
      : "Open Auction Dashboard";
    footerParts.push(`🔗 <a href="${escapeHtml(link)}">${label}</a>`);
  }
  if (footerParts.length > 0) {
    blocks.push(`\n${footerParts.join("\n")}`);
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
    "🤖 <b>FindAuction &amp; BAANKNET Bot Commands</b>",
    "",
    "<b>Commercial &amp; Industrial:</b>",
    "• /tg — Upcoming Telangana commercial auctions",
    "• /ap — Upcoming Andhra Pradesh commercial auctions",
    "• /industrial — e.g. <code>/industrial tg</code> or <code>/industrial ap</code>",
    "• /all — All upcoming TG &amp; AP commercial auctions",
    "",
    "<b>Other Categories (latest 15 + dashboard link):</b>",
    "• /residential — e.g. <code>/residential tg</code> or <code>/residential hyderabad</code>",
    "• /land — e.g. <code>/land ap</code> or <code>/land vijayawada</code>",
    "• /machinery — Plant &amp; machinery auctions",
    "• /vehicle — Vehicle &amp; car auctions",
    "",
    "• /refresh — Run live FindAuction scrape now",
    "• /help — Show this menu",
    "",
    "Tap any button below 👇",
  ].join("\n");
}

export function buildHelpKeyboard(dashboardUrl?: string): InlineKeyboardMarkup {
  const dash = dashboardUrl?.trim() || DEFAULT_DASHBOARD_URL;
  return {
    inline_keyboard: [
      [
        { text: "🏢 Commercial TG", callback_data: "cmd:tg" },
        { text: "🏢 Commercial AP", callback_data: "cmd:ap" },
      ],
      [
        { text: "🏭 Industrial TG", callback_data: "cmd:industrial:tg" },
        { text: "🏭 Industrial AP", callback_data: "cmd:industrial:ap" },
      ],
      [
        { text: "🏠 Residential TG", callback_data: "cmd:residential:tg" },
        { text: "🏠 Residential AP", callback_data: "cmd:residential:ap" },
      ],
      [
        { text: "🌾 Land TG", callback_data: "cmd:land:tg" },
        { text: "🌾 Land AP", callback_data: "cmd:land:ap" },
      ],
      [
        { text: "⚙️ Machinery", callback_data: "cmd:machinery" },
        { text: "🚗 Vehicles", callback_data: "cmd:vehicle" },
      ],
      [
        { text: "🔄 Refresh Now", callback_data: "cmd:refresh" },
        { text: "🌐 Open Dashboard", url: dash },
      ],
    ],
  };
}
