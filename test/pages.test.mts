import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { reviewKey } from "../netlify/functions/lib/catalog.mts";
import { groupAmenities } from "../scripts/amenities.mjs";
import { reviewKey as browserKey } from "../site/js/reviews.js";
import { extractPaymentMethodId } from "../site/js/payment.js";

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
  assert.equal(sitemap.includes("/checkout"), false);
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
  const banned = [/hello@iwantmiami\.com/i, /guestybookings/i, /requin/i, /wifi password/i, /door code/i];
  for (const file of names) {
    const body = await readFile(file, "utf8");
    for (const pattern of banned) {
      assert.equal(pattern.test(body), false, `${path.relative(root, file)} matched ${pattern}`);
    }
  }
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

test("the payment helper only accepts a pm token", () => {
  assert.equal(extractPaymentMethodId({ _id: "pm_cardabc123", nested: { ignored: "tok_live" } }), "pm_cardabc123");
  assert.equal(extractPaymentMethodId({ id: "tok_card" }), null);
  assert.equal(extractPaymentMethodId("pm_only"), "pm_only");
});
