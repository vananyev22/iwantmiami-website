import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { reviewKey } from "../netlify/functions/lib/catalog.mts";
import { groupAmenities } from "../scripts/amenities.mjs";
import { reviewKey as browserKey } from "../site/js/reviews.js";
import { extractPaymentMethodId } from "../site/js/payment.js";
import { cancellationExplanation, cancellationLabel, normalizeCancellationFee } from "../site/js/format.js";
import { readStayParams } from "../site/js/dates.js";
import { renderQuote } from "../site/js/quote-view.js";

const root = path.resolve(import.meta.dirname, "..");

async function text(relative: string) {
  return readFile(path.join(root, relative), "utf8");
}

async function files(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const found: string[] = [];
  for (const entry of entries) {
    if (["node_modules", "dist", ".git", "images"].includes(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) found.push(...(await files(full)));
    else if (/\.(html|js|mjs|json|md|css|toml|mts|txt|xml|example)$/.test(entry.name)) found.push(full);
  }
  return found;
}

test("public pages use the verified facts, links, and SEO", async () => {
  const home = await text("site/index.html");
  const verdant = await text("site/verdant/index.html");
  const monarch = await text("site/monarch/index.html");
  const checkout = await text("site/checkout/index.html");
  const robots = await text("site/robots.txt");
  const sitemap = await text("site/sitemap.xml");
  const config = await text("site/js/site-config.js");
  const env = await text(".env.example");
  const toml = await text("netlify.toml");

  assert.match(home, /4\.5 Bathrooms/);
  assert.equal(home.includes("4 Bathrooms"), false);
  assert.equal(verdant.includes("4 Bathrooms"), false);
  assert.equal(home.includes("Up to 14"), false);
  assert.equal(home.includes(">NEW<"), false);
  assert.equal(home.includes('class="badge"'), false);
  assert.match(home, /href="\/verdant"/);
  assert.match(home, /href="\/monarch"/);
  assert.match(home, /https:\/\/iwantmiami-guide\.netlify\.app\//);
  assert.match(home, /Michael/);
  assert.match(home, /Shalwin/);
  assert.match(home, /\$80/);
  assert.match(home, /\$150/);
  assert.match(home, /subject to availability upon request/);
  assert.match(home, /4:00 PM/);
  assert.match(home, /11:00 AM/);
  assert.match(home, /21 or older/);
  assert.match(home, /2 to 90 nights/);
  assert.match(home, /support@iwantmiami\.com/);
  assert.match(home, /rel="canonical" href="https:\/\/iwantmiami\.netlify\.app\/"/);
  assert.match(home, /property="og:image" content="https:\/\/iwantmiami\.netlify\.app\/images\/hero-monarch\.jpg"/);
  assert.match(home, /application\/ld\+json/);
  assert.match(home, /LodgingBusiness/);
  assert.match(home, /VacationRental/);
  assert.match(verdant, /The Verdant \| 6 Bedroom Luxury Home in Miami/);
  assert.match(monarch, /Heated Pool/);
  assert.match(verdant, /Queen-over-queen bunk|Primary suite/);
  assert.match(monarch, /Queen-over-queen bunk/);
  assert.match(checkout, /noindex,nofollow/);
  assert.match(checkout, /pay\.guesty\.com\/tokenization\/v3\/init\.js/);
  assert.match(checkout, /Your card is authorized and saved for this request/);
  assert.match(robots, /Disallow: \/checkout/);
  assert.match(robots, /Disallow: \/api\//);
  assert.match(sitemap, /https:\/\/iwantmiami\.netlify\.app\/verdant/);
  assert.match(sitemap, /https:\/\/iwantmiami\.netlify\.app\/monarch/);
  assert.match(sitemap, /https:\/\/iwantmiami\.netlify\.app\/sms-opt-in/);
  assert.match(sitemap, /https:\/\/iwantmiami\.netlify\.app\/privacy/);
  assert.match(sitemap, /https:\/\/iwantmiami\.netlify\.app\/sms-terms/);
  assert.equal(sitemap.includes("/checkout"), false);
  assert.match(home, /href="\/privacy">Privacy Policy/);
  assert.match(home, /href="\/sms-terms">SMS Terms/);
  assert.match(toml, /from = "\/sms-opt-in"/);
  assert.match(toml, /from = "\/privacy"/);
  assert.match(toml, /from = "\/sms-terms"/);
  assert.match(config, /6adf32ef5bfd3c8686bb5caa/);
  assert.equal(config.includes("6ad2dbc52015c00012f91eaf"), false);
  assert.match(env, /GUESTY_PAYMENT_PROVIDER_ID=6adf32ef5bfd3c8686bb5caa/);
  assert.match(toml, /publish = "dist"/);
  assert.match(monarch, /Pool table/);
});

test("published files do not contain private or leftover placeholder text", async () => {
  const names = [
    ...(await files(path.join(root, "site"))),
    ...(await files(path.join(root, "data"))),
    path.join(root, "README.md"),
  ];
  const banned = [/hello@iwantmiami\.com/i, /guestybookings/i, /wifi password/i, /door code/i];
  const requin = /requin/i;
  const requinAllowed = new Set([
    path.join(root, "data/site.json"),
    path.join(root, "site/sms-opt-in/index.html"),
    path.join(root, "site/privacy/index.html"),
    path.join(root, "site/sms-terms/index.html"),
  ]);
  for (const file of names) {
    const body = await readFile(file, "utf8");
    for (const pattern of banned) {
      assert.equal(pattern.test(body), false, `${path.relative(root, file)} matched ${pattern}`);
    }
    if (!requinAllowed.has(file)) {
      assert.equal(requin.test(body), false, `${path.relative(root, file)} matched ${requin}`);
    }
  }
});

test("compliance pages publish SMS opt-in, privacy, and terms for Twilio review", async () => {
  const optIn = await text("site/sms-opt-in/index.html");
  const privacy = await text("site/privacy/index.html");
  const terms = await text("site/sms-terms/index.html");
  const optInJs = await text("site/js/sms-opt-in.js");

  assert.match(optIn, /rel="canonical" href="https:\/\/iwantmiami\.netlify\.app\/sms-opt-in"/);
  assert.match(optIn, /Requin Hospitality LLC/);
  assert.match(optIn, /iWantMiami/);
  assert.match(optIn, /\(844\) 699-9922/);
  assert.match(optIn, /turnover cleaning job offers/);
  assert.match(optIn, /YES\/NO acceptance confirmations/);
  assert.match(optIn, /day-before reminders/);
  assert.match(optIn, /The Verdant/);
  assert.match(optIn, /The Monarch/);
  assert.match(optIn, /Full Name/);
  assert.match(optIn, /Mobile Phone Number/);
  assert.match(optIn, /id="sms-consent"[^>]*type="checkbox"/);
  assert.equal(/id="sms-consent"[^>]*checked/.test(optIn), false);
  assert.match(optIn, /up to 10 messages\/month/);
  assert.match(optIn, /Message and data rates may apply/);
  assert.match(optIn, /Reply HELP for help or STOP to opt out/);
  assert.match(optIn, /href="\/privacy"/);
  assert.match(optIn, /href="\/sms-terms"/);
  assert.match(optIn, /\/js\/sms-opt-in\.js/);
  assert.match(optInJs, /preventDefault/);
  assert.match(await text("site/css/site.css"), /\.optin-card\[hidden\]/);

  assert.match(privacy, /rel="canonical" href="https:\/\/iwantmiami\.netlify\.app\/privacy"/);
  assert.match(privacy, /Requin Hospitality LLC/);
  assert.match(privacy, /DBA iWantMiami/);
  assert.match(privacy, /7901 4th St N, Ste 300, St\. Petersburg, FL 33702/);
  assert.match(privacy, /vadim@iwantmiami\.com/);
  assert.match(
    privacy,
    /Mobile phone numbers, SMS opt-in data, and consent will not be shared with, sold to, or rented to third parties or affiliates for marketing or promotional purposes\./,
  );

  assert.match(terms, /rel="canonical" href="https:\/\/iwantmiami\.netlify\.app\/sms-terms"/);
  assert.match(terms, /iWantMiami Cleaner Operations/);
  assert.match(terms, /Requin Hospitality LLC/);
  assert.match(terms, /Turnover cleaning job offers/);
  assert.match(terms, /YES\/NO acceptance confirmations/);
  assert.match(terms, /Scheduling reminders/);
  assert.match(terms, /typically 2–10 messages\/month/);
  assert.match(terms, /Message and data rates may apply/);
  assert.match(terms, /Reply STOP at any time to opt out/);
  assert.match(terms, /Reply HELP or email/);
  assert.match(terms, /vadim@iwantmiami\.com/);
  assert.match(terms, /Carriers are not liable for delayed or undelivered messages/);
  assert.match(terms, /href="\/privacy"/);
});

test("every amenity is grouped once and the pool table stays with entertainment", async () => {
  const catalog = JSON.parse(await text("data/catalog.json")) as {
    listings: { amenities: string[]; slug: string }[];
  };
  for (const listing of catalog.listings) {
    const groups = groupAmenities(listing.amenities);
    const flat = groups.flatMap((group: { items: string[] }) => group.items);
    assert.equal(flat.length, listing.amenities.length);
    assert.deepEqual([...flat].sort(), [...listing.amenities].sort());
  }
  const monarch = catalog.listings.find((listing) => listing.slug === "monarch");
  const groups = groupAmenities(monarch?.amenities ?? []);
  const entertainment = groups.find((group) => group.name === "Entertainment");
  const pool = groups.find((group) => group.name === "Pool & outdoors");
  assert.equal(entertainment?.items.includes("Pool table"), true);
  assert.equal(pool?.items.includes("Pool table"), false);
});

test("review keys match between the page and the API", () => {
  const review = {
    listingSlug: "verdant",
    reviewerFirstName: "Michael",
    date: "2026-11-16",
    text: "Amazing property, well stocked, and great location. Responsive and accommodative host.",
  };
  assert.equal(browserKey(review), reviewKey(review));
});

test("cancellation policy codes render as labels on the quote", () => {
  assert.equal(cancellationLabel("semi_moderate"), "Semi-moderate");
  assert.equal(cancellationLabel("flexible"), "Flexible");
  assert.equal(cancellationLabel("moderate"), "Moderate");
  assert.equal(cancellationLabel("strict"), "Strict");
  assert.equal(cancellationLabel("super_strict_30"), "Super strict (30 days)");
  assert.equal(cancellationLabel("super_strict_60"), "Super strict (60 days)");
  assert.equal(cancellationLabel("SUPER-STRICT-60"), "Super strict (60 days)");
  assert.equal(cancellationLabel("long_term-stay"), "Long term stay");
  assert.equal(cancellationLabel("Semi-moderate"), "Semi-moderate");
  assert.equal(cancellationLabel("non_refundable"), "Non-refundable");
  assert.equal(
    cancellationLabel("Free cancellation 5 days before check-in"),
    "Free cancellation 5 days before check-in",
  );

  const container = { innerHTML: "" };
  renderQuote(container, {
    lineItems: [{ label: "Accommodation", amount: 250, type: "accommodation" }],
    total: 250,
    currency: "USD",
    nights: 2,
    cancellationPolicy: ["semi_moderate"],
    cancellationFee: 100,
  });
  assert.match(container.innerHTML, /Cancellation policy/);
  assert.match(container.innerHTML, /Semi-moderate/);
  assert.match(
    container.innerHTML,
    /Free cancellation up to 5 days before check-in\. Cancellations within 5 days are non-refundable\./,
  );
  assert.equal(container.innerHTML.includes("semi_moderate"), false);
  assert.equal(container.innerHTML.includes("100"), false);
});

test("cancellation explanations follow Guesty's deadline and fee", () => {
  const days = {
    flex: 1,
    flexible: 1,
    semi_flexible: 2,
    semi_moderate: 5,
    moderate: 7,
    firm: 14,
    semi_strict: 30,
    super_strict_30: 30,
    strict: 60,
    strict_60: 60,
    super_strict_60: 60,
    super_strict: 90,
    strict_90: 90,
  };
  for (const [policy, count] of Object.entries(days)) {
    const span = count === 1 ? "1 day" : `${count} days`;
    const full = `Free cancellation up to ${span} before check-in. Cancellations within ${span} are non-refundable.`;
    const half = `Free cancellation up to ${span} before check-in. Cancellations within ${span} are refunded 50%.`;
    assert.equal(cancellationExplanation(policy, 100), full, policy);
    assert.equal(cancellationExplanation(cancellationLabel(policy), 50), half, policy);
    assert.equal(cancellationExplanation(policy, 100).includes(policy), false);
  }

  assert.equal(
    cancellationExplanation("free", 100),
    "Free cancellation until 2:00 PM on check-in day. Cancellations after 2:00 PM on check-in day are non-refundable.",
  );
  assert.equal(
    cancellationExplanation("non_refundable", 50),
    "There is no free cancellation window. Cancellations are refunded 50%.",
  );
  assert.equal(
    cancellationExplanation("semi_moderate", null),
    "Free cancellation up to 5 days before check-in. Cancellations within 5 days may not be fully refunded.",
  );
  assert.equal(
    cancellationExplanation("Semi-moderate", "75%"),
    "Free cancellation up to 5 days before check-in. Cancellations within 5 days may not be fully refunded.",
  );
  assert.equal(cancellationExplanation("semi_moderate", 75).includes("75"), false);
  assert.equal(cancellationExplanation("long_term-stay", 100), "");
  assert.equal(cancellationExplanation("Free cancellation 5 days before check-in", 100), "");
  assert.equal(normalizeCancellationFee("100"), 100);
  assert.equal(normalizeCancellationFee("50%"), 50);
  assert.equal(normalizeCancellationFee("soon"), null);

  const labeled = { innerHTML: "" };
  renderQuote(labeled, {
    lineItems: [{ label: "Accommodation", amount: 250, type: "accommodation" }],
    total: 250,
    currency: "USD",
    nights: 2,
    cancellationPolicy: ["Semi-moderate", "Free cancellation 5 days before check-in"],
    cancellationFee: 50,
  });
  assert.match(labeled.innerHTML, /class="policy-label">Semi-moderate/);
  assert.match(labeled.innerHTML, /Cancellations within 5 days are refunded 50%/);
  assert.match(labeled.innerHTML, /Free cancellation 5 days before check-in/);
  assert.equal(labeled.innerHTML.includes("semi_moderate"), false);

  const prose = { innerHTML: "" };
  renderQuote(prose, {
    lineItems: [],
    total: 10,
    currency: "USD",
    cancellationPolicy: ["Cancel 14 days before check-in for a full refund."],
    cancellationFee: 100,
  });
  assert.match(prose.innerHTML, /Cancel 14 days before check-in for a full refund\./);
  assert.equal(prose.innerHTML.includes("policy-detail"), false);
  assert.equal(prose.innerHTML.includes("100"), false);
});

test("property and checkout stay links accept any casing of the date and guest params", async () => {
  const lower = readStayParams("?checkin=2026-12-27&checkout=2027-01-01&guests=5&listing=verdant");
  assert.equal(lower.checkIn, "2026-12-27");
  assert.equal(lower.checkOut, "2027-01-01");
  assert.equal(lower.guests, "5");
  assert.equal(lower.listing, "verdant");

  const camel = readStayParams("checkIn=2026-04-10&checkOut=2026-04-13&guests=4");
  assert.equal(camel.checkIn, "2026-04-10");
  assert.equal(camel.checkOut, "2026-04-13");
  assert.equal(camel.guests, "4");

  const upper = readStayParams(new URLSearchParams("CHECKIN=2026-05-01&CHECKOUT=2026-05-04&GUESTS=2"));
  assert.deepEqual(
    { checkIn: upper.checkIn, checkOut: upper.checkOut, guests: upper.guests },
    { checkIn: "2026-05-01", checkOut: "2026-05-04", guests: "2" },
  );

  const property = await text("site/js/property.js");
  const checkout = await text("site/js/checkout.js");
  assert.match(property, /readStayParams\(location\.search\)/);
  assert.match(checkout, /readStayParams\(location\.search\)/);
  assert.equal(property.includes('params.get("checkIn")'), false);
  assert.equal(checkout.includes('params.get("checkIn")'), false);
});

test("check availability returns to the top of the homepage", async () => {
  const home = await text("site/index.html");
  const others = [
    await text("site/verdant/index.html"),
    await text("site/monarch/index.html"),
    await text("site/checkout/index.html"),
    await text("site/sms-opt-in/index.html"),
    await text("site/privacy/index.html"),
    await text("site/sms-terms/index.html"),
    await text("site/404.html"),
  ];
  for (const page of [home, ...others]) {
    assert.equal(page.includes('href="#book"'), false, "page still links to #book");
    assert.equal(page.includes('href="/#book"'), false, "page still links to /#book");
  }

  const availability = [...home.matchAll(/<a\b[^>]*data-scroll-top[^>]*>/g)].map((match) => match[0]);
  assert.equal(availability.length, 3);
  for (const tag of availability) assert.match(tag, /href="#top"/);
  assert.equal(home.match(/data-scroll-top>Check Availability/g)?.length, 2);
  assert.match(home, /data-scroll-top>Book Direct/);
  assert.match(home, /id="book"/);

  for (const page of others) {
    assert.match(page, /<a href="\/">Book Direct<\/a>/);
    assert.equal(page.includes("data-scroll-top"), false);
  }

  const homeJs = await text("site/js/home.js");
  assert.match(homeJs, /scrollTo\(\{ top: 0/);
  assert.match(homeJs, /preventScroll:\s*true/);
  assert.match(homeJs, /\[data-scroll-top\]/);
  assert.match(homeJs, /location\.hash !== "#book"/);
});

test("the payment helper only accepts a pm token", () => {
  assert.equal(extractPaymentMethodId({ _id: "pm_cardabc123", nested: { ignored: "tok_live" } }), "pm_cardabc123");
  assert.equal(extractPaymentMethodId({ id: "tok_card" }), null);
  assert.equal(extractPaymentMethodId("pm_only"), "pm_only");
});
