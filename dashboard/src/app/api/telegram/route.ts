import fs from "fs";
import path from "path";
import { NextRequest, NextResponse } from "next/server";

import { filterVisibleAuctions, getRecordCategory } from "@/lib/auctions";
import {
  buildDashboardCategoryUrl,
  buildHelpKeyboard,
  buildHelpMessage,
  buildListingMessages,
  escapeHtml,
  filterByQueryArg,
  isAllowedChat,
  parseCommand,
  type BotCommandName,
  type InlineKeyboardMarkup,
} from "@/lib/telegram";
import type { AuctionRecord } from "@/lib/types";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

const DEFAULT_AUCTIONS_URL =
  "https://raw.githubusercontent.com/sathwik227/auction-dashboard/main/data/auctions.json";
const DEFAULT_GITHUB_REPO = "sathwik227/auction-dashboard";
const DEFAULT_DASHBOARD_URL = "https://bank-auction-list.vercel.app";
const OTHER_CAT_MAX_ITEMS = 15;

interface TelegramUpdate {
  message?: {
    text?: string;
    chat?: { id?: number | string };
  };
  edited_message?: {
    text?: string;
    chat?: { id?: number | string };
  };
  callback_query?: {
    id: string;
    data?: string;
    message?: {
      chat?: { id?: number | string };
    };
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function sendTelegram(
  botToken: string,
  chatId: number | string,
  htmlText: string,
  replyMarkup?: InlineKeyboardMarkup,
): Promise<boolean> {
  try {
    const res = await fetch(
      `https://api.telegram.org/bot${botToken}/sendMessage`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: chatId,
          text: htmlText,
          parse_mode: "HTML",
          disable_web_page_preview: true,
          ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
        }),
      },
    );
    if (!res.ok) {
      const errText = await res.text();
      console.error(`Telegram sendMessage failed (${res.status}): ${errText}`);
      return false;
    }
    return true;
  } catch (err) {
    console.error("Telegram sendMessage error:", err);
    return false;
  }
}

async function answerCallbackQuery(
  botToken: string,
  callbackQueryId: string,
): Promise<void> {
  try {
    await fetch(
      `https://api.telegram.org/bot${botToken}/answerCallbackQuery`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ callback_query_id: callbackQueryId }),
      },
    );
  } catch (err) {
    console.error("Telegram answerCallbackQuery error:", err);
  }
}

async function sendChunked(
  botToken: string,
  chatId: number | string,
  messages: string[],
): Promise<void> {
  for (let i = 0; i < messages.length; i++) {
    if (i > 0) await sleep(350);
    await sendTelegram(botToken, chatId, messages[i]);
  }
}

async function loadFreshAuctions(): Promise<AuctionRecord[]> {
  const remoteUrl =
    process.env.AUCTIONS_JSON_URL ||
    process.env.NEXT_PUBLIC_AUCTIONS_JSON_URL ||
    DEFAULT_AUCTIONS_URL;

  try {
    const res = await fetch(remoteUrl, { cache: "no-store" });
    if (res.ok) {
      const data = (await res.json()) as unknown;
      if (Array.isArray(data)) {
        return filterVisibleAuctions(data as AuctionRecord[]);
      }
    }
  } catch (err) {
    console.warn("Remote auctions fetch failed, falling back to local file:", err);
  }

  try {
    const filePath = path.join(process.cwd(), "..", "data", "auctions.json");
    const raw = fs.readFileSync(filePath, "utf-8");
    const data = JSON.parse(raw) as unknown;
    return filterVisibleAuctions(
      Array.isArray(data) ? (data as AuctionRecord[]) : [],
    );
  } catch (err) {
    console.error("Local auctions fallback failed:", err);
    return [];
  }
}

async function triggerGitHubRefresh(): Promise<{ ok: boolean; message: string }> {
  const githubToken = process.env.GITHUB_TOKEN?.trim();
  if (!githubToken) {
    return {
      ok: false,
      message:
        "⚠️ Live /refresh is not enabled yet. Add GITHUB_TOKEN (fine-grained PAT with Actions: Read & Write) in Vercel Environment Variables.",
    };
  }

  const repo = process.env.GITHUB_REPO?.trim() || DEFAULT_GITHUB_REPO;
  try {
    const res = await fetch(
      `https://api.github.com/repos/${repo}/actions/workflows/scraper.yml/dispatches`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${githubToken}`,
          Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2022-11-28",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          ref: "main",
          inputs: { full_scrape: "false" },
        }),
      },
    );
    if (res.status === 204 || res.ok) {
      return {
        ok: true,
        message:
          "🔄 Live FindAuction scrape started! New listings (or a no-new-listings update) will be posted here in ~30–60 seconds.",
      };
    }
    const errText = await res.text();
    console.error(`GitHub dispatch failed (${res.status}): ${errText}`);
    return {
      ok: false,
      message: `⚠️ Could not trigger GitHub Actions (${res.status}). Check GITHUB_TOKEN permissions.`,
    };
  } catch (err) {
    console.error("GitHub dispatch error:", err);
    return {
      ok: false,
      message: "⚠️ Network error while triggering GitHub Actions.",
    };
  }
}

function parseCallbackData(
  data: string | undefined,
): { command: BotCommandName; arg: string } | null {
  if (!data || !data.startsWith("cmd:")) return null;
  const parts = data.split(":");
  const cmd = parts[1];
  const arg = parts.slice(2).join(":");
  if (
    cmd === "tg" ||
    cmd === "ap" ||
    cmd === "all" ||
    cmd === "residential" ||
    cmd === "land" ||
    cmd === "refresh" ||
    cmd === "help"
  ) {
    return { command: cmd, arg };
  }
  return null;
}

async function handleCommand(
  botToken: string,
  chatId: number | string,
  command: BotCommandName,
  arg: string,
  dashboardUrl: string,
): Promise<void> {
  if (command === "help") {
    await sendTelegram(
      botToken,
      chatId,
      buildHelpMessage(),
      buildHelpKeyboard(dashboardUrl),
    );
    return;
  }

  if (command === "refresh") {
    const result = await triggerGitHubRefresh();
    await sendTelegram(botToken, chatId, result.message);
    return;
  }

  const records = await loadFreshAuctions();

  if (command === "tg" || command === "ap" || command === "all") {
    const commercial = records.filter(
      (r) => getRecordCategory(r) === "Commercial",
    );
    if (command === "tg") {
      const tgRecords = commercial.filter((r) => r.state === "Telangana");
      const msgs = buildListingMessages(tgRecords, {
        heading: "🏢 <b>Telangana Commercial Bank Auctions</b>",
        dashboardLink: buildDashboardCategoryUrl(
          dashboardUrl,
          "Commercial",
          "Telangana",
        ),
      });
      await sendChunked(botToken, chatId, msgs);
      return;
    }
    if (command === "ap") {
      const apRecords = commercial.filter((r) => r.state === "Andhra Pradesh");
      const msgs = buildListingMessages(apRecords, {
        heading: "🏢 <b>Andhra Pradesh Commercial Bank Auctions</b>",
        dashboardLink: buildDashboardCategoryUrl(
          dashboardUrl,
          "Commercial",
          "Andhra Pradesh",
        ),
      });
      await sendChunked(botToken, chatId, msgs);
      return;
    }

    const filtered = filterByQueryArg(commercial, arg);
    const msgs = buildListingMessages(filtered.records, {
      heading: `🏢 <b>Commercial Bank Auctions (${escapeHtml(filtered.label)})</b>`,
      dashboardLink: buildDashboardCategoryUrl(
        dashboardUrl,
        "Commercial",
        filtered.stateParam,
      ),
    });
    await sendChunked(botToken, chatId, msgs);
    return;
  }

  if (command === "residential" || command === "land") {
    const category = command === "residential" ? "Residential" : "Land";
    const icon = command === "residential" ? "🏠" : "🌾";
    const titleLabel =
      command === "residential" ? "Residential" : "Land &amp; Plot";
    const pool = records.filter((r) => getRecordCategory(r) === category);
    const filtered = filterByQueryArg(pool, arg);
    const msgs = buildListingMessages(filtered.records, {
      heading: `${icon} <b>${titleLabel} Bank Auctions (${escapeHtml(filtered.label)})</b>`,
      dashboardLink: buildDashboardCategoryUrl(
        dashboardUrl,
        category,
        filtered.stateParam,
      ),
      maxItems: OTHER_CAT_MAX_ITEMS,
    });
    await sendChunked(botToken, chatId, msgs);
  }
}

export async function GET() {
  return NextResponse.json({
    ok: true,
    service: "findauction-telegram-webhook",
  });
}

export async function POST(request: NextRequest) {
  const expectedSecret = process.env.TELEGRAM_WEBHOOK_SECRET?.trim();
  if (expectedSecret) {
    const headerSecret = request.headers.get(
      "x-telegram-bot-api-secret-token",
    );
    if (headerSecret !== expectedSecret) {
      return NextResponse.json(
        { ok: false, error: "Unauthorized" },
        { status: 401 },
      );
    }
  }

  let body: TelegramUpdate;
  try {
    body = (await request.json()) as TelegramUpdate;
  } catch {
    return NextResponse.json({ ok: true });
  }

  const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const dashboardUrl =
    process.env.DASHBOARD_URL?.trim() || DEFAULT_DASHBOARD_URL;

  if (body.callback_query) {
    const cb = body.callback_query;
    const chatId = cb.message?.chat?.id;
    if (botToken) {
      await answerCallbackQuery(botToken, cb.id);
    }
    if (
      chatId !== undefined &&
      isAllowedChat(chatId, process.env.TELEGRAM_CHAT_ID) &&
      botToken
    ) {
      const parsed = parseCallbackData(cb.data);
      if (parsed) {
        await handleCommand(
          botToken,
          chatId,
          parsed.command,
          parsed.arg,
          dashboardUrl,
        );
      }
    }
    return NextResponse.json({ ok: true });
  }

  const message = body.message ?? body.edited_message;
  const chatId = message?.chat?.id;
  if (!message || chatId === undefined) {
    return NextResponse.json({ ok: true });
  }

  if (!isAllowedChat(chatId, process.env.TELEGRAM_CHAT_ID)) {
    return NextResponse.json({ ok: true });
  }

  const parsed = parseCommand(message.text);
  if (!parsed) {
    return NextResponse.json({ ok: true });
  }

  if (!botToken) {
    console.error("TELEGRAM_BOT_TOKEN is not configured");
    return NextResponse.json(
      { ok: false, error: "Bot token missing" },
      { status: 500 },
    );
  }

  await handleCommand(
    botToken,
    chatId,
    parsed.command,
    parsed.arg,
    dashboardUrl,
  );
  return NextResponse.json({ ok: true });
}
