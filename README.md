# iWantMiami

Direct booking site for two Miami homes, **The Verdant** and **The Monarch**. Guests search availability, review an itemized quote, and send a Request to Book on this site. Guesty Booking Engine API and GuestyPay run behind Netlify Functions. Card numbers stay in GuestyPay's payment form.

The visual system matches the existing iWantMiami site: Cormorant Garamond and Jost, ivory and deep green, and the same homepage photography.

## Develop

```bash
npm install
npm test
npm run build
npm run preview
```

`npm test` renders the pages, runs the offline function tests, and checks that the functions bundle. `npm run build` typechecks, renders `site/`, and copies it to `dist/`. The preview command serves the static pages only. Live quotes need `netlify dev` and the environment variables below.

## Environment variables

Set these in the Netlify UI, or with `netlify env:set`, scoped to **Functions** (and Builds if you want `netlify dev` to see them). Mark `GUESTY_BE_CLIENT_SECRET` as a secret. Redeploy after changing them. Values in `netlify.toml` are not available to functions.

| Name | Purpose |
| --- | --- |
| `GUESTY_BE_CLIENT_ID` | Booking Engine API client id |
| `GUESTY_BE_CLIENT_SECRET` | Booking Engine API client secret |
| `GUESTY_PAYMENT_PROVIDER_ID` | GuestyPay provider id. Default `6adf32ef5bfd3c8686bb5caa` |
| `GUESTY_INQUIRY_HOLD_HOURS` | Optional hold length: `-1`, `12`, `24`, `36`, `48`, or `72`. Default `48` |

Create the API key in Guesty under Distribution, Booking Engine API. Choose **Requests to book** or **Both**, and include both homes. Guesty also requires the account to be activated for the Booking Engine API (a manual reservation plus a first Booking Engine reservation) before live calls succeed.

Do not commit `.env`. `.env.example` lists the names only.

## Token limit

Guesty allows **5 token requests per account per day**. Each token lasts 24 hours. The functions cache that token in a site-wide Netlify Blobs store (`guesty-be-tokens`) and refresh it only when it is near expiry. They do not request a new token on every search, quote, or inquiry.

`netlify dev` does not share the production blob store, so a local session can spend one of those five requests. Local development refuses the token call unless `GUESTY_BE_ALLOW_TOKEN_FETCH=true`. The automated tests mock Guesty and do not need the flag.

## Deploy

Connect the repository in Netlify. The build command is `npm run build` and the publish directory is `dist`. Git-based deploys are the normal path.

For a manual deploy from a machine that already has the CLI linked to the site:

```bash
netlify deploy --build
```

`netlify deploy` without `--build` uploads the current folder and skips the build, so the functions and `dist/` output would be wrong. Use `--build`. Add `--prod` only when that deploy should become production.

After a custom domain is attached, change `origin` in `data/site.json` and redeploy so canonical URLs, Open Graph images, and the sitemap use that domain.

## Booking behavior

- Search calls `GET /api/availability` (also available at `/api/search`) and stays on this site.
- A property page calls `POST /api/quote` for an itemized total. That quote is for display.
- Checkout creates a **new** quote, tokenizes the card with GuestyPay (`pm_...`), and submits `POST /api/inquiry`. A quote and a card token are never reused. If submission fails, checkout quotes again and asks for the card again.
- Nothing is charged when the request is sent. The card is saved for the request. The iWantMiami team approves it, and the guest is emailed at the address they entered.
- Early check-in and late checkout ($100 each) are **subject to availability upon request**. They are not automatic Booking Engine fees. The damage waiver is $80 per stay. The pet fee is $150 per pet per stay. Add the pet count in the request notes.
- Stays are 2 to 90 nights. Check-in is 4:00 PM, checkout is 11:00 AM, and the person booking must be 21 or older.

The Monarch is offered as Request to Book on this site. If Guesty rejects inquiries for that home, turn on requests-to-book for The Monarch in Guesty and try again.

Contact on the site is `support@iwantmiami.com`.
