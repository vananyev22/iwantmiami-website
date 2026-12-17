import type { Config } from "@netlify/functions";
import { productionGuestyClient } from "./lib/guesty.mts";
import { handleQuote } from "./lib/quote.mts";

export default function (req: Request) {
  return handleQuote(req, { client: productionGuestyClient() });
}

export const config: Config = {
  path: "/api/quote",
  method: "POST",
};
