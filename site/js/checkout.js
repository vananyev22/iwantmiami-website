import { initNav } from "./nav.js";
import { prepareDateFields, prettyDate, stayError } from "./dates.js";
import { extractPaymentMethodId } from "./payment.js";
import { postJson, renderQuote } from "./quote-view.js";

initNav();

const flow = document.getElementById("checkout-flow");
const confirmation = document.getElementById("confirmation");
const form = document.getElementById("guest-form");
const checkIn = document.getElementById("stay-checkin");
const checkOut = document.getElementById("stay-checkout");
const guests = document.getElementById("stay-guests");
const coupon = document.getElementById("stay-coupon");
const status = document.getElementById("quote-status");
const breakdown = document.getElementById("quote-breakdown");
const error = document.getElementById("form-error");
const title = document.getElementById("checkout-title");
const back = document.getElementById("back-home");
const submit = document.getElementById("submit-request");
const params = new URLSearchParams(location.search);
const slug = params.get("listing") || "";
const known = window.IWM?.listings?.[slug];
const state = { quote: null, request: 0, submitting: false, providerId: window.IWM?.paymentProviderId, bookingEnabled: true };

const chooseNote = document.getElementById("choose-note");
if (!known) {
  flow.hidden = false;
  title.textContent = "Choose a home";
  form.hidden = true;
  document.querySelector(".book-card")?.setAttribute("hidden", "");
} else {
  if (chooseNote) chooseNote.hidden = true;
  title.textContent = known.name;
  document.title = `Request to Book ${known.name} | iWantMiami`;
  back.href = known.path;
  back.textContent = `Back to ${known.name}`;
  if (params.get("checkIn")) checkIn.value = params.get("checkIn");
  if (params.get("checkOut")) checkOut.value = params.get("checkOut");
  if (params.get("guests")) guests.value = params.get("guests");
  if (params.get("coupon")) coupon.value = params.get("coupon");
  prepareDateFields(checkIn, checkOut);
  loadConfig().then(() => refreshQuote());
}

function limits() {
  return window.IWM || { minNights: 2, maxNights: 90 };
}

function setStatus(message, isError = false) {
  status.textContent = message || "";
  status.className = isError ? "form-error" : "fineprint";
  status.hidden = !message;
}

function setError(message) {
  error.textContent = message || "";
  error.hidden = !message;
}

async function loadConfig() {
  try {
    const response = await fetch("/api/config", { headers: { accept: "application/json" } });
    const data = await response.json();
    if (data?.paymentProviderId) state.providerId = data.paymentProviderId;
    state.bookingEnabled = data?.bookingEnabled !== false;
  } catch {
    state.bookingEnabled = true;
  }
  const banner = document.getElementById("config-note");
  if (!state.bookingEnabled && banner) {
    banner.hidden = false;
    banner.textContent = `Online requests are not connected yet. Email ${window.IWM.supportEmail} with these dates and the iWantMiami team will help.`;
    submit.disabled = true;
  }
}

let timer = 0;
const schedule = () => {
  window.clearTimeout(timer);
  timer = window.setTimeout(() => refreshQuote(), 350);
};
[checkIn, checkOut, guests, coupon].forEach((field) => field?.addEventListener("change", schedule));

async function refreshQuote() {
  if (!known) return;
  const problem = stayError(checkIn.value, checkOut.value, limits().minNights, limits().maxNights);
  state.quote = null;
  if (problem) {
    setStatus(problem, true);
    renderQuote(breakdown, null);
    return;
  }
  const request = ++state.request;
  setStatus("Checking the live rate…");
  const { response, data } = await postJson("/api/quote", {
    listing: slug,
    checkIn: checkIn.value,
    checkOut: checkOut.value,
    guests: Number(guests.value),
    coupon: coupon.value,
  }).catch(() => ({ response: null, data: null }));
  if (request !== state.request) return;
  if (!response?.ok || !data?.ok) {
    setStatus(data?.message || "We could not price those dates. Email support@iwantmiami.com and we will check them.", true);
    renderQuote(breakdown, null);
    return;
  }
  state.quote = data;
  renderQuote(breakdown, data);
  setStatus("Review the total, then request to book. A new card token is created when you submit.");
  if (state.bookingEnabled) renderCard();
}

let cardReady = false;
async function renderCard() {
  if (cardReady) return;
  try {
    const sdk = await waitForSdk();
    await sdk.render({
      containerId: "card-form",
      providerId: state.providerId,
      lang: "en-US",
      showSupportedCards: true,
      showPciCompliantLink: true,
      styles: {
        fontFamily: "Jost, sans-serif",
        colorText: "#1E2421",
        colorBorder: "#D9D1C1",
        colorBorderFocus: "#8A6A30",
        colorFormBackground: "#FFFFFF",
        colorInputBackground: "#FFFFFF",
        borderRadius: "4px",
        inputHeight: "48px",
      },
    });
    cardReady = true;
  } catch (err) {
    setError(err instanceof Error ? err.message : "The secure card form did not load. Refresh the page or email support@iwantmiami.com.");
  }
}

function waitForSdk() {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const tick = () => {
      if (window.guestyTokenization?.render && window.guestyTokenization?.submit) {
        resolve(window.guestyTokenization);
        return;
      }
      if (Date.now() - started > 12000) {
        reject(new Error("The secure card form did not load. Check your connection and refresh the page."));
        return;
      }
      window.setTimeout(tick, 100);
    };
    tick();
  });
}

form?.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (state.submitting || !known) return;
  setError("");
  if (!state.bookingEnabled) {
    setError(`Online requests are not connected yet. Email ${window.IWM.supportEmail}.`);
    return;
  }
  if (!state.quote) {
    setError("Wait for the price to load, then send the request.");
    return;
  }
  if (state.quote.checkIn !== checkIn.value || state.quote.checkOut !== checkOut.value || String(state.quote.guests) !== String(guests.value)) {
    setError("Those dates changed. Review the updated price, then request again.");
    await refreshQuote();
    return;
  }
  const guest = {
    firstName: document.getElementById("guest-first").value.trim(),
    lastName: document.getElementById("guest-last").value.trim(),
    email: document.getElementById("guest-email").value.trim(),
    phone: document.getElementById("guest-phone").value.trim(),
  };
  if (!guest.firstName || !guest.lastName || !guest.email || !guest.phone) {
    setError("Enter your first name, last name, email, and phone.");
    return;
  }
  state.submitting = true;
  submit.disabled = true;
  const quote = state.quote;
  try {
    const sdk = await waitForSdk();
    const tokenResult = await sdk.submit({
      amount: Number(quote.total),
      currency: quote.currency || "USD",
      listingId: quote.listingId,
      quoteId: quote.quoteId,
      guest,
      apiVersion: "v3",
      method: "verify",
    });
    const ccToken = extractPaymentMethodId(tokenResult);
    if (!ccToken) {
      setError("The card form did not return a usable payment token. Check the card and try again. Your request was not sent.");
      return;
    }
    const { response, data } = await postJson("/api/inquiry", {
      listing: slug,
      quoteId: quote.quoteId,
      ratePlanId: quote.ratePlanId,
      ccToken,
      guest,
      notes: document.getElementById("guest-notes").value,
    });
    if (!response.ok || !data?.ok) {
      state.quote = null;
      cardReady = false;
      try { await window.guestyTokenization.destroy(); } catch { /* a fresh form is rendered next */ }
      await refreshQuote();
      setError(data?.message || "We could not submit the request. Your card was not reused. Review the new price, enter the card again, and try once more.");
      return;
    }
    showConfirmation(data, guest.email);
  } catch (err) {
    const message = err && typeof err === "object" && "message" in err ? String(err.message) : "";
    setError(message && message.length < 240 ? message : "We could not save the card. Check the details and try again. Your request was not sent.");
  } finally {
    state.submitting = false;
    submit.disabled = !state.bookingEnabled;
  }
});

function showConfirmation(data, email) {
  flow.hidden = true;
  confirmation.hidden = false;
  const statusText = data.status === "reserved" ? "Reserved" : data.status || "Received";
  document.getElementById("confirm-status").textContent = `Status: ${statusText}`;
  const code = document.getElementById("confirm-code");
  if (data.confirmationCode) {
    code.textContent = `Confirmation code ${data.confirmationCode}`;
  } else if (data.reservationId) {
    code.textContent = `Reference ${data.reservationId}`;
  } else {
    code.textContent = "";
  }
  document.getElementById("confirm-body").textContent = `Your card is saved for this request. The iWantMiami team will email ${email} once it is approved.`;
  const dates = document.getElementById("confirm-dates");
  dates.textContent = `${title.textContent} · ${prettyDate(checkIn.value)} – ${prettyDate(checkOut.value)} · ${guests.value} guests`;
  confirmation.scrollIntoView({ block: "start" });
}
