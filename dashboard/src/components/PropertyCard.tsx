"use client";

import { useState } from "react";
import { detailLinkLabel, formatAddedDate, formatInr, formatInrShort, getRecordCategory } from "@/lib/auctions";
import type { AuctionRecord, PropertyCategory } from "@/lib/types";

const categoryStyles: Record<
  PropertyCategory,
  { label: string; badgeClass: string }
> = {
  Commercial: {
    label: "Commercial",
    badgeClass: "bg-sky-50 text-sky-700 border-sky-200/80",
  },
  Industrial: {
    label: "Industrial & Factory",
    badgeClass: "bg-orange-50 text-orange-700 border-orange-200/80",
  },
  Residential: {
    label: "Residential",
    badgeClass: "bg-violet-50 text-violet-700 border-violet-200/80",
  },
  Land: {
    label: "Land & Plot",
    badgeClass: "bg-emerald-50 text-emerald-700 border-emerald-200/80",
  },
  Machinery: {
    label: "Machinery",
    badgeClass: "bg-cyan-50 text-cyan-700 border-cyan-200/80",
  },
  Vehicle: {
    label: "Vehicle",
    badgeClass: "bg-rose-50 text-rose-700 border-rose-200/80",
  },
};

const sourceStyles: Record<
  AuctionRecord["source"],
  { label: string; badgeClass: string }
> = {
  baanknet: {
    label: "BAANKNET",
    badgeClass: "bg-gradient-to-r from-indigo-600 to-violet-600 text-white shadow-xs",
  },
  findauction: {
    label: "FindAuction",
    badgeClass: "bg-gradient-to-r from-sky-600 to-blue-700 text-white shadow-xs",
  },
};

const defaultBadge = {
  label: "Auction",
  badgeClass: "bg-slate-700 text-white",
};

type PropertyCardProps = {
  auction: AuctionRecord;
};

export function PropertyCard({ auction }: PropertyCardProps) {
  const [copied, setCopied] = useState(false);

  const badge = sourceStyles[auction.source] ?? defaultBadge;
  const category = getRecordCategory(auction);
  const categoryBadge = categoryStyles[category];
  const location = [auction.city, auction.district, auction.state]
    .filter(Boolean)
    .join(", ");
  const linkLabel = detailLinkLabel(auction.detailUrl, auction.listingPortal);

  const handleCopyId = (e: React.MouseEvent) => {
    e.preventDefault();
    if (!auction.auctionId) return;
    navigator.clipboard.writeText(auction.auctionId);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const shortPrice = formatInrShort(auction.reservePrice);
  const fullPrice = formatInr(auction.reservePrice);
  const addedLabel = formatAddedDate(auction.firstSeenAt || auction.scrapedAt);

  return (
    <article className="group flex h-full flex-col justify-between rounded-2xl border border-slate-200 bg-white p-5 shadow-xs transition hover:-translate-y-0.5 hover:border-indigo-200 hover:shadow-md">
      <div>
        {/* Top Header Row: Category & Property Type + Source Badge */}
        <div className="mb-3 flex items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className={`inline-flex items-center rounded-lg border px-2 py-0.5 text-xs font-semibold ${categoryBadge.badgeClass}`}
            >
              {categoryBadge.label}
            </span>
            <span className="inline-flex items-center rounded-lg bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700 border border-slate-200/60">
              {auction.propertyType || "Property"}
            </span>
          </div>
          <span
            className={`inline-flex shrink-0 items-center rounded-full px-3 py-1 text-xs font-bold tracking-wide ${badge.badgeClass}`}
          >
            {badge.label}
          </span>
        </div>

        {/* Title & Bank Name */}
        <h3 className="text-lg font-bold leading-snug text-slate-900 group-hover:text-indigo-600 transition">
          {auction.title || auction.bankName || "Commercial Property"}
        </h3>
        {auction.title && (
          <p className="mt-1 text-sm font-semibold text-slate-600">
            {auction.bankName || "Bank Property"}
          </p>
        )}

        {/* Optional Metadata Pills (Possession, Area, EMD) */}
        {(auction.possession || auction.area || auction.emd) && (
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {auction.possession && (
              <span className="inline-flex items-center rounded-md bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700 border border-emerald-200/70">
                {auction.possession}
              </span>
            )}
            {auction.area && (
              <span className="inline-flex items-center rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                {auction.area}
              </span>
            )}
            {auction.emd && (
              <span className="inline-flex items-center rounded-md bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800 border border-amber-200/70">
                {auction.emd}
              </span>
            )}
          </div>
        )}

        {/* Reserve Price Block */}
        <div className="my-3.5 rounded-xl bg-slate-50 p-3 border border-slate-100">
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            Reserve Price
          </p>
          <div className="mt-0.5 flex items-baseline gap-2">
            <span className="text-2xl font-extrabold text-slate-900">
              {shortPrice}
            </span>
            {auction.reservePrice != null && auction.reservePrice >= 100000 && (
              <span className="text-xs font-medium text-slate-500">
                ({fullPrice})
              </span>
            )}
          </div>
        </div>

        {/* Property Metadata List */}
        <div className="space-y-2 text-xs sm:text-sm text-slate-600">
          {/* Location */}
          <div className="flex items-start gap-2">
            <svg
              className="mt-0.5 h-4 w-4 shrink-0 text-slate-400"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z"
              />
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M15 11a3 3 0 11-6 0 3 3 0 016 0z"
              />
            </svg>
            <span className="font-medium text-slate-800">
              {location || "Location not specified"}
            </span>
          </div>

          {/* Auction ID with Copy Button */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 overflow-hidden">
              <svg
                className="h-4 w-4 shrink-0 text-slate-400"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M7 20l4-16m2 16l4-16M6 9h14M4 15h14"
                />
              </svg>
              <span className="truncate font-mono text-xs text-slate-700">
                ID: <strong className="font-semibold text-slate-900">{auction.auctionId || auction.id}</strong>
              </span>
            </div>
            {auction.auctionId && (
              <button
                type="button"
                onClick={handleCopyId}
                title="Copy Auction ID"
                className="shrink-0 rounded-md bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-600 transition hover:bg-slate-200 hover:text-slate-900"
              >
                {copied ? "Copied!" : "Copy"}
              </button>
            )}
          </div>

          {/* Auction Date */}
          <div className="flex items-center gap-2">
            <svg
              className="h-4 w-4 shrink-0 text-slate-400"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z"
              />
            </svg>
            <span>
              <span className="text-slate-500">Auction Date: </span>
              <strong className="font-semibold text-slate-900">
                {auction.auctionDate || "Check Listing"}
              </strong>
            </span>
          </div>

          {/* Added Date */}
          {addedLabel && (
            <div className="flex items-center gap-2">
              <svg
                className="h-4 w-4 shrink-0 text-slate-400"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M12 6v6l4 2m6-2a9 9 0 11-18 0 9 9 0 0118 0z"
                />
              </svg>
              <span>
                <span className="text-slate-500">Added: </span>
                <strong className="font-medium text-slate-700">{addedLabel}</strong>
              </span>
            </div>
          )}

          {/* EMD Deadline */}
          {auction.emdDeadline && (
            <div className="flex items-center gap-2">
              <svg
                className="h-4 w-4 shrink-0 text-amber-500"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"
                />
              </svg>
              <span>
                <span className="text-slate-500">EMD Deadline: </span>
                <strong className="font-semibold text-amber-800">
                  {auction.emdDeadline}
                </strong>
              </span>
            </div>
          )}

          {/* Inspection Officer */}
          {(auction.officerName || auction.officerPhone) && (
            <div className="flex items-center gap-2">
              <svg
                className="h-4 w-4 shrink-0 text-emerald-600"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M3 5a2 2 0 012-2h3.28a1 1 0 01.948.684l1.498 4.493a1 1 0 01-.502 1.21l-2.257 1.13a11.042 11.042 0 005.516 5.516l1.13-2.257a1 1 0 011.21-.502l4.493 1.498a1 1 0 01.684.949V19a2 2 0 01-2 2h-1C9.716 21 3 14.284 3 6V5z"
                />
              </svg>
              <span className="truncate">
                <span className="text-slate-500">Officer: </span>
                {auction.officerName && (
                  <strong className="font-semibold text-slate-900">
                    {auction.officerName}
                  </strong>
                )}
                {auction.officerName && auction.officerPhone && " · "}
                {auction.officerPhone && (
                  <a
                    href={`tel:${auction.officerPhone}`}
                    className="font-semibold text-indigo-600 hover:underline"
                  >
                    {auction.officerPhone}
                  </a>
                )}
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Footer Action Link */}
      <footer className="mt-5 border-t border-slate-100 pt-4">
        {auction.detailUrl ? (
          <a
            href={auction.detailUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-3 text-sm font-semibold text-white shadow-xs transition hover:bg-indigo-600 hover:shadow-md active:scale-98"
          >
            <span>{linkLabel}</span>
            <svg
              className="h-4 w-4"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14"
              />
            </svg>
          </a>
        ) : (
          <span className="block text-center text-xs font-medium text-slate-400 py-2">
            No direct listing link available
          </span>
        )}
      </footer>
    </article>
  );
}
