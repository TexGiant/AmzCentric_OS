// What Amazon charges each seller account (Finances API) and the fee preview report. Run: npm test
import { after, before, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import { chargeLabel, chargesFrom, daysToRead, feeKind, forMarketplace, parseFeePreview, summarizeCharges } from "../src/lib/charges/rules.ts";
import { ROLE_PERMS } from "../src/lib/rbac.ts";

process.env.NEXT_PUBLIC_SUPABASE_URL = "http://db.test";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test";
process.env.SPAPI_LWA_CLIENT_ID = "test";
process.env.SPAPI_LWA_CLIENT_SECRET = "test";
process.env.TOKEN_ENCRYPTION_KEY ??= Buffer.alloc(32, 1).toString("base64");
const { encryptSecret } = await import("../src/lib/crypto.ts");
const { syncCharges } = await import("../src/lib/charges/sync.ts");
const { requestSellerReports, REPORT } = await import("../src/lib/spapi/sync.ts");

const usd = (n) => ({ CurrencyCode: "USD", CurrencyAmount: n });
const fee = (FeeType, n) => ({ FeeType, FeeAmount: usd(n) });
const charge = (ChargeType, n) => ({ ChargeType, ChargeAmount: usd(n) });
const ORDER = "111-1234567-1234567";

const EVENTS = {
  ShipmentEventList: [
    {
      AmazonOrderId: ORDER,
      MarketplaceName: "Amazon.com",
      ShipmentItemList: [
        {
          SellerSKU: "HP-1",
          QuantityShipped: 2,
          ItemChargeList: [charge("Principal", 50), charge("Tax", 4), charge("ShippingCharge", 5)],
          ItemFeeList: [fee("Commission", -7.5), fee("FBAPerUnitFulfillmentFee", -8), fee("ShippingChargeback", -5), fee("GiftwrapChargeback", 0)],
          ItemTaxWithheldList: [{ TaxesWithheld: [charge("MarketplaceFacilitatorTax-Principal", -4)] }],
          PromotionList: [{ PromotionAmount: usd(-3) }],
        },
      ],
    },
  ],
  ShipmentSettleEventList: [{ AmazonOrderId: ORDER, ShipmentItemList: [{ SellerSKU: "HP-1", ItemFeeList: [fee("Commission", -7.5)] }] }],
  RefundEventList: [
    { AmazonOrderId: ORDER, MarketplaceName: "Amazon.com", ShipmentItemAdjustmentList: [{ SellerSKU: "HP-1", QuantityShipped: 1, ItemChargeAdjustmentList: [charge("Principal", -25), charge("Tax", -2)], ItemFeeAdjustmentList: [fee("Commission", 3.75), fee("RefundCommission", -0.75)] }] },
  ],
  ServiceFeeEventList: [{ FeeList: [fee("FBAStorageFee", -20)] }, { FeeList: [fee("Subscription", -39.99)] }, { FeeList: [fee("BrandNewFeeName", -1)] }],
  ProductAdsPaymentEventList: [
    { transactionType: "Charge", transactionValue: usd(-30) },
    { transactionType: "Refund", transactionValue: usd(5) },
  ],
  SellerDealPaymentEventList: [{ feeType: "RunLightningDealFee", totalAmount: usd(-150) }],
  AdjustmentEventList: [
    { AdjustmentType: "ReserveDebit", AdjustmentAmount: usd(-500) },
    { AdjustmentType: "WAREHOUSE_DAMAGE", AdjustmentAmount: usd(12), AdjustmentItemList: [{ SellerSKU: "HP-1", TotalAmount: usd(12) }] },
  ],
  LoanServicingEventList: [{ LoanAmount: usd(-900) }],
  SomethingNewEventList: [{ Amount: usd(-1) }],
};

test("every charge lands under its type and SKU; taxes, reserves, loans and repeated orders don't count", () => {
  const { rows, unknown } = chargesFrom([EVENTS]);
  const s = summarizeCharges(rows);
  const by = Object.fromEntries(s.groups.map((g) => [g.kind, Math.round(g.charged * 100) / 100]));
  assert.deepEqual(by, { promotions: 150, subscription: 39.99, storage: 20, fulfillment: 8, shipping: 5, referral: 4.5, other: 1 });
  assert.equal(s.sales, 52, "principal + shipping − promotion, without tax");
  assert.equal(s.refunds, -25);
  assert.equal(s.units, 2, "a returned unit isn't another unit sold");
  assert.equal(s.ads, 25);
  assert.equal(s.reimbursed, 12);
  assert.equal(Math.round(s.left * 100) / 100, Math.round((52 - 25 - 228.49 - 25 + 12) * 100) / 100);
  const sku = s.skus.find((x) => x.sku === "HP-1");
  assert.equal(sku.perUnit, 7.75, "(7.50 + 8.00) ÷ 2, before the refund");
  assert.deepEqual(unknown, ["SomethingNewEventList"], "a new kind of event is reported, not silently dropped");
  assert.ok(!JSON.stringify(rows).includes(ORDER), "order IDs are not kept");
});

test("the same charge on two pages adds up", () => {
  const page = { ServiceFeeEventList: [{ FeeList: [fee("FBAStorageFee", -0.1)] }, { FeeList: [fee("FBAStorageFee", -0.2)] }] };
  assert.deepEqual(chargesFrom([page, page]).rows.map((r) => r.amount), [-0.6]);
});

test("fee names are grouped, and unknown ones stay visible as other", () => {
  const cases = { FBALongTermStorageFee: "storage", FBAInboundTransportationFee: "inbound", FBACustomerReturnPerUnitFee: "returns", FBARemovalFee: "returns", VariableClosingFee: "referral", FBAWeightBasedFee: "fulfillment", PostageBilling_Postage: "shipping", VineFee: "promotions", Whatever: "other" };
  for (const [type, kind] of Object.entries(cases)) assert.equal(feeKind(type), kind, type);
  assert.equal(chargeLabel("FBARemovalFee"), "FBA removal fee");
  assert.equal(chargeLabel("WAREHOUSE_DAMAGE"), "Warehouse damage");
  assert.equal(chargeLabel("Commission", true), "Referral fee, on refunded orders");
});

test("a marketplace gets its own orders and the account-level charges in its currency", () => {
  const row = (currency, marketplace) => ({ currency, marketplace, kind: "referral", type: "Commission", onRefund: false, sku: "", amount: -1, units: 0 });
  const rows = [row("USD", "Amazon.com"), row("USD", ""), row("CAD", "Amazon.ca"), row("EUR", "Amazon.de"), row("EUR", "Amazon.fr"), row("EUR", "")];
  assert.equal(forMarketplace(rows, "ATVPDKIKX0DER").length, 2);
  assert.equal(forMarketplace(rows, "A1PA6795UKMFR9").length, 2);
  assert.equal(forMarketplace(rows, "UNKNOWN").length, 0);
});

test("missing days are read first, then recent ones again as late orders post", () => {
  const today = "2026-12-25";
  assert.equal(daysToRead(today, new Map()).length, 90);
  assert.equal(daysToRead(today, new Map())[0], "2026-12-24");
  // Read when it was one day old, now four days old: due. Read today: not due.
  assert.deepEqual(daysToRead(today, new Map([["2026-12-21", "2026-12-22"], ["2026-12-20", "2026-12-25"]])).slice(-1), ["2026-12-21"]);
  assert.ok(!daysToRead(today, new Map([["2026-12-20", "2026-12-25"]])).includes("2026-12-20"));
  // Everything older than the last re-read stays put.
  assert.ok(!daysToRead(today, new Map([["2026-11-01", "2026-12-05"]])).includes("2026-11-01"));
});

test("fee preview: Amazon's estimate per SKU, with -- as no estimate", () => {
  const head = "sku\tasin\tproduct-name\tyour-price\tcurrency\testimated-fee-total\testimated-referral-fee-per-unit\texpected-fulfillment-fee-per-unit";
  assert.deepEqual(parseFeePreview(`${head}\nHP-1\tB0TEST0001\tCutting Board\t25.00\tUSD\t7.61\t3.75\t3.86\nHP-2\tB0TEST0002\tTray\t--\tUSD\t--\t--\t--`), [
    { sku: "HP-1", asin: "B0TEST0001", name: "Cutting Board", currency: "USD", price: 25, referral: 3.75, fulfillment: 3.86, total: 7.61 },
    { sku: "HP-2", asin: "B0TEST0002", name: "Tray", currency: "USD", price: null, referral: null, fulfillment: null, total: null },
  ]);
});

test("only admins and brand managers see fees", () => {
  assert.deepEqual(Object.keys(ROLE_PERMS).filter((r) => ROLE_PERMS[r].includes("fees")), ["admin", "brand_manager"]);
});

// ── Talking to Amazon (faked) ───────────────────────────────────────────

const realFetch = globalThis.fetch;
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
let amazon, links, asked, stored, problems, recorded, readDays, feeJobs;
before(() => {
  mock.method(console, "warn", () => {});
  mock.method(console, "error", () => {});
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input?.url ?? input);
    const method = init.method ?? "GET";
    if (url.startsWith("https://api.amazon.com/")) return json({ access_token: "t", expires_in: 3600 });
    if (url.startsWith("https://sellingpartnerapi-")) {
      asked.push({ url: new URL(url), method, body: init.body ? JSON.parse(init.body) : null });
      return amazon(new URL(url), init);
    }
    if (url.includes("/brand_sp_links")) return json(links);
    if (url.includes("/sp_fee_preview")) return json([]);
    if (url.includes("/sp_charge_days")) return json(readDays);
    if (url.includes("/sp_charge_sync")) {
      if (method === "POST") recorded.push(JSON.parse(init.body));
      return json(method === "GET" ? problems : []);
    }
    if (url.includes("/rpc/store_sp_charges")) {
      stored.push(JSON.parse(init.body));
      return json(null);
    }
    if (url.includes("/sp_report_jobs")) {
      if (method === "POST") feeJobs.push(JSON.parse(init.body));
      // A fee preview that any brand of this account already asked for counts.
      return json(method === "GET" && url.includes("ESTIMATED_FBA_FEES") ? feeJobs.filter((j) => j.report_type === REPORT.feePreview && url.includes(j.brand_slug)).map(() => ({ id: "x" })) : []);
    }
    throw new Error(`unexpected call ${method} ${url}`);
  };
});
after(() => {
  globalThis.fetch = realFetch;
  mock.restoreAll();
});
const link = (brand, id) => ({ brand_slug: brand, marketplace_id: "ATVPDKIKX0DER", account: { id, region: "NA", refresh_token: encryptSecret("r") } });
const dayBack = (n) => new Date(Date.parse(new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(new Date())) - n * 86_400_000).toISOString().slice(0, 10);
beforeEach(() => {
  links = [link("harbor-pine", "acc-1"), link("lumen-labs", "acc-1")];
  [asked, stored, problems, recorded, feeJobs] = [[], [], [], [], []];
  // All but the last two days were read already.
  readDays = Array.from({ length: 88 }, (_, i) => ({ day: dayBack(i + 3), fetched_at: new Date().toISOString() }));
});

test("reads a day across pages and stores it once per seller account", async () => {
  amazon = (url) => json({ payload: url.searchParams.get("NextToken") ? { FinancialEvents: { ServiceFeeEventList: [{ FeeList: [fee("FBAStorageFee", -2)] }] } } : { NextToken: "more", FinancialEvents: EVENTS } });
  const r = await syncCharges({ deadline: Date.now() + 60_000 });
  assert.deepEqual([r.days, r.pending, r.errors], [2, 0, []]);
  assert.equal(asked.length, 4, "two days × two pages, not repeated for the second brand");
  assert.deepEqual(stored.map((s) => s.p_day), [dayBack(1), dayBack(2)]);
  assert.equal(stored[0].p_rows.find((x) => x.type === "FBAStorageFee").amount, -22);
  assert.ok(!JSON.stringify(stored).includes(ORDER));
  const [from, to] = ["PostedAfter", "PostedBefore"].map((k) => Date.parse(asked[0].url.searchParams.get(k)));
  assert.ok([23, 24, 25].includes((to - from) / 3_600_000), "one Pacific day");
  assert.ok([7, 8].includes(new Date(from).getUTCHours()));
});

test("when Amazon refuses access, it's recorded and not asked again right away", async () => {
  amazon = () => json({ errors: [{ code: "Unauthorized" }] }, 403);
  const r = await syncCharges({ deadline: Date.now() + 60_000 });
  assert.equal(r.errors.length, 1);
  assert.equal(asked.length, 1);
  assert.equal(recorded[0].denied, true);
  assert.equal(stored.length, 0);
  problems = [{ sp_account_id: "acc-1", denied: true, failed_at: new Date().toISOString() }];
  await syncCharges({ deadline: Date.now() + 60_000 });
  assert.equal(asked.length, 1);
});

test("out of time: a half-read day isn't stored", async () => {
  amazon = () => json({ payload: { NextToken: "more", FinancialEvents: EVENTS } });
  const r = await syncCharges({ deadline: Date.now() + 1_000 });
  assert.deepEqual([r.days, r.pending], [0, 2]);
  assert.equal(stored.length, 0);
});

test("brands on one seller account share a single fee preview report", async () => {
  amazon = () => json({ reportId: "1" });
  await requestSellerReports({ today: "2026-12-25" });
  const previews = asked.filter((a) => a.body?.reportType === REPORT.feePreview);
  assert.equal(previews.length, 1);
  assert.ok(Date.now() - Date.parse(previews[0].body.dataStartTime) >= 72 * 3_600_000);
});
