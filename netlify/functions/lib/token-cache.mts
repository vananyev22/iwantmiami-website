export type CachedToken = {
  accessToken: string;
  expiresAt: number;
  fetchedAt: number;
};

export type TokenResponse = {
  access_token: string;
  expires_in?: number;
};

export type TokenCacheDeps = {
  now: () => number;
  read: () => Promise<CachedToken | null>;
  write: (token: CachedToken) => Promise<void>;
  fetchToken: () => Promise<TokenResponse>;
  /** Refresh when less than this remains, capped at half the token lifetime. Default 1 hour. */
  refreshWindowMs?: number;
};

export type TokenCache = {
  getAccessToken(options?: { force?: boolean }): Promise<string>;
  snapshot(): { fetchedAt: number; expiresAt: number } | null;
};

/**
 * Guesty issues at most 5 Booking Engine tokens per day and each token lasts 24 hours.
 * This cache reuses a token until it is inside the refresh window. It never calls the
 * token endpoint just because a booking request arrived.
 */
export function createTokenCache(deps: TokenCacheDeps): TokenCache {
  let memory: CachedToken | null = null;
  let inflight: Promise<string> | null = null;

  function freshEnough(token: CachedToken | null, now: number): token is CachedToken {
    if (!token?.accessToken || !Number.isFinite(token.expiresAt) || !Number.isFinite(token.fetchedAt)) return false;
    const lifetime = Math.max(0, token.expiresAt - token.fetchedAt);
    const windowMs = Math.min(deps.refreshWindowMs ?? 3_600_000, Math.max(60_000, lifetime / 2));
    return token.expiresAt - now > windowMs;
  }

  async function load(force: boolean): Promise<string> {
    const now = deps.now();
    if (!force && freshEnough(memory, now)) return memory.accessToken;
    if (!force) {
      try {
        const stored = await deps.read();
        if (freshEnough(stored, deps.now())) {
          memory = stored;
          return stored.accessToken;
        }
      } catch {
        if (freshEnough(memory, deps.now())) return memory.accessToken;
      }
    }

    const response = await deps.fetchToken();
    const accessToken = response?.access_token;
    if (!accessToken) throw new Error("Guesty did not return an access token.");
    const fetchedAt = deps.now();
    const expiresIn = Number(response.expires_in);
    const ttlMs = Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn * 1000 : 86_400_000;
    const next: CachedToken = { accessToken, fetchedAt, expiresAt: fetchedAt + ttlMs };
    memory = next;
    try {
      await deps.write(next);
    } catch {
      // The in-memory copy still serves this instance when Blobs is unavailable.
    }
    return accessToken;
  }

  return {
    async getAccessToken(options?: { force?: boolean }): Promise<string> {
      const force = options?.force === true;
      if (!force && freshEnough(memory, deps.now())) return memory.accessToken;
      if (!force && inflight) return inflight;
      const run = load(force).finally(() => {
        if (inflight === run) inflight = null;
      });
      if (!force) inflight = run;
      return run;
    },
    snapshot() {
      if (!memory) return null;
      return { fetchedAt: memory.fetchedAt, expiresAt: memory.expiresAt };
    },
  };
}
