// Product-level funnel (ads vs organic). Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { biggestLeak, buildFunnel, buildJourney, combineInputs, hasEnoughVolume, journeyHeights, leakUpside, parseSalesTraffic, searchByAsin, trafficByAsin, weeksInside } from "../src/lib/funnel/rules.ts";
import { funnelTip, salesTip, stageCost, stageTip, stepTip } from "../src/lib/funnel/tips.ts";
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

const search = (o = {}) => ({ impressions: 40000, clicks: 400, cartAdds: 40, purchases: 20, sales: 500, ...o });

test("funnel diagram without Brand Analytics: ads only, and cart adds are missing, not zero", () => {
  const j = buildJourney({ asin: "X", ads: ads(), adsInWeeks: null, traffic: null, search: null });
  assert.equal(j.mode, "ads");
  assert.deepEqual(j.stages.map((s) => s.value), [10000, 100, null, 10]);
  assert.deepEqual(j.stages.map((s) => s.rate), [null, 0.01, null, 0.1]);
  const h = journeyHeights(j);
  assert.equal(h[0], 1);
  assert.ok(h[1] > h[2] && h[2] > h[3] && h[3] > 0, "the missing stage sits between its neighbours");
});

test("funnel diagram with Brand Analytics: every stage comes from the search report", () => {
  const input = { asin: "X", ads: ads(), adsInWeeks: ads({ impressions: 8000, clicks: 80, orders: 8 }), traffic: null, search: search() };
  const j = buildJourney(input);
  assert.deepEqual(j.stages.map((s) => s.value), [40000, 400, 40, 20]);
  assert.deepEqual(j.stages.map((s) => s.step), [null, "searchCtr", "clickToCart", "cartToPurchase"]);
  assert.deepEqual([j.stages[3].ads, j.stages[3].organic], [8, 12]);

  // More ad orders than search purchases: no split, rather than "0 organic".
  const over = buildJourney({ ...input, adsInWeeks: ads({ orders: 25 }) }).stages[3];
  assert.deepEqual([over.value, over.ads, over.organic], [20, null, null]);

  // Weeks from before cart adds were stored: click → purchase, not compared with a cart step.
  const noCart = buildJourney({ ...input, search: search({ cartAdds: null }) }).stages;
  assert.equal(noCart[2].value, null);
  assert.deepEqual([noCart[3].rate, noCart[3].step], [0.05, null]);
});

test("an empty product draws without NaN and is too quiet to judge", () => {
  const input = { asin: "X", ads: ads({ impressions: 0, clicks: 0, units: 0, orders: 0, sales: 0 }), adsInWeeks: null, traffic: null, search: null };
  assert.ok(journeyHeights(buildJourney(input)).every(Number.isFinite));
  assert.equal(hasEnoughVolume(buildFunnel(input)), false);
});

test("upside: what the weak step would add at the brand's rate, everything else unchanged", () => {
  const leak = (step, brandRate) => ({ step, label: "", rate: 0, brandRate, ratio: 0 });
  const input = { asin: "X", ads: ads(), adsInWeeks: null, traffic: { sessions: 400, pageViews: 500, units: 40, sales: 1000, buyBoxPct: 99 }, search: search() };
  // 100 ad clicks at 20% = 20 units, 10 more than now, at $25 each.
  assert.deepEqual(leakUpside(input, leak("adCvr", 0.2)), { units: 10, sales: 250 });
  // 100 more clicks, of which 10% buy.
  assert.deepEqual(leakUpside(input, leak("adCtr", 0.02)), { units: 10, sales: 250 });
  // 40 more carts, of which half buy.
  assert.deepEqual(leakUpside(input, leak("clickToCart", 0.2)), { units: 20, sales: 500 });
  // Nothing sold yet: units can be estimated, a price can't.
  assert.deepEqual(leakUpside({ ...input, ads: ads({ units: 0, sales: 0 }) }, leak("adCvr", 0.1)), { units: 10, sales: null });
});

const lines = (tip) => Object.fromEntries(tip.lines.map((l) => [l.label, l.value]));
const ctxOf = (input, o = {}) => ({ input, journey: buildJourney(input), prev: null, prevScale: 1, brand: null, ...o });
const adsOnly = (o) => ({ asin: "X", ads: ads(o), adsInWeeks: null, traffic: null, search: null });
const side = (input) => ({ input, journey: buildJourney(input) });

test("hover on a bar: counts, change, share of the brand and ad cost, with missing stages explained", () => {
  const input = adsOnly();
  const c = ctxOf(input, { prev: side(adsOnly({ clicks: 80 })), brand: side(adsOnly({ clicks: 400 })) });
  assert.deepEqual(lines(stageTip(c, 1)), { Total: "100", "Of all impressions": "1.00%", "Vs prior period": "+25.0%", "Share of the brand": "25%", "Ad cost per click": "$0.80" });
  assert.equal(stageCost(input, "ads", "impressions").value, 8);
  assert.equal(lines(stageTip(c, 3)).ACOS, "32.0%");
  const cart = stageTip(c, 2);
  assert.deepEqual(cart.lines, [], "no zero for a number Amazon hasn't given");
  assert.match(cart.note, /Brand Analytics/);
});

test("hover: search counts compare per week, and only with a prior period measured the same way", () => {
  const input = { ...adsOnly(), adsInWeeks: ads({ impressions: 8000, clicks: 80, orders: 8 }), search: search({ impressions: 40000 }) };
  const prior = { ...input, search: search({ impressions: 30000 }) };
  // 4 full weeks now, 3 before: 40,000 vs 30,000 is flat per week.
  assert.equal(lines(stageTip(ctxOf(input, { prev: side(prior), prevScale: 4 / 3 }), 0))["Vs prior period"], "0.0%");
  assert.equal(lines(stageTip(ctxOf(input, { prev: side(adsOnly()) }), 0))["Vs prior period"], undefined);
});

test("hover on a step: rate against the brand and prior period, drop-off, and what the gap is worth", () => {
  const c = ctxOf(adsOnly(), { prev: side(adsOnly({ units: 8 })), brand: side(adsOnly({ units: 20 })) });
  const tip = stepTip(c, "adCvr");
  assert.deepEqual(lines(tip), { Rate: "10.0%", "Brand average": "20.0%", "Vs brand": "−50%", "Prior period": "8.0% (+25.0%)", "Went on": "10 of 100", "Dropped off": "90 · 90%", "At the brand's rate": "about +$250" });
  assert.ok(tip.note, "a weak step says where to look");
  assert.match(stepTip(ctxOf(adsOnly({ clicks: 5, units: 1 })), "adCvr").note, /Too little traffic/);
  assert.deepEqual(stepTip(c, "clickToCart").lines, []);
});

test("hover on the small funnel and the sales bar", () => {
  assert.equal(lines(funnelTip(ctxOf(adsOnly()), "X"))["Cart adds"], "Waiting for Amazon");
  assert.equal(lines(funnelTip(ctxOf(adsOnly()), "X"))["One sale every"], "1,000 impressions");
  const full = lines(salesTip(ctxOf({ ...adsOnly(), traffic: { sessions: 400, pageViews: 500, units: 40, sales: 1000, buyBoxPct: 99 } })));
  assert.deepEqual([full["From ads"], full["Organic (est.)"], full.TACOS], ["$250.00 · 25%", "$750.00 · 75%", "8.0%"]);
  assert.equal(lines(salesTip(ctxOf(adsOnly()))).TACOS, undefined);
});
