import { prettyDate } from "./dates.js";
import { cancellationLabel, esc, money } from "./format.js";

export function renderQuote(container, quote) {
  if (!container) return;
  if (!quote) {
    container.innerHTML = "";
    return;
  }
  const items = (quote.lineItems || [])
    .map((item) => `<li class="${esc(item.type)}"><span>${esc(item.label)}</span><span>${money(item.amount, quote.currency)}</span></li>`)
    .join("");
  const nightly = typeof quote.nightlyAverage === "number"
    ? `<p class="fineprint">${quote.nights} nights · about ${money(quote.nightlyAverage, quote.currency)} a night before fees and taxes</p>`
    : "";
  const policy = (quote.cancellationPolicy || []).map((line) => `<li>${esc(cancellationLabel(line))}</li>`).join("");
  const coupon = quote.couponRequested && !quote.couponApplied
    ? `<p class="form-error">That coupon was not applied. You can continue without it or try another code.</p>`
    : "";
  const plans = quote.ratePlanCount > 1 ? `<p class="fineprint">Lowest available rate for these dates.</p>` : "";
  container.innerHTML = `
    <ul class="breakdown">
      ${items}
      <li class="total"><span>Total</span><span>${money(quote.total, quote.currency)}</span></li>
    </ul>
    ${nightly}
    ${plans}
    ${policy ? `<h3 class="policy-title">Cancellation policy</h3><ul class="policy-list">${policy}</ul>` : `<p class="fineprint">The cancellation terms for these dates are confirmed on the quote when Guesty includes them.</p>`}
    ${scheduleHtml(quote)}
    ${coupon}
  `;
}

function scheduleHtml(quote) {
  const payments = quote.paymentSchedule?.payments || [];
  if (!payments.length) return "";
  const rows = payments
    .map((payment) => `<li><span>${esc(whenLabel(payment))}</span><span>${money(payment.amount, quote.currency)}</span></li>`)
    .join("");
  return `<h3 class="policy-title">Payment schedule</h3><ul class="breakdown">${rows}</ul><p class="fineprint">Nothing is charged when you send the request. This is when a saved card would be charged after the iWantMiami team approves it.</p>`;
}

function whenLabel(payment) {
  if (payment.whenContext === "confirmedAt") return "When your request is approved";
  if (payment.whenContext === "checkIn") {
    return payment.date ? `At check-in (${prettyDate(payment.date)})` : "At check-in";
  }
  if (payment.date) return prettyDate(payment.date);
  return "Scheduled payment";
}

export async function postJson(url, body) {
  const response = await fetch(url, {
    method: "POST",
    headers: { accept: "application/json", "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => null);
  return { response, data };
}
