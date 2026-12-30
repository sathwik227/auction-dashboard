export type AuctionSource = "baanknet" | "findauction";
export type PropertyCategory =
  | "Commercial"
  | "Industrial"
  | "Residential"
  | "Land"
  | "Machinery"
  | "Vehicle";

export interface AuctionRecord {
  id: string;
  source: AuctionSource;
  category?: PropertyCategory;
  auctionId: string;
  bankName: string;
  propertyType: string;
  city: string;
  district: string;
  state: string;
  reservePrice: number | null;
  auctionDate: string | null;
  detailUrl: string | null;
  listingPortal?: string | null;
  title?: string | null;
  area?: string | null;
  emd?: string | null;
  possession?: string | null;
  emdDeadline?: string | null;
  officerName?: string | null;
  officerPhone?: string | null;
  firstSeenAt?: string | null;
  scrapedAt: string;
}

export type SortOption =
  | "added-desc"
  | "date-asc"
  | "price-asc"
  | "price-desc"
  | "bank-asc";

export interface AuctionFilters {
  query: string;
  category: string;
  state: string;
  district: string;
  propertyType: string;
  minPrice: string;
  maxPrice: string;
  addedWithin: string;
  sortBy: SortOption;
}

export const emptyFilters: AuctionFilters = {
  query: "",
  category: "",
  state: "",
  district: "",
  propertyType: "",
  minPrice: "",
  maxPrice: "",
  addedWithin: "",
  sortBy: "date-asc",
};
