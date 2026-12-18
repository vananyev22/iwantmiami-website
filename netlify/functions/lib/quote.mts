import { checkInMinNights, parseCalendar } from "./availability.mts";
import { requireListing, type Listing } from "./catalog.mts";
import { parseDateRange } from "./dates.mts";
import { GuestyError, InputError } from "./errors.mts";
import type { GuestyClient } from "./guesty.mts";
import { errorResponse, json, readJson } from "./http.mts";
import { normalizeQuote, normalizeSchedule } from "./pricing.mts";
import { bookedMessage, minimumStayMessage } from "./stay-rules.mts";

type QuoteClient = Pick<GuestyClient, "createQuote" | "payouts"> & {
  calendar?: GuestyClient["calendar"];
};

export async function handleQuote(
  req: Request,
  deps: { client: QuoteClient; now?: () => Date },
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
    let upstream: unknown;
    try {
      upstream = await deps.client.createQuote({
        checkInDateLocalized: stay.checkIn,
        checkOutDateLocalized: stay.checkOut,
        listingId: listing.listingId,
        guestsCount: guests,
        ...(coupon ? { coupons: coupon } : {}),
      });
    } catch (error) {
      throw await refineStayError(error, listing, stay, deps.client);
    }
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

async function refineStayError(
  error: unknown,
  listing: Listing,
  stay: { checkIn: string; checkOut: string; nights: number },
  client: QuoteClient,
): Promise<never> {
  if (!(error instanceof GuestyError)) throw error;
  if (error.code === "unavailable" && error.message.includes("already booked")) {
    throw new GuestyError(bookedMessage(listing.name), error.status, "unavailable");
  }
  if (error.code !== "minimum_stay" || !client.calendar) throw error;
  try {
    const days = parseCalendar(await client.calendar(listing.listingId, stay.checkIn, stay.checkOut));
    const required = checkInMinNights(days, stay.checkIn);
    if (required !== null && required > stay.nights) {
      throw new GuestyError(minimumStayMessage(required), error.status, "minimum_stay");
    }
  } catch (calendarError) {
    if (calendarError instanceof GuestyError && calendarError.code === "minimum_stay") throw calendarError;
    console.error(`calendar lookup failed for ${listing.slug}`);
  }
  throw error;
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
