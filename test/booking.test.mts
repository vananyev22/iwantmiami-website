import assert from "node:assert/strict";
import { test } from "node:test";
import { handleAvailability } from "../netlify/functions/lib/availability.mts";
import { ConfigError } from "../netlify/functions/lib/errors.mts";
import { createGuestyClient } from "../netlify/functions/lib/guesty.mts";
import { handleInquiry, resetSubmittedQuotes } from "../netlify/functions/lib/inquiry.mts";
import { handleQuote } from "../netlify/functions/lib/quote.mts";
import { handleReviews } from "../netlify/functions/lib/reviews.mts";
import { createTokenCache } from "../netlify/functions/lib/token-cache.mts";
import { miamiToday } from "../netlify/functions/lib/dates.mts";

const NOW = new Date("2026-04-01T15:00:00Z");
const VERDANT = "6ad2dbc52015c00012f91eaf";
const QUOTE_ID = "507f1f77bcf86cd799439011";
const RATE_ID = "607f1f77bcf86cd799439012";

function availabilityRequest(query: string) {
  return new Request(`https://iwantmiami.netlify.app/api/availability?${query}`);
}

test("Miami's calendar date follows America/New_York", () => {
  assert.equal(miamiToday(new Date("2026-01-15T04:30:00Z")), "2026-01-14");
  assert.equal(miamiToday(NOW), "2026-04-01");
});

test("search prices an available home and explains a minimum stay", async () => {
  let calendarCalls = 0;
  const response = await handleAvailability(
    availabilityRequest("checkIn=2026-04-10&checkOut=2026-04-13&guests=4"),
    {
      now: () => NOW,
      client: {
        searchListings: async (input) => {
          assert.equal(input.guests, 4);
          return {
            results: [
              {
                _id: VERDANT,
                totalPrice: 4700.8,
                nightlyRates: { "2026-04-10": 1195, "2026-04-11": 1495, "2026-04-12": 1495 },
              },
            ],
          };
        },
        calendar: async () => {
          calendarCalls += 1;
          return {
            days: [
              { date: "2026-04-10", status: "available", minNights: 4 },
              { date: "2026-04-11", status: "available" },
              { date: "2026-04-12", status: "available" },
              { date: "2026-04-13", status: "available" },
            ],
          };
        },
      },
    },
  );
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(calendarCalls, 1);
  const verdant = body.listings.find((listing: { slug: string }) => listing.slug === "verdant");
  const monarch = body.listings.find((listing: { slug: string }) => listing.slug === "monarch");
  assert.equal(verdant.available, true);
  assert.equal(verdant.totalPrice, 4700.8);
  assert.equal(verdant.nightlyAverage, 1395);
  assert.equal(verdant.href.includes("checkIn=2026-04-10"), true);
  assert.equal("listingId" in verdant, false);
  assert.equal(monarch.available, false);
  assert.equal(monarch.code, "minimum_stay");
  assert.match(monarch.message, /4/);
});

test("too many guests never calls Guesty", async () => {
  let searches = 0;
  const response = await handleAvailability(availabilityRequest("checkIn=2026-04-10&checkOut=2026-04-13&guests=13"), {
    now: () => NOW,
    client: {
      searchListings: async () => {
        searches += 1;
        return { results: [] };
      },
      calendar: async () => {
        throw new Error("calendar");
      },
    },
  });
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(searches, 0);
  assert.equal(body.listings.every((listing: { code: string }) => listing.code === "occupancy"), true);
});

test("missing credentials return a clear not-configured response", async () => {
  let calendars = 0;
  const response = await handleAvailability(availabilityRequest("checkIn=2026-04-10&checkOut=2026-04-13"), {
    now: () => NOW,
    client: {
      searchListings: async () => {
        throw new ConfigError("Live availability is not connected yet. Email support@iwantmiami.com and we will check these dates for you.");
      },
      calendar: async () => {
        calendars += 1;
        return { days: [] };
      },
    },
  });
  const body = await response.json();
  assert.equal(response.status, 503);
  assert.equal(body.code, "not_configured");
  assert.equal(calendars, 0);
});

function quoteFixture(plans: unknown[]) {
  return { _id: QUOTE_ID, rates: { ratePlans: plans } };
}

function plan(id: string, total: number, invoiceItems: unknown[]) {
  return {
    _id: id,
    name: "Standard",
    cancellationPolicy: ["Free cancellation 5 days before check-in", "After that, the first night is non-refundable."],
    money: { currency: "USD", hostPayout: total, invoiceItems },
  };
}

const invoice = [
  { title: "Accommodation fare", amount: 3585, normalType: "AF" },
  { title: "Cleaning fee", amount: 495, normalType: "CF" },
  { title: "Damage Waiver Fee", amount: 80, normalType: "AFE" },
  { title: "Florida State Sales Tax", amount: 249.6, normalType: "TAX" },
  { title: "Miami Dade Surtax", amount: 41.6, normalType: "TAX" },
  { title: "Miami Dade Convention and Tourist Tax", amount: 249.6, normalType: "TAX" },
];

function quoteRequest(body: unknown) {
  return new Request("https://iwantmiami.netlify.app/api/quote", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

test("a quote returns the itemized total and payment schedule", async () => {
  let payoutTotal = 0;
  const response = await handleQuote(
    quoteRequest({ listing: "verdant", checkIn: "2026-04-10", checkOut: "2026-04-13", guests: 4 }),
    {
      now: () => NOW,
      client: {
        createQuote: async () => quoteFixture([plan(RATE_ID, 4700.8, invoice)]),
        payouts: async (input) => {
          payoutTotal = input.total;
          return {
            payments: [
              { type: "PAYMENT", amount: 940.16, whenContext: "confirmedAt" },
              { type: "PAYMENT", amount: 3760.64, whenContext: "checkIn", date: "2026-04-10" },
            ],
            holds: [],
          };
        },
      },
    },
  );
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.quoteId, QUOTE_ID);
  assert.equal(body.ratePlanId, RATE_ID);
  assert.equal(body.total, 4700.8);
  assert.equal(body.nightlyAverage, 1195);
  assert.equal(payoutTotal, 4700.8);
  assert.deepEqual(
    body.lineItems.map((item: { type: string; amount: number }) => [item.type, item.amount]),
    [
      ["accommodation", 3585],
      ["cleaning", 495],
      ["damage_waiver", 80],
      ["tax", 249.6],
      ["tax", 41.6],
      ["tax", 249.6],
    ],
  );
  assert.equal(body.cancellationPolicy.length, 2);
  assert.equal(body.paymentSchedule.payments[0].whenContext, "confirmedAt");
});

test("the cheaper rate plan is selected", async () => {
  const response = await handleQuote(
    quoteRequest({ listing: "monarch", checkIn: "2026-04-10", checkOut: "2026-04-13", guests: 2 }),
    {
      now: () => NOW,
      client: {
        createQuote: async () =>
          quoteFixture([
            plan(RATE_ID, 4700.8, invoice),
            plan("707f1f77bcf86cd799439099", 4100, [{ title: "Accommodation fare", amount: 4100, normalType: "AF" }]),
          ]),
        payouts: async () => ({ payments: [], holds: [] }),
      },
    },
  );
  const body = await response.json();
  assert.equal(body.ratePlanId, "707f1f77bcf86cd799439099");
  assert.equal(body.total, 4100);
  assert.equal(body.ratePlanCount, 2);
});

test("summary money fields are used when invoice lines are empty", async () => {
  const response = await handleQuote(
    quoteRequest({ listing: "verdant", checkIn: "2026-04-10", checkOut: "2026-04-13", guests: 2, coupon: "SAVE10" }),
    {
      now: () => NOW,
      client: {
        createQuote: async (body) => {
          assert.equal(body.coupons, "SAVE10");
          return quoteFixture([
            {
              _id: RATE_ID,
              money: {
                currency: "USD",
                hostPayout: 2000,
                fareAccommodation: 1500,
                fareCleaning: 495,
                totalFees: 80,
                totalTaxes: 200,
                invoiceItems: [],
              },
            },
          ]);
        },
        payouts: async () => {
          throw new Error("payouts down");
        },
      },
    },
  );
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.paymentSchedule, null);
  assert.equal(body.couponRequested, true);
  assert.equal(body.couponApplied, false);
  assert.deepEqual(
    body.lineItems.map((item: { label: string }) => item.label),
    ["Accommodation", "Cleaning fee", "Fees", "Taxes"],
  );
});

const guest = { firstName: "Ana", lastName: "Lopez", email: "Ana@Example.com", phone: "+1 305 555 0100" };

function inquiryRequest(body: unknown) {
  return new Request("https://iwantmiami.netlify.app/api/inquiry", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

test("an inquiry submits a fresh card token and returns the confirmation", async () => {
  resetSubmittedQuotes();
  let calls = 0;
  const seen: { quoteId: string; body: Record<string, unknown> }[] = [];
  const response = await handleInquiry(
    inquiryRequest({
      listing: "verdant",
      quoteId: QUOTE_ID,
      ratePlanId: RATE_ID,
      ccToken: "pm_cardtest123",
      guest,
      notes: "Arriving after 6",
    }),
    {
      holdHours: 48,
      client: {
        createInquiry: async (quoteId, body) => {
          calls += 1;
          seen.push({ quoteId, body });
          return { status: "reserved", confirmationCode: "HM-1234", _id: "res12345678" };
        },
      },
    },
  );
  const again = await handleInquiry(
    inquiryRequest({
      listing: "verdant",
      quoteId: QUOTE_ID,
      ratePlanId: RATE_ID,
      ccToken: "pm_cardtest456",
      guest,
    }),
    { holdHours: 48, client: { createInquiry: async () => ({ status: "reserved" }) } },
  );
  const body = await response.json();
  const reused = await again.json();
  assert.equal(body.status, "reserved");
  assert.equal(body.confirmationCode, "HM-1234");
  assert.equal(body.reservationId, "res12345678");
  const captured = seen[0];
  assert.equal(captured?.quoteId, QUOTE_ID);
  assert.equal(String(captured?.body.ccToken).startsWith("pm_"), true);
  assert.equal(captured?.body.ratePlanId, RATE_ID);
  assert.equal(captured?.body.reservedUntil, 48);
  assert.deepEqual(captured?.body.notes, { guest: "Arriving after 6" });
  assert.equal((captured?.body.guest as { email: string }).email, "ana@example.com");
  assert.equal(calls, 1);
  assert.equal(again.status, 409);
  assert.equal(reused.code, "quote_reused");
});

test("a non payment-method token and a card number in notes are rejected", async () => {
  resetSubmittedQuotes();
  let calls = 0;
  const client = {
    createInquiry: async () => {
      calls += 1;
      return { status: "reserved" };
    },
  };
  const token = await handleInquiry(
    inquiryRequest({ listing: "verdant", quoteId: QUOTE_ID, ratePlanId: RATE_ID, ccToken: "tok_card", guest }),
    { client },
  );
  const notes = await handleInquiry(
    inquiryRequest({
      listing: "verdant",
      quoteId: QUOTE_ID,
      ratePlanId: RATE_ID,
      ccToken: "pm_cardtest123",
      guest,
      notes: "card 4111111111111111",
    }),
    { client },
  );
  assert.equal(token.status, 400);
  assert.equal(notes.status, 400);
  assert.equal(calls, 0);
});

test("a declined inquiry and an empty response are failures", async () => {
  resetSubmittedQuotes();
  const declined = await handleInquiry(
    inquiryRequest({ listing: "verdant", quoteId: QUOTE_ID, ratePlanId: RATE_ID, ccToken: "pm_cardtest123", guest }),
    { client: { createInquiry: async () => ({ status: "declined", _id: "abc1234567" }) } },
  );
  resetSubmittedQuotes();
  const empty = await handleInquiry(
    inquiryRequest({ listing: "monarch", quoteId: "607f1f77bcf86cd799439013", ratePlanId: RATE_ID, ccToken: "pm_cardtest123", guest }),
    { client: { createInquiry: async () => ({}) } },
  );
  assert.equal(declined.status, 422);
  assert.equal(empty.status, 502);
});

test("a configuration failure does not consume the quote", async () => {
  resetSubmittedQuotes();
  let calls = 0;
  const client = {
    createInquiry: async () => {
      calls += 1;
      if (calls === 1) throw new ConfigError("Live availability is not connected yet.");
      return { status: "inquiry", confirmationCode: "GY-88", _id: "res99999999" };
    },
  };
  const payload = { listing: "verdant", quoteId: "707f1f77bcf86cd799439014", ratePlanId: RATE_ID, ccToken: "pm_cardtest123", guest };
  const first = await handleInquiry(inquiryRequest(payload), { client });
  const second = await handleInquiry(inquiryRequest(payload), { client });
  const body = await second.json();
  assert.equal(first.status, 503);
  assert.equal(second.status, 200);
  assert.equal(body.status, "inquiry");
  assert.equal(calls, 2);
});

test("reviews merge live results and drop private text", async () => {
  const response = await handleReviews(new Request("https://iwantmiami.netlify.app/api/reviews?listing=verdant"), {
    client: {
      fetchReviews: async () => ({
        results: [
          {
            _id: VERDANT,
            reviews: [
              {
                reviewerFirstName: "Ava",
                rating: 5,
                date: "2026-12-01",
                text: "Quiet house and a lovely pool.",
              },
              { reviewerFirstName: "Pat", rating: 5, date: "2026-12-02", text: "The door code is 1234" },
            ],
          },
        ],
      }),
    },
  });
  const body = await response.json();
  const names = body.reviews.map((review: { reviewerFirstName: string }) => review.reviewerFirstName);
  assert.deepEqual(names, ["Ava", "Michael"]);
  assert.equal(body.source, "live");
  assert.equal(names.includes("Pat"), false);
});

test("a just-issued 401 does not fetch another token", async () => {
  const now = Date.parse("2026-04-01T15:00:00Z");
  let tokenFetches = 0;
  let apiCalls = 0;
  const cache = createTokenCache({
    now: () => now,
    read: async () => null,
    write: async () => {},
    fetchToken: async () => {
      tokenFetches += 1;
      return { access_token: "fresh", expires_in: 86_400 };
    },
  });
  const client = createGuestyClient({
    cache,
    now: () => now,
    fetchImpl: async () => {
      apiCalls += 1;
      return new Response(JSON.stringify({ message: "unauthorized" }), { status: 401 });
    },
  });
  await assert.rejects(() => client.searchListings({ checkIn: "2026-04-10", checkOut: "2026-04-13" }));
  assert.equal(tokenFetches, 1);
  assert.equal(apiCalls, 1);
});

test("an older 401 refreshes once and retries the listing call", async () => {
  let now = Date.parse("2026-04-01T15:00:00Z");
  let tokenFetches = 0;
  let apiCalls = 0;
  let seen = "";
  const cache = createTokenCache({
    now: () => now,
    read: async () => null,
    write: async () => {},
    fetchToken: async () => {
      tokenFetches += 1;
      return { access_token: `token-${tokenFetches}`, expires_in: 86_400 };
    },
  });
  await cache.getAccessToken();
  now += 6 * 60 * 1000;
  const client = createGuestyClient({
    cache,
    now: () => now,
    fetchImpl: async (url) => {
      apiCalls += 1;
      seen = String(url);
      if (apiCalls === 1) return new Response("{}", { status: 401 });
      return new Response(JSON.stringify({ results: [] }), { status: 200 });
    },
  });
  const result = await client.searchListings({ checkIn: "2026-04-10", checkOut: "2026-04-13", guests: 2 });
  assert.deepEqual(result, { results: [] });
  assert.equal(tokenFetches, 2);
  assert.equal(apiCalls, 2);
  assert.match(seen, /^https:\/\/booking\.guesty\.com\/api\/listings\?/);
  assert.match(seen, /minOccupancy=2/);
  assert.equal(seen.includes("secret"), false);
});
