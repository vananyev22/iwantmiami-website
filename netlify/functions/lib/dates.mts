import { InputError } from "./errors.mts";

export function parseIsoDate(value: unknown): string | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    return null;
  }
  return value;
}

export function nightsBetween(checkIn: string, checkOut: string): number {
  const start = Date.parse(`${checkIn}T00:00:00Z`);
  const end = Date.parse(`${checkOut}T00:00:00Z`);
  return Math.round((end - start) / 86_400_000);
}

export function miamiToday(now: Date): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const read = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? "";
  return `${read("year")}-${read("month")}-${read("day")}`;
}

export function parseDateRange(
  checkInRaw: unknown,
  checkOutRaw: unknown,
  now: Date,
): { checkIn: string; checkOut: string; nights: number } {
  const checkIn = parseIsoDate(checkInRaw);
  const checkOut = parseIsoDate(checkOutRaw);
  if (!checkIn || !checkOut) throw new InputError("Choose your check-in and check-out dates.");
  if (checkIn < miamiToday(now)) throw new InputError("Check-in needs to be today or later.");
  if (checkOut <= checkIn) throw new InputError("Check-out needs to be after check-in.");
  const nights = nightsBetween(checkIn, checkOut);
  if (nights > 365) throw new InputError("Choose a stay of 90 nights or fewer.");
  return { checkIn, checkOut, nights };
}

export function round2(value: number): number {
  return Math.round(value * 100) / 100;
}
