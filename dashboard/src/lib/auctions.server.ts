import fs from "fs";
import path from "path";

import type { AuctionRecord } from "./types";

import { filterVisibleAuctions } from "./auctions";

const REVALIDATE_SECONDS = 3600;

export async function loadAuctions(): Promise<AuctionRecord[]> {
  const remoteUrl = process.env.NEXT_PUBLIC_AUCTIONS_JSON_URL;

  if (remoteUrl) {
    try {
      const res = await fetch(remoteUrl, {
        next: { revalidate: REVALIDATE_SECONDS },
      });
      if (res.ok) {
        const data = (await res.json()) as unknown;
        if (Array.isArray(data)) {
          return filterVisibleAuctions(data as AuctionRecord[]);
        }
      } else {
        console.warn(
          `Remote auctions fetch returned ${res.status}; falling back to local data/auctions.json`,
        );
      }
    } catch (err) {
      console.warn(
        "Remote auctions fetch failed; falling back to local data/auctions.json:",
        err,
      );
    }
  }

  try {
    const filePath = path.join(process.cwd(), "..", "data", "auctions.json");
    const raw = fs.readFileSync(filePath, "utf-8");
    const data = JSON.parse(raw) as unknown;
    return filterVisibleAuctions(
      Array.isArray(data) ? (data as AuctionRecord[]) : [],
    );
  } catch (err) {
    console.error("Failed to read local auctions JSON:", err);
    return [];
  }
}
