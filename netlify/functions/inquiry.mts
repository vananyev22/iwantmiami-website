import type { Config } from "@netlify/functions";
import { productionGuestyClient } from "./lib/guesty.mts";
import { handleInquiry } from "./lib/inquiry.mts";

export default function (req: Request) {
  return handleInquiry(req, { client: productionGuestyClient() });
}

export const config: Config = {
  path: "/api/inquiry",
  method: "POST",
};
