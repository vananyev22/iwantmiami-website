export function money(amount, currency = "USD") {
  if (typeof amount !== "number" || !Number.isFinite(amount)) return "";
  return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(amount);
}

const CANCELLATION_LABELS = {
  flexible: "Flexible",
  moderate: "Moderate",
  semi_moderate: "Semi-moderate",
  strict: "Strict",
  super_strict_30: "Super strict (30 days)",
  super_strict_60: "Super strict (60 days)",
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

export function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[char]);
}
