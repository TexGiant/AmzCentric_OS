# Seller Central (SP-API) setup

Stock & Prime health needs read-only access to each client's Seller Central account through Amazon's Selling Partner API (SP-API). You do this once for the app; then each client approves it, much like the Amazon Ads connection.

## 1. Register as an SP-API developer (once, Amazon reviews it)

1. Sign in to Seller Central with the AmzCentric account → **Apps and Services → Develop Apps** (Partner Network).
2. Register as a developer. As an agency managing clients' accounts, choose the option for a solution provider that serves other sellers.
3. Request these roles. You must describe how each one is used; say the data is read-only, for internal reporting:
   - **Amazon Fulfillment**: inventory ledger by fulfillment center, reserved inventory.
   - **Inventory and Order Tracking**: Amazon-fulfilled shipments (date, SKU, ship-to state, shipping FC). Customer names and addresses are not stored.
   - **Brand Analytics**: Search Catalog Performance (search funnel by shipping speed). Needs Brand Registry.
4. Wait for approval. It usually takes days, sometimes a few weeks, and Amazon may ask follow-up questions.

## 2. Create the app

In **Develop Apps → Add new app client**:

| Field | Value |
|---|---|
| API type | SP API |
| Roles | the three above |
| OAuth Login URI | `https://os.amzcentric.com/api/spapi/login` |
| OAuth Redirect URI | `https://os.amzcentric.com/api/spapi/callback` |

Then open **View** on the LWA credentials and copy:
- the app ID (`amzn1.sp.solution…` or `amzn1.sellerapps.app…`)
- the LWA client ID
- the LWA client secret

## 3. Vercel

Project → Settings → Environment Variables (Production), then **Redeploy**:

| Name | Value |
|---|---|
| `SPAPI_APP_ID` | the app ID |
| `SPAPI_LWA_CLIENT_ID` | LWA client ID |
| `SPAPI_LWA_CLIENT_SECRET` | LWA client secret |
| `SPAPI_DRAFT_APP` | `true` while the app is in Draft (remove once Amazon publishes it) |

Never paste these values into chat, email, GitHub or the docs.

## 4. Database

Run `supabase/migrations/0012_seller_central.sql` in the Supabase SQL editor (after 0011).

## 5. Connect each client

1. In AmzCentric OS go to **Settings → Seller Central → Connect NA**. The person who approves must be the client's Seller Central account owner, or a user with admin rights.
2. Amazon shows the consent page. Press **Confirm**, then sign in to AmzCentric OS if asked.
3. Back on Settings → Seller Central, rename the account (e.g. "Client – US") and, under **Brands**, pick that account for the brand. Marketplace `ATVPDKIKX0DER` = US.
4. Linking requests the first reports straight away:
   - the last 3 days of stock by FC
   - reserved inventory
   - the last 28 days of shipments
   - the last 6 weeks of search data

   Data shows on the brand's **Stock & Prime** page within an hour or two.

## How it runs

- **Every day at 13:40 UTC** (`/api/cron/seller-central`) it requests:
  - yesterday's stock by fulfillment center
  - today's reserved inventory
  - the last 28 days of shipments by state (once a day; Amazon allows 12 of these every 8 hours)
  - last week's Search Catalog Performance (Sunday–Saturday)
- **Every 30 minutes** (`/api/cron/seller-central-poll`) it downloads finished reports.
- Settings → Seller Central shows each brand's last report status, and **Sync now** (admins) runs both steps immediately.

## What Amazon doesn't provide

- **Organic rank by zip code** and the **delivery promise for a zip code** have no API. Scraping Amazon's pages breaks its terms, so the team logs spot checks on the Stock & Prime page instead.
- **Brand Analytics** data only exists for brands in Brand Registry. A brand without it shows no fast-delivery data.
- **FC regions** come from the FC code's airport prefix (ONT8 = near Ontario, CA). Codes the app can't place are listed in Settings → Seller Central, where an admin assigns them.
