export type StayFlags = {
  minNights: boolean;
  maxNights: boolean;
  cta: boolean;
  ctd: boolean;
  advanceNotice: boolean;
  bookingWindow: boolean;
  closed: boolean;
  hardBlocked: boolean;
  manual: boolean;
  allotment: boolean;
};

export type StayReason = { code: string; message: string };

const EMPTY: StayFlags = {
  minNights: false,
  maxNights: false,
  cta: false,
  ctd: false,
  advanceNotice: false,
  bookingWindow: false,
  closed: false,
  hardBlocked: false,
  manual: false,
  allotment: false,
};

export function minimumStayMessage(nights: number): string {
  const label = nights === 1 ? "night" : "nights";
  return `Minimum stay for these dates is ${nights} ${label}.`;
}

export const MINIMUM_STAY_FALLBACK = "These dates don't meet the minimum stay requirement for this period.";
export const MAXIMUM_STAY_MESSAGE = "Those dates exceed the maximum stay length.";
export const CLOSED_TO_ARRIVAL_MESSAGE = "Check-in is not available on that date. Try an adjacent check-in date.";
export const CLOSED_TO_DEPARTURE_MESSAGE = "Check-out is not available on that date. Try an adjacent check-out date.";
export const ADVANCE_NOTICE_MESSAGE = "Those dates require more advance notice to book online.";
export const BOOKING_WINDOW_MESSAGE = "Those dates are outside the current booking window.";

export function bookedMessage(name?: string): string {
  return `${name || "This home"} is already booked for one or more of those nights.`;
}

/**
 * Reads Guesty `notApplicable` flags from a quote error or a quote payload.
 * Flags are combined across every rate plan in the payload.
 */
export function stayRestriction(body: unknown): StayFlags | null {
  const nodes = notApplicableNodes(body);
  if (!nodes.length) return null;
  const flags: StayFlags = { ...EMPTY };
  for (const node of nodes) {
    flags.minNights ||= boolFlag(node, "minNights");
    flags.maxNights ||= boolFlag(node, "maxNights");
    flags.cta ||= boolFlag(node, "cta", "closedToArrival", "closed_to_arrival");
    flags.ctd ||= boolFlag(node, "ctd", "closedToDeparture", "closed_to_departure");
    flags.advanceNotice ||= boolFlag(node, "advanceNotice", "advancedNotice");
    flags.bookingWindow ||= boolFlag(node, "bookingWindow");
    flags.closed ||= boolFlag(node, "closed");
    flags.hardBlocked ||= boolFlag(node, "hardBlocked");
    flags.manual ||= boolFlag(node, "manual");
    flags.allotment ||= boolFlag(node, "allotment");
  }
  return Object.values(flags).some(Boolean) ? flags : null;
}

export function stayRestrictionMessage(flags: StayFlags, options?: { minNights?: number | null; name?: string }): StayReason | null {
  if (flags.hardBlocked || flags.manual || flags.allotment || flags.closed) {
    return { code: "unavailable", message: bookedMessage(options?.name) };
  }
  if (flags.minNights) {
    const nights = options?.minNights;
    if (typeof nights === "number" && Number.isFinite(nights) && nights >= 1) {
      return { code: "minimum_stay", message: minimumStayMessage(nights) };
    }
    return { code: "minimum_stay", message: MINIMUM_STAY_FALLBACK };
  }
  if (flags.maxNights) return { code: "maximum_stay", message: MAXIMUM_STAY_MESSAGE };
  if (flags.cta) return { code: "closed_to_arrival", message: CLOSED_TO_ARRIVAL_MESSAGE };
  if (flags.ctd) return { code: "closed_to_departure", message: CLOSED_TO_DEPARTURE_MESSAGE };
  if (flags.advanceNotice) return { code: "advance_notice", message: ADVANCE_NOTICE_MESSAGE };
  if (flags.bookingWindow) return { code: "booking_window", message: BOOKING_WINDOW_MESSAGE };
  return null;
}

function notApplicableNodes(body: unknown): Record<string, unknown>[] {
  const nodes: Record<string, unknown>[] = [];
  walk(body, nodes, 0);
  return nodes;
}

function walk(value: unknown, nodes: Record<string, unknown>[], depth: number): void {
  if (depth > 8) return;
  if (Array.isArray(value)) {
    for (const item of value) walk(item, nodes, depth + 1);
    return;
  }
  const record = asRecord(value);
  if (!record) return;
  const direct = asRecord(record.notApplicable);
  if (direct) nodes.push(direct);
  for (const key of ["error", "data", "moreDetails", "rates"]) {
    if (key in record) walk(record[key], nodes, depth + 1);
  }
  for (const key of ["notApplicableRatePlans", "ratePlans"]) {
    if (key in record) walk(record[key], nodes, depth + 1);
  }
}

function boolFlag(record: Record<string, unknown>, ...keys: string[]): boolean {
  return keys.some((key) => record[key] === true);
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}
