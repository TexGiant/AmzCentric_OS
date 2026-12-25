# Seller Central (SP-API) setup

Stock & Prime health needs read-only access to each client's Seller Central account through Amazon's Selling Partner API (SP-API). You do this once for the app; then each client approves it, much like the Amazon Ads connection.

## 1. Register as an SP-API developer (once, Amazon reviews it)

Registration now happens in the **Solution Provider Portal** (https://solutionproviderportal.amazon.com), not Seller Central's Develop Apps page.

1. **Portal account.** Sign in with the Amazon account that will own the app. "Not Authorized" means there is no portal account yet: choose **Register**, enroll the account and pick **Build applications that use SP APIs**.
2. **Verify your identity.** Have ready: the company registration number and registered address, a government ID or passport, a recent bank or credit card statement, and a phone for a PIN. Amazon ends with a short video call; keep the photo ID at hand.
3. **Developer profile** (**Get started** once identity is verified):
   - **Contact information**: the company name, `https://amzcentric.com`, country, primary contact.
   - **Data access**: **Public developer**. The app serves several clients' seller accounts, which is what "public" means; it does not have to be listed in the Appstore.
   - **Roles**: tick only these four. None is a restricted (PII) role, so the review is the standard one (about 1–2 weeks). Ticking a restricted role (e.g. Direct-to-Consumer Shipping, Tax Invoicing) adds a security audit and a call with Amazon, and the app doesn't need one.
     - **Amazon Fulfillment**: inventory ledger by fulfillment center, reserved inventory, the FBA fee preview, and (North America and Far East) Amazon's charges.
     - **Inventory and Order Tracking**: total sales, units and orders by day, hour and product; Amazon-fulfilled shipments (date, SKU, ship-to state, shipping FC). Without a restricted role Amazon leaves buyer names and addresses out of the report, and the app doesn't store them.
     - **Brand Analytics**: Search Catalog Performance (search funnel by shipping speed, cart adds) and Sales & Traffic by ASIN (sessions, page views, units, Buy Box %) for the product funnel. Needs Brand Registry.
     - **Finance and Accounting**: Amazon's charges in Europe, and everywhere from 27 August 2027, when Amazon removes the Finances API version the app uses. Its replacement needs this role. Balances also need it.
   - **Use cases**: see the text below.
   - **Security controls**: answer for how the team actually works. What the app itself does is listed below; questions about people and process (MFA on the team's accounts, who has access, incident response, staff training) only you can answer.
   - **Agreement**: read the Acceptable Use Policy and Data Protection Policy, tick the box, **Register**.
4. Wait for approval, and answer Amazon's follow-up emails quickly; slow replies are the usual cause of long reviews. Roles can be added later.

**Use case text** (adjust freely):

> AmzCentric is an Amazon agency. AmzCentric OS is our internal workspace for the client brands we manage; it is not sold or listed for other companies. Each client authorizes the app from their own Seller Central account. We use read-only reports to show the client's FBA stock by fulfillment center, reserved inventory, Amazon-fulfilled shipments aggregated by ship-to state and fulfillment center, Brand Analytics search performance by shipping speed, total sales by day and product, sales and traffic by product for a funnel of each product, and the fees and charges Amazon posts to the account, totaled by day, charge type and SKU, so the client can see what selling each product costs. This lets our account managers spot stock that is placed far from demand and protect Prime fast-delivery eligibility. The app makes no changes to the seller account. We do not request or store buyer names, addresses or other personal data.

**What the app does, for the security answers:**
- Read-only: it only requests reports (Reports API) and reads financial events (Finances API) and order totals (Sales API, no order or buyer details), and never writes to a seller account.
- Each seller's refresh token is encrypted at rest with AES-256-GCM (`src/lib/crypto.ts`); the key is a Vercel environment variable, never in code.
- LWA credentials live only in Vercel environment variables.
- All traffic is HTTPS (Vercel). The database is Supabase Postgres with row-level security; only admins can connect seller accounts or see the connection list, and every connection is written to the audit log.
- Only aggregated stock, shipment and charge data is stored (no buyer data, order IDs, or bank and payout details). Shipment rows are kept per day × SKU × state × FC.

## 2. Create the app

After the developer profile is approved, in the Solution Provider Portal choose **Add new app client**:

| Field | Value |
|---|---|
| App name | AmzCentric OS |
| API type | SP-API |
| Application type | Production |
| User access | Sellers |
| Roles | the ones Amazon granted, from the list above |
| OAuth Login URI | `https://os.amzcentric.com/api/spapi/login` |
| OAuth Redirect URI | `https://os.amzcentric.com/api/spapi/callback` |

**Save and exit** creates the app in Draft. Then open **View** on the LWA credentials and copy:
- the app ID (`amzn1.sp.solution…` or `amzn1.sellerapps.app…`)
- the LWA client ID
- the LWA client secret

Until the app is listed in the Selling Partner Appstore it is a public *unlisted* app: Amazon allows it at most 25 seller authorizations, and it stays in Draft, so keep `SPAPI_DRAFT_APP=true` (below).

**Without the Brand Analytics role** (Amazon can grant the other roles first): create the app with the roles you have and add Brand Analytics later. Everything else works. The two Brand Analytics reports (Search Catalog Performance, Sales & Traffic) are only requested when `SPAPI_BRAND_ANALYTICS=true` is set (below); without the role they would only fail and use up the seller's report quota. Once Amazon grants the role, set it in Vercel, redeploy, and press **Sync now** on Settings → Seller Central. The **Fast delivery in search** card and the organic side of the **Funnel** page stay empty until the role is granted. To get it, the public website has to meet Amazon's [website guidelines](https://developer-docs.amazon.com/sp-api/docs/website-guidelines) (a page describing the app's seller-facing features for the roles you ask for, and pricing), then you resubmit the developer profile.

Amazon deactivates an app that makes no successful call for 90 days, for good. The daily sync keeps it active once a seller is connected, so connect the first one soon after creating the app.

## 3. Vercel

Project → Settings → Environment Variables (Production), then **Redeploy**:

| Name | Value |
|---|---|
| `SPAPI_APP_ID` | the app ID |
| `SPAPI_LWA_CLIENT_ID` | LWA client ID |
| `SPAPI_LWA_CLIENT_SECRET` | LWA client secret |
| `SPAPI_DRAFT_APP` | `true` while the app is in Draft (remove once Amazon publishes it) |
| `SPAPI_BRAND_ANALYTICS` | `true` once Amazon has granted the Brand Analytics role; leave it unset until then |

Never paste these values into chat, email, GitHub or the docs.

## 4. Database

Run these in the Supabase SQL editor, in order, if they haven't been run yet (all are safe to re-run):
- `supabase/migrations/0012_seller_central.sql` (after 0011)
- `supabase/migrations/0015_product_funnel.sql` (after 0012; Sales & Traffic and cart adds for the Funnel page)
- `supabase/migrations/0017_amazon_charges.sql` (after 0012; Amazon's charges and fee estimates for the Amazon fees page)
- `supabase/migrations/0018_total_sales.sql` (after 0012; total sales by day, hour and product)

## 5. Connect each client

1. In AmzCentric OS go to **Settings → Seller Central → Connect NA**. The person who approves must be the client's Seller Central account owner, or a user with admin rights.
2. Amazon shows the consent page. Press **Confirm**, then sign in to AmzCentric OS if asked.
3. Back on Settings → Seller Central, rename the account (e.g. "Client – US") and, under **Brands**, pick that account for the brand. Marketplace `ATVPDKIKX0DER` = US.
4. Linking requests the first reports straight away:
   - the last 3 days of stock by FC
   - reserved inventory
   - the last 28 days of shipments
   - with `SPAPI_BRAND_ANALYTICS=true`: the last 6 weeks of search data
   - with `SPAPI_BRAND_ANALYTICS=true`: Sales & Traffic by ASIN, 4 days per run, newest first, until the last 30 days are filled

   Stock and shipments show on the brand's **Stock & Prime** page within an hour or two.

## How it runs

- **Every day at 13:40 UTC** (`/api/cron/seller-central`) it requests:
  - yesterday's stock by fulfillment center
  - today's reserved inventory
  - the last 28 days of shipments by state (once a day; Amazon allows 12 of these every 8 hours)
  - with `SPAPI_BRAND_ANALYTICS=true`: last week's Search Catalog Performance (Sunday–Saturday)
  - with `SPAPI_BRAND_ANALYTICS=true`: up to 4 missing days of Sales & Traffic by ASIN, within the last 30 days
  - every 3 days: the FBA fee preview (Amazon's estimated fees per unit), once per seller account
- **Every 30 minutes** (`/api/cron/seller-central-poll`) it downloads finished reports, then reads Amazon's charges day by day: the last 90 days at first, newest first, then each new day, with a few later re-reads because orders can post late.
- **Every 30 minutes** (`/api/cron/seller-sales`, migration `0018_total_sales.sql`) it reads total sales by day, hour and product. The first run after linking reads two years.
- Settings → Seller Central shows each brand's last report status, and **Sync now** (admins) runs both steps immediately.

## What Amazon doesn't provide

- **Organic rank by zip code** and the **delivery promise for a zip code** have no API. Scraping Amazon's pages breaks its terms, so the team logs spot checks on the Stock & Prime page instead.
- **Brand Analytics** data only exists for brands in Brand Registry. A brand without it shows no fast-delivery data.
- **FC regions** come from the FC code's airport prefix (ONT8 = near Ontario, CA). Codes the app can't place are listed in Settings → Seller Central, where an admin assigns them.
