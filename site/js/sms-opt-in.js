import { initNav } from "./nav.js";

initNav();

const form = document.getElementById("sms-opt-in-form");
const confirmation = document.getElementById("sms-opt-in-confirm");
const error = document.getElementById("sms-opt-in-error");

function showError(message) {
  if (!error) return;
  error.hidden = false;
  error.textContent = message;
}

form?.addEventListener("submit", (event) => {
  event.preventDefault();
  if (error) error.hidden = true;

  const name = String(form.fullName?.value || "").trim();
  const phone = String(form.phone?.value || "").trim();
  const consent = Boolean(form.consent?.checked);
  const digits = phone.replace(/\D/g, "");

  if (!name) {
    showError("Enter your full name.");
    form.fullName?.focus();
    return;
  }
  if (digits.length < 10) {
    showError("Enter a valid mobile phone number.");
    form.phone?.focus();
    return;
  }
  if (!consent) {
    showError("Check the opt-in box to receive operational SMS messages.");
    form.consent?.focus();
    return;
  }

  form.hidden = true;
  if (confirmation) {
    confirmation.hidden = false;
    confirmation.focus();
  }
});
