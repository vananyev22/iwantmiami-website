import type { Config } from "@netlify/functions";
import { handleAvailability } from "./lib/availability.mts";
import { productionGuestyClient } from "./lib/guesty.mts";

export default function (req: Request) {
  return handleAvailability(req, { client: productionGuestyClient() });
}

export const config: Config = {
  path: ["/api/availability", "/api/search"],
  method: "GET",
};
