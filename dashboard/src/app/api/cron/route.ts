import { NextRequest, NextResponse } from "next/server";

import { triggerGitHubRefresh } from "@/lib/github";

export const dynamic = "force-dynamic";
export const maxDuration = 15;

function isAuthorized(request: NextRequest): boolean {
  const expected = process.env.CRON_SECRET?.trim();
  if (!expected) return false;

  const authHeader = request.headers.get("authorization");
  if (authHeader === `Bearer ${expected}`) return true;

  const headerSecret = request.headers.get("x-cron-secret");
  if (headerSecret === expected) return true;

  const querySecret = request.nextUrl.searchParams.get("secret");
  return querySecret === expected;
}

async function handleCron(request: NextRequest) {
  if (!process.env.CRON_SECRET?.trim()) {
    return NextResponse.json(
      { ok: false, error: "CRON_SECRET is not configured on Vercel" },
      { status: 500 },
    );
  }

  if (!isAuthorized(request)) {
    return NextResponse.json(
      { ok: false, error: "Unauthorized" },
      { status: 401 },
    );
  }

  const result = await triggerGitHubRefresh();
  return NextResponse.json(
    { ok: result.ok, message: result.message },
    { status: result.ok ? 200 : result.status || 500 },
  );
}

export async function GET(request: NextRequest) {
  return handleCron(request);
}

export async function POST(request: NextRequest) {
  return handleCron(request);
}
