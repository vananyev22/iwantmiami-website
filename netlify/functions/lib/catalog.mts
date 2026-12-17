import raw from "../../../data/catalog.json" with { type: "json" };
import site from "../../../data/site.json" with { type: "json" };
import { InputError } from "./errors.mts";

export type PublicReview = {
  listingSlug: string;
  listingName: string;
  reviewerFirstName: string;
  rating: number;
  date: string;
  text: string;
  hostResponse: string | null;
  categoryRatings: Record<string, number>;
  verified: boolean;
};

export type Listing = {
  slug: string;
  listingId: string;
  name: string;
  title: string;
  path: string;
  propertyType: string;
  roomType: string;
  bedrooms: number;
  bathrooms: number;
  accommodates: number;
  areaSquareFeet: number;
  minimumAge: number;
  checkInTime: string;
  checkOutTime: string;
  minNights: number;
  maxNights: number;
  poolLabel: string;
  cardBlurb: string;
  cardImage: string;
  cardImageAlt: string;
  ogImage: string;
  petsAllowed: boolean;
  neighborhood: string;
  houseRules: string;
  amenities: string[];
  pricing: {
    currency: string;
    basePrice: number;
    weekendBasePrice: number;
    weekendDays: string[];
    cleaningFee: number;
  };
  photos: { url: string; thumbnail: string; caption: string }[];
  reviews: PublicReview[];
  paymentProviderId: string;
};

export type Catalog = {
  verifiedOn: string;
  supportEmail: string;
  currency: string;
  minNights: number;
  maxNights: number;
  minimumAge: number;
  checkInTime: string;
  checkOutTime: string;
  maxGuests: number;
  fees: {
    name: string;
    type: string;
    amount: number;
    per: string;
    bookingEngine: boolean;
    note: string | null;
  }[];
  listings: Listing[];
};

export const catalog = raw as unknown as Catalog;
export const siteConfig = site;
export const listings = catalog.listings;

if (!Array.isArray(listings) || listings.length < 2) {
  throw new Error("Listing catalog is empty.");
}

export function findListing(value: unknown): Listing | null {
  if (typeof value !== "string") return null;
  const key = value.trim();
  if (!key) return null;
  const lower = key.toLowerCase();
  return listings.find((listing) => listing.slug === lower || listing.listingId === key) ?? null;
}

export function requireListing(value: unknown): Listing {
  const listing = findListing(value);
  if (!listing) throw new InputError("Choose The Verdant or The Monarch.");
  return listing;
}

export function reviewKey(review: Pick<PublicReview, "listingSlug" | "reviewerFirstName" | "date" | "text">): string {
  return [
    review.listingSlug,
    review.reviewerFirstName,
    review.date,
    review.text.replace(/\s+/g, " ").trim().slice(0, 48),
  ].join("|");
}
