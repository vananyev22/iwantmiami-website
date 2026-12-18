import { ConfigError, GuestyError, InputError, isHttpError } from "./errors.mts";
import { stayRestriction, stayRestrictionMessage } from "./stay-rules.mts";

export function json(data: unknown, status = 200): Response {
  return Response.json(data, {
    status,
    headers: { "cache-control": "no-store" },
  });
}

export function errorResponse(error: unknown): Response {
  if (isHttpError(error)) {
    return json({ ok: false, code: error.code, message: error.message }, error.status);
  }
  const message = error instanceof Error ? error.message : "unknown error";
  if (!/bearer|client_secret|access_token/i.test(message)) {
    console.error(message);
  } else {
    console.error("Booking request failed");
  }
  return json(
    {
      ok: false,
      code: "internal",
      message: "Something went wrong. Please try again, or email support@iwantmiami.com.",
    },
    500,
  );
}

export async function readJson(req: Request): Promise<Record<string, unknown>> {
  const declared = Number(req.headers.get("content-length") || "0");
  if (Number.isFinite(declared) && declared > 20_000) {
    throw new InputError("That request is too large.");
  }
  const text = await req.text();
  if (text.length > 20_000) throw new InputError("That request is too large.");
  if (!text.trim()) throw new InputError("Request body is required.");
  try {
    const value: unknown = JSON.parse(text);
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      throw new InputError("Request body must be a JSON object.");
    }
    return value as Record<string, unknown>;
  } catch (error) {
    if (error instanceof InputError) throw error;
    throw new InputError("Request body must be JSON.");
  }
}

export function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

export function asResults(payload: unknown): Record<string, unknown>[] {
  if (Array.isArray(payload)) return payload.filter((row) => asRecord(row)) as Record<string, unknown>[];
  const record = asRecord(payload);
  if (!record) return [];
  if (Array.isArray(record.results)) return asResults(record.results);
  if (Array.isArray(record.data)) return asResults(record.data);
  return [];
}

export function stringField(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

export function supportFailure(status: number, body: unknown): GuestyError | ConfigError {
  const raw = extractMessage(body);
  if (raw && /already fulfilled/i.test(raw)) {
    return new GuestyError(
      "This price was already used. Refresh the quote and submit the request again.",
      409,
      "quote_reused",
    );
  }
  if (status === 404) {
    return new GuestyError("That quote could not be found. Refresh the price and try again.", 404, "not_found");
  }
  if (status === 429) {
    return new GuestyError("The booking service is busy. Please wait a moment and try again.", 429, "rate_limit");
  }
  if (status === 401 || status === 403) {
    return new GuestyError(
      "We could not reach the booking service. Please try again, or email support@iwantmiami.com.",
      502,
      "unauthorized",
    );
  }
  if (raw && /coupon/i.test(raw) && safeToShow(raw)) {
    return new GuestyError("That coupon code could not be applied.", 400, "coupon");
  }
  const restriction = stayRestriction(body);
  if (restriction) {
    const described = stayRestrictionMessage(restriction);
    if (described) {
      const clientError = status >= 400 && status < 500;
      return new GuestyError(described.message, clientError ? 400 : 502, described.code);
    }
  }
  if (raw && /min(?:imum)? nights/i.test(raw) && safeToShow(raw)) {
    return new GuestyError(raw.slice(0, 180), 400, "minimum_stay");
  }
  const clientError = status >= 400 && status < 500;
  return new GuestyError(
    "We could not complete that booking request. Please try again, or email support@iwantmiami.com.",
    clientError ? 400 : 502,
    "upstream",
  );
}

function extractMessage(body: unknown): string | null {
  const record = asRecord(body);
  if (!record) return null;
  const error = asRecord(record.error);
  const errors = Array.isArray(record.errors) ? record.errors : [];
  const first = errors[0];
  const candidates = [
    record.message,
    record.error_description,
    error?.message,
    typeof record.error === "string" ? record.error : null,
    asRecord(first)?.message,
    typeof first === "string" ? first : null,
  ];
  for (const candidate of candidates) {
    if (typeof candidate === "string" && candidate.trim()) return candidate.trim();
  }
  return null;
}

function safeToShow(text: string): boolean {
  return text.length <= 180 && !/bearer|token|secret|client_|password|requi|@/i.test(text);
}
