import assert from "node:assert/strict";
import { test } from "node:test";
import { explainCalendar, handleAvailability, parseCalendar } from "../netlify/functions/lib/availability.mts";
import { ConfigError, GuestyError } from "../netlify/functions/lib/errors.mts";
import { createGuestyClient } from "../netlify/functions/lib/guesty.mts";
import { supportFailure } from "../netlify/functions/lib/http.mts";
import { handleInquiry, resetSubmittedQuotes } from "../netlify/functions/lib/inquiry.mts";
import { handleQuote } from "../netlify/functions/lib/quote.mts";
import { handleReviews } from "../netlify/functions/lib/reviews.mts";
import { stayRestriction, stayRestrictionMessage } from "../netlify/functions/lib/stay-rules.mts";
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
  assert.equal(monarch.message, "Minimum stay for these dates is 4 nights.");
  assert.equal(monarch.message.includes("already booked"), false);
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
  assert.equal(body.cancellationFee, null);
  assert.equal(body.paymentSchedule.payments[0].whenContext, "confirmedAt");
});

test("guesty cancellation codes are returned as labels", async () => {
  const response = await handleQuote(
    quoteRequest({ listing: "verdant", checkIn: "2026-04-10", checkOut: "2026-04-13", guests: 2 }),
    {
      now: () => NOW,
      client: {
        createQuote: async () =>
          quoteFixture([
            {
              ...plan(RATE_ID, 4700.8, invoice),
              cancellationPolicy: ["semi_moderate", "Free cancellation 5 days before check-in"],
            },
          ]),
        payouts: async () => ({ payments: [], holds: [] }),
      },
    },
  );
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.deepEqual(body.cancellationPolicy, ["Semi-moderate", "Free cancellation 5 days before check-in"]);
  assert.equal(body.cancellationFee, null);
});

test("cancellation fee is taken from the selected rate plan", async () => {
  const response = await handleQuote(
    quoteRequest({ listing: "verdant", checkIn: "2026-04-10", checkOut: "2026-04-13", guests: 2 }),
    {
      now: () => NOW,
      client: {
        createQuote: async () =>
          quoteFixture([
            {
              ratePlan: {
                _id: "707f1f77bcf86cd799439099",
                name: "Strict special",
                cancellationPolicy: "strict",
                cancellationFee: 50,
              },
              money: {
                money: {
                  currency: "USD",
                  hostPayout: 5100,
                  invoiceItems: [{ title: "Accommodation fare", amount: 5100, normalType: "AF" }],
                },
              },
            },
            {
              ratePlan: {
                _id: RATE_ID,
                name: "Standard",
                cancellationPolicy: "semi_moderate",
                cancellationFee: "100",
              },
              money: { money: { currency: "USD", hostPayout: 4700.8, invoiceItems: invoice } },
            },
          ]),
        payouts: async () => ({ payments: [], holds: [] }),
      },
    },
  );
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.ratePlanId, RATE_ID);
  assert.equal(body.total, 4700.8);
  assert.deepEqual(body.cancellationPolicy, ["Semi-moderate"]);
  assert.equal(body.cancellationFee, 100);

  const flat = await handleQuote(
    quoteRequest({ listing: "monarch", checkIn: "2026-04-10", checkOut: "2026-04-13", guests: 2 }),
    {
      now: () => NOW,
      client: {
        createQuote: async () =>
          quoteFixture([
            {
              ...plan(RATE_ID, 4100, [{ title: "Accommodation fare", amount: 4100, normalType: "AF" }]),
              cancellationPolicy: "firm",
              cancellationFee: 50,
            },
          ]),
        payouts: async () => ({ payments: [], holds: [] }),
      },
    },
  );
  const flatBody = await flat.json();
  assert.equal(flat.status, 200);
  assert.deepEqual(flatBody.cancellationPolicy, ["Firm"]);
  assert.equal(flatBody.cancellationFee, 50);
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

test("a live Booking Engine quote reads the nested rate plan and money", async () => {
  const response = await handleQuote(
    quoteRequest({ slug: "verdant", checkIn: "2026-04-10", checkOut: "2026-04-13", guests: 5 }),
    {
      now: () => NOW,
      client: {
        createQuote: async (body) => {
          assert.equal(body.listingId, VERDANT);
          assert.equal(body.guestsCount, 5);
          assert.equal(body.checkInDateLocalized, "2026-04-10");
          return {
            _id: QUOTE_ID,
            createdAt: "2026-04-01T15:00:00.000Z",
            expiresAt: "2026-04-02T15:00:00.000Z",
            rates: {
              ratePlans: [
                {
                  days: [
                    { date: "2026-04-10", price: 1195, currency: "USD", basePrice: 1195, ratePlan: 0 },
                    { date: "2026-04-11", price: 1195, currency: "USD", basePrice: 1195, ratePlan: 0 },
                    { date: "2026-04-12", price: 1195, currency: "USD", basePrice: 1195, ratePlan: 0 },
                  ],
                  notApplicable: null,
                  ratePlan: {
                    name: "Standard",
                    type: "standard",
                    mealPlans: [],
                    cancellationPolicy: "Free cancellation 5 days before check-in",
                    _id: RATE_ID,
                  },
                  money: {
                    _id: "675893fc41bd41000e0188f3",
                    expiresAt: "2026-04-02T15:00:00.000Z",
                    rateId: RATE_ID,
                    money: {
                      currency: "USD",
                      fareAccommodation: 3585,
                      fareCleaning: 495,
                      totalFees: 80,
                      subTotalPrice: 4700.8,
                      hostPayout: 4700.8,
                      totalTaxes: 540.8,
                      invoiceItems: invoice,
                    },
                  },
                },
              ],
            },
          };
        },
        payouts: async (input) => {
          assert.equal(input.total, 4700.8);
          return { payments: [], holds: [] };
        },
      },
    },
  );
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.quoteId, QUOTE_ID);
  assert.equal(body.ratePlanId, RATE_ID);
  assert.notEqual(body.ratePlanId, "675893fc41bd41000e0188f3");
  assert.equal(body.ratePlanName, "Standard");
  assert.equal(body.total, 4700.8);
  assert.equal(body.nightlyAverage, 1195);
  assert.equal(body.currency, "USD");
  assert.deepEqual(body.cancellationPolicy, ["Free cancellation 5 days before check-in"]);
  assert.equal(body.lineItems[0].type, "accommodation");
  assert.equal(body.lineItems[0].amount, 3585);
});

test("ratePlan.id is accepted when money stays on the plan", async () => {
  const response = await handleQuote(
    quoteRequest({ listing: "monarch", checkIn: "2026-04-10", checkOut: "2026-04-13", guests: 4 }),
    {
      now: () => NOW,
      client: {
        createQuote: async () => ({
          _id: QUOTE_ID,
          rates: {
            ratePlans: [
              {
                ratePlan: {
                  id: RATE_ID,
                  name: "Flexible",
                  cancellationPolicy: ["Cancel 14 days before check-in for a full refund."],
                },
                money: { currency: "USD", hostPayout: 4700.8, invoiceItems: invoice },
              },
            ],
          },
        }),
        payouts: async () => ({ payments: [], holds: [] }),
      },
    },
  );
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.ratePlanId, RATE_ID);
  assert.equal(body.ratePlanName, "Flexible");
  assert.equal(body.total, 4700.8);
  assert.equal(body.cancellationPolicy[0].includes("14 days"), true);
});

test("a standard plan with no id uses Guesty's default rate plan", async () => {
  const response = await handleQuote(
    quoteRequest({ listing: "verdant", checkIn: "2026-04-10", checkOut: "2026-04-13", guests: 2 }),
    {
      now: () => NOW,
      client: {
        createQuote: async () => ({
          _id: QUOTE_ID,
          rates: {
            ratePlans: [
              {
                notApplicable: { closed: false, minNights: false, cta: false, ctd: false },
                ratePlan: { name: "Standard", type: "standard", active: true },
                money: {
                  _id: "675893fc41bd41000e0188f3",
                  money: {
                    currency: "USD",
                    hostPayout: 14204.1,
                    fareAccommodation: 12075,
                    invoiceItems: [{ title: "Accommodation fare", amount: 12075, normalType: "AF" }],
                  },
                },
              },
            ],
          },
        }),
        payouts: async () => ({ payments: [], holds: [] }),
      },
    },
  );
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.ratePlanId, "default-rateplan-id");
  assert.notEqual(body.ratePlanId, "675893fc41bd41000e0188f3");
  assert.equal(body.total, 14204.1);
  assert.equal(body.nightlyAverage, 4025);
});

test("top-level money and top-level rates quote without a rate plan id", async () => {
  const moneyOnly = await handleQuote(
    quoteRequest({ listing: "verdant", checkIn: "2026-04-10", checkOut: "2026-04-13", guests: 2 }),
    {
      now: () => NOW,
      client: {
        createQuote: async () => ({
          _id: QUOTE_ID,
          money: {
            currency: "USD",
            hostPayout: 2000,
            fareAccommodation: 1500,
            fareCleaning: 495,
            totalFees: 80,
            totalTaxes: 200,
            invoiceItems: [],
          },
        }),
        payouts: async () => ({ payments: [], holds: [] }),
      },
    },
  );
  const ratesOnly = await handleQuote(
    quoteRequest({ listing: "monarch", checkIn: "2026-04-10", checkOut: "2026-04-13", guests: 2 }),
    {
      now: () => NOW,
      client: {
        createQuote: async () => ({
          id: QUOTE_ID,
          rates: {
            currency: "USD",
            hostPayout: 4100,
            invoiceItems: [{ title: "Accommodation fare", amount: 4100, normalType: "AF" }],
          },
        }),
        payouts: async () => ({ payments: [], holds: [] }),
      },
    },
  );
  const moneyBody = await moneyOnly.json();
  const ratesBody = await ratesOnly.json();
  assert.equal(moneyOnly.status, 200);
  assert.equal(moneyBody.ratePlanId, "default-rateplan-id");
  assert.equal(moneyBody.total, 2000);
  assert.deepEqual(
    moneyBody.lineItems.map((item: { label: string }) => item.label),
    ["Accommodation", "Cleaning fee", "Fees", "Taxes"],
  );
  assert.equal(ratesOnly.status, 200);
  assert.equal(ratesBody.ratePlanId, "default-rateplan-id");
  assert.equal(ratesBody.total, 4100);
  assert.equal(ratesBody.lineItems[0].amount, 4100);
});

test("a closed cheaper rate plan is skipped", async () => {
  const response = await handleQuote(
    quoteRequest({ listing: "monarch", checkIn: "2026-04-10", checkOut: "2026-04-13", guests: 2 }),
    {
      now: () => NOW,
      client: {
        createQuote: async () => ({
          _id: QUOTE_ID,
          rates: {
            ratePlans: [
              {
                notApplicable: { closed: true, minNights: false },
                ratePlan: { _id: "707f1f77bcf86cd799439099", name: "Closed special" },
                money: {
                  money: {
                    currency: "USD",
                    hostPayout: 1000,
                    invoiceItems: [{ title: "Accommodation fare", amount: 1000, normalType: "AF" }],
                  },
                },
              },
              {
                notApplicable: null,
                ratePlan: { _id: RATE_ID, name: "Standard", type: "standard" },
                money: { money: { currency: "USD", hostPayout: 4700.8, invoiceItems: invoice } },
              },
              {
                ratePlan: { id: "707f1f77bcf86cd799439088", name: "Strict" },
                money: {
                  currency: "USD",
                  hostPayout: 5100,
                  invoiceItems: [{ title: "Accommodation fare", amount: 5100, normalType: "AF" }],
                },
              },
            ],
          },
        }),
        payouts: async () => ({ payments: [], holds: [] }),
      },
    },
  );
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.ratePlanId, RATE_ID);
  assert.equal(body.total, 4700.8);
  assert.equal(body.ratePlanCount, 2);
});

test("a quote whose only rate plan is closed is unavailable", async () => {
  const response = await handleQuote(
    quoteRequest({ listing: "verdant", checkIn: "2026-04-10", checkOut: "2026-04-13", guests: 2 }),
    {
      now: () => NOW,
      client: {
        createQuote: async () => ({
          _id: QUOTE_ID,
          rates: {
            ratePlans: [
              {
                notApplicable: { active: false, closed: true },
                ratePlan: { _id: RATE_ID, name: "Standard", active: false },
                money: { hostPayout: 4700.8, currency: "USD", invoiceItems: invoice },
              },
            ],
          },
        }),
        payouts: async () => {
          throw new Error("payouts should not run");
        },
      },
    },
  );
  const body = await response.json();
  assert.equal(response.status, 409);
  assert.equal(body.code, "unavailable");
});

test("several custom plans with no ids are still rejected", async () => {
  const response = await handleQuote(
    quoteRequest({ listing: "verdant", checkIn: "2026-04-10", checkOut: "2026-04-13", guests: 2 }),
    {
      now: () => NOW,
      client: {
        createQuote: async () => ({
          _id: QUOTE_ID,
          rates: {
            ratePlans: [
              {
                name: "Flexible",
                money: { hostPayout: 100, currency: "USD", invoiceItems: [{ title: "Accommodation fare", amount: 100, normalType: "AF" }] },
              },
              {
                name: "Strict",
                money: { hostPayout: 200, currency: "USD", invoiceItems: [{ title: "Accommodation fare", amount: 200, normalType: "AF" }] },
              },
            ],
          },
        }),
        payouts: async () => ({ payments: [], holds: [] }),
      },
    },
  );
  const body = await response.json();
  assert.equal(response.status, 502);
  assert.equal(body.code, "upstream");
  assert.equal(body.message, "The quote did not include a rate plan.");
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

const MONARCH_MIN_STAY_ERROR = {
  error: {
    code: "LISTING_IS_NOT_AVAILABLE",
    message: "All rate plans are not applicable, as we found business restriction",
    data: {
      moreDetails: {
        notApplicableRatePlans: [
          {
            notApplicable: {
              minNights: true,
              maxNights: false,
              cta: false,
              ctd: false,
              advanceNotice: false,
              bookingWindow: false,
              closed: false,
              manual: false,
              hardBlocked: false,
              allotment: false,
            },
          },
        ],
      },
    },
  },
};

function restrictionError(notApplicable: Record<string, boolean>) {
  return {
    error: {
      code: "LISTING_IS_NOT_AVAILABLE",
      message: "All rate plans are not applicable, as we found business restriction",
      data: { moreDetails: { notApplicableRatePlans: [{ notApplicable }] } },
    },
  };
}

test("quote and search map Guesty stay restrictions to guest-facing reasons", async () => {
  const flags = stayRestriction(MONARCH_MIN_STAY_ERROR);
  assert.equal(flags?.minNights, true);
  assert.equal(flags?.hardBlocked, false);
  assert.deepEqual(stayRestrictionMessage(flags!), {
    code: "minimum_stay",
    message: "These dates don't meet the minimum stay requirement for this period.",
  });
  assert.equal(stayRestrictionMessage(flags!, { minNights: 4 })?.message, "Minimum stay for these dates is 4 nights.");
  assert.equal(stayRestrictionMessage(flags!, { minNights: 1 })?.message, "Minimum stay for these dates is 1 night.");

  const mapped = [
    ["maxNights", "maximum_stay", "Those dates exceed the maximum stay length."],
    ["cta", "closed_to_arrival", "Check-in is not available on that date. Try an adjacent check-in date."],
    ["ctd", "closed_to_departure", "Check-out is not available on that date. Try an adjacent check-out date."],
    ["advanceNotice", "advance_notice", "Those dates require more advance notice to book online."],
    ["bookingWindow", "booking_window", "Those dates are outside the current booking window."],
    ["hardBlocked", "unavailable", "This home is already booked for one or more of those nights."],
    ["manual", "unavailable", "This home is already booked for one or more of those nights."],
    ["allotment", "unavailable", "This home is already booked for one or more of those nights."],
    ["closed", "unavailable", "This home is already booked for one or more of those nights."],
  ] as const;
  for (const [flag, code, message] of mapped) {
    const described = stayRestrictionMessage(stayRestriction(restrictionError({ [flag]: true }))!);
    assert.equal(described?.code, code, flag);
    assert.equal(described?.message, message, flag);
    const failure = supportFailure(400, restrictionError({ [flag]: true }));
    assert.ok(failure instanceof GuestyError);
    assert.equal(failure.code, code, flag);
    assert.equal(failure.message, message, flag);
    assert.equal(failure.message.includes("We could not complete that booking request"), false);
  }

  const advanced = stayRestriction(restrictionError({ advancedNotice: true }));
  assert.equal(stayRestrictionMessage(advanced!)?.message, "Those dates require more advance notice to book online.");

  const generic = supportFailure(400, { error: { message: "All rate plans are not applicable, as we found business restriction" } });
  assert.equal(generic.code, "upstream");
  assert.match(generic.message, /We could not complete that booking request/);

  let calendarArgs: string[] = [];
  const quoted = await handleQuote(
    quoteRequest({ listing: "monarch", checkIn: "2026-12-29", checkOut: "2027-01-01", guests: 2 }),
    {
      now: () => new Date("2026-12-01T15:00:00Z"),
      client: {
        createQuote: async () => {
          throw supportFailure(400, MONARCH_MIN_STAY_ERROR);
        },
        payouts: async () => {
          throw new Error("payouts should not run");
        },
        calendar: async (listingId, from, to) => {
          calendarArgs = [listingId, from, to];
          return {
            days: [
              { date: "2026-12-27", status: "available", minNights: 4 },
              { date: "2026-12-29", status: "available", minNights: 4, allotment: 0 },
              { date: "2026-12-30", status: "available", minNights: 4 },
              { date: "2026-12-31", status: "available", minNights: 4 },
              { date: "2027-01-01", status: "available", minNights: 2 },
            ],
          };
        },
      },
    },
  );
  const quoteBody = await quoted.json();
  assert.equal(quoted.status, 400);
  assert.equal(quoteBody.code, "minimum_stay");
  assert.equal(quoteBody.message, "Minimum stay for these dates is 4 nights.");
  assert.deepEqual(calendarArgs, ["6aa042bac6d5600013646839", "2026-12-29", "2027-01-01"]);

  const fallback = await handleQuote(
    quoteRequest({ listing: "monarch", checkIn: "2026-12-29", checkOut: "2027-01-01", guests: 2 }),
    {
      now: () => new Date("2026-12-01T15:00:00Z"),
      client: {
        createQuote: async () => {
          throw supportFailure(400, MONARCH_MIN_STAY_ERROR);
        },
        payouts: async () => ({ payments: [], holds: [] }),
        calendar: async () => {
          throw new Error("calendar down");
        },
      },
    },
  );
  const fallbackBody = await fallback.json();
  assert.equal(fallback.status, 400);
  assert.equal(fallbackBody.message, "These dates don't meet the minimum stay requirement for this period.");

  const blockedQuote = await handleQuote(
    quoteRequest({ listing: "monarch", checkIn: "2026-12-29", checkOut: "2027-01-01", guests: 2 }),
    {
      now: () => new Date("2026-12-01T15:00:00Z"),
      client: {
        createQuote: async () => {
          throw supportFailure(400, restrictionError({ hardBlocked: true, minNights: true }));
        },
        payouts: async () => {
          throw new Error("payouts should not run");
        },
        calendar: async () => {
          throw new Error("calendar should not run when the nights are blocked");
        },
      },
    },
  );
  const blockedBody = await blockedQuote.json();
  assert.equal(blockedBody.code, "unavailable");
  assert.equal(blockedBody.message, "The Monarch is already booked for one or more of those nights.");

  const searched = await handleAvailability(
    availabilityRequest("checkIn=2026-12-29&checkOut=2027-01-01&guests=2"),
    {
      now: () => new Date("2026-12-01T15:00:00Z"),
      client: {
        searchListings: async () => ({ results: [] }),
        calendar: async () => ({
          days: [
            { date: "2026-12-29", status: "available", minNights: 4, allotment: 0 },
            { date: "2026-12-30", status: "available", minNights: 4 },
            { date: "2026-12-31", status: "available", minNights: 4 },
            { date: "2027-01-01", status: "available", minNights: 1 },
          ],
        }),
      },
    },
  );
  const searchBody = await searched.json();
  const monarch = searchBody.listings.find((listing: { slug: string }) => listing.slug === "monarch");
  assert.equal(monarch.available, false);
  assert.equal(monarch.code, "minimum_stay");
  assert.equal(monarch.message, "Minimum stay for these dates is 4 nights.");

  const booked = explainCalendar(
    parseCalendar({
      days: [
        { date: "2026-12-29", status: "booked", minNights: 4 },
        { date: "2026-12-30", status: "available", minNights: 4 },
        { date: "2026-12-31", status: "unavailable" },
      ],
    }),
    "2026-12-29",
    "2027-01-01",
    3,
    "The Monarch",
  );
  assert.equal(booked.message, "The Monarch is already booked for one or more of those nights.");

  const arrival = explainCalendar(
    parseCalendar({ days: [{ date: "2026-12-29", status: "available", cta: true, minNights: 1 }, { date: "2027-01-01", status: "available", ctd: true }] }),
    "2026-12-29",
    "2027-01-01",
    3,
    "The Monarch",
  );
  assert.equal(arrival.code, "closed_to_arrival");
  assert.equal(arrival.message, "Check-in is not available on that date. Try an adjacent check-in date.");

  const departure = explainCalendar(
    parseCalendar({
      days: [
        { date: "2026-12-29", status: "available", minNights: 1 },
        { date: "2027-01-01", status: "available", ctd: true },
      ],
    }),
    "2026-12-29",
    "2027-01-01",
    3,
    "The Monarch",
  );
  assert.equal(departure.code, "closed_to_departure");
  assert.equal(departure.message, "Check-out is not available on that date. Try an adjacent check-out date.");

  const tooLong = explainCalendar(
    parseCalendar({ days: [{ date: "2026-12-29", status: "available", minNights: 1, maxNights: 2 }] }),
    "2026-12-29",
    "2027-01-01",
    3,
    "The Monarch",
  );
  assert.equal(tooLong.message, "Those dates exceed the maximum stay length.");

  const soldOut = explainCalendar(
    parseCalendar({ days: [{ date: "2026-12-29", status: "available", minNights: 1, allotment: 0 }] }),
    "2026-12-29",
    "2027-01-01",
    3,
    "The Monarch",
  );
  assert.equal(soldOut.message, "The Monarch is already booked for one or more of those nights.");
});
