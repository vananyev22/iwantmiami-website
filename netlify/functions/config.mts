import type { Config } from "@netlify/functions";
import { siteConfig } from "./lib/catalog.mts";
import { bookingCredentialsConfigured, env, inquiryHoldHours, tokenFetchBlocked } from "./lib/env.mts";
import { json } from "./lib/http.mts";

export default function () {
  return json({
    ok: true,
    paymentProviderId: env("GUESTY_PAYMENT_PROVIDER_ID") || siteConfig.paymentProviderId,
    bookingEnabled: bookingCredentialsConfigured() && !tokenFetchBlocked(),
    holdHours: inquiryHoldHours(),
    supportEmail: siteConfig.supportEmail,
  });
}

export const config: Config = {
  path: "/api/config",
  method: "GET",
};
