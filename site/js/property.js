import { initGallery } from "./gallery.js";
import { initNav } from "./nav.js";
import { prepareDateFields, stayError } from "./dates.js";
import { postJson, renderQuote } from "./quote-view.js";
import { hydrateReviews } from "./reviews.js";

initNav();
initGallery();
hydrateReviews(document.getElementById("review-list"));

const form = document.getElementById("stay-form");
const checkIn = document.getElementById("stay-checkin");
const checkOut = document.getElementById("stay-checkout");
const guests = document.getElementById("stay-guests");
const coupon = document.getElementById("stay-coupon");
const status = document.getElementById("quote-status");
const breakdown = document.getElementById("quote-breakdown");
const continueLink = document.getElementById("continue-book");
const slug = document.body.dataset.listing;
const limits = () => window.IWM || { minNights: 2, maxNights: 90 };

if (checkIn && checkOut) prepareDateFields(checkIn, checkOut);

const params = new URLSearchParams(location.search);
if (params.get("checkIn")) checkIn.value = params.get("checkIn");
if (params.get("checkOut")) checkOut.value = params.get("checkOut");
if (params.get("guests")) guests.value = params.get("guests");
if (params.get("coupon") && coupon) coupon.value = params.get("coupon");

let timer = 0;
const schedule = () => {
  window.clearTimeout(timer);
  timer = window.setTimeout(() => quote(), 350);
};

form?.addEventListener("submit", (event) => {
  event.preventDefault();
  quote();
});
[checkIn, checkOut, guests, coupon].forEach((field) => field?.addEventListener("change", schedule));

function setStatus(message, isError = false) {
  status.textContent = message || "";
  status.className = isError ? "form-error" : "fineprint";
  status.hidden = !message;
}

function disableContinue() {
  continueLink.setAttribute("aria-disabled", "true");
  continueLink.href = `/${slug}`;
}

async function quote() {
  const { minNights, maxNights } = limits();
  const problem = stayError(checkIn.value, checkOut.value, minNights, maxNights);
  if (problem) {
    setStatus(problem, true);
    renderQuote(breakdown, null);
    disableContinue();
    return;
  }
  setStatus("Checking the live rate…");
  disableContinue();
  const { response, data } = await postJson("/api/quote", {
    listing: slug,
    checkIn: checkIn.value,
    checkOut: checkOut.value,
    guests: Number(guests.value),
    coupon: coupon?.value || "",
  }).catch(() => ({ response: null, data: null }));
  if (!response?.ok || !data?.ok) {
    setStatus(data?.message || "We could not price those dates. Email support@iwantmiami.com and we will check them.", true);
    renderQuote(breakdown, null);
    return;
  }
  renderQuote(breakdown, data);
  setStatus(data.couponRequested && !data.couponApplied ? "" : "This quote is the total for your dates.");
  const next = new URL("/checkout", location.origin);
  next.searchParams.set("listing", slug);
  next.searchParams.set("checkIn", checkIn.value);
  next.searchParams.set("checkOut", checkOut.value);
  next.searchParams.set("guests", guests.value);
  if (coupon?.value) next.searchParams.set("coupon", coupon.value);
  continueLink.href = `${next.pathname}${next.search}`;
  continueLink.setAttribute("aria-disabled", "false");
}

continueLink?.addEventListener("click", (event) => {
  if (continueLink.getAttribute("aria-disabled") === "true") event.preventDefault();
});

if (checkIn.value && checkOut.value) quote();
