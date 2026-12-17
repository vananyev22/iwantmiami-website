declare const Netlify: { env: { get(name: string): string | undefined } } | undefined;

export function env(name: string): string | undefined {
  if (typeof Netlify !== "undefined" && Netlify?.env && typeof Netlify.env.get === "function") {
    const value = Netlify.env.get(name);
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  const fromProcess = process.env[name];
  if (typeof fromProcess === "string" && fromProcess.trim()) return fromProcess.trim();
  return undefined;
}

const HOLD_HOURS = new Set([-1, 12, 24, 36, 48, 72]);

export function inquiryHoldHours(envGet: (name: string) => string | undefined = env): number {
  const raw = envGet("GUESTY_INQUIRY_HOLD_HOURS");
  if (!raw) return 48;
  const parsed = Number(raw);
  return HOLD_HOURS.has(parsed) ? parsed : 48;
}

export function tokenFetchBlocked(envGet: (name: string) => string | undefined = env): boolean {
  const dev = process.env.NETLIFY_DEV === "true" || process.env.CONTEXT === "dev";
  if (!dev) return false;
  return envGet("GUESTY_BE_ALLOW_TOKEN_FETCH") !== "true";
}

export function bookingCredentialsConfigured(envGet: (name: string) => string | undefined = env): boolean {
  return Boolean(envGet("GUESTY_BE_CLIENT_ID") && envGet("GUESTY_BE_CLIENT_SECRET"));
}
