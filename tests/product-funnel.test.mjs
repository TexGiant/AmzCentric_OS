// Product-level funnel (ads vs organic). Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { biggestLeak, buildFunnel, combineInputs, parseSalesTraffic, searchByAsin, trafficByAsin, weeksInside } from "../src/lib/funnel/rules.ts";
import { parseSearchCatalog } from "../src/lib/stock/rules.ts";

const ads = (o = {}) => ({ impressions: 10000, clicks: 100, units: 10, orders: 10, sales: 250, cost: 80, ...o });

test("Sales & Traffic report: one row per child ASIN, sessions from browser + app, Buy Box weighted by page views", () => {
  const json = {
    salesAndTrafficByAsin: [
      { parentAsin: "B0PARENT01", childAsin: "B0TEST0001", salesByAsin: { unitsOrdered: 4, totalOrderItems: 4, orderedProductSales: { amount: 99.96, currencyCode: "USD" } }, trafficByAsin: { browserSessions: 30, mobileAppSessions: 20, browserPageViews: 40, mobileAppPageViews: 20, buyBoxPercentage: 100 } },
      { parentAsin: "B0PARENT01", childAsin: "B0TEST0001", salesByAsin: { unitsOrdered: 1, totalOrderItems: 1, orderedProductSales: { amount: 24.99 } }, trafficByAsin: { sessions: 10, pageViews: 20, buyBoxPercentage: 60 } },
      { childAsin: "", salesByAsin: {}, trafficByAsin: {} },
    ],
  };
  const rows = parseSalesTraffic(json, "2026-12-20");
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0], { date: "2026-12-20", asin: "B0TEST0001", parentAsin: "B0PARENT01", sessions: 60, pageViews: 80, units: 5, orderItems: 5, sales: 124.95, buyBoxPct: 90 });
  assert.deepEqual(parseSalesTraffic({}, "2026-12-20"), []);
});

test("Search Catalog keeps the cart-add step", () => {
  const [w] = parseSearchCatalog({
    dataByAsin: [{ startDate: "2026-12-13", asin: "B0TEST0001", impressionData: { impressionCount: 1000 }, clickData: { clickCount: 50 }, cartAddData: { cartAddCount: 10, oneDayShippingCartAddCount: 4 }, purchaseData: { purchaseCount: 5 } }],
  });
  assert.deepEqual(w.cartAdds, { total: 10, sameDay: 0, oneDay: 4, twoDay: 0 });
});

test("only full Sunday–Saturday weeks inside the range count", () => {
  assert.deepEqual(weeksInside(["2026-11-29", "2026-12-06", "2026-12-13", "2026-12-13"], "2026-11-30", "2026-12-19"), ["2026-12-06", "2026-12-13"]);
});

test("organic = total − Sponsored Products, never below zero", () => {
  const f = buildFunnel({
    asin: "B0TEST0001",
    ads: ads(),
    adsInWeeks: ads({ impressions: 8000, clicks: 80 }),
    traffic: { sessions: 400, pageViews: 500, units: 40, sales: 1000, buyBoxPct: 98 },
    search: { impressions: 20000, clicks: 300, cartAdds: 30, purchases: 15, sales: 375 },
  });
  const s = Object.fromEntries(f.stages.map((x) => [x.key, x]));
  assert.deepEqual([s.impressions.ads, s.impressions.organic, s.impressions.total], [8000, 12000, 20000]);
  assert.deepEqual([s.clicks.ads, s.clicks.organic], [80, 220]);
  assert.deepEqual([s.sessions.ads, s.sessions.organic], [100, 300]);
  assert.deepEqual([s.units.ads, s.units.organic, s.units.total], [10, 30, 40]);
  assert.deepEqual([s.sales.ads, s.sales.organic], [250, 750]);
  assert.equal(s.cartAdds.total, 30);
  assert.equal(s.cartAdds.ads, null);
  assert.equal(f.organicUnitShare, 0.75);
  assert.equal(f.organicImpressionShare, 0.6);

  const over = buildFunnel({ asin: "X", ads: ads({ units: 50 }), adsInWeeks: null, traffic: { sessions: 90, pageViews: 90, units: 40, sales: 900, buyBoxPct: null }, search: null });
  assert.equal(over.stages.find((x) => x.key === "units").organic, 0);
});

test("without Seller Central data, only the ads side is filled", () => {
  const f = buildFunnel({ asin: "X", ads: ads(), adsInWeeks: null, traffic: null, search: null });
  const imp = f.stages.find((x) => x.key === "impressions");
  assert.equal(imp.ads, 10000);
  assert.equal(imp.organic, null);
  assert.equal(f.organicUnitShare, null);
  assert.equal(f.steps.find((x) => x.key === "adCtr").rate, 0.01);
  assert.equal(f.steps.find((x) => x.key === "clickToCart").rate, null);
});

test("the biggest leak is the step furthest below the brand, with enough volume", () => {
  const good = { asin: "A", ads: ads(), adsInWeeks: ads(), traffic: { sessions: 400, pageViews: 500, units: 40, sales: 1000, buyBoxPct: 99 }, search: { impressions: 40000, clicks: 400, cartAdds: 40, purchases: 20, sales: 500 } };
  const weakCart = { ...good, asin: "B", search: { impressions: 40000, clicks: 400, cartAdds: 12, purchases: 6, sales: 150 } };
  const tiny = { ...good, asin: "C", ads: ads({ impressions: 100, clicks: 2, units: 0 }), traffic: { sessions: 5, pageViews: 5, units: 0, sales: 0, buyBoxPct: null }, search: { impressions: 200, clicks: 1, cartAdds: 0, purchases: 0, sales: 0 } };
  const brand = buildFunnel(combineInputs("brand", [good, weakCart, tiny]));
  const leak = biggestLeak(buildFunnel(weakCart), brand);
  assert.equal(leak.step, "clickToCart");
  assert.ok(leak.ratio < 0.75);
  assert.equal(biggestLeak(buildFunnel(good), brand), null);
  assert.equal(biggestLeak(buildFunnel(tiny), brand), null, "too little volume to call");
});

test("totals per ASIN; cart adds unknown if any week predates the cart-add column", () => {
  const sc = (t) => ({ total: t, sameDay: 0, oneDay: 0, twoDay: 0 });
  const m = searchByAsin([
    { weekStart: "2026-12-06", asin: "A", impressions: sc(100), clicks: sc(10), cartAdds: sc(3), purchases: sc(1), sales: 20 },
    { weekStart: "2026-12-13", asin: "A", impressions: sc(100), clicks: sc(10), cartAdds: null, purchases: sc(1), sales: 20 },
    { weekStart: "2026-12-13", asin: "B", impressions: sc(50), clicks: sc(5), cartAdds: sc(2), purchases: sc(1), sales: 10 },
  ]);
  assert.equal(m.get("A").cartAdds, null);
  assert.equal(m.get("A").impressions, 200);
  assert.equal(m.get("B").cartAdds, 2);
  const t = trafficByAsin([
    { date: "2026-12-01", asin: "A", parentAsin: null, sessions: 10, pageViews: 10, units: 1, orderItems: 1, sales: 20, buyBoxPct: 100 },
    { date: "2026-12-02", asin: "A", parentAsin: null, sessions: 20, pageViews: 30, units: 2, orderItems: 2, sales: 40, buyBoxPct: 80 },
  ]);
  assert.deepEqual(t.get("A"), { sessions: 30, pageViews: 40, units: 3, sales: 60, buyBoxPct: 85 });
});
