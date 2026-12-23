import { mkdir, writeFile } from "node:fs/promises";
import catalog from "../data/catalog.json" with { type: "json" };
import site from "../data/site.json" with { type: "json" };
import { groupAmenities } from "./amenities.mjs";

const ARROW = `<svg class="arrow" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M13 6l6 6-6 6"/></svg>`;
const MENU = `<svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 7h16M4 12h16M4 17h16"/></svg>`;
const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });

const listings = catalog.listings;
const verdant = listings.find((listing) => listing.slug === "verdant");
const monarch = listings.find((listing) => listing.slug === "monarch");

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[char]);
}

function prettyTime(value) {
  const [hour, minute] = value.split(":").map(Number);
  const suffix = hour >= 12 ? "PM" : "AM";
  const shown = hour % 12 || 12;
  return `${shown}:${String(minute).padStart(2, "0")} ${suffix}`;
}

function prettyDate(isoDate) {
  const [year, month, day] = isoDate.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

function reviewKey(review) {
  return [review.listingSlug, review.reviewerFirstName, review.date, String(review.text || "").replace(/\s+/g, " ").trim().slice(0, 48)].join("|");
}

function jsonld(data) {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}

function absolute(path) {
  return path.startsWith("http") ? path : `${site.origin}${path}`;
}

function guestOptions(selected) {
  let html = "";
  for (let i = 1; i <= catalog.maxGuests; i += 1) {
    const label = i === 1 ? "1 guest" : `${i} guests`;
    html += `<option value="${i}"${i === selected ? " selected" : ""}>${label}</option>`;
  }
  return html;
}

function prose(text) {
  return String(text)
    .split(/\n{2,}/)
    .map((block) => `<p>${esc(block).replace(/\n/g, "<br>")}</p>`)
    .join("");
}

function reviewHtml(review) {
  const rating = Math.max(0, Math.min(5, Math.round(Number(review.rating) || 0)));
  const stars = `${"★".repeat(rating)}${"☆".repeat(5 - rating)}`;
  const meta = [review.listingName, prettyDate(review.date), "Verified stay"].join(" · ");
  const reply = review.hostResponse
    ? `<div class="reply"><span>iWantMiami team</span><p>${esc(review.hostResponse)}</p></div>`
    : "";
  return `<article class="review-card" data-review="${esc(reviewKey(review))}">
    <div class="review-top">
      <div>
        <h3>${esc(review.reviewerFirstName)}</h3>
        <p class="review-meta">${esc(meta)}</p>
      </div>
      <p class="stars" aria-label="${rating} out of 5 stars">${stars}</p>
    </div>
    <p class="review-cats">5.0 for cleanliness, accuracy, check-in, communication, location, value</p>
    <p class="review-text">${esc(review.text)}</p>
    ${reply}
  </article>`;
}

function head({ title, description, path, image, data, robots = "index,follow", extra = "" }) {
  const url = `${site.origin}${path}`;
  const imageUrl = absolute(image);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<link rel="canonical" href="${esc(url)}">
<meta name="robots" content="${robots}">
<meta name="theme-color" content="#0F4A3C">
<link rel="icon" type="image/png" href="/images/favicon.png">
<link rel="apple-touch-icon" href="/images/apple-touch-icon.png">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:type" content="website">
<meta property="og:url" content="${esc(url)}">
<meta property="og:image" content="${esc(imageUrl)}">
<meta property="og:site_name" content="iWantMiami">
<meta property="og:locale" content="en_US">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(description)}">
<meta name="twitter:image" content="${esc(imageUrl)}">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Cormorant+Garamond:wght@500;600&family=Jost:wght@400;500;600&display=swap">
<link rel="stylesheet" href="/css/site.css">
${extra}
<script type="application/ld+json">${jsonld(data)}</script>
</head>`;
}

function header(home) {
  const href = (hash) => (home ? hash : `/${hash}`);
  return `<a class="skip" href="#main">Skip to content</a>
<header class="site-header" id="top">
  <div class="wrap">
    <a class="brand" href="${home ? "#top" : "/"}" aria-label="iWantMiami home">
      <img src="/images/logo.png" alt="iWantMiami, Luxury Stays, Lasting Memories" width="900" height="286">
    </a>
    <button class="menu-btn" id="menu-btn" type="button" aria-expanded="false" aria-controls="site-nav" aria-label="Open menu">
      ${MENU}
    </button>
    <nav class="nav" id="site-nav" aria-label="Main">
      <a href="${href("#homes")}">Our Homes</a>
      <a href="${href("#explore")}">Explore Miami</a>
      <a href="${href("#about")}">About</a>
      <a href="${href("#faqs")}">FAQs</a>
      <a href="${href("#contact")}">Contact</a>
    </nav>
  </div>
</header>`;
}

function footer(home) {
  const href = (hash) => (home ? hash : `/${hash}`);
  return `<footer class="site-footer" id="contact">
  <div class="wrap footer-inner">
    <div class="footer-top">
      <div class="footer-brand">
        <img src="/images/logo-light.png" alt="iWantMiami, Luxury Stays, Lasting Memories" width="900" height="286" loading="lazy">
        <p>Curated private homes in Miami.</p>
      </div>
      <nav class="footer-nav" aria-label="Footer">
        <a href="${href("#homes")}">Our Homes</a>
        <a href="${href("#faqs")}">FAQs</a>
        <a href="${esc(site.guideUrl)}" rel="noopener noreferrer">Explore Miami</a>
        <a href="${href("#contact")}">Contact</a>
        <a href="${href("#about")}">About Us</a>
        <a href="${home ? "#top" : "/"}"${home ? " data-scroll-top" : ""}>Book Direct</a>
      </nav>
      <div class="footer-contact">
        <span>CONTACT</span>
        <a href="mailto:${esc(site.supportEmail)}">${esc(site.supportEmail)}</a>
      </div>
    </div>
    <p class="footer-legal">© <span id="year">2026</span> iWantMiami. All rights reserved. <a href="/privacy">Privacy Policy</a> <a href="/sms-terms">SMS Terms</a></p>
  </div>
</footer>`;
}

function scripts(moduleSrc, extra = "") {
  return `${extra}<script src="/js/site-config.js"></script>
<script type="module" src="${moduleSrc}"></script>
</body>
</html>`;
}

function homeCard(listing) {
  const monarch = listing.slug === "monarch" ? ` class="is-monarch"` : "";
  const width = listing.slug === "monarch" ? 1200 : 700;
  const height = listing.slug === "monarch" ? 800 : 467;
  return `<article class="home">
        <div class="home-photo">
          <img${monarch} src="${esc(listing.cardImage)}" alt="${esc(listing.cardImageAlt)}" width="${width}" height="${height}" loading="lazy">
        </div>
        <div class="home-body">
          <h3>${esc(listing.name)}</h3>
          <ul class="specs" aria-label="${esc(listing.name)} details">
            <li>${listing.bedrooms} Bedrooms</li><li>${listing.bathrooms} Bathrooms</li><li>${esc(listing.poolLabel)}</li><li>Up to ${listing.accommodates} Guests</li>
          </ul>
          <p>${esc(listing.cardBlurb)}</p>
          <a class="btn" href="${esc(listing.path)}">Explore ${esc(listing.name)}
            ${ARROW}</a>
        </div>
      </article>`;
}

function homepage() {
  const description = "iWantMiami: The Verdant and The Monarch, curated luxury vacation homes in Miami with private pools, room for families and groups, and direct booking.";
  const title = "iWantMiami | Luxury Vacation Homes in Miami";
  const reviews = listings.flatMap((listing) => listing.reviews).map(reviewHtml).join("");
  const data = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "LodgingBusiness",
        name: "iWantMiami",
        url: `${site.origin}/`,
        image: absolute("/images/hero-monarch.jpg"),
        email: site.supportEmail,
        address: {
          "@type": "PostalAddress",
          addressLocality: "Miami",
          addressRegion: "FL",
          addressCountry: "US",
        },
      },
      ...listings.map(rentalNode),
    ],
  };
  return `${head({ title, description, path: "/", image: "/images/hero-monarch.jpg", data })}
<body>
${header(true)}
<main id="main">
  <section class="hero" aria-labelledby="hero-title">
    <img class="hero-img" src="/images/hero-monarch.jpg" alt="The Monarch's backyard with pool, loungers and dining terrace at sunset" width="2048" height="1365" fetchpriority="high">
    <div class="hero-shade" aria-hidden="true"></div>
    <div class="wrap hero-inner">
      <div class="hero-copy">
        <p class="eyebrow">Luxury Vacation Homes</p>
        <h1 class="display" id="hero-title">Your Miami Getaway Awaits</h1>
        <p class="hero-sub">Exceptional private homes.<br>Unforgettable Miami stays.</p>
      </div>
      <form class="search" id="book" aria-label="Search availability" novalidate>
        <div class="field">
          <label for="checkin">Check In</label>
          <input id="checkin" name="checkin" type="date" required>
        </div>
        <div class="field">
          <label for="checkout">Check Out</label>
          <input id="checkout" name="checkout" type="date" required>
        </div>
        <div class="field">
          <label for="guests">Guests</label>
          <select id="guests" name="guests">
            <option value="">Add guests</option>
            ${guestOptions(0)}
          </select>
        </div>
        <button class="btn" type="submit">Find Your Stay
          ${ARROW}
        </button>
        <p class="search-note" id="search-note" role="status" hidden></p>
      </form>
    </div>
  </section>

  <section class="wrap search-results" id="search-results" hidden aria-live="polite">
    <h2 class="display" id="results-title">Availability</h2>
    <div class="home-grid" id="results-list"></div>
  </section>

  <section class="wrap homes" id="homes" aria-labelledby="homes-title">
    <div class="section-head">
      <div>
        <p class="eyebrow">Our Homes</p>
        <h2 class="display" id="homes-title">Curated Homes for Extraordinary Stays</h2>
      </div>
      <div class="section-aside">
        <p>Beautifully designed vacation homes in the heart of Miami. Whether you are here to relax, celebrate, or explore, iWantMiami offers the perfect home base for your stay.</p>
        <a class="text-link" href="#homes">View All Homes
          ${ARROW}</a>
      </div>
    </div>
    <div class="home-grid">
      ${homeCard(verdant)}
      ${homeCard(monarch)}
    </div>
  </section>

  <section class="band-sand" aria-label="The iWantMiami difference">
    <div class="wrap features">
      <div class="feature">
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="#0F4A3C" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M2 10c2 0 2-1.5 4-1.5S8 10 10 10s2-1.5 4-1.5S16 10 18 10s2-1.5 4-1.5M2 15c2 0 2-1.5 4-1.5S8 15 10 15s2-1.5 4-1.5S16 15 18 15s2-1.5 4-1.5M2 20c2 0 2-1.5 4-1.5S8 20 10 20s2-1.5 4-1.5S16 20 18 20s2-1.5 4-1.5"/></svg>
        <div><h3>Private Pools</h3><p>Relax and unwind in your own private oasis.</p></div>
      </div>
      <div class="feature">
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="#0F4A3C" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/></svg>
        <div><h3>Spacious Homes</h3><p>Perfect for families and groups.</p></div>
      </div>
      <div class="feature">
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="#0F4A3C" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s7-6.2 7-12a7 7 0 0 0-14 0c0 5.8 7 12 7 12z"/><circle cx="12" cy="10" r="2.5"/></svg>
        <div><h3>Prime Locations</h3><p>Minutes from Miami's top attractions.</p></div>
      </div>
      <div class="feature">
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="#0F4A3C" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/></svg>
        <div><h3>Thoughtful Details</h3><p>Clean, comfortable homes with everything you need.</p></div>
      </div>
    </div>
  </section>

  <section class="explore" id="explore" aria-labelledby="explore-title">
    <img class="explore-img" src="/images/explore-miami.jpg" alt="Miami skyline over Biscayne Bay at sunset" width="1800" height="856" loading="lazy">
    <div class="explore-copy">
      <p class="eyebrow">Explore Miami</p>
      <h2 class="display" id="explore-title">World-Class Attractions Right Around the Corner</h2>
      <p>Stay close to the best of Miami. From the Design District's shopping and dining to Wynwood's art scene, beautiful beaches, and vibrant nightlife, everything is just minutes away.</p>
      <ul class="chips" aria-label="Nearby neighborhoods">
        <li>Design District</li><li>Wynwood</li><li>Midtown</li><li>Miami Beach</li><li>Brickell</li>
      </ul>
      <p>Spend your days out in the city, then come home to your own private pool. Our guide covers where to eat, shop, and explore near each home.</p>
      <div class="actions">
        <a class="btn" href="${esc(site.guideUrl)}" rel="noopener noreferrer">Explore Miami
          ${ARROW}</a>
        <a class="text-link" href="#top" data-scroll-top>Check Availability
          ${ARROW}</a>
      </div>
    </div>
  </section>

  <section class="wrap about" id="about" aria-labelledby="about-title">
    <div class="about-head">
      <p class="eyebrow">Hospitality, the iWantMiami Way</p>
      <h2 class="display" id="about-title">A great stay starts long before check-in.</h2>
    </div>
    <div class="pillars">
      <div class="pillar">
        <h3>Homes prepared with care</h3>
        <p>Every home is cleaned, checked, and ready before you arrive.</p>
      </div>
      <div class="pillar">
        <h3>Straightforward communication</h3>
        <p>Clear check-in details and a real person to reach when you need something.</p>
      </div>
      <div class="pillar">
        <h3>Book direct with confidence</h3>
        <p>Real-time availability and clear total pricing before you reserve.</p>
      </div>
    </div>
  </section>

  <section class="band-sand" aria-labelledby="reviews-title">
    <div class="wrap reviews">
      <p class="eyebrow">Guest Reviews</p>
      <h2 class="display" id="reviews-title">What Our Guests Say</h2>
      <div class="review-list" id="review-list" data-reviews-for="all">
        ${reviews}
      </div>
    </div>
  </section>

  <section class="wrap faq" id="faqs" aria-labelledby="faq-title">
    <div class="faq-head">
      <p class="eyebrow">FAQs</p>
      <h2 class="display" id="faq-title">Good to Know Before You Book</h2>
      <p>Anything else? Email us at <a href="mailto:${esc(site.supportEmail)}">${esc(site.supportEmail)}</a>.</p>
    </div>
    <div class="faq-list">
      <details>
        <summary>How do I book?</summary>
        <p>Choose your dates and select Find Your Stay. Live availability and pricing stay on this site. Open a home to see the itemized total, then Request to Book. Your card is saved for the request, and you are notified once the iWantMiami team approves it. Nothing is charged when you send the request.</p>
      </details>
      <details>
        <summary>How many guests can stay?</summary>
        <p>The Verdant sleeps 12 guests in 6 bedrooms and 4.5 bathrooms. The Monarch sleeps 12 guests in 5 bedrooms and 3.5 bathrooms.</p>
      </details>
      <details>
        <summary>How long can I stay?</summary>
        <p>Stays run from 2 to 90 nights.</p>
      </details>
      <details>
        <summary>What time is check-in and checkout?</summary>
        <p>Check-in is at ${prettyTime(catalog.checkInTime)} and checkout is at ${prettyTime(catalog.checkOutTime)}. The person booking must be 21 or older.</p>
      </details>
      <details>
        <summary>Is there a damage waiver?</summary>
        <p>Yes. An $80 damage waiver is included with every stay.</p>
      </details>
      <details>
        <summary>Can I bring a pet?</summary>
        <p>Pets are welcome. A $150 pet fee applies per pet per stay on the Booking Engine. Add the pet count in your request notes so the iWantMiami team can include it.</p>
      </details>
      <details>
        <summary>Can I check in early or check out late?</summary>
        <p>Early check-in and late checkout are $100 each, subject to availability upon request. They are not added automatically. Email ${esc(site.supportEmail)} after you reserve.</p>
      </details>
    </div>
  </section>

  <section class="cta" aria-labelledby="cta-title">
    <img class="cta-img" src="/images/terrace.jpg" alt="" width="2172" height="724" loading="lazy">
    <div class="cta-shade" aria-hidden="true"></div>
    <div class="wrap cta-inner">
      <p class="eyebrow">The iWantMiami Experience</p>
      <h2 class="display" id="cta-title">More Than a Stay.<br>It's a State of Mind.</h2>
      <p>More space. More privacy. More Miami. Our homes give you the freedom to relax, reconnect, and experience the city on your terms.</p>
      <a class="btn btn-light" href="#top" data-scroll-top>Check Availability
        ${ARROW}</a>
    </div>
  </section>
</main>
${footer(true)}
${scripts("/js/home.js")}`;
}

function rentalNode(listing) {
  const review = listing.reviews[0];
  return {
    "@type": "VacationRental",
    name: listing.name,
    url: `${site.origin}${listing.path}`,
    description: listing.metaDescription,
    image: absolute(listing.ogImage),
    numberOfBedrooms: listing.bedrooms,
    numberOfBathroomsTotal: listing.bathrooms,
    occupancy: { "@type": "QuantitativeValue", maxValue: listing.accommodates },
    address: {
      "@type": "PostalAddress",
      addressLocality: "Miami",
      addressRegion: "FL",
      addressCountry: "US",
    },
    containedInPlace: { "@type": "LodgingBusiness", name: "iWantMiami", url: `${site.origin}/` },
    ...(review
      ? {
          review: {
            "@type": "Review",
            author: { "@type": "Person", name: review.reviewerFirstName },
            datePublished: review.date,
            reviewBody: review.text,
            reviewRating: { "@type": "Rating", ratingValue: review.rating, bestRating: 5 },
          },
        }
      : {}),
  };
}

function gallery(listing) {
  const photos = [
    ...listing.localPhotos.map((photo) => ({ url: photo.url, thumbnail: photo.url, alt: photo.alt })),
    ...listing.photos.map((photo, index) => ({
      url: photo.url,
      thumbnail: photo.thumbnail || photo.url,
      alt: photo.caption || `${listing.name} photo ${index + 1}`,
    })),
  ];
  const first = photos[0];
  const thumbs = photos
    .map(
      (photo, index) => `<button type="button" data-full="${esc(photo.url)}" data-alt="${esc(photo.alt)}" aria-label="Show photo ${index + 1}"${index === 0 ? ' aria-current="true"' : ""}>
        <img src="${esc(photo.thumbnail)}" alt="">
      </button>`,
    )
    .join("");
  return `<div class="gallery">
    <button class="gallery-main" type="button" aria-label="Open photo gallery">
      <img id="gallery-image" src="${esc(first.url)}" alt="${esc(first.alt)}">
    </button>
    <div class="thumbs">${thumbs}</div>
  </div>
  <dialog class="lightbox" id="lightbox">
    <div class="lightbox-bar">
      <p id="lightbox-caption"></p>
      <div class="lightbox-nav">
        <button type="button" class="btn btn-light" id="lightbox-prev">Previous</button>
        <button type="button" class="btn btn-light" id="lightbox-next">Next</button>
        <button type="button" class="btn" id="lightbox-close">Close</button>
      </div>
    </div>
    <img id="lightbox-image" alt="">
  </dialog>`;
}

function propertyPage(listing) {
  const title =
    listing.slug === "verdant"
      ? "The Verdant | 6 Bedroom Luxury Home in Miami | iWantMiami"
      : "The Monarch | 5 Bedroom Luxury Home with Heated Pool | iWantMiami";
  const sqft = new Intl.NumberFormat("en-US").format(listing.areaSquareFeet);
  const groups = groupAmenities(listing.amenities)
    .map(
      (group) => `<div class="amenity-group"><h3>${esc(group.name)}</h3><ul class="highlights">${group.items
        .map((item) => `<li>${esc(item)}</li>`)
        .join("")}</ul></div>`,
    )
    .join("");
  const rooms = listing.rooms
    .map(
      (room) => `<li><strong>${esc(room.name)}</strong><span>${esc(room.bed)}${room.notes ? ` · ${esc(room.notes)}` : ""}</span></li>`,
    )
    .join("");
  const taxes = (listing.taxes || catalog.taxes)
    .map((tax) => `<li>${esc(tax.name)} ${tax.percent}%</li>`)
    .join("");
  const copy = listing.publicDescription;
  const sections = [
    ["The home", copy.summary],
    ["The space", copy.space],
    ["Arrival", copy.access],
    ["The neighborhood", copy.neighborhood],
    ["Getting around", copy.transit],
    ["Good to know", copy.notes],
    ["During your stay", copy.interactionWithGuests],
  ]
    .map(([heading, text]) => `<section class="block"><h2>${heading}</h2><div class="prose">${prose(text)}</div></section>`)
    .join("");
  return `${head({
    title,
    description: listing.metaDescription,
    path: listing.path,
    image: listing.ogImage,
    data: { "@context": "https://schema.org", "@graph": [rentalNode(listing)] },
  })}
<body data-listing="${esc(listing.slug)}">
${header(false)}
<main id="main" class="wrap property">
  <p class="crumb"><a href="/">iWantMiami</a> / ${esc(listing.name)}</p>
  <div>
    <p class="eyebrow">${esc(listing.neighborhood)}</p>
    <h1 class="display">${esc(listing.name)}</h1>
    <p class="subtitle">${esc(listing.title)}</p>
    <ul class="facts">
      <li>${listing.bedrooms} bedrooms</li>
      <li>${listing.bathrooms} bathrooms</li>
      <li>Up to ${listing.accommodates} guests</li>
      <li>${sqft} sq ft</li>
      <li>${esc(listing.poolLabel)}</li>
      <li>Self check-in</li>
      <li>Check-in ${prettyTime(listing.checkInTime)}</li>
      <li>Checkout ${prettyTime(listing.checkOutTime)}</li>
      <li>Ages 21+</li>
      <li>${listing.minNights}–${listing.maxNights} nights</li>
    </ul>
  </div>
  ${gallery(listing)}
  <div class="layout">
    <div class="story">
      <section class="block">
        <h2>Highlights</h2>
        <ul class="highlights">${listing.highlights.map((item) => `<li>${esc(item)}</li>`).join("")}</ul>
      </section>
      ${sections}
      <section class="block">
        <h2>Where everyone sleeps</h2>
        <ul class="rooms">${rooms}</ul>
        <p class="fineprint">${esc(listing.bathNote)}</p>
      </section>
      <section class="block">
        <h2>Amenities</h2>
        ${groups}
      </section>
      <section class="block">
        <h2>Fees and stay</h2>
        <ul class="highlights">
          <li>Weeknights from ${money.format(listing.pricing.basePrice)}. Friday and Saturday from ${money.format(listing.pricing.weekendBasePrice)}. The quote for your dates is the price you pay.</li>
          <li>Cleaning fee is typically ${money.format(listing.pricing.cleaningFee)}. The quote includes the exact amount.</li>
          <li>Damage waiver ${money.format(80)} per stay.</li>
          <li>Pet fee ${money.format(150)} per pet per stay. Add the pet count in your request notes.</li>
          <li>Early check-in and late checkout are ${money.format(100)} each, subject to availability upon request.</li>
        </ul>
        <h3 class="policy-title">Taxes</h3>
        <ul class="highlights">${taxes}</ul>
      </section>
      <section class="block">
        <h2>House rules</h2>
        <p class="rules">${esc(listing.houseRules)}</p>
      </section>
      <section class="block">
        <h2>Guest reviews</h2>
        <div class="review-list" id="review-list" data-reviews-for="${esc(listing.slug)}">
          ${listing.reviews.map(reviewHtml).join("")}
        </div>
      </section>
    </div>
    <aside class="book-card" id="stay" aria-label="Check availability">
      <h2>Request to Book</h2>
      <form id="stay-form" novalidate>
        <div class="stack-field">
          <label for="stay-checkin">Check in</label>
          <input id="stay-checkin" name="checkIn" type="date" required>
        </div>
        <div class="stack-field">
          <label for="stay-checkout">Check out</label>
          <input id="stay-checkout" name="checkOut" type="date" required>
        </div>
        <div class="stack-field">
          <label for="stay-guests">Guests</label>
          <select id="stay-guests" name="guests">${guestOptions(2)}</select>
        </div>
        <div class="stack-field">
          <label for="stay-coupon">Coupon (optional)</label>
          <input id="stay-coupon" name="coupon" type="text" maxlength="40" autocomplete="off">
        </div>
        <p id="quote-status" class="fineprint" hidden></p>
        <div id="quote-breakdown"></div>
        <a class="btn" id="continue-book" href="${esc(listing.path)}" aria-disabled="true">Continue ${ARROW}</a>
        <p class="fineprint">Request to Book. Your card is authorized and saved for this request, and you will be notified once the iWantMiami team approves. This step shows the price. Checkout creates a fresh quote.</p>
      </form>
    </aside>
  </div>
</main>
${footer(false)}
${scripts("/js/property.js")}`;
}

function checkoutPage() {
  const title = "Request to Book | iWantMiami";
  const description = "Request to book The Verdant or The Monarch directly with iWantMiami. Your card is saved for the request and you are notified when the team approves it.";
  return `${head({
    title,
    description,
    path: "/checkout",
    image: "/images/hero-monarch.jpg",
    robots: "noindex,nofollow",
    data: { "@context": "https://schema.org", "@type": "WebPage", name: title, url: `${site.origin}/checkout` },
    extra: `<link rel="preconnect" href="https://pay.guesty.com">`,
  })}
<body>
${header(false)}
<main id="main">
  <section class="wrap confirm" id="confirmation" hidden>
    <p class="eyebrow">Request received</p>
    <h1 class="display" id="confirm-title">Your request is in</h1>
    <p id="confirm-status"></p>
    <p id="confirm-code"></p>
    <p id="confirm-dates"></p>
    <p id="confirm-body"></p>
    <a class="btn" href="/">Back to iWantMiami</a>
  </section>
  <div class="wrap checkout" id="checkout-flow">
    <p class="crumb"><a id="back-home" href="/">Back to iWantMiami</a></p>
    <p class="eyebrow">Request to Book</p>
    <h1 class="display" id="checkout-title">Request to Book</h1>
    <p id="choose-note">Open <a href="/verdant">The Verdant</a> or <a href="/monarch">The Monarch</a>, choose your dates, and continue here to request the stay.</p>
    <p id="config-note" class="form-error" role="status" hidden></p>
    <div class="checkout-layout">
      <div class="checkout-main">
        <form id="guest-form" novalidate>
          <section class="block">
            <h2>Your details</h2>
            <div class="stack-field">
              <label for="guest-first">First name</label>
              <input id="guest-first" name="firstName" autocomplete="given-name" required>
            </div>
            <div class="stack-field">
              <label for="guest-last">Last name</label>
              <input id="guest-last" name="lastName" autocomplete="family-name" required>
            </div>
            <div class="stack-field">
              <label for="guest-email">Email</label>
              <input id="guest-email" name="email" type="email" autocomplete="email" required>
            </div>
            <div class="stack-field">
              <label for="guest-phone">Phone</label>
              <input id="guest-phone" name="phone" type="tel" autocomplete="tel" inputmode="tel" placeholder="+1 305 555 0100" required>
            </div>
            <div class="stack-field">
              <label for="guest-notes">Message (optional)</label>
              <textarea id="guest-notes" name="notes" maxlength="1000" placeholder="Pet count, arrival time, or anything the team should know."></textarea>
            </div>
          </section>
          <section class="block">
            <h2>Card</h2>
            <p class="fineprint">Request to Book. Your card is authorized and saved for this request, and you will be notified once the iWantMiami team approves. Card details never touch iWantMiami servers. They stay in GuestyPay's secure form.</p>
            <div id="card-form"></div>
            <p id="form-error" class="form-error" role="alert" hidden></p>
            <button class="btn" id="submit-request" type="submit">Request to Book ${ARROW}</button>
          </section>
        </form>
      </div>
      <aside class="book-card" aria-label="Price">
        <h2>Your stay</h2>
        <div class="stack-field">
          <label for="stay-checkin">Check in</label>
          <input id="stay-checkin" type="date" required>
        </div>
        <div class="stack-field">
          <label for="stay-checkout">Check out</label>
          <input id="stay-checkout" type="date" required>
        </div>
        <div class="stack-field">
          <label for="stay-guests">Guests</label>
          <select id="stay-guests">${guestOptions(2)}</select>
        </div>
        <div class="stack-field">
          <label for="stay-coupon">Coupon (optional)</label>
          <input id="stay-coupon" type="text" maxlength="40" autocomplete="off">
        </div>
        <p id="quote-status" class="fineprint" hidden></p>
        <div id="quote-breakdown"></div>
      </aside>
    </div>
  </div>
</main>
${footer(false)}
${scripts(
  "/js/checkout.js",
  `<script src="https://pay.guesty.com/tokenization/v3/init.js" defer></script>\n`,
)}`;
}

function legalShell({ title, description, path, heading, lead, body, moduleSrc = "/js/page.js" }) {
  return `${head({
    title,
    description,
    path,
    image: "/images/hero-monarch.jpg",
    data: { "@context": "https://schema.org", "@type": "WebPage", name: title, url: `${site.origin}${path}` },
  })}
<body>
${header(false)}
<main id="main" class="wrap legal">
  <p class="crumb"><a href="/">iWantMiami</a> / ${esc(heading)}</p>
  <p class="eyebrow">Requin Hospitality LLC</p>
  <h1 class="display">${esc(heading)}</h1>
  <p class="legal-lead">${lead}</p>
  ${body}
</main>
${footer(false)}
${scripts(moduleSrc)}`;
}

function smsOptInPage() {
  const title = "Cleaner & Contractor SMS Opt-In | iWantMiami";
  const description =
    "Contracted cleaning and operations staff for Requin Hospitality LLC (iWantMiami) can opt in to operational SMS from (844) 699-9922.";
  const body = `<div class="legal-body">
    <p>Contracted cleaning and operations staff for Requin Hospitality LLC, doing business as iWantMiami, can opt in to receive operational SMS notifications from ${esc(site.smsNumber)}. These messages cover short-term rental turnover cleaning job offers, YES/NO acceptance confirmations, and day-before reminders for Miami properties The Verdant and The Monarch.</p>
    <p>This program is for contracted staff only. It is not a guest marketing list. Consent is not a condition of contracting with Requin Hospitality LLC.</p>
  </div>
  <section class="optin-confirm" id="sms-opt-in-confirm" tabindex="-1" hidden>
    <p class="eyebrow">Opt-in received</p>
    <h2>You are opted in</h2>
    <p>Thank you. If you opted in, iWantMiami Cleaner Operations may send operational SMS from ${esc(site.smsNumber)}. Reply HELP for help or STOP to opt out. Message and data rates may apply.</p>
    <p><a class="btn" href="/">Back to iWantMiami</a></p>
  </section>
  <form class="optin-card" id="sms-opt-in-form" novalidate>
    <h2>SMS opt-in</h2>
    <div class="stack-field">
      <label for="sms-full-name">Full Name</label>
      <input id="sms-full-name" name="fullName" autocomplete="name" required>
    </div>
    <div class="stack-field">
      <label for="sms-phone">Mobile Phone Number</label>
      <input id="sms-phone" name="phone" type="tel" autocomplete="tel" inputmode="tel" placeholder="+1 305 555 0100" required>
    </div>
    <div class="optin-consent">
      <input id="sms-consent" name="consent" type="checkbox" value="yes">
      <label for="sms-consent">I agree to receive operational SMS from Requin Hospitality LLC (iWantMiami) at the mobile number above, sent from ${esc(site.smsNumber)}. Messages include turnover cleaning job offers, YES/NO acceptance confirmations, and day-before reminders for The Verdant and The Monarch. Message frequency is up to 10 messages/month. Message and data rates may apply. Reply HELP for help or STOP to opt out. See our <a href="/privacy">Privacy Policy</a> and <a href="/sms-terms">SMS Terms</a>.</label>
    </div>
    <p id="sms-opt-in-error" class="form-error" role="alert" hidden></p>
    <button class="btn" type="submit">Opt in to SMS ${ARROW}</button>
  </form>`;
  return legalShell({
    title,
    description,
    path: "/sms-opt-in",
    heading: "Cleaner & Contractor SMS Opt-In",
    lead: "Operational text messages for contracted cleaning and operations staff.",
    body,
    moduleSrc: "/js/sms-opt-in.js",
  });
}

function privacyPage() {
  const title = "Privacy Policy | iWantMiami";
  const description =
    "Privacy Policy for Requin Hospitality LLC (DBA iWantMiami), including how mobile numbers and SMS opt-in data are handled.";
  const body = `<div class="legal-body">
    <p>This Privacy Policy describes how ${esc(site.legalName)}, doing business as iWantMiami, collects and uses information on this website and in the iWantMiami Cleaner Operations SMS program.</p>
    <h2>Who we are</h2>
    <p>${esc(site.legalName)} (DBA iWantMiami)<br>${esc(site.legalAddress)}<br>Email: <a href="mailto:${esc(site.complianceEmail)}">${esc(site.complianceEmail)}</a></p>
    <h2>Information we collect</h2>
    <p>When guests request a stay, we collect booking details such as name, email, phone number, stay dates, and payment authorization handled by our booking and payment providers. When contracted cleaning or operations staff use the SMS opt-in page, we collect full name, mobile phone number, and SMS consent.</p>
    <h2>How we use information</h2>
    <p>We use guest information to respond to booking requests, operate stays at The Verdant and The Monarch, and provide customer support. We use staff mobile numbers and consent records to send operational SMS: turnover cleaning job offers, YES/NO acceptance confirmations, and day-before reminders.</p>
    <h2>SMS and mobile information</h2>
    <p>Mobile phone numbers, SMS opt-in data, and consent will not be shared with, sold to, or rented to third parties or affiliates for marketing or promotional purposes.</p>
    <p>We use service providers, including our SMS platform, only to deliver operational messages and operate this website. Those providers may process the data solely to provide that service.</p>
    <h2>How to contact us</h2>
    <p>Questions about this policy or SMS consent can be sent to <a href="mailto:${esc(site.complianceEmail)}">${esc(site.complianceEmail)}</a>. You can also reply HELP to any program message, or STOP to opt out.</p>
    <p>See the <a href="/sms-terms">SMS Terms &amp; Conditions</a> for program details.</p>
  </div>`;
  return legalShell({
    title,
    description,
    path: "/privacy",
    heading: "Privacy Policy",
    lead: `${esc(site.legalName)} (DBA iWantMiami)`,
    body,
  });
}

function smsTermsPage() {
  const title = "SMS Terms & Conditions | iWantMiami";
  const description =
    "SMS Terms for iWantMiami Cleaner Operations, the operational messaging program of Requin Hospitality LLC.";
  const body = `<div class="legal-body">
    <p>These SMS Terms &amp; Conditions apply to the <strong>${esc(site.smsProgramName)}</strong> program operated by ${esc(site.legalName)} (DBA iWantMiami).</p>
    <h2>Program name</h2>
    <p>${esc(site.smsProgramName)} (${esc(site.legalName)})</p>
    <h2>Who can receive messages</h2>
    <p>Contracted cleaning and operations staff who opt in on the <a href="/sms-opt-in">SMS opt-in page</a> may receive texts from ${esc(site.smsNumber)} about turnover work at The Verdant and The Monarch in Miami.</p>
    <h2>Message types</h2>
    <ul>
      <li>Turnover cleaning job offers</li>
      <li>YES/NO acceptance confirmations</li>
      <li>Scheduling reminders, including day-before reminders</li>
    </ul>
    <h2>Message frequency</h2>
    <p>Message frequency varies by bookings, typically 2–10 messages/month.</p>
    <h2>Rates</h2>
    <p>Message and data rates may apply.</p>
    <h2>Opt out</h2>
    <p>Reply STOP at any time to opt out. After you send STOP, we will confirm that you have been unsubscribed and will send no further program messages unless you opt in again.</p>
    <h2>Help</h2>
    <p>Reply HELP or email <a href="mailto:${esc(site.complianceEmail)}">${esc(site.complianceEmail)}</a> for help.</p>
    <h2>Carriers</h2>
    <p>Carriers are not liable for delayed or undelivered messages.</p>
    <h2>Privacy</h2>
    <p>Read our <a href="/privacy">Privacy Policy</a> for how mobile numbers, SMS opt-in data, and consent are handled. Mobile phone numbers, SMS opt-in data, and consent will not be shared with, sold to, or rented to third parties or affiliates for marketing or promotional purposes.</p>
    <h2>Contact</h2>
    <p>${esc(site.legalName)} (DBA iWantMiami)<br>${esc(site.legalAddress)}<br><a href="mailto:${esc(site.complianceEmail)}">${esc(site.complianceEmail)}</a></p>
  </div>`;
  return legalShell({
    title,
    description,
    path: "/sms-terms",
    heading: "SMS Terms & Conditions",
    lead: `${esc(site.smsProgramName)} (${esc(site.legalName)})`,
    body,
  });
}

function missingPage() {
  const title = "Page not found | iWantMiami";
  const description = "That page is not on iWantMiami. Visit the homes or search availability.";
  return `${head({
    title,
    description,
    path: "/404.html",
    image: "/images/hero-monarch.jpg",
    robots: "noindex,nofollow",
    data: { "@context": "https://schema.org", "@type": "WebPage", name: title },
  })}
<body>
${header(false)}
<main id="main" class="wrap missing">
  <p class="eyebrow">404</p>
  <h1 class="display">This page is not on the map.</h1>
  <p>The homes are still here. Head back and choose dates for The Verdant or The Monarch.</p>
  <p><a class="btn" href="/">Back to iWantMiami</a></p>
</main>
${footer(false)}
${scripts("/js/page.js")}`;
}

function siteConfig() {
  const config = {
    origin: site.origin,
    supportEmail: site.supportEmail,
    paymentProviderId: site.paymentProviderId,
    guideUrl: site.guideUrl,
    maxGuests: catalog.maxGuests,
    minNights: catalog.minNights,
    maxNights: catalog.maxNights,
    listings: Object.fromEntries(listings.map((listing) => [listing.slug, { name: listing.name, path: listing.path }])),
  };
  return `window.IWM = ${JSON.stringify(config, null, 2)};\n`;
}

function robots() {
  return `User-agent: *\nAllow: /\nDisallow: /checkout\nDisallow: /api/\n\nSitemap: ${site.origin}/sitemap.xml\n`;
}

function sitemap() {
  const urls = ["/", "/verdant", "/monarch", "/sms-opt-in", "/privacy", "/sms-terms"]
    .map(
      (path) => `  <url>\n    <loc>${site.origin}${path}</loc>\n    <lastmod>${catalog.verifiedOn}</lastmod>\n  </url>`,
    )
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}

const pages = {
  "site/index.html": homepage(),
  "site/verdant/index.html": propertyPage(verdant),
  "site/monarch/index.html": propertyPage(monarch),
  "site/checkout/index.html": checkoutPage(),
  "site/sms-opt-in/index.html": smsOptInPage(),
  "site/privacy/index.html": privacyPage(),
  "site/sms-terms/index.html": smsTermsPage(),
  "site/404.html": missingPage(),
  "site/robots.txt": robots(),
  "site/sitemap.xml": sitemap(),
  "site/js/site-config.js": siteConfig(),
};

const compliancePages = new Set([
  "site/sms-opt-in/index.html",
  "site/privacy/index.html",
  "site/sms-terms/index.html",
]);
const forbidden = [/hello@iwantmiami\.com/i, /guestybookings/i, /requin/i, /class="badge"/, />NEW</, /Up to 14/i, /4 Bathrooms/];
for (const [file, html] of Object.entries(pages)) {
  const patterns = compliancePages.has(file) ? forbidden.filter((pattern) => pattern.source !== "requin") : forbidden;
  const hit = patterns.find((pattern) => pattern.test(html));
  if (hit) throw new Error(`${file} contains forbidden content ${hit}`);
}

await mkdir("site/verdant", { recursive: true });
await mkdir("site/monarch", { recursive: true });
await mkdir("site/checkout", { recursive: true });
await mkdir("site/sms-opt-in", { recursive: true });
await mkdir("site/privacy", { recursive: true });
await mkdir("site/sms-terms", { recursive: true });
await mkdir("site/js", { recursive: true });
await Promise.all(Object.entries(pages).map(([file, html]) => writeFile(file, html)));
console.log(`Rendered ${Object.keys(pages).length} site files.`);
