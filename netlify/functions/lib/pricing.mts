import { GuestyError } from "./errors.mts";
import { asRecord, stringField } from "./http.mts";
import { round2 } from "./dates.mts";

export type LineType = "accommodation" | "cleaning" | "damage_waiver" | "fee" | "discount" | "tax" | "other";

export type LineItem = {
  label: string;
  amount: number;
  type: LineType;
};

export type NormalizedQuote = {
  quoteId: string;
  expiresAt: string | null;
  listingId: string;
  listingSlug: string;
  listingName: string;
  checkIn: string;
  checkOut: string;
  nights: number;
  guests: number;
  currency: string;
  ratePlanId: string;
  ratePlanName: string | null;
  ratePlanCount: number;
  cancellationPolicy: string[];
  lineItems: LineItem[];
  nightlyAverage: number | null;
  total: number;
  couponRequested: boolean;
  couponApplied: boolean;
};

const ORDER: LineType[] = ["accommodation", "cleaning", "damage_waiver", "fee", "discount", "other", "tax"];

export function normalizeQuote(
  payload: unknown,
  context: {
    listingId: string;
    listingSlug: string;
    listingName: string;
    checkIn: string;
    checkOut: string;
    nights: number;
    guests: number;
    coupon: string | null;
  },
): NormalizedQuote {
  const quote = asRecord(payload);
  const quoteId = stringField(quote?._id) || stringField(quote?.id);
  if (!quoteId) throw new GuestyError("The booking service did not return a quote.", 502, "upstream");

  const plans = ratePlans(quote);
  if (!plans.length) throw new GuestyError("No rate is available for those dates.", 409, "unavailable");

  const ranked = plans
    .map((plan) => ({ plan, total: planTotal(plan) }))
    .sort((a, b) => a.total - b.total);
  const selected = ranked[0];
  const ratePlanId = stringField(selected.plan._id) || stringField(selected.plan.id);
  if (!ratePlanId) throw new GuestyError("The quote did not include a rate plan.", 502, "upstream");

  const money = asRecord(selected.plan.money) ?? {};
  const currency = stringField(money.currency) || "USD";
  const lineItems = lineItemsFrom(money, quote, context.coupon);
  const accommodation = lineItems.find((item) => item.type === "accommodation");
  const nightlyFromFare = accommodation && context.nights > 0 ? round2(accommodation.amount / context.nights) : null;
  const nightlyAverage = nightlyFromFare ?? averageDayPrices(selected.plan.days, context.checkIn, context.checkOut);
  const discount = lineItems.some((item) => item.type === "discount");
  const coupons = Array.isArray(quote?.coupons) ? quote.coupons : [];

  return {
    quoteId,
    expiresAt: stringField(quote?.expiresAt),
    listingId: context.listingId,
    listingSlug: context.listingSlug,
    listingName: context.listingName,
    checkIn: context.checkIn,
    checkOut: context.checkOut,
    nights: context.nights,
    guests: context.guests,
    currency,
    ratePlanId,
    ratePlanName: stringField(selected.plan.name),
    ratePlanCount: plans.length,
    cancellationPolicy: policyLines(selected.plan.cancellationPolicy),
    lineItems,
    nightlyAverage,
    total: round2(selected.total),
    couponRequested: Boolean(context.coupon),
    couponApplied: Boolean(context.coupon) && (discount || coupons.length > 0),
  };
}

export function normalizeSchedule(payload: unknown): { payments: ScheduleEntry[]; holds: ScheduleEntry[] } | null {
  const record = asRecord(payload);
  if (!record) return null;
  return {
    payments: scheduleEntries(record.payments),
    holds: scheduleEntries(record.holds),
  };
}

type ScheduleEntry = {
  type: string;
  amount: number;
  whenContext: string | null;
  date: string | null;
};

function scheduleEntries(value: unknown): ScheduleEntry[] {
  if (!Array.isArray(value)) return [];
  const entries: ScheduleEntry[] = [];
  for (const row of value) {
    const record = asRecord(row);
    if (!record) continue;
    const amount = Number(record.amount);
    if (!Number.isFinite(amount)) continue;
    entries.push({
      type: stringField(record.type) || "PAYMENT",
      amount: round2(amount),
      whenContext: stringField(record.whenContext),
      date: stringField(record.date),
    });
  }
  return entries;
}

function ratePlans(quote: Record<string, unknown> | null): Record<string, unknown>[] {
  const rates = asRecord(quote?.rates);
  const plans = rates?.ratePlans;
  if (!Array.isArray(plans)) return [];
  return plans.map((plan) => asRecord(plan)).filter((plan): plan is Record<string, unknown> => Boolean(plan));
}

function planTotal(plan: Record<string, unknown>): number {
  const money = asRecord(plan.money) ?? {};
  if (typeof money.hostPayout === "number") return money.hostPayout;
  return sumItems(money.invoiceItems);
}

function lineItemsFrom(money: Record<string, unknown>, quote: Record<string, unknown> | null, coupon: string | null): LineItem[] {
  const invoiceItems = Array.isArray(money.invoiceItems) ? money.invoiceItems : [];
  const lines: LineItem[] = [];
  for (const row of invoiceItems) {
    const item = asRecord(row);
    if (!item) continue;
    const amount = Number(item.amount);
    if (!Number.isFinite(amount) || amount === 0) continue;
    const type = classify(item);
    lines.push({
      label: stringField(item.title) || labelFor(type),
      amount: type === "discount" ? -Math.abs(amount) : round2(amount),
      type,
    });
  }
  if (!lines.length) {
    pushSummary(lines, "Accommodation", money.fareAccommodation, "accommodation");
    pushSummary(lines, "Cleaning fee", money.fareCleaning, "cleaning");
    pushSummary(lines, "Fees", money.totalFees, "fee");
    pushSummary(lines, "Taxes", money.totalTaxes, "tax");
    if (coupon && quote) pushCouponAdjustments(lines, quote);
  }
  return lines.sort((a, b) => ORDER.indexOf(a.type) - ORDER.indexOf(b.type));
}

function pushSummary(lines: LineItem[], label: string, value: unknown, type: LineType) {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount === 0) return;
  lines.push({ label, amount: round2(amount), type });
}

function pushCouponAdjustments(lines: LineItem[], quote: Record<string, unknown>) {
  const groups = [quote.coupons, quote.promotions].flatMap((value) => {
    if (Array.isArray(value)) return value;
    return value ? [value] : [];
  });
  for (const row of groups) {
    const record = asRecord(row);
    if (!record) continue;
    const adjustment = Number(record.adjustment);
    if (!Number.isFinite(adjustment) || adjustment === 0) continue;
    lines.push({
      label: stringField(record.name) || stringField(record.code) || "Discount",
      amount: -Math.abs(adjustment),
      type: "discount",
    });
  }
}

function classify(item: Record<string, unknown>): LineType {
  const blob = `${item.normalType ?? ""} ${item.type ?? ""} ${item.title ?? ""}`.toLowerCase();
  if (blob.includes("damage")) return "damage_waiver";
  if (blob.includes("clean") || item.normalType === "CF") return "cleaning";
  if (item.normalType === "AF" || blob.includes("accommodation")) return "accommodation";
  if (item.normalType === "TAX" || blob.includes("tax")) return "tax";
  if (/discount|promotion|coupon/.test(blob) || item.normalType === "PCM" || item.normalType === "LOSD") {
    return "discount";
  }
  if (item.normalType === "AFE" || blob.includes("fee")) return "fee";
  return "other";
}

function labelFor(type: LineType): string {
  switch (type) {
    case "accommodation":
      return "Accommodation";
    case "cleaning":
      return "Cleaning fee";
    case "damage_waiver":
      return "Damage waiver";
    case "discount":
      return "Discount";
    case "tax":
      return "Taxes";
    case "fee":
      return "Fee";
    default:
      return "Charge";
  }
}

function sumItems(value: unknown): number {
  if (!Array.isArray(value)) return 0;
  return value.reduce<number>((sum, row) => {
    const amount = Number(asRecord(row)?.amount);
    return sum + (Number.isFinite(amount) ? amount : 0);
  }, 0);
}

function policyLines(value: unknown): string[] {
  if (typeof value === "string" && value.trim()) return [value.trim()];
  if (!Array.isArray(value)) return [];
  const lines: string[] = [];
  for (const entry of value) {
    if (typeof entry === "string" && entry.trim()) lines.push(entry.trim());
    const record = asRecord(entry);
    const text = stringField(record?.text) || stringField(record?.description) || stringField(record?.name);
    if (text) lines.push(text);
  }
  return lines;
}

function averageDayPrices(value: unknown, checkIn: string, checkOut: string): number | null {
  if (!Array.isArray(value)) return null;
  const prices: number[] = [];
  for (const row of value) {
    const day = asRecord(row);
    if (!day) continue;
    const date = stringField(day.date)?.slice(0, 10);
    const price = Number(day.price);
    if (date && date >= checkIn && date < checkOut && Number.isFinite(price)) prices.push(price);
  }
  if (!prices.length) return null;
  return round2(prices.reduce((sum, price) => sum + price, 0) / prices.length);
}
