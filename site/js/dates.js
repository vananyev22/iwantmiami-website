export function iso(date) {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

export function addDays(isoDate, days) {
  const [year, month, day] = isoDate.split("-").map(Number);
  return iso(new Date(year, month - 1, day + days));
}

export function nightsBetween(checkIn, checkOut) {
  const [startYear, startMonth, startDay] = checkIn.split("-").map(Number);
  const [endYear, endMonth, endDay] = checkOut.split("-").map(Number);
  const ms = Date.UTC(endYear, endMonth - 1, endDay) - Date.UTC(startYear, startMonth - 1, startDay);
  return Math.round(ms / 86400000);
}

export function prettyDate(isoDate) {
  const [year, month, day] = isoDate.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

export function prepareDateFields(checkIn, checkOut) {
  const today = iso(new Date());
  checkIn.min = today;
  checkOut.min = addDays(today, 1);
  checkIn.addEventListener("change", () => {
    if (!checkIn.value) return;
    const next = addDays(checkIn.value, 1);
    checkOut.min = next;
    if (!checkOut.value || checkOut.value <= checkIn.value) checkOut.value = next;
  });
}

export function stayError(checkIn, checkOut, minNights, maxNights) {
  if (!checkIn || !checkOut) return "Choose your check-in and check-out dates.";
  if (checkOut <= checkIn) return "Check-out needs to be after check-in.";
  const nights = nightsBetween(checkIn, checkOut);
  if (nights < minNights) return `Stays are at least ${minNights} nights.`;
  if (nights > maxNights) return `Stays can be at most ${maxNights} nights.`;
  return "";
}
