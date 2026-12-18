import { money } from "./format.js";
import { initNav } from "./nav.js";
import { prepareDateFields, stayError } from "./dates.js";
import { hydrateReviews } from "./reviews.js";

const limits = () => window.IWM || { minNights: 2, maxNights: 90 };

initNav();
hydrateReviews(document.getElementById("review-list"));

const form = document.getElementById("book");
const checkIn = document.getElementById("checkin");
const checkOut = document.getElementById("checkout");
const guests = document.getElementById("guests");
const note = document.getElementById("search-note");
const results = document.getElementById("search-results");
const resultsTitle = document.getElementById("results-title");
const resultsList = document.getElementById("results-list");
const submit = form?.querySelector("button[type='submit']");

if (checkIn && checkOut) prepareDateFields(checkIn, checkOut);

function scrollBehavior() {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
}

// Focus after the page is at the top so the date field does not pull the hero away.
function focusCheckIn() {
  if (!checkIn) return;
  const focus = () => checkIn.focus({ preventScroll: true });
  if (window.scrollY <= 1) {
    focus();
    return;
  }
  const started = performance.now();
  const watch = () => {
    if (window.scrollY <= 1 || performance.now() - started > 1200) {
      window.removeEventListener("scroll", watch);
      focus();
    }
  };
  window.addEventListener("scroll", watch, { passive: true });
}

document.querySelectorAll("[data-scroll-top]").forEach((link) => {
  link.addEventListener("click", (event) => {
    if (event.defaultPrevented || event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    window.scrollTo({ top: 0, behavior: scrollBehavior() });
    focusCheckIn();
  });
});

function forgetBookHash() {
  if (location.hash !== "#book") return;
  history.replaceState(null, "", `${location.pathname}${location.search}`);
  window.scrollTo({ top: 0, behavior: "auto" });
  window.addEventListener("load", () => window.scrollTo({ top: 0, behavior: "auto" }), { once: true });
}

forgetBookHash();
window.addEventListener("hashchange", forgetBookHash);

function say(message) {
  if (!note) return;
  note.textContent = message || "";
  note.hidden = !message;
}

form?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const { minNights, maxNights } = limits();
  const problem = stayError(checkIn.value, checkOut.value, minNights, maxNights);
  if (problem) {
    say(problem);
    results.hidden = true;
    return;
  }
  say("");
  if (submit) {
    submit.disabled = true;
    submit.dataset.label = submit.dataset.label || submit.lastChild?.textContent || "Find Your Stay";
  }
  const params = new URLSearchParams({ checkIn: checkIn.value, checkOut: checkOut.value });
  if (guests.value) params.set("guests", guests.value);
  try {
    const response = await fetch(`/api/availability?${params.toString()}`, { headers: { accept: "application/json" } });
    const data = await response.json().catch(() => null);
    if (!response.ok || !data?.ok) {
      say(data?.message || "We could not check availability. Email support@iwantmiami.com and we will look up these dates.");
      results.hidden = true;
      return;
    }
    renderResults(data);
    results.hidden = false;
    results.scrollIntoView({ behavior: "smooth", block: "start" });
  } catch {
    say("We could not check availability. Email support@iwantmiami.com and we will look up these dates.");
    results.hidden = true;
  } finally {
    if (submit) submit.disabled = false;
  }
});

function renderResults(data) {
  const guestLabel = data.guests ? ` · ${data.guests} ${data.guests === 1 ? "guest" : "guests"}` : "";
  resultsTitle.textContent = `${data.nights} ${data.nights === 1 ? "night" : "nights"}${guestLabel}`;
  resultsList.innerHTML = data.listings.map(resultCard).join("");
}

function resultCard(listing) {
  const name = escapeAttr(listing.name);
  const specs = [
    `${listing.bedrooms} Bedrooms`,
    `${listing.bathrooms} Bathrooms`,
    escapeAttr(listing.poolLabel),
    `Up to ${listing.accommodates} Guests`,
  ];
  const price = listing.available ? priceLine(listing) : `<p>${escapeAttr(listing.message)}</p>`;
  const action = listing.available
    ? `<a class="btn" href="${escapeAttr(listing.href)}">Request to Book <svg class="arrow" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M13 6l6 6-6 6"/></svg></a>`
    : "";
  const monarch = listing.slug === "monarch" ? "is-monarch" : "";
  return `<article class="home">
    <div class="home-photo"><img class="${monarch}" src="${escapeAttr(listing.image)}" alt="${escapeAttr(listing.imageAlt)}"></div>
    <div class="home-body">
      <p class="status ${listing.available ? "status-yes" : "status-no"}">${listing.available ? "Available" : "Unavailable"}</p>
      <h3>${name}</h3>
      <ul class="specs" aria-label="${name} details">${specs.map((item) => `<li>${item}</li>`).join("")}</ul>
      ${price}
      ${action}
    </div>
  </article>`;
}

function priceLine(listing) {
  if (typeof listing.totalPrice === "number") {
    const nightly = typeof listing.nightlyAverage === "number" ? ` <span>${money(listing.nightlyAverage, listing.currency)} / night average</span>` : "";
    return `<p class="price">${money(listing.totalPrice, listing.currency)}${nightly}</p><p class="price-note">Total from the live rate, before you confirm the itemized quote.</p>`;
  }
  if (typeof listing.nightlyAverage === "number") {
    return `<p class="price">${money(listing.nightlyAverage, listing.currency)} <span>/ night average</span></p><p class="price-note">Fees and taxes are itemized on the next step.</p>`;
  }
  return `<p>Available for these dates. The itemized total is on the home page.</p>`;
}

function escapeAttr(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
}
