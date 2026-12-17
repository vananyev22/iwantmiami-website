import assert from "node:assert/strict";
import { test } from "node:test";
import { ConfigError } from "../netlify/functions/lib/errors.mts";
import { createGuestyTokenSource, requestGuestyToken } from "../netlify/functions/lib/guesty.mts";
import { createTokenCache, type CachedToken } from "../netlify/functions/lib/token-cache.mts";

const DAY = 86_400_000;

function cache(options: {
  now?: () => number;
  read?: () => Promise<CachedToken | null>;
  write?: (token: CachedToken) => Promise<void>;
  fetchToken?: () => Promise<{ access_token: string; expires_in?: number }>;
}) {
  const calls = { fetch: 0, read: 0, write: 0 };
  const store = createTokenCache({
    now: options.now ?? (() => 1_700_000_000_000),
    read: async () => {
      calls.read += 1;
      return options.read ? options.read() : null;
    },
    write: async (token) => {
      calls.write += 1;
      if (options.write) await options.write(token);
    },
    fetchToken: async () => {
      calls.fetch += 1;
      return options.fetchToken ? options.fetchToken() : { access_token: "cached-token", expires_in: 86_400 };
    },
  });
  return { store, calls };
}

test("a fresh memory token is reused", async () => {
  const { store, calls } = cache({});
  assert.equal(await store.getAccessToken(), "cached-token");
  assert.equal(await store.getAccessToken(), "cached-token");
  assert.equal(calls.fetch, 1);
  assert.equal(calls.read, 1);
});

test("a blob token with two hours left on a 24 hour lifetime is not refreshed", async () => {
  const now = 1_700_000_000_000;
  const { store, calls } = cache({
    now: () => now,
    read: async () => ({ accessToken: "blob-token", fetchedAt: now + 2 * 3_600_000 - DAY, expiresAt: now + 2 * 3_600_000 }),
  });
  assert.equal(await store.getAccessToken(), "blob-token");
  assert.equal(calls.fetch, 0);
});

test("thirty minutes left on a 24 hour token is refreshed", async () => {
  const now = 1_700_000_000_000;
  const { store, calls } = cache({
    now: () => now,
    read: async () => ({ accessToken: "old-token", fetchedAt: now + 30 * 60_000 - DAY, expiresAt: now + 30 * 60_000 }),
  });
  assert.equal(await store.getAccessToken(), "cached-token");
  assert.equal(calls.fetch, 1);
});

test("two hours left on a two hour token stays cached", async () => {
  const now = 1_700_000_000_000;
  const { store, calls } = cache({
    now: () => now,
    read: async () => ({ accessToken: "short-token", fetchedAt: now, expiresAt: now + 2 * 3_600_000 }),
  });
  assert.equal(await store.getAccessToken(), "short-token");
  assert.equal(calls.fetch, 0);
});

test("a blob read failure falls back to one fetch and then memory", async () => {
  const { store, calls } = cache({
    read: async () => {
      throw new Error("blobs down");
    },
  });
  assert.equal(await store.getAccessToken(), "cached-token");
  assert.equal(await store.getAccessToken(), "cached-token");
  assert.equal(calls.fetch, 1);
  assert.equal(calls.read, 1);
});

test("a blob write failure still returns the token", async () => {
  const { store } = cache({
    write: async () => {
      throw new Error("blobs down");
    },
  });
  assert.equal(await store.getAccessToken(), "cached-token");
});

test("concurrent readers share one token fetch", async () => {
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let fetches = 0;
  const { store } = cache({
    fetchToken: async () => {
      fetches += 1;
      await gate;
      return { access_token: "shared", expires_in: 86_400 };
    },
  });
  const first = store.getAccessToken();
  const second = store.getAccessToken();
  release();
  const [a, b] = await Promise.all([first, second]);
  assert.equal(a, "shared");
  assert.equal(b, "shared");
  assert.equal(fetches, 1);
});

test("the token request is form encoded and keeps the secret out of the URL", async () => {
  let seenUrl = "";
  let seenBody = "";
  const token = await requestGuestyToken(
    async (url, init) => {
      seenUrl = String(url);
      seenBody = init?.body instanceof URLSearchParams ? init.body.toString() : String(init?.body ?? "");
      return new Response(JSON.stringify({ access_token: "abc", expires_in: 86_400 }), { status: 200 });
    },
    (name) => (name === "GUESTY_BE_CLIENT_ID" ? "client-id" : name === "GUESTY_BE_CLIENT_SECRET" ? "test-secret" : undefined),
  );
  assert.equal(token.access_token, "abc");
  assert.equal(seenUrl, "https://booking.guesty.com/oauth2/token");
  assert.equal(seenUrl.includes("test-secret"), false);
  assert.match(seenBody, /grant_type=client_credentials/);
  assert.match(seenBody, /scope=booking_engine%3Aapi/);
  assert.match(seenBody, /client_secret=test-secret/);
});

test("local development refuses a token fetch before the network", async () => {
  let called = false;
  const source = createGuestyTokenSource({
    isDev: () => true,
    envGet: (name) => (name.startsWith("GUESTY_BE_CLIENT") ? "present" : undefined),
    fetchImpl: async () => {
      called = true;
      return new Response("no");
    },
  });
  await assert.rejects(
    () => source.fetchToken(),
    (error: unknown) => error instanceof ConfigError,
  );
  assert.equal(called, false);
  assert.equal(source.count(), 0);
});

test("missing credentials do not call the network", async () => {
  let called = false;
  const source = createGuestyTokenSource({
    isDev: () => false,
    envGet: () => undefined,
    fetchImpl: async () => {
      called = true;
      throw new Error("network");
    },
  });
  await assert.rejects(() => source.fetchToken(), (error: unknown) => error instanceof ConfigError);
  assert.equal(called, false);
});

test("the per-session token budget stops at the cap", async () => {
  let fetches = 0;
  const source = createGuestyTokenSource({
    maxFetches: 2,
    isDev: () => false,
    envGet: (name) => (name.startsWith("GUESTY_BE_CLIENT") ? "present" : undefined),
    fetchImpl: async () => {
      fetches += 1;
      return new Response(JSON.stringify({ access_token: "t", expires_in: 100 }), { status: 200 });
    },
  });
  await source.fetchToken();
  await source.fetchToken();
  await assert.rejects(() => source.fetchToken());
  assert.equal(fetches, 2);
  assert.equal(source.count(), 2);
});
