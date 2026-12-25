// Regional stock & Prime health rules. Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  fastShare,
  fastTrends,
  isFastDrop,
  lastFullWeek,
  locateFc,
  normalizeState,
  parseLedger,
  parseReserved,
  parseSearchCatalog,
  parseShipments,
  regionOfState,
  regionalView,
  stockAlerts,
} from "../src/lib/stock/rules.ts";

const tsv = (rows) => rows.map((r) => r.join("\t")).join("\n");

const LEDGER = tsv([
  ["Date", "FNSKU", "ASIN", "MSKU", "Title", "Disposition", "Starting Warehouse Balance", "In Transit Between Warehouses", "Receipts", "Customer Shipments", "Customer Returns", "Vendor Returns", "Warehouse Transfer In/Out", "Found", "Lost", "Damaged", "Disposed", "Other Events", "Ending Warehouse Balance", "Unknown Events", "Location", "Store"],
  ["11/30/2026", "X001", "B0TEST0001", "SKU-1", "Trivet", "SELLABLE", "120", "0", "0", "-10", "0", "0", "0", "0", "0", "0", "0", "0", "110", "0", "ONT8", ""],
  ["11/30/2026", "X001", "B0TEST0001", "SKU-1", "Trivet", "SELLABLE", "50", "300", "0", "-5", "0", "0", "0", "0", "0", "0", "0", "0", "45", "0", "DFW7", ""],
  ["11/30/2026", "X001", "B0TEST0001", "SKU-1", "Trivet", "DEFECTIVE", "3", "0", "0", "0", "0", "0", "0", "0", "0", "0", "0", "0", "3", "0", "ATL6", ""],
  ["11/29/2026", "X001", "B0TEST0001", "SKU-1", "Trivet", "SELLABLE", "999", "0", "0", "0", "0", "0", "0", "0", "0", "0", "0", "0", "999", "0", "EWR4", ""],
]);

test("states and regions", () => {
  assert.equal(normalizeState("ca"), "CA");
  assert.equal(normalizeState("New York"), "NY");
  assert.equal(normalizeState("Ontario"), null);
  assert.equal(regionOfState("TX"), "Central");
  assert.equal(regionOfState("NJ"), "Northeast");
});

test("FC location from the airport prefix, with admin overrides winning", () => {
  assert.deepEqual(locateFc("ONT8"), { state: "CA", region: "Pacific", guessed: true });
  assert.deepEqual(locateFc("dfw7"), { state: "TX", region: "Central", guessed: true });
  assert.deepEqual(locateFc("ZZZ1"), { state: null, region: null, guessed: true });
  const o = new Map([["ZZZ1", { fc: "ZZZ1", state: "GA", region: null }]]);
  assert.deepEqual(locateFc("ZZZ1", o), { state: "GA", region: "Southeast", guessed: false });
});

test("ledger (by FC): dates normalised, FC from Location, transit and balances read", () => {
  const rows = parseLedger(LEDGER);
  assert.equal(rows.length, 4);
  assert.deepEqual(rows[0], { date: "2026-11-30", msku: "SKU-1", asin: "B0TEST0001", fnsku: "X001", fc: "ONT8", disposition: "SELLABLE", ending: 110, inTransit: 0, receipts: 0, shipments: 10 });
  assert.equal(rows[1].inTransit, 300);
});

test("reserved inventory: known columns, unknown ignored", () => {
  const r = parseReserved(tsv([["sku", "fnsku", "asin", "product-name", "reserved_qty", "reserved_customerorders", "reserved_fc-processing", "reserved_staging", "program"], ["SKU-1", "X001", "B0TEST0001", "Trivet", "40", "10", "25", "5", "FBA"]]));
  assert.deepEqual(r, [{ msku: "SKU-1", asin: "B0TEST0001", reserved: 40, customerOrders: 10, fcProcessing: 25, fcTransfers: 0, staging: 5 }]);
});

test("shipments are reduced to date × SKU × state × FC; non-US and unreadable rows skipped; no personal data kept", () => {
  const text = tsv([
    ["amazon-order-id", "shipment-date", "sku", "quantity-shipped", "fulfillment-center-id", "buyer-name", "ship-city", "ship-state", "ship-postal-code", "ship-country"],
    ["111", "2026-11-28T10:00:00+00:00", "SKU-1", "2", "ONT8", "Jane Doe", "Brooklyn", "NY", "11201", "US"],
    ["112", "2026-11-28T12:00:00+00:00", "SKU-1", "1", "ONT8", "John Doe", "Albany", "New York", "12207", "US"],
    ["113", "2026-11-28T12:00:00+00:00", "SKU-1", "1", "ONT8", "A B", "Toronto", "ON", "M5V", "CA"],
    ["114", "", "SKU-1", "1", "ONT8", "A B", "X", "TX", "75001", "US"],
  ]);
  const { rows, skipped } = parseShipments(text);
  assert.deepEqual(rows, [{ date: "2026-11-28", msku: "SKU-1", state: "NY", fc: "ONT8", units: 3 }]);
  assert.equal(skipped, 2);
  assert.ok(!JSON.stringify(rows).includes("Doe"));
});

test("regional view: sellable per region from the latest day, demand gaps, cross-region shipping", () => {
  const stock = parseLedger(LEDGER);
  const ships = [
    { date: "2026-11-20", msku: "SKU-1", state: "NY", fc: "ONT8", units: 60 },
    { date: "2026-11-21", msku: "SKU-1", state: "CA", fc: "ONT8", units: 30 },
    { date: "2026-11-22", msku: "SKU-1", state: "TX", fc: "DFW7", units: 10 },
  ];
  const [a] = regionalView(stock, ships);
  assert.equal(a.asin, "B0TEST0001");
  assert.equal(a.sellable, 155, "only SELLABLE on the latest day (EWR4 was the day before)");
  assert.equal(a.byRegion.Pacific, 110);
  assert.equal(a.byRegion.Central, 45);
  assert.equal(a.byRegion.Northeast, 0);
  assert.equal(a.inTransit, 300);
  assert.equal(a.demandTotal, 100);
  assert.deepEqual(a.gaps, ["Northeast"]);
  assert.equal(a.crossRegionShare, 0.6, "NY orders shipped from California");
});

const week = (weekStart, total, fast, asin = "B0TEST0001") => ({
  weekStart,
  asin,
  impressions: { total, sameDay: 0, oneDay: Math.round(fast * 0.4), twoDay: fast - Math.round(fast * 0.4) },
  clicks: { total: 0, sameDay: 0, oneDay: 0, twoDay: 0 },
  purchases: { total: 0, sameDay: 0, oneDay: 0, twoDay: 0 },
  sales: 0,
});

test("Search Catalog Performance: parse, fast share, drop detection", () => {
  const parsed = parseSearchCatalog({
    reportSpecification: {},
    dataByAsin: [
      {
        startDate: "2026-11-22",
        endDate: "2026-11-28",
        asin: "B0TEST0001",
        impressionData: { impressionCount: 1000, impressionMedianPrice: { amount: 20, currencyCode: "USD" }, sameDayShippingImpressionCount: 100, oneDayShippingImpressionCount: 300, twoDayShippingImpressionCount: 200 },
        clickData: { clickCount: 50, clickRate: 0.05, sameDayShippingClickCount: 5, oneDayShippingClickCount: 20, twoDayShippingClickCount: 10 },
        cartAddData: { cartAddCount: 10 },
        purchaseData: { purchaseCount: 8, searchTrafficSales: { amount: 159.92, currencyCode: "USD" }, sameDayShippingPurchaseCount: 1, oneDayShippingPurchaseCount: 4, twoDayShippingPurchaseCount: 2 },
      },
    ],
  });
  assert.equal(parsed.length, 1);
  assert.equal(fastShare(parsed[0].impressions), 0.6);
  assert.equal(parsed[0].sales, 159.92);
  assert.deepEqual(parseSearchCatalog({}), []);

  const weeks = [week("2026-10-25", 2000, 1600), week("2026-11-01", 2000, 1560), week("2026-11-08", 2000, 1640), week("2026-11-15", 2000, 1600), week("2026-11-22", 2000, 700)];
  const [t] = fastTrends(weeks);
  assert.equal(t.lastWeek, "2026-11-22");
  assert.equal(Math.round(t.baseline * 100), 80);
  assert.equal(Math.round(t.last * 100), 35);
  assert.equal(isFastDrop(t), true);
  assert.equal(isFastDrop(fastTrends([week("2026-11-15", 2000, 1600), week("2026-11-22", 2000, 1500)])[0]), false, "small dip");
  assert.equal(isFastDrop(fastTrends([week("2026-11-15", 100, 80), week("2026-11-22", 100, 10)])[0]), false, "too few impressions to judge");
});

test("Search Catalog weeks run Sunday to Saturday", () => {
  assert.deepEqual(lastFullWeek("2026-12-03"), { start: "2026-11-22", end: "2026-11-28" }); // Thursday
  assert.deepEqual(lastFullWeek("2026-11-29"), { start: "2026-11-22", end: "2026-11-28" }); // Sunday
});

test("alerts: fast-delivery drop first (with ad spend), then gaps, stuck stock", () => {
  const stock = parseLedger(LEDGER);
  const ships = [{ date: "2026-11-20", msku: "SKU-1", state: "NY", fc: "ONT8", units: 60 }, { date: "2026-11-21", msku: "SKU-1", state: "CA", fc: "ONT8", units: 40 }];
  const regional = regionalView(stock, ships);
  const trends = fastTrends([week("2026-11-15", 2000, 1600), week("2026-11-22", 2000, 600)]);
  const alerts = stockAlerts(regional, trends, [{ msku: "SKU-1", asin: "B0TEST0001", reserved: 0, customerOrders: 0, fcProcessing: 20, fcTransfers: 0, staging: 0 }], new Map([["B0TEST0001", 412.5]]));
  assert.deepEqual(alerts.map((a) => a.kind), ["fast_drop", "region_gap", "stuck"]);
  assert.match(alerts[0].detail, /\$412\.50 ad spend/);
  assert.match(alerts[1].title, /Northeast/);
  assert.match(alerts[2].title, /320 units/);
});

test("Seller Central sign-in only hands back to Amazon's own hosts (no open redirect)", async () => {
  const { isSellerCentralCallback, regionOfSellerCentral } = await import("../src/lib/spapi/oauth.ts");
  assert.ok(isSellerCentralCallback("https://sellercentral.amazon.com/apps/authorize/confirm/amzn1.sp.solution.x"));
  assert.ok(isSellerCentralCallback("https://sellercentral-europe.amazon.com/apps/authorize/confirm/x"));
  assert.ok(isSellerCentralCallback("https://sellercentral.amazon.co.jp/apps/authorize/confirm/x"));
  for (const bad of ["http://sellercentral.amazon.com/x", "https://sellercentral.amazon.com.evil.io/x", "https://evil.io/?u=sellercentral.amazon.com", "https://amazon.com/x", "javascript:alert(1)", null]) {
    assert.equal(isSellerCentralCallback(bad), null, String(bad));
  }
  assert.equal(regionOfSellerCentral("sellercentral.amazon.com"), "NA");
  assert.equal(regionOfSellerCentral("sellercentral.amazon.co.uk"), "EU");
  assert.equal(regionOfSellerCentral("sellercentral.amazon.co.jp"), "FE");
});

test("Brand Analytics reports are only planned once the role is switched on", async () => {
  const { planReports, REPORT, BRAND_ANALYTICS_REPORTS } = await import("../src/lib/spapi/sync.ts");
  const off = planReports("2026-12-25", { backfill: true, brandAnalytics: false });
  assert.deepEqual(
    off.map((r) => r.type),
    [REPORT.ledger, REPORT.ledger, REPORT.ledger, REPORT.reserved, REPORT.shipments],
  );
  assert.equal(off.length, 5, "a first backfill without Brand Analytics stays well inside Amazon's burst of 15");
  const on = planReports("2026-12-25", { backfill: true, brandAnalytics: true });
  assert.ok(on.some((r) => r.type === REPORT.searchCatalog));
  assert.ok(on.some((r) => r.type === REPORT.salesTraffic));
  assert.deepEqual(on.filter((r) => !BRAND_ANALYTICS_REPORTS.includes(r.type)), off);
  const daily = planReports("2026-12-25", { brandAnalytics: false });
  assert.deepEqual(daily.map((r) => [r.type, r.start]), [[REPORT.ledger, "2026-12-24"], [REPORT.reserved, "2026-12-25"], [REPORT.shipments, "2026-11-27"]]);
});
