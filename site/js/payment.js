export function extractPaymentMethodId(result) {
  const found = [];
  const visit = (value, depth) => {
    if (value == null || depth > 5) return;
    if (typeof value === "string") {
      if (/^pm_[A-Za-z0-9]+$/.test(value)) found.push(value);
      return;
    }
    if (typeof value !== "object") return;
    for (const nested of Object.values(value)) visit(nested, depth + 1);
  };
  visit(result, 0);
  return found[0] || null;
}
