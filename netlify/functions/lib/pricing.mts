import { cancellationLabel, normalizeCancellationFee } from "../../../site/js/format.js";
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
  cancellationFee: number | null;
  lineItems: LineItem[];
  nightlyAverage: number | null;
  total: number;
  couponRequested: boolean;
  couponApplied: boolean;
};

const ORDER: LineType[] = ["accommodation", "cleaning", "damage_waiver", "fee", "discount", "other", "tax"];

/**
 * Listings without a Revenue Management rate plan are quoted on Guesty's
 * standard plan. Inquiry must send this id; any other stand-in is rejected.
 */
const DEFAULT_RATE_PLAN_ID = "default-rateplan-id";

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

  const plans = ratePlans(quote).filter(isBookablePlan);
  if (!plans.length) throw new GuestyError("No rate is available for those dates.", 409, "unavailable");

  const ranked = plans
    .map((plan) => {
      const money = pricingMoney(plan, quote);
      return { plan, money, total: planTotal(money) };
    })
    .sort((a, b) => a.total - b.total);
  const selected = ranked[0];
  const ratePlanId = resolveRatePlanId(selected.plan, selected.money, plans.length === 1);
  if (!ratePlanId) throw new GuestyError("The quote did not include a rate plan.", 502, "upstream");

  const money = selected.money;
  const currency = stringField(money.currency) || "USD";
  const lineItems = lineItemsFrom(money, quote, context.coupon);
  const accommodation = lineItems.find((item) => item.type === "accommodation");
  const nightlyFromFare = accommodation && context.nights > 0 ? round2(accommodation.amount / context.nights) : null;
  const nightlyAverage = nightlyFromFare ?? averageDayPrices(planDays(selected.plan), context.checkIn, context.checkOut);
  const discount = lineItems.some((item) => item.type === "discount");
  const coupons = Array.isArray(quote?.coupons) ? quote.coupons : [];
  const details = asRecord(selected.plan.ratePlan);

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
    ratePlanName: stringField(selected.plan.name) || stringField(details?.name),
    ratePlanCount: plans.length,
    cancellationPolicy: policyLines(selected.plan.cancellationPolicy ?? details?.cancellationPolicy),
    cancellationFee: readCancellationFee(selected.plan, details),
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
  const listed = rates?.ratePlans ?? quote?.ratePlans;
  if (Array.isArray(listed)) {
    const plans = listed.map((plan) => asRecord(plan)).filter((plan): plan is Record<string, unknown> => Boolean(plan));
    if (plans.length) return plans;
  }
  const money = firstPriced(quote?.money, rates?.money, Array.isArray(listed) ? null : rates);
  if (!money) return [];
  return [{ ratePlan: { type: "standard", name: "Standard" }, money }];
}

function isBookablePlan(plan: Record<string, unknown>): boolean {
  if (plan.active === false) return false;
  const details = asRecord(plan.ratePlan);
  if (details?.active === false) return false;
  const block = asRecord(plan.notApplicable);
  if (!block) return true;
  return !Object.values(block).some((value) => value === true);
}

/**
 * Booking Engine documents a flat plan (`_id` and `money` on the plan).
 * Live quotes use the reservations shape: `ratePlan._id` (or `ratePlan.id`)
 * and guest totals nested at `money.money`. A listing with no revenue-management
 * plan omits a custom id and is booked as `default-rateplan-id`.
 */
function resolveRatePlanId(plan: Record<string, unknown>, money: Record<string, unknown>, onlyPlan: boolean): string | null {
  const details = asRecord(plan.ratePlan);
  const wrapper = asRecord(plan.money);
  const id =
    stringField(plan._id) ||
    stringField(plan.id) ||
    stringField(plan.ratePlanId) ||
    stringField(details?._id) ||
    stringField(details?.id) ||
    stringField(details?.ratePlanId) ||
    stringField(wrapper?.rateId) ||
    stringField(money.rateId);
  if (id) return id;
  if (isDefaultPlan(plan, details) || onlyPlan) return DEFAULT_RATE_PLAN_ID;
  return null;
}

function isDefaultPlan(plan: Record<string, unknown>, details: Record<string, unknown> | null): boolean {
  const label = [plan.type, plan.name, details?.type, details?.name]
    .map((value) => stringField(value)?.toLowerCase())
    .filter((value): value is string => Boolean(value))
    .join(" ");
  return /\b(standard|default)\b/.test(label);
}

function pricingMoney(plan: Record<string, unknown>, quote: Record<string, unknown> | null): Record<string, unknown> {
  const own = moneyLayers(plan.money, asRecord(plan.ratePlan)?.money);
  const priced = own.find(hasPricing);
  if (priced) return withInvoiceItems(priced, own);
  const rates = asRecord(quote?.rates);
  const shared = moneyLayers(quote?.money, rates?.money, Array.isArray(rates?.ratePlans) ? null : rates);
  return withInvoiceItems(shared.find(hasPricing) ?? own[0] ?? shared[0] ?? {}, [...own, ...shared]);
}

function moneyLayers(...values: unknown[]): Record<string, unknown>[] {
  const layers: Record<string, unknown>[] = [];
  for (const value of values) {
    const record = asRecord(value);
    if (!record) continue;
    const nested = asRecord(record.money);
    if (nested) layers.push(nested);
    layers.push(record);
  }
  return layers;
}

function firstPriced(...values: unknown[]): Record<string, unknown> | null {
  return moneyLayers(...values).find(hasPricing) ?? null;
}

function hasPricing(money: Record<string, unknown>): boolean {
  if (typeof money.hostPayout === "number" || typeof money.subTotalPrice === "number") return true;
  if (typeof money.fareAccommodation === "number") return true;
  return Array.isArray(money.invoiceItems) && money.invoiceItems.length > 0;
}

function withInvoiceItems(chosen: Record<string, unknown>, layers: Record<string, unknown>[]): Record<string, unknown> {
  const hasLines = Array.isArray(chosen.invoiceItems) && chosen.invoiceItems.length > 0;
  const donor = hasLines ? null : layers.find((layer) => Array.isArray(layer.invoiceItems) && layer.invoiceItems.length > 0);
  const currency = stringField(chosen.currency) || layers.map((layer) => stringField(layer.currency)).find((value) => Boolean(value)) || null;
  if (!donor && currency === stringField(chosen.currency)) return chosen;
  return {
    ...chosen,
    ...(donor ? { invoiceItems: donor.invoiceItems } : {}),
    ...(currency ? { currency } : {}),
  };
}

function planDays(plan: Record<string, unknown>): unknown {
  if (Array.isArray(plan.days)) return plan.days;
  return asRecord(plan.ratePlan)?.days;
}

function planTotal(money: Record<string, unknown>): number {
  if (typeof money.hostPayout === "number") return money.hostPayout;
  if (typeof money.subTotalPrice === "number") return money.subTotalPrice;
  const invoiced = sumItems(money.invoiceItems);
  if (invoiced) return invoiced;
  const parts = [money.fareAccommodation, money.fareCleaning, money.totalFees, money.totalTaxes]
    .map((value) => Number(value))
    .filter((amount) => Number.isFinite(amount));
  if (!parts.length) return 0;
  return parts.reduce((sum, amount) => sum + amount, 0);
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

function readCancellationFee(plan: Record<string, unknown>, details: Record<string, unknown> | null): number | null {
  const candidates: unknown[] = [plan.cancellationFee, details?.cancellationFee];
  for (const policy of [plan.cancellationPolicy, details?.cancellationPolicy]) {
    const record = asRecord(policy);
    if (record) candidates.push(record.cancellationFee);
  }
  for (const candidate of candidates) {
    const fee = normalizeCancellationFee(candidate);
    if (fee !== null) return fee;
  }
  return null;
}

function policyLines(value: unknown): string[] {
  const lines: string[] = [];
  if (typeof value === "string" && value.trim()) lines.push(value.trim());
  else if (Array.isArray(value)) {
    for (const entry of value) {
      if (typeof entry === "string" && entry.trim()) lines.push(entry.trim());
      const record = asRecord(entry);
      const text = stringField(record?.text) || stringField(record?.description) || stringField(record?.name);
      if (text) lines.push(text);
    }
  }
  return lines.map((line) => cancellationLabel(line)).filter((line) => line.length > 0);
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
