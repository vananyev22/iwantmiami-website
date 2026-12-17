import { requireListing } from "./catalog.mts";
import { inquiryHoldHours } from "./env.mts";
import { ConfigError, InputError } from "./errors.mts";
import type { GuestyClient } from "./guesty.mts";
import { asRecord, errorResponse, json, readJson, stringField } from "./http.mts";

const submittedQuotes = new Set<string>();

export async function handleInquiry(
  req: Request,
  deps: { client: Pick<GuestyClient, "createInquiry">; holdHours?: number },
): Promise<Response> {
  let quoteId = "";
  try {
    if (req.method !== "POST") return json({ ok: false, code: "method", message: "Use POST." }, 405);
    const body = await readJson(req);
    const listing = requireListing(body.listingId ?? body.listing ?? body.slug);
    quoteId = requiredId(body.quoteId, "Refresh the price and try the request again.");
    const ratePlanId = requiredId(body.ratePlanId, "Refresh the price and try the request again.");
    const ccToken = requiredCardToken(body.ccToken);
    const guest = requiredGuest(body.guest);
    const notes = optionalNotes(body.notes);
    if (submittedQuotes.has(quoteId)) {
      return json(
        {
          ok: false,
          code: "quote_reused",
          message: "This price was already submitted. Refresh the quote and request again.",
        },
        409,
      );
    }

    const payload: Record<string, unknown> = {
      ratePlanId,
      reservedUntil: deps.holdHours ?? inquiryHoldHours(),
      ccToken,
      guest,
    };
    if (notes) payload.notes = { guest: notes };

    submittedQuotes.add(quoteId);
    let upstream: unknown;
    try {
      upstream = await deps.client.createInquiry(quoteId, payload);
    } catch (error) {
      if (error instanceof ConfigError) submittedQuotes.delete(quoteId);
      throw error;
    }

    const reservation = unwrapReservation(upstream);
    if (reservation.status === "declined") {
      return json(
        {
          ok: false,
          code: "declined",
          message: "The booking service declined this request. Check the dates and try again, or email support@iwantmiami.com.",
        },
        422,
      );
    }
    if (!reservation.status && !reservation.id) {
      return json(
        {
          ok: false,
          code: "upstream",
          message:
            "We could not confirm that the request was received. Email support@iwantmiami.com before trying again so we don't duplicate it.",
        },
        502,
      );
    }

    return json({
      ok: true,
      status: reservation.status || "reserved",
      confirmationCode: reservation.confirmationCode,
      reservationId: reservation.id,
      listing: { slug: listing.slug, name: listing.name },
      message:
        "Your request is in. Your card is saved for this request, and the iWantMiami team will contact you when it is approved.",
    });
  } catch (error) {
    return errorResponse(error);
  }
}

export function resetSubmittedQuotes(): void {
  submittedQuotes.clear();
}

function requiredId(value: unknown, message: string): string {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{8,80}$/.test(value)) throw new InputError(message);
  return value;
}

function requiredCardToken(value: unknown): string {
  if (typeof value !== "string" || !/^pm_[A-Za-z0-9]+$/.test(value)) {
    throw new InputError("The card form did not return a usable payment token. Enter the card again.");
  }
  return value;
}

function requiredGuest(value: unknown): { firstName: string; lastName: string; email: string; phone: string } {
  const guest = asRecord(value);
  if (!guest) throw new InputError("Enter the guest's name, email, and phone.");
  const firstName = personName(guest.firstName, "Enter a first name.");
  const lastName = personName(guest.lastName, "Enter a last name.");
  const email = typeof guest.email === "string" ? guest.email.trim().toLowerCase() : "";
  if (!/^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$/i.test(email)) {
    throw new InputError("Enter a valid email address.");
  }
  const phone = typeof guest.phone === "string" ? guest.phone.trim() : "";
  const digits = phone.replace(/\D/g, "");
  if (phone.length > 30 || digits.length < 7 || digits.length > 15) {
    throw new InputError("Enter a phone number with the country code.");
  }
  return { firstName, lastName, email, phone };
}

function personName(value: unknown, message: string): string {
  if (typeof value !== "string") throw new InputError(message);
  const name = value.trim().replace(/\s+/g, " ");
  if (!/^[\p{L}][\p{L} .'-]{0,59}$/u.test(name)) throw new InputError(message);
  return name;
}

function optionalNotes(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string") throw new InputError("Please keep the message in words.");
  const notes = value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").trim();
  if (!notes) return null;
  if (notes.length > 1000) throw new InputError("Please keep the message under 1000 characters.");
  if (/\d(?:[ -]?\d){12,18}/.test(notes)) {
    throw new InputError("Please don't put a card number in the message. Use the secure card form.");
  }
  return notes;
}

function unwrapReservation(payload: unknown): { status: string; confirmationCode: string | null; id: string | null } {
  const root = asRecord(payload) ?? {};
  const nested = [root.reservation, root.data, root.result].map((value) => asRecord(value)).find((value) => {
    return Boolean(value && (value.status || value._id || value.id || value.confirmationCode));
  });
  const record = nested ?? root;
  const status = typeof record.status === "string" ? record.status.toLowerCase() : "";
  const confirmationCode = confirmation(stringField(record.confirmationCode) || stringField(record.confirmation_code));
  const id = stringField(record._id) || stringField(record.id);
  return { status, confirmationCode, id };
}

function confirmation(value: string | null): string | null {
  if (!value || !/^[A-Za-z0-9-]{4,32}$/.test(value)) return null;
  return value;
}
