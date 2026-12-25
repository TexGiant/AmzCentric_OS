// Total, ad and organic sales: what may be read, how Amazon's answer is stored, what is shown. Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";

process.env.NEXT_PUBLIC_SUPABASE_URL = "http://db.test";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test";
process.env.SPAPI_APP_ID = "app";
process.env.SPAPI_LWA_CLIENT_ID = "id";
process.env.SPAPI_LWA_CLIENT_SECRET = "secret";

const { dayFromHours, dayInterval, hourInterval, isoInTz, parseDays, parseHours, productDue, salesStatus, salesTargets, windowFor } = await import("../src/lib/sales/rules.ts");
const { organicSales, parseSalesView, salesOf, viewFor } = await import("../src/lib/sales/view.ts");
const { withProductSales } = await import("../src/lib/sales/products.ts");
const { sum, tacos } = await import("../src/lib/metrics.ts");
const { syncSales } = await import("../src/lib/sales/sync.ts");

const LA = "America/Los_Angeles";
const link = (brand, accountId = "a1", region = "NA") => ({ brand, accountId, region, marketplace: "US" });
const profile = (brand, over = {}) => ({ brand, marketplace: "US", timezone: LA, region: "NA", sellerId: "S1", type: "seller", ...over });

test("a brand gets a total only from a seller account that is its own", () => {
  const problems = (links, profiles) => salesTargets(links, profiles).map((t) => `${t.brand}/${t.marketplace}:${t.problem}`);
  assert.deepEqual(problems([link("harbor-pine")], [profile("harbor-pine"), profile("harbor-pine", { marketplace: "CA" })]), ["harbor-pine/US:null", "harbor-pine/CA:null"]);
  // One account behind two brands: its total belongs to neither, even if only one brand advertises.
  assert.deepEqual(problems([link("harbor-pine"), link("lumen-labs")], [profile("harbor-pine")]), ["harbor-pine/US:shared"]);
  assert.deepEqual(problems([link("harbor-pine")], [profile("harbor-pine"), profile("harbor-pine", { sellerId: "S2" })]), ["harbor-pine/US:two_sellers"]);
  assert.deepEqual(problems([link("kodiak-trail")], [profile("kodiak-trail", { marketplace: "UK", region: "EU" })]), ["kodiak-trail/UK:other_region"]);
  assert.deepEqual(problems([link("harbor-pine")], [profile("harbor-pine", { type: "vendor" })]), ["harbor-pine/US:not_a_seller"]);
});

test("intervals carry the marketplace's own offset on each side of a clock change", () => {
  assert.equal(dayInterval("2026-10-31", "2026-11-01", LA), "2026-10-31T00:00:00-07:00--2026-11-02T00:00:00-08:00");
  const h = hourInterval("2026-12-24", new Date("2026-12-25T07:42:10Z"), LA);
  assert.equal(h.interval, "2026-12-24T00:00:00-08:00--2026-12-24T23:00:00-08:00");
  assert.equal(hourInterval("2026-12-25", new Date("2026-12-25T08:20:00Z"), LA), null);
  assert.equal(isoInTz(new Date("2026-12-25T00:00:00Z"), "Asia/Kolkata"), "2026-12-25T05:30:00+05:30");
});

const metric = (start, amount, units = 1, orders = 1) => ({ interval: `${start}--x`, unitCount: units, orderCount: orders, totalSales: { amount, currencyCode: "USD" } });

test("days without orders are stored as zero, in marketplace dates", () => {
  assert.deepEqual(parseDays([metric("2026-12-02T00:00-08:00", "19.99", 2, 1)], "2026-12-01", "2026-12-02", LA), [
    { date: "2026-12-01", sales: 0, units: 0, orders: 0 },
    { date: "2026-12-02", sales: 19.99, units: 2, orders: 1 },
  ]);
  assert.throws(() => parseDays([metric("2026-12-02T00:00-08:00", "n/a")], "2026-12-01", "2026-12-02", LA));
});

test("only finished hours are stored, and the repeated hour is added up when clocks go back", () => {
  const end = new Date("2026-11-01T11:00:00Z"); // 3 AM PST
  const hours = parseHours([metric("2026-11-01T01:00-07:00", 5), metric("2026-11-01T01:00-08:00", 7)], "2026-11-01", end, LA);
  assert.deepEqual(hours.map((h) => [h.hour, h.sales]), [[0, 0], [1, 12], [2, 0]]);
  assert.equal(dayFromHours(hours, "2026-11-01"), null, "the day isn't over");
  assert.equal(dayFromHours([...hours, { date: "2026-11-01", hour: 23, sales: 3, units: 1, orders: 1 }], "2026-11-01"), 15);
});

test("the first read takes the history; later ones the recent days and any gap", () => {
  const state = (through, accountId = "a1") => ({ accountId, from: "2025-01-01", through, problem: null, triedAt: "2026-12-24T00:00:00Z" });
  assert.deepEqual(windowFor(undefined, "a1", "2026-12-25"), { from: "2025-01-04", to: "2026-12-24" });
  assert.deepEqual(windowFor(state("2026-12-24"), "a1", "2026-12-25"), { from: "2026-11-20", to: "2026-12-24" });
  assert.deepEqual(windowFor(state("2026-09-01"), "a1", "2026-12-25"), { from: "2026-09-02", to: "2026-12-24" });
  assert.equal(windowFor(state("2026-12-24", "old"), "a1", "2026-12-25").from, "2025-01-04");
  const now = new Date("2026-12-25T12:00:00Z");
  assert.equal(productDue(state("2026-12-24"), "a1", "2026-12-25", now), false);
  assert.equal(productDue(state("2026-12-23"), "a1", "2026-12-25", now), true);
  assert.equal(productDue({ ...state("2026-12-23"), problem: "failed", triedAt: "2026-12-25T11:00:00Z" }, "a1", "2026-12-25", now), false);
});

test("a missing total is never shown as zero or as part of a total", () => {
  const day = (sales, totalSales, cost = 10) => ({ sales, totalSales, cost });
  assert.equal(sum([day(10, 100), day(10, null)]).totalSales, null);
  assert.equal(tacos(sum([day(10, 100), day(10, null)])), null);
  assert.equal(sum([]).totalSales, null);
  const t = sum([day(80, 60), day(10, 100)]);
  assert.equal(organicSales(t), 70, "worked out on the period, not day by day");
  assert.equal(salesOf(t, "total"), 160);
  assert.equal(salesOf(t, "ad"), 90);
  assert.equal(organicSales({ sales: 50, totalSales: 40 }), 0);
  assert.equal(viewFor({ sales: 5, totalSales: null }, "organic"), "ad");
  assert.equal(viewFor({ sales: 5, totalSales: 9 }, "organic"), "organic");
  assert.equal(parseSalesView("nonsense"), "total");
});

test("the note says why totals are missing", () => {
  const us = { marketplace: "US", country: "US" };
  const ca = { marketplace: "CA", country: "CA" };
  const done = { marketplace: "US", from: "2025-01-01", through: "2026-12-24", problem: null };
  assert.deepEqual(salesStatus(true, [us], [done]), { ready: true, note: null });
  assert.match(salesStatus(false, [us], []).note, /Settings → Seller Central/);
  assert.match(salesStatus(true, [us], []).note, /haven't arrived/);
  const partly = salesStatus(true, [us, ca], [done, { marketplace: "CA", from: null, through: null, problem: "denied" }]);
  assert.equal(partly.ready, false);
  assert.match(partly.note, /refused access to order totals in CA/);
  assert.equal(salesStatus(true, [us], [{ ...done, problem: "failed" }]).ready, true, "one failed refresh keeps what is stored");
});

test("products that sold without ads get their own row", () => {
  const ad = { asin: "B0A", sku: "A", impressions: 1, clicks: 1, cost: 1, sales: 10, orders: 1, units: 1 };
  const sold = (asin, totalSales, totalOrders) => ({ asin, totalSales, totalOrders, totalUnits: totalOrders });
  const rows = withProductSales([ad, { ...ad, asin: "B0B" }], [sold("B0A", 30, 2), sold("B0C", 12, 1), sold("B0D", 0, 0)]);
  assert.deepEqual(rows.map((r) => [r.asin, r.sales, r.totalSales]), [["B0A", 10, 30], ["B0B", 10, null], ["B0C", 0, 12]]);
});

// ── The sync, against a pretend Amazon and database ─────────────────────

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

async function runSync({ amazon, links, profiles, products = [], states = [] }) {
  const original = { fetch: globalThis.fetch, error: console.error };
  const seen = { amazon: [], stored: [], noted: [], deleted: [] };
  console.error = () => {};
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === "string" ? input : (input.url ?? String(input)));
    const method = init.method ?? "GET";
    if (url.hostname === "api.amazon.com") return json({ access_token: "t", expires_in: 3600 });
    if (url.hostname.startsWith("sellingpartnerapi")) {
      assert.equal(method, "GET", "read-only");
      seen.amazon.push(url);
      return amazon(url);
    }
    const table = url.pathname.replace("/rest/v1/", "");
    if (method === "DELETE") {
      seen.deleted.push(`${table}${url.search}`);
      return json([]);
    }
    if (table === "rpc/sales_products") return json(products);
    if (table.startsWith("rpc/")) {
      seen.stored.push({ fn: table.slice(4), ...JSON.parse(init.body) });
      return json(null);
    }
    if (method === "POST") {
      seen.noted.push(JSON.parse(init.body));
      return json([], 201);
    }
    if (table === "brand_sp_links") return json(links);
    if (table === "amazon_profiles") return json(profiles);
    if (table === "sales_sync") return json(url.searchParams.has("brand_slug") ? states : []);
    throw new Error(`unexpected ${method} ${url}`);
  };
  try {
    seen.result = await syncSales({ deadline: Date.now() + 200_000, now: new Date("2026-12-25T15:10:00Z") });
    return seen;
  } finally {
    globalThis.fetch = original.fetch;
    console.error = original.error;
  }
}

const dbLink = (brand, id) => ({ brand_slug: brand, marketplace_id: "US", account: { id, region: "NA", refresh_token: "plain" } });
const dbProfile = (brand) => ({ brand_slug: brand, marketplace_id: "US", timezone: LA, account_info_id: "S1", account_type: "seller", account: { region: "NA" } });

test("sync reads the account by day and hour, then each product, and stores what it covers", async () => {
  const s = await runSync({
    links: [dbLink("harbor-pine", "acc-ok")],
    profiles: [dbProfile("harbor-pine")],
    products: [{ marketplace_id: "US", asin: "B0A" }],
    amazon: () => json({ payload: [metric("2026-12-24T00:00-08:00", 40, 2, 2)] }),
  });
  assert.deepEqual(s.amazon.map((u) => [u.pathname, u.searchParams.get("granularity"), u.searchParams.get("asin")]), [
    ["/sales/v1/orderMetrics", "Day", null],
    ["/sales/v1/orderMetrics", "Hour", null],
    ["/sales/v1/orderMetrics", "Day", "B0A"],
  ]);
  const [day, hour, product] = s.stored;
  assert.equal(day.fn, "store_sales_daily");
  assert.equal(day.p_to, "2026-12-24");
  assert.equal(day.p_rows.length, 720, "zero days are stored for the account");
  assert.equal(day.p_rows.at(-1).sales, 40);
  assert.equal(hour.fn, "store_sales_hourly");
  assert.deepEqual([product.p_asin, product.p_rows.length], ["B0A", 1]);
  assert.deepEqual({ ...s.result }, { accounts: 1, products: 1, pending: 0, errors: [] });
});

test("refused access stores nothing, says so, and doesn't try the products", async () => {
  const s = await runSync({
    links: [dbLink("harbor-pine", "acc-denied")],
    profiles: [dbProfile("harbor-pine")],
    products: [{ marketplace_id: "US", asin: "B0A" }],
    amazon: () => json({ errors: [{ code: "Unauthorized" }] }, 403),
  });
  assert.equal(s.stored.length, 0);
  assert.equal(s.noted.length, 1);
  assert.equal(s.noted[0].problem, "denied");
  assert.equal(s.amazon.length, 1, "a refused account isn't asked again in the same run");
});

test("an answer without figures is a failure, not zero sales", async () => {
  const s = await runSync({ links: [dbLink("harbor-pine", "acc-empty")], profiles: [dbProfile("harbor-pine")], amazon: () => json({}) });
  assert.equal(s.stored.length, 0);
  assert.equal(s.noted[0].problem, "failed");
});

test("a shared account gives products but no brand total, and drops one stored earlier", async () => {
  const s = await runSync({
    links: [dbLink("harbor-pine", "acc-shared"), dbLink("lumen-labs", "acc-shared")],
    profiles: [dbProfile("harbor-pine")],
    products: [{ marketplace_id: "US", asin: "B0A" }],
    amazon: () => json({ payload: [] }),
  });
  assert.deepEqual(s.stored.map((r) => r.p_asin), ["B0A"]);
  assert.equal(s.noted[0].problem, "shared");
  assert.ok(s.deleted.some((d) => d.startsWith("sales_daily") && d.includes("harbor-pine") && d.includes("asin=eq.")));
});

test("linking another seller account forgets what the old one sold", async () => {
  const s = await runSync({
    links: [dbLink("harbor-pine", "acc-new")],
    profiles: [dbProfile("harbor-pine")],
    states: [{ asin: "", sp_account_id: "acc-old", from_date: "2025-01-01", through_date: "2026-12-24", problem: null, tried_at: "2026-12-24T00:00:00Z" }],
    amazon: () => json({ payload: [] }),
  });
  assert.ok(s.deleted.some((d) => d.startsWith("sales_daily") && !d.includes("asin=")));
  assert.equal(s.stored[0].p_rows.length, 720);
});
