import { listings, type Listing } from "./catalog.mts";
import { parseDateRange, round2 } from "./dates.mts";
import { InputError } from "./errors.mts";
import { asRecord, asResults, errorResponse, json, stringField } from "./http.mts";
import type { GuestyClient } from "./guesty.mts";
import {
  bookedMessage,
  CLOSED_TO_ARRIVAL_MESSAGE,
  CLOSED_TO_DEPARTURE_MESSAGE,
  MAXIMUM_STAY_MESSAGE,
  minimumStayMessage,
} from "./stay-rules.mts";

type Reason = { code: string; message: string };

const OPEN_NIGHT = new Set(["available", "open", "vacant", "free"]);
const BOOKED_NIGHT = new Set(["unavailable", "booked", "reserved", "blocked", "occupied", "closed"]);

type CalendarDay = {
  date: string;
  status: string;
  minNights?: number;
  maxNights?: number;
  allotment?: number;
  cta: boolean;
  ctd: boolean;
};

export async function handleAvailability(
  req: Request,
  deps: { client: Pick<GuestyClient, "searchListings" | "calendar">; now?: () => Date },
): Promise<Response> {
  try {
    if (req.method !== "GET") return json({ ok: false, code: "method", message: "Use GET." }, 405);
    const url = new URL(req.url);
    const now = deps.now?.() ?? new Date();
    const stay = parseDateRange(
      url.searchParams.get("checkIn") || url.searchParams.get("checkin"),
      url.searchParams.get("checkOut") || url.searchParams.get("checkout"),
      now,
    );
    const guests = parseGuests(url.searchParams.get("guests") || url.searchParams.get("minOccupancy"));
    const decisions = listings.map((listing) => ({
      listing,
      blocked: localBlock(listing, stay.nights, guests),
    }));
    const live = decisions.some((row) => !row.blocked)
      ? indexListings(
          await deps.client.searchListings({
            checkIn: stay.checkIn,
            checkOut: stay.checkOut,
            ...(guests ? { guests } : {}),
          }),
        )
      : new Map<string, Record<string, unknown>>();

    const cards = [];
    for (const row of decisions) {
      if (row.blocked) {
        cards.push(card(row.listing, false, row.blocked, null, stay, guests));
        continue;
      }
      const match = live.get(row.listing.listingId);
      if (match) {
        cards.push(card(row.listing, true, null, match, stay, guests));
        continue;
      }
      cards.push(card(row.listing, false, await explain(row.listing, stay, deps.client), null, stay, guests));
    }

    return json({
      ok: true,
      checkIn: stay.checkIn,
      checkOut: stay.checkOut,
      nights: stay.nights,
      guests,
      listings: cards,
    });
  } catch (error) {
    return errorResponse(error);
  }
}

function parseGuests(value: string | null): number | null {
  if (!value) return null;
  const guests = Number(value);
  if (!Number.isInteger(guests) || guests < 1) throw new InputError("Enter a whole number of guests.");
  return guests;
}

function localBlock(listing: Listing, nights: number, guests: number | null): Reason | null {
  if (guests && guests > listing.accommodates) {
    return { code: "occupancy", message: `${listing.name} sleeps ${listing.accommodates} guests.` };
  }
  if (nights < listing.minNights) {
    return { code: "minimum_stay", message: `${listing.name} requires a minimum stay of ${listing.minNights} nights.` };
  }
  if (nights > listing.maxNights) {
    return { code: "maximum_stay", message: `${listing.name} accepts stays of up to ${listing.maxNights} nights.` };
  }
  return null;
}

function indexListings(payload: unknown): Map<string, Record<string, unknown>> {
  const map = new Map<string, Record<string, unknown>>();
  for (const row of asResults(payload)) {
    const id = stringField(row._id) || stringField(row.id);
    if (id) map.set(id, row);
  }
  return map;
}

async function explain(
  listing: Listing,
  stay: { checkIn: string; checkOut: string; nights: number },
  client: Pick<GuestyClient, "calendar">,
): Promise<Reason> {
  try {
    const payload = await client.calendar(listing.listingId, stay.checkIn, stay.checkOut);
    return explainCalendar(parseCalendar(payload), stay.checkIn, stay.checkOut, stay.nights, listing.name);
  } catch (error) {
    console.error(`calendar lookup failed for ${listing.slug}`);
    if (error instanceof InputError) throw error;
    return { code: "unavailable", message: `${listing.name} is not available for those dates.` };
  }
}

export function explainCalendar(
  days: CalendarDay[],
  checkIn: string,
  checkOut: string,
  nights: number,
  name: string,
): Reason {
  if (!days.length) return { code: "unavailable", message: `${name} is not available for those dates.` };
  const stay = days.filter((day) => day.date >= checkIn && day.date < checkOut);
  const arrival = days.find((day) => day.date === checkIn);
  const departure = days.find((day) => day.date === checkOut);
  if (stay.some((day) => BOOKED_NIGHT.has(day.status))) {
    return { code: "unavailable", message: bookedMessage(name) };
  }
  const required = checkInMinNights(days, checkIn);
  if (required !== null && required > nights) {
    return { code: "minimum_stay", message: minimumStayMessage(required) };
  }
  if (stay.some((day) => typeof day.allotment === "number" && day.allotment < 1 && !OPEN_NIGHT.has(day.status))) {
    return { code: "unavailable", message: bookedMessage(name) };
  }
  if (arrival && typeof arrival.maxNights === "number" && arrival.maxNights >= 1 && arrival.maxNights < nights) {
    return { code: "maximum_stay", message: MAXIMUM_STAY_MESSAGE };
  }
  if (arrival?.cta) return { code: "closed_to_arrival", message: CLOSED_TO_ARRIVAL_MESSAGE };
  if (departure?.ctd) return { code: "closed_to_departure", message: CLOSED_TO_DEPARTURE_MESSAGE };
  if (stay.some((day) => typeof day.allotment === "number" && day.allotment < 1)) {
    return { code: "unavailable", message: bookedMessage(name) };
  }
  return { code: "unavailable", message: `${name} is not available for those dates.` };
}

export function checkInMinNights(days: CalendarDay[], checkIn: string): number | null {
  const arrival = days.find((day) => day.date === checkIn);
  if (!arrival || typeof arrival.minNights !== "number" || arrival.minNights < 1) return null;
  return arrival.minNights;
}

export function parseCalendar(payload: unknown): CalendarDay[] {
  const days: CalendarDay[] = [];
  for (const row of unwrapDays(payload)) {
    const record = asRecord(row);
    if (!record) continue;
    const date = (stringField(record.date) || stringField(record.day) || "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    const minNights = finite(record.minNights ?? record.minNight ?? record.minimumStay ?? record.minStay);
    const maxNights = finite(record.maxNights ?? record.maxNight ?? record.maximumStay ?? record.maxStay);
    const allotment = finite(record.allotment ?? record.units);
    days.push({
      date,
      status: String(record.status || record.availability || "").trim().toLowerCase(),
      ...(minNights === null ? {} : { minNights }),
      ...(maxNights === null ? {} : { maxNights }),
      ...(allotment === null ? {} : { allotment }),
      cta: Boolean(record.cta || record.closedToArrival || record.closed_to_arrival),
      ctd: Boolean(record.ctd || record.closedToDeparture || record.closed_to_departure),
    });
  }
  return days;
}

function unwrapDays(payload: unknown): unknown[] {
  if (Array.isArray(payload)) return payload;
  const record = asRecord(payload);
  if (!record) return [];
  if (Array.isArray(record.days)) return record.days;
  if (Array.isArray(record.data)) return record.data;
  if (Array.isArray(record.results)) return record.results;
  const data = asRecord(record.data);
  if (data && Array.isArray(data.days)) return data.days;
  if (Array.isArray(record.calendar)) return record.calendar;
  const calendar = asRecord(record.calendar);
  if (calendar && Array.isArray(calendar.days)) return calendar.days;
  return [];
}

function finite(value: unknown): number | null {
  const number = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(number) ? number : null;
}

function card(
  listing: Listing,
  available: boolean,
  reason: Reason | null,
  row: Record<string, unknown> | null,
  stay: { checkIn: string; checkOut: string; nights: number },
  guests: number | null,
) {
  const params = new URLSearchParams({ checkIn: stay.checkIn, checkOut: stay.checkOut });
  if (guests) params.set("guests", String(guests));
  const totalPrice = finite(row?.totalPrice);
  return {
    slug: listing.slug,
    name: listing.name,
    path: listing.path,
    image: listing.cardImage,
    imageAlt: listing.cardImageAlt,
    bedrooms: listing.bedrooms,
    bathrooms: listing.bathrooms,
    poolLabel: listing.poolLabel,
    accommodates: listing.accommodates,
    available,
    code: available ? "available" : reason?.code || "unavailable",
    message: available ? null : reason?.message || `${listing.name} is not available for those dates.`,
    currency: listing.pricing.currency,
    totalPrice,
    nightlyAverage: row ? nightlyAverage(row.nightlyRates, stay.checkIn, stay.checkOut) : null,
    href: `${listing.path}?${params.toString()}`,
  };
}

function nightlyAverage(rates: unknown, checkIn: string, checkOut: string): number | null {
  const values: number[] = [];
  if (Array.isArray(rates)) {
    for (const row of rates) {
      const record = asRecord(row);
      if (!record) continue;
      const date = (stringField(record.date) || "").slice(0, 10);
      const price = finite(record.price ?? record.rate);
      if (date >= checkIn && date < checkOut && price !== null) values.push(price);
    }
  } else if (rates && typeof rates === "object") {
    for (const [date, price] of Object.entries(rates as Record<string, unknown>)) {
      const amount = finite(price);
      if (date >= checkIn && date < checkOut && amount !== null) values.push(amount);
    }
  }
  if (!values.length) return null;
  return round2(values.reduce((sum, value) => sum + value, 0) / values.length);
}
