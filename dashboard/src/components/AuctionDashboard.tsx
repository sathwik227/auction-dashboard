"use client";

import { useEffect, useMemo, useState } from "react";

import { filterAuctions, getRecordCategory, uniqueSorted } from "@/lib/auctions";
import type {
  AuctionFilters,
  AuctionRecord,
  PropertyCategory,
  SortOption,
} from "@/lib/types";
import { emptyFilters } from "@/lib/types";

import { FilterBar } from "./FilterBar";
import { PropertyCard } from "./PropertyCard";

type AuctionDashboardProps = {
  initialRecords: AuctionRecord[];
};

function parseCategoryParam(raw: string | null): PropertyCategory | "" {
  if (!raw) return "";
  const low = raw.trim().toLowerCase();
  if (low === "commercial") return "Commercial";
  if (low === "industrial" || low === "factory") return "Industrial";
  if (low === "residential") return "Residential";
  if (low === "land") return "Land";
  if (low === "machinery" || low === "plant") return "Machinery";
  if (low === "vehicle" || low === "vehicles" || low === "car" || low === "cars") {
    return "Vehicle";
  }
  return "";
}

function parseStateParam(raw: string | null): string {
  if (!raw) return "";
  const low = raw.trim().toLowerCase();
  if (low === "tg" || low === "ts" || low === "telangana") return "Telangana";
  if (low === "ap" || low === "andhra" || low === "andhra pradesh") {
    return "Andhra Pradesh";
  }
  return "";
}

function parseAddedParam(raw: string | null): string {
  if (!raw) return "";
  const clean = raw.trim();
  return ["1", "3", "7", "14"].includes(clean) ? clean : "";
}

function parseSortParam(raw: string | null): SortOption | null {
  if (!raw) return null;
  const clean = raw.trim();
  if (
    clean === "added-desc" ||
    clean === "date-asc" ||
    clean === "price-asc" ||
    clean === "price-desc" ||
    clean === "bank-asc"
  ) {
    return clean;
  }
  return null;
}

export function AuctionDashboard({ initialRecords }: AuctionDashboardProps) {
  const [filters, setFilters] = useState<AuctionFilters>(emptyFilters);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const cat = parseCategoryParam(params.get("category"));
    const st = parseStateParam(params.get("state"));
    const added = parseAddedParam(params.get("added"));
    const sort = parseSortParam(params.get("sort"));
    if (!cat && !st && !added && !sort) return;
    queueMicrotask(() => {
      setFilters((prev) => ({
        ...prev,
        category: cat || prev.category,
        state: st || prev.state,
        addedWithin: added || prev.addedWithin,
        sortBy: sort || prev.sortBy,
      }));
    });
  }, []);

  const states = useMemo(
    () => uniqueSorted(initialRecords.map((r) => r.state)),
    [initialRecords],
  );

  const propertyTypes = useMemo(() => {
    const pool = filters.category
      ? initialRecords.filter((r) => getRecordCategory(r) === filters.category)
      : initialRecords;
    return uniqueSorted(pool.map((r) => r.propertyType));
  }, [initialRecords, filters.category]);

  const districts = useMemo(() => {
    const pool = filters.state
      ? initialRecords.filter((r) => r.state === filters.state)
      : initialRecords;
    return uniqueSorted(pool.map((r) => r.district));
  }, [initialRecords, filters.state]);

  const filtered = useMemo(() => {
    const minPrice = filters.minPrice ? Number(filters.minPrice) : null;
    const maxPrice = filters.maxPrice ? Number(filters.maxPrice) : null;
    const addedDays = filters.addedWithin ? Number(filters.addedWithin) : null;
    return filterAuctions(initialRecords, {
      query: filters.query,
      category: filters.category,
      state: filters.state,
      district: filters.district,
      propertyType: filters.propertyType,
      minPrice: Number.isFinite(minPrice) ? minPrice : null,
      maxPrice: Number.isFinite(maxPrice) ? maxPrice : null,
      addedWithinDays: Number.isFinite(addedDays) ? addedDays : null,
      sortBy: filters.sortBy,
    });
  }, [initialRecords, filters]);

  const stats = useMemo(() => {
    const counts: Record<PropertyCategory, number> = {
      Commercial: 0,
      Industrial: 0,
      Residential: 0,
      Land: 0,
      Machinery: 0,
      Vehicle: 0,
    };
    let telanganaCount = 0;
    let andhraCount = 0;
    for (const r of initialRecords) {
      counts[getRecordCategory(r)] += 1;
      if (r.state === "Telangana") telanganaCount += 1;
      else if (r.state === "Andhra Pradesh") andhraCount += 1;
    }

    return {
      total: initialRecords.length,
      counts,
      commIndCount: counts.Commercial + counts.Industrial,
      telanganaCount,
      andhraCount,
    };
  }, [initialRecords]);

  const categoryTabs: Array<{ value: string; label: string; count: number }> = [
    { value: "", label: "All Properties", count: stats.total },
    { value: "Commercial", label: "Commercial", count: stats.counts.Commercial },
    {
      value: "Industrial",
      label: "Industrial & Factory",
      count: stats.counts.Industrial,
    },
    { value: "Residential", label: "Residential", count: stats.counts.Residential },
    { value: "Land", label: "Land & Plot", count: stats.counts.Land },
    { value: "Machinery", label: "Machinery", count: stats.counts.Machinery },
    { value: "Vehicle", label: "Vehicles", count: stats.counts.Vehicle },
  ];

  const handleClearFilters = () => {
    setFilters(emptyFilters);
  };

  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-6 px-4 py-6 sm:px-6 lg:px-8">
      {/* App Header & Branding */}
      <header className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between border-b border-slate-200/80 pb-6">
        <div>
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-3 py-1 text-xs font-bold text-emerald-800">
              <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
              Live Auctions
            </span>
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              AP &amp; Telangana
            </span>
          </div>
          <h1 className="mt-2 text-2xl font-black tracking-tight text-slate-900 sm:text-4xl">
            Bank Property Auctions
          </h1>
          <p className="mt-1 text-sm text-slate-600 sm:text-base">
            Upcoming Commercial, Industrial &amp; Factory, Residential, Land, Machinery &amp; Vehicle auctions from BAANKNET &amp; FindAuction.
          </p>
        </div>

        {/* Quick Stat Pill Cards */}
        <div className="grid grid-cols-2 gap-2 sm:flex sm:items-center">
          <div className="rounded-xl border border-slate-200 bg-white p-3 text-center shadow-2xs">
            <p className="text-xs font-medium text-slate-500">Total Listings</p>
            <p className="text-lg font-bold text-slate-900">{stats.total}</p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-3 text-center shadow-2xs">
            <p className="text-xs font-medium text-slate-500">Comm. &amp; Ind.</p>
            <p className="text-lg font-bold text-sky-600">{stats.commIndCount}</p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-3 text-center shadow-2xs">
            <p className="text-xs font-medium text-slate-500">Telangana</p>
            <p className="text-lg font-bold text-indigo-600">{stats.telanganaCount}</p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-3 text-center shadow-2xs">
            <p className="text-xs font-medium text-slate-500">Andhra Pradesh</p>
            <p className="text-lg font-bold text-slate-800">{stats.andhraCount}</p>
          </div>
        </div>
      </header>

      {/* Category Tabs */}
      <nav aria-label="Property Categories" className="flex flex-wrap gap-2">
        {categoryTabs.map((tab) => {
          const active = filters.category === tab.value;
          return (
            <button
              key={tab.label}
              type="button"
              onClick={() =>
                setFilters((prev) => ({
                  ...prev,
                  category: tab.value,
                  propertyType: "",
                }))
              }
              className={`inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-sm font-semibold transition ${
                active
                  ? "bg-slate-900 text-white shadow-xs"
                  : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-100"
              }`}
            >
              <span>{tab.label}</span>
              <span
                className={`rounded-full px-2 py-0.5 text-xs font-bold ${
                  active
                    ? "bg-white/20 text-white"
                    : "bg-slate-100 text-slate-600"
                }`}
              >
                {tab.count}
              </span>
            </button>
          );
        })}
      </nav>

      {/* Filter Toolbar */}
      <FilterBar
        filters={filters}
        states={states}
        districts={districts}
        propertyTypes={propertyTypes}
        onChange={setFilters}
        resultCount={filtered.length}
        totalCount={initialRecords.length}
      />

      {/* Auction Property Cards Grid / Empty State */}
      {filtered.length === 0 ? (
        <div className="my-6 rounded-2xl border-2 border-dashed border-slate-300 bg-white p-8 sm:p-12 text-center">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-indigo-50 text-indigo-600">
            <svg className="h-7 w-7" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
            </svg>
          </div>
          <h3 className="mt-4 text-lg font-bold text-slate-900">
            No auction properties found
          </h3>
          <p className="mt-1 text-sm text-slate-500">
            No properties match your current filter selection. Try adjusting your search query, category, state, or reserve price range.
          </p>
          <div className="mt-5">
            <button
              type="button"
              onClick={handleClearFilters}
              className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-indigo-700 active:scale-95"
            >
              Clear All Filters
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-3">
          {filtered.map((auction) => (
            <PropertyCard key={auction.id} auction={auction} />
          ))}
        </div>
      )}
    </div>
  );
}
