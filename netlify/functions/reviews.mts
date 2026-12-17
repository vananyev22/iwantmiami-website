import type { Config } from "@netlify/functions";
import { productionGuestyClient } from "./lib/guesty.mts";
import { handleReviews } from "./lib/reviews.mts";

export default function (req: Request) {
  return handleReviews(req, { client: productionGuestyClient() });
}

export const config: Config = {
  path: "/api/reviews",
  method: "GET",
};
