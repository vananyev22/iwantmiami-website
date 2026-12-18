export function money(amount, currency = "USD") {
  if (typeof amount !== "number" || !Number.isFinite(amount)) return "";
  return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(amount);
}

const CANCELLATION_LABELS = {
  free: "Free",
  flex: "Flexible",
  flexible: "Flexible",
  semi_flexible: "Semi-flexible",
  semi_moderate: "Semi-moderate",
  moderate: "Moderate",
  firm: "Firm",
  semi_strict: "Semi-strict",
  strict: "Strict",
  strict_60: "Strict",
  super_strict: "Super strict",
  strict_90: "Super strict",
  super_strict_30: "Super strict (30 days)",
  super_strict_60: "Super strict (60 days)",
  non_refundable: "Non-refundable",
};

/**
 * Guesty Booking Engine deadlines. `strict` and `strict_60` share 60 days;
 * `super_strict` and `strict_90` share 90 days. The 30- and 60-day super-strict
 * names are the labels this site already shows.
 */
const CANCELLATION_WINDOWS = {
  free: { kind: "clock" },
  flex: { kind: "days", days: 1 },
  flexible: { kind: "days", days: 1 },
  semi_flexible: { kind: "days", days: 2 },
  semi_moderate: { kind: "days", days: 5 },
  moderate: { kind: "days", days: 7 },
  firm: { kind: "days", days: 14 },
  semi_strict: { kind: "days", days: 30 },
  super_strict_30: { kind: "days", days: 30 },
  strict: { kind: "days", days: 60 },
  strict_60: { kind: "days", days: 60 },
  super_strict_60: { kind: "days", days: 60 },
  super_strict: { kind: "days", days: 90 },
  strict_90: { kind: "days", days: 90 },
  non_refundable: { kind: "none" },
};

const LABEL_ALIASES = {
  "super strict (30 days)": "super_strict_30",
  "super strict (60 days)": "super_strict_60",
  "super strict": "super_strict",
  "non refundable": "non_refundable",
  "non-refundable": "non_refundable",
};

/** Turn a Guesty cancellation code into a label. Prose policies are left as written. */
export function cancellationLabel(value) {
  const text = String(value ?? "").trim();
  if (!text || !/^[A-Za-z0-9]+(?:[_-][A-Za-z0-9]+)*$/.test(text)) return text;
  const key = text.toLowerCase().replace(/-/g, "_");
  if (Object.prototype.hasOwnProperty.call(CANCELLATION_LABELS, key)) return CANCELLATION_LABELS[key];
  const words = text.replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Accept 100, "100", and "50%". Anything else is treated as unknown. */
export function normalizeCancellationFee(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value !== "string") return null;
  const trimmed = value.trim().replace(/%$/, "").trim();
  if (!/^-?\d+(?:\.\d+)?$/.test(trimmed)) return null;
  const amount = Number(trimmed);
  return Number.isFinite(amount) ? amount : null;
}

/**
 * Guest-facing sentence for a Guesty policy code and cancellationFee.
 * Prose policies and unknown codes return an empty string so the caller can
 * keep the written terms without inventing a deadline. The fee number is never
 * included except for the 50% refund Guesty defines.
 */
export function cancellationExplanation(policy, fee) {
  const deadline = CANCELLATION_WINDOWS[policyKey(policy)];
  if (!deadline) return "";
  const outcome = consequence(fee);
  if (deadline.kind === "clock") {
    return `Free cancellation until 2:00 PM on check-in day. Cancellations after 2:00 PM on check-in day ${outcome}.`;
  }
  if (deadline.kind === "none") {
    return `There is no free cancellation window. Cancellations ${outcome}.`;
  }
  const span = deadline.days === 1 ? "1 day" : `${deadline.days} days`;
  return `Free cancellation up to ${span} before check-in. Cancellations within ${span} ${outcome}.`;
}

function policyKey(value) {
  const text = String(value ?? "").trim();
  if (!text) return "";
  const lowered = text.toLowerCase();
  if (Object.prototype.hasOwnProperty.call(LABEL_ALIASES, lowered)) return LABEL_ALIASES[lowered];
  if (!/^[a-z0-9]+(?:[_-][a-z0-9]+)*$/i.test(text)) return "";
  const key = lowered.replace(/-/g, "_");
  return Object.prototype.hasOwnProperty.call(CANCELLATION_WINDOWS, key) ? key : "";
}

function consequence(fee) {
  const amount = normalizeCancellationFee(fee);
  if (amount === 100) return "are non-refundable";
  if (amount === 50) return "are refunded 50%";
  return "may not be fully refunded";
}

export function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[char]);
}
