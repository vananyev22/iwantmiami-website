import { requireListing } from "./catalog.mts";
import { parseDateRange } from "./dates.mts";
import { InputError } from "./errors.mts";
import type { GuestyClient } from "./guesty.mts";
import { errorResponse, json, readJson } from "./http.mts";
import { normalizeQuote, normalizeSchedule } from "./pricing.mts";

export async function handleQuote(
  req: Request,
  deps: { client: Pick<GuestyClient, "createQuote" | "payouts">; now?: () => Date },
): Promise<Response> {
  try {
    if (req.method !== "POST") return json({ ok: false, code: "method", message: "Use POST." }, 405);
    const body = await readJson(req);
    const listing = requireListing(body.listingId ?? body.listing ?? body.slug);
    const stay = parseDateRange(body.checkIn, body.checkOut, deps.now?.() ?? new Date());
    if (stay.nights < listing.minNights) {
      throw new InputError(`${listing.name} requires a minimum stay of ${listing.minNights} nights.`);
    }
    if (stay.nights > listing.maxNights) {
      throw new InputError(`${listing.name} accepts stays of up to ${listing.maxNights} nights.`);
    }
    const guests = requiredGuests(body.guests, listing.accommodates, listing.name);
    const coupon = parseCoupon(body.coupon);
    const upstream = await deps.client.createQuote({
      checkInDateLocalized: stay.checkIn,
      checkOutDateLocalized: stay.checkOut,
      listingId: listing.listingId,
      guestsCount: guests,
      ...(coupon ? { coupons: coupon } : {}),
    });
    const quote = normalizeQuote(upstream, {
      listingId: listing.listingId,
      listingSlug: listing.slug,
      listingName: listing.name,
      checkIn: stay.checkIn,
      checkOut: stay.checkOut,
      nights: stay.nights,
      guests,
      coupon,
    });

    let paymentSchedule = null;
    try {
      paymentSchedule = normalizeSchedule(
        await deps.client.payouts({
          listingId: listing.listingId,
          checkIn: stay.checkIn,
          checkOut: stay.checkOut,
          total: quote.total,
        }),
      );
    } catch (error) {
      console.error(error instanceof Error ? `payout schedule unavailable: ${error.message}` : "payout schedule unavailable");
    }

    return json({ ok: true, ...quote, paymentSchedule });
  } catch (error) {
    return errorResponse(error);
  }
}

function requiredGuests(value: unknown, max: number, name: string): number {
  const guests = Number(value);
  if (!Number.isInteger(guests) || guests < 1) throw new InputError("Enter the number of guests.");
  if (guests > max) throw new InputError(`${name} sleeps ${max} guests.`);
  return guests;
}

export function parseCoupon(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string") throw new InputError("Enter the coupon code without spaces.");
  const coupon = value.trim();
  if (!coupon) return null;
  if (!/^[A-Za-z0-9$%][A-Za-z0-9$%_-]{0,39}$/.test(coupon)) {
    throw new InputError("Enter the coupon code without spaces.");
  }
  return coupon;
}
