import { getStore } from "@netlify/blobs";
import { ConfigError, GuestyError } from "./errors.mts";
import { env } from "./env.mts";
import { supportFailure } from "./http.mts";
import { createTokenCache, type CachedToken, type TokenCache } from "./token-cache.mts";

const TOKEN_STORE = "guesty-be-tokens";
const TOKEN_KEY = "access-token";
const API_ORIGIN = "https://booking.guesty.com";

export type GuestyClient = {
  searchListings(input: { checkIn: string; checkOut: string; guests?: number }): Promise<unknown>;
  calendar(listingId: string, from: string, to: string): Promise<unknown>;
  createQuote(body: Record<string, unknown>): Promise<unknown>;
  payouts(input: { listingId: string; checkIn: string; checkOut: string; total: number }): Promise<unknown>;
  createInquiry(quoteId: string, body: Record<string, unknown>): Promise<unknown>;
  fetchReviews(): Promise<unknown>;
};

type EnvGet = (name: string) => string | undefined;

export function createGuestyTokenSource(options?: {
  fetchImpl?: typeof fetch;
  envGet?: EnvGet;
  maxFetches?: number;
  isDev?: () => boolean;
}) {
  let fetches = 0;
  const maxFetches = options?.maxFetches ?? 3;
  const envGet = options?.envGet ?? env;
  const fetchImpl = options?.fetchImpl ?? fetch;
  const isDev = options?.isDev ?? (() => process.env.NETLIFY_DEV === "true" || process.env.CONTEXT === "dev");

  return {
    count: () => fetches,
    async fetchToken() {
      if (isDev() && envGet("GUESTY_BE_ALLOW_TOKEN_FETCH") !== "true") {
        throw new ConfigError(
          "Live Guesty calls are turned off in local development so the daily token limit stays intact. Set GUESTY_BE_ALLOW_TOKEN_FETCH=true to enable them for this session.",
        );
      }
      if (!envGet("GUESTY_BE_CLIENT_ID") || !envGet("GUESTY_BE_CLIENT_SECRET")) {
        throw new ConfigError(
          "Live availability is not connected yet. Email support@iwantmiami.com and we will check these dates for you.",
        );
      }
      if (fetches >= maxFetches) {
        throw new GuestyError(
          "Booking authentication is paused in this session to protect the daily token limit. Please try again shortly.",
          503,
          "token_budget",
        );
      }
      fetches += 1;
      return requestGuestyToken(fetchImpl, envGet);
    },
  };
}

export async function requestGuestyToken(fetchImpl: typeof fetch, envGet: EnvGet) {
  const clientId = envGet("GUESTY_BE_CLIENT_ID");
  const clientSecret = envGet("GUESTY_BE_CLIENT_SECRET");
  if (!clientId || !clientSecret) {
    throw new ConfigError(
      "Live availability is not connected yet. Email support@iwantmiami.com and we will check these dates for you.",
    );
  }
  const body = new URLSearchParams({
    grant_type: "client_credentials",
    scope: "booking_engine:api",
    client_id: clientId,
    client_secret: clientSecret,
  });
  let response: Response;
  try {
    response = await fetchImpl(`${API_ORIGIN}/oauth2/token`, {
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": "application/x-www-form-urlencoded",
      },
      body,
    });
  } catch {
    throw new GuestyError(
      "We could not reach the booking service. Please try again, or email support@iwantmiami.com.",
      502,
      "network",
    );
  }
  if (response.status === 429) {
    throw new GuestyError(
      "The booking service is busy. Please try again later, or email support@iwantmiami.com.",
      429,
      "rate_limit",
    );
  }
  if (!response.ok) {
    throw new GuestyError(
      "We could not reach the booking service. Please try again, or email support@iwantmiami.com.",
      502,
      "unauthorized",
    );
  }
  const parsed = (await response.json()) as { access_token?: string; expires_in?: number };
  if (!parsed.access_token) {
    throw new GuestyError(
      "We could not reach the booking service. Please try again, or email support@iwantmiami.com.",
      502,
      "unauthorized",
    );
  }
  return { access_token: parsed.access_token, expires_in: Number(parsed.expires_in) || 86_400 };
}

/**
 * Site-wide on purpose. A deploy-scoped store would miss the token other deploys
 * already cached and would spend another of the 5 daily token requests.
 * Previews share this cache. Do not delete the key to "reset" a preview.
 */
export async function readTokenBlob(): Promise<CachedToken | null> {
  const store = getStore({ name: TOKEN_STORE, consistency: "strong" });
  const value = await store.get(TOKEN_KEY, { type: "json" });
  if (!value || typeof value !== "object") return null;
  const row = value as Partial<CachedToken>;
  if (typeof row.accessToken !== "string" || typeof row.expiresAt !== "number") return null;
  return {
    accessToken: row.accessToken,
    expiresAt: row.expiresAt,
    fetchedAt: typeof row.fetchedAt === "number" ? row.fetchedAt : row.expiresAt - 86_400_000,
  };
}

export async function writeTokenBlob(token: CachedToken): Promise<void> {
  const store = getStore({ name: TOKEN_STORE, consistency: "strong" });
  await store.setJSON(TOKEN_KEY, {
    accessToken: token.accessToken,
    expiresAt: token.expiresAt,
    fetchedAt: token.fetchedAt,
  });
}

let singletonCache: TokenCache | null = null;

export function productionTokenCache(): TokenCache {
  if (!singletonCache) {
    const source = createGuestyTokenSource();
    singletonCache = createTokenCache({
      now: () => Date.now(),
      read: readTokenBlob,
      write: writeTokenBlob,
      fetchToken: () => source.fetchToken(),
    });
  }
  return singletonCache;
}

export function resetGuestyForTests(): void {
  singletonCache = null;
}

export function createGuestyClient(options: {
  cache: TokenCache;
  fetchImpl?: typeof fetch;
  now?: () => number;
}): GuestyClient {
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? (() => Date.now());

  async function request(
    pathname: string,
    query: Record<string, string> | null,
    body: unknown | undefined,
    allowRetry: boolean,
  ): Promise<unknown> {
    const token = await options.cache.getAccessToken();
    const url = new URL(pathname, API_ORIGIN);
    if (query) {
      for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
    }
    const headers: Record<string, string> = {
      accept: "application/json",
      authorization: `Bearer ${token}`,
    };
    const init: RequestInit = { method: body === undefined ? "GET" : "POST", headers };
    if (body !== undefined) {
      headers["content-type"] = "application/json";
      init.body = JSON.stringify(body);
    }
    if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
      init.signal = AbortSignal.timeout(20_000);
    }

    let response: Response;
    try {
      response = await fetchImpl(url, init);
    } catch (error) {
      if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
        throw new GuestyError("The booking service took too long to respond. Please try again.", 504, "timeout");
      }
      throw new GuestyError(
        "We could not reach the booking service. Please try again, or email support@iwantmiami.com.",
        502,
        "network",
      );
    }

    if (response.status === 401 && allowRetry) {
      const snapshot = options.cache.snapshot();
      const age = snapshot ? now() - snapshot.fetchedAt : Number.POSITIVE_INFINITY;
      if (age > 5 * 60 * 1000) {
        await options.cache.getAccessToken({ force: true });
        return request(pathname, query, body, false);
      }
    }

    const parsed = await parseBody(response);
    if (!response.ok) throw supportFailure(response.status, parsed);
    return parsed;
  }

  return {
    searchListings({ checkIn, checkOut, guests }) {
      const query: Record<string, string> = {
        checkIn,
        checkOut,
        limit: "20",
        fields: "_id title accommodates bedrooms bathrooms totalPrice nightlyRates",
      };
      if (guests) query.minOccupancy = String(guests);
      return request("/api/listings", query, undefined, true);
    },
    calendar(listingId, from, to) {
      return request(`/api/listings/${encodeURIComponent(listingId)}/calendar`, { from, to }, undefined, true);
    },
    createQuote(body) {
      return request("/api/reservations/quotes", null, body, true);
    },
    payouts({ listingId, checkIn, checkOut, total }) {
      return request(
        "/api/reservations/payouts/list",
        {
          listingId,
          checkIn,
          checkOut,
          total: String(Math.round(total * 100) / 100),
          bookingType: "INQUIRY",
        },
        undefined,
        true,
      );
    },
    createInquiry(quoteId, body) {
      return request(`/api/reservations/quotes/${encodeURIComponent(quoteId)}/inquiry`, null, body, true);
    },
    fetchReviews() {
      return request("/api/listings", { limit: "20", fields: "_id reviews" }, undefined, true);
    },
  };
}

export function productionGuestyClient(): GuestyClient {
  return createGuestyClient({ cache: productionTokenCache() });
}

async function parseBody(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}
