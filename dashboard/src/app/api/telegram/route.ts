import fs from "fs";
import path from "path";
import { NextRequest, NextResponse } from "next/server";

import { filterVisibleAuctions } from "@/lib/auctions";
import {
  buildHelpMessage,
  buildListingMessages,
  isAllowedChat,
  parseCommand,
} from "@/lib/telegram";
import type { AuctionRecord } from "@/lib/types";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

const DEFAULT_AUCTIONS_URL =
  "https://raw.githubusercontent.com/sathwik227/auction-dashboard/main/data/auctions.json";
const DEFAULT_GITHUB_REPO = "sathwik227/auction-dashboard";
const DEFAULT_DASHBOARD_URL = "https://bank-auction-list.vercel.app";

interface TelegramUpdate {
  message?: {
    text?: string;
    chat?: { id?: number | string };
  };
  edited_message?: {
    text?: string;
    chat?: { id?: number | string };
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function sendTelegram(
  botToken: string,
  chatId: number | string,
  htmlText: string,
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

  const message = body.message ?? body.edited_message;
  const chatId = message?.chat?.id;
  if (!message || chatId === undefined) {
    return NextResponse.json({ ok: true });
  }

  if (!isAllowedChat(chatId, process.env.TELEGRAM_CHAT_ID)) {
    return NextResponse.json({ ok: true });
  }

  const command = parseCommand(message.text);
  if (!command) {
    return NextResponse.json({ ok: true });
  }

  const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim();
  if (!botToken) {
    console.error("TELEGRAM_BOT_TOKEN is not configured");
    return NextResponse.json(
      { ok: false, error: "Bot token missing" },
      { status: 500 },
    );
  }

  const dashboardUrl =
    process.env.DASHBOARD_URL?.trim() || DEFAULT_DASHBOARD_URL;

  if (command === "help") {
    await sendTelegram(botToken, chatId, buildHelpMessage());
    return NextResponse.json({ ok: true });
  }

  if (command === "refresh") {
    const result = await triggerGitHubRefresh();
    await sendTelegram(botToken, chatId, result.message);
    return NextResponse.json({ ok: true });
  }

  const records = await loadFreshAuctions();
  if (command === "tg") {
    const tgRecords = records.filter((r) => r.state === "Telangana");
    const msgs = buildListingMessages(tgRecords, {
      heading: "🏢 <b>Telangana Commercial Bank Auctions</b>",
      dashboardUrl,
    });
    await sendChunked(botToken, chatId, msgs);
  } else if (command === "ap") {
    const apRecords = records.filter((r) => r.state === "Andhra Pradesh");
    const msgs = buildListingMessages(apRecords, {
      heading: "🏢 <b>Andhra Pradesh Commercial Bank Auctions</b>",
      dashboardUrl,
    });
    await sendChunked(botToken, chatId, msgs);
  } else if (command === "all") {
    const msgs = buildListingMessages(records, {
      heading:
        "🏢 <b>All Upcoming Commercial Bank Auctions (TG &amp; AP)</b>",
      dashboardUrl,
    });
    await sendChunked(botToken, chatId, msgs);
  }

  return NextResponse.json({ ok: true });
}
