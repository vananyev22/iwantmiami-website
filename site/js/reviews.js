import { esc } from "./format.js";

export function reviewKey(review) {
  return [review.listingSlug, review.reviewerFirstName, review.date, String(review.text || "").replace(/\s+/g, " ").trim().slice(0, 48)].join("|");
}

export function reviewHtml(review) {
  const rating = Math.max(0, Math.min(5, Math.round(Number(review.rating) || 0)));
  const stars = `${"★".repeat(rating)}${"☆".repeat(5 - rating)}`;
  const when = review.date ? formatDate(review.date) : "";
  const meta = [review.listingName, when, "Verified stay"].filter(Boolean).join(" · ");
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
    ${categoryLine(review.categoryRatings)}
    <p class="review-text">${esc(review.text)}</p>
    ${reply}
  </article>`;
}

export async function hydrateReviews(root) {
  if (!root) return;
  const scope = root.dataset.reviewsFor || "all";
  const url = scope === "all" ? "/api/reviews" : `/api/reviews?listing=${encodeURIComponent(scope)}`;
  try {
    const response = await fetch(url, { headers: { accept: "application/json" } });
    if (!response.ok) return;
    const data = await response.json();
    if (!data?.ok || !Array.isArray(data.reviews)) return;
    const existing = new Set([...root.querySelectorAll("[data-review]")].map((node) => node.getAttribute("data-review")));
    const fresh = data.reviews.filter((review) => review?.text && !existing.has(reviewKey(review)));
    if (fresh.length) root.insertAdjacentHTML("beforeend", fresh.map(reviewHtml).join(""));
  } catch {
    /* The reviews already in the page stay in place. */
  }
}

function categoryLine(categories) {
  if (!categories || typeof categories !== "object") return "";
  const labels = {
    cleanliness: "cleanliness",
    accuracy: "accuracy",
    checkin: "check-in",
    communication: "communication",
    location: "location",
    value: "value",
  };
  const scores = Object.entries(labels)
    .filter(([key]) => Number.isFinite(Number(categories[key])))
    .map(([key, label]) => ({ label, score: Number(categories[key]) }));
  if (!scores.length) return "";
  if (scores.every((item) => item.score === 5)) {
    return `<p class="review-cats">5.0 for ${scores.map((item) => item.label).join(", ")}</p>`;
  }
  return `<p class="review-cats">${scores.map((item) => `${esc(item.label)} ${item.score}`).join(" · ")}</p>`;
}

function formatDate(isoDate) {
  const [year, month, day] = isoDate.split("-").map(Number);
  if (!year || !month || !day) return "";
  return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}
