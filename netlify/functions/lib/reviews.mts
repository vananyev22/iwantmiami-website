import { findListing, listings, reviewKey, type PublicReview } from "./catalog.mts";
import { ConfigError } from "./errors.mts";
import type { GuestyClient } from "./guesty.mts";
import { asRecord, asResults, errorResponse, json, stringField } from "./http.mts";

export async function handleReviews(
  req: Request,
  deps: { client: Pick<GuestyClient, "fetchReviews"> | null },
): Promise<Response> {
  try {
    if (req.method !== "GET") return json({ ok: false, code: "method", message: "Use GET." }, 405);
    const url = new URL(req.url);
    const filter = url.searchParams.get("listing") || url.searchParams.get("listingId");
    const listing = filter ? findListing(filter) : null;
    if (filter && !listing) {
      return json({ ok: false, code: "invalid", message: "Choose The Verdant or The Monarch." }, 400);
    }

    const merged = new Map<string, PublicReview>();
    for (const review of bundled(listing?.slug)) merged.set(reviewKey(review), review);

    let source: "catalog" | "live" = "catalog";
    if (deps.client) {
      try {
        const extra = normalizeLive(await deps.client.fetchReviews());
        for (const review of extra) {
          if (listing && review.listingSlug !== listing.slug) continue;
          const key = reviewKey(review);
          if (!merged.has(key)) {
            merged.set(key, review);
            source = "live";
          }
        }
      } catch (error) {
        if (!(error instanceof ConfigError)) {
          console.error(error instanceof Error ? `review lookup failed: ${error.message}` : "review lookup failed");
        }
      }
    }

    const reviews = [...merged.values()].sort((a, b) => b.date.localeCompare(a.date));
    return json({ ok: true, source, reviews });
  } catch (error) {
    return errorResponse(error);
  }
}

function bundled(slug?: string): PublicReview[] {
  return listings.flatMap((listing) => (slug && listing.slug !== slug ? [] : listing.reviews));
}

function normalizeLive(payload: unknown): PublicReview[] {
  const reviews: PublicReview[] = [];
  for (const row of asResults(payload)) {
    const listing = findListing(stringField(row._id) || stringField(row.id) || "");
    if (!listing) continue;
    const bucket = row.reviews;
    const list = Array.isArray(bucket)
      ? bucket
      : Array.isArray(asRecord(bucket)?.reviews)
        ? (asRecord(bucket)?.reviews as unknown[])
        : Array.isArray(asRecord(bucket)?.items)
          ? (asRecord(bucket)?.items as unknown[])
          : [];
    for (const item of list) {
      const review = normalizeOne(item, listing.slug, listing.name);
      if (review) reviews.push(review);
    }
  }
  return reviews;
}

function normalizeOne(value: unknown, listingSlug: string, listingName: string): PublicReview | null {
  const record = asRecord(value);
  if (!record) return null;
  const text = publicText(record.text || record.publicReview || record.review || record.content);
  const reviewerFirstName = firstName(record.reviewerFirstName || record.reviewerName || record.guestName || record.name);
  const rating = Number(record.rating ?? record.overall);
  const date = (stringField(record.date) || stringField(record.createdAt) || "").slice(0, 10);
  if (!text || !reviewerFirstName || !Number.isFinite(rating) || rating < 1 || rating > 5) return null;
  if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const categories = asRecord(record.categoryRatings);
  const categoryRatings: Record<string, number> = {};
  if (categories) {
    for (const [key, score] of Object.entries(categories)) {
      const numeric = Number(score);
      if (Number.isFinite(numeric)) categoryRatings[key] = numeric;
    }
  }
  return {
    listingSlug,
    listingName,
    reviewerFirstName,
    rating,
    date: date || "",
    text,
    hostResponse: publicText(record.hostResponse),
    categoryRatings,
    verified: true,
  };
}

function publicText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.replace(/\s+/g, " ").trim();
  if (!text || text.length > 2000) return null;
  if (/requin|password|door code/i.test(text)) return null;
  if (/@/.test(text) && !text.includes("support@iwantmiami.com")) return null;
  if (/\b\d{3}[-.\s]\d{3}[-.\s]\d{4}\b/.test(text)) return null;
  return text;
}

function firstName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const token = value.trim().split(/\s+/)[0]?.replace(/[^\p{L}'-]/gu, "");
  if (!token || token.length > 40) return null;
  return token;
}
