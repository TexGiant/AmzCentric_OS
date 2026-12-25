// Profit per SKU: Amazon's charges, ads, product cost and expenses. Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { ALWAYS, computeProfit, costStart, currentCost, expenseInRange, goalText, parseAmount, parseGoal, parsePastedCosts, productCost } from "../src/lib/profit/rules.ts";

const row = (kind, sku, amount, o = {}) => ({ currency: "USD", marketplace: "", kind, type: kind, onRefund: false, sku, amount, units: 0, ...o });
const near = (a, b, m) => assert.ok(Math.abs(a - b) < 0.005, `${m ?? ""} ${a} ≠ ${b}`);
const input = (o = {}) => ({
  from: "2026-12-01",
  to: "2026-12-31",
  rows: [
    row("sales", "A", 300, { units: 10 }),
    row("sales", "B", 100, { units: 5 }),
    row("refunds", "A", -30),
    row("referral", "A", -45),
    row("referral", "B", -15),
    row("reimbursements", "B", 5),
    row("storage", "", -40),
    row("ads", "", -999), // the Ads API figure replaces what was taken from the balance
  ],
  units: [{ day: "2026-12-10", sku: "A", units: 10 }, { day: "2026-12-11", sku: "B", units: 5 }],
  adsByAsin: [{ asin: "ASIN-A", sku: "A", cost: 20 }],
  adTotal: 30,
  asinOf: new Map([["A", "ASIN-A"], ["B", "ASIN-B"]]),
  costs: [{ sku: "A", validFrom: ALWAYS, unitCost: 5 }, { sku: "B", validFrom: ALWAYS, unitCost: 4 }],
  goals: [{ sku: "A", kind: "margin", value: 0.2 }, { sku: "B", kind: "month", value: 60 }],
  expenses: [{ id: "1", name: "3PL", category: "3pl", amount: 50, frequency: "monthly", startsOn: "2026-01-01", endsOn: null, sku: null }],
  ownSkus: null,
  ...o,
});

test("each SKU carries its own costs plus its share of common ones, and the SKUs add up to the brand", () => {
  const p = computeProfit(input());
  const [a, b] = p.skus;
  near(a.shared, 75, "¾ of storage 40 + other ads 10 + 3PL 50");
  near(a.profit, 300 - 30 - 45 - 20 - 75 - 50);
  near(b.profit, 100 - 15 + 5 - 25 - 20);
  near(p.profit, a.profit + b.profit, "brand");
  assert.equal(p.ads, 30);
  assert.equal(a.goalMet, true, "80 / 300 is above 20%");
  assert.equal(b.goalMet, false, "45 is under 60 a month");
  assert.deepEqual(p.missingCost, []);
});

test("a product without a cost has no profit figure and is reported as missing", () => {
  const p = computeProfit(input({ costs: [{ sku: "A", validFrom: ALWAYS, unitCost: 5 }] }));
  const b = p.skus.find((s) => s.sku === "B");
  assert.deepEqual([b.profit, b.margin, b.goalMet], [null, null, null]);
  assert.deepEqual(p.missingCost, ["B"]);
});

test("a cost change only affects sales from that day on", () => {
  const costs = [{ sku: "A", validFrom: ALWAYS, unitCost: 5 }, { sku: "A", validFrom: "2026-12-15", unitCost: 6 }];
  assert.equal(productCost([{ day: "2026-12-14", sku: "A", units: 1 }, { day: "2026-12-15", sku: "A", units: 1 }], costs), 11);
  assert.equal(productCost([{ day: "2026-12-14", sku: "A", units: 1 }], [costs[1]]), null, "no cost yet that day");
  assert.equal(currentCost(costs, "A", "2026-12-14").unitCost, 5);
  assert.equal(costStart([], null), ALWAYS);
  assert.equal(costStart(costs, null), "2026-12-15", "without a date, the latest cost is corrected");
  assert.equal(costStart(costs, "2026-12-20"), "2026-12-20");
});

test("one ASIN's ads are split between its SKUs by units", () => {
  const p = computeProfit(input({ asinOf: new Map([["A", "X"], ["B", "X"]]), adsByAsin: [{ asin: "X", sku: "A", cost: 30 }] }));
  assert.deepEqual(p.skus.map((s) => Math.round(s.ads)), [20, 10]);
});

test("on a shared seller account a brand carries only its products and its part of common charges", () => {
  const p = computeProfit(input({ ownSkus: new Set(["B"]), adsByAsin: [], adTotal: 0.01, expenses: [] }));
  assert.deepEqual(p.skus.map((s) => s.sku), ["B"]);
  assert.equal(p.sales, 100);
  near(p.fees, 15 + 10, "a quarter of storage");
});

test("expenses count only for the days in range", () => {
  const monthly = { amount: 310, frequency: "monthly", startsOn: "2026-12-22", endsOn: null };
  near(expenseInRange(monthly, "2026-12-01", "2026-12-31"), 100);
  near(expenseInRange({ ...monthly, endsOn: "2026-12-24" }, "2026-12-01", "2026-12-31"), 30);
  assert.equal(expenseInRange(monthly, "2026-11-01", "2026-11-30"), 0);
  assert.equal(expenseInRange({ ...monthly, frequency: "once" }, "2026-12-01", "2026-12-22"), 310);
  assert.equal(expenseInRange({ ...monthly, frequency: "once" }, "2026-12-23", "2026-12-31"), 0);
});

test("typed and pasted values: clear ones are read, unclear ones are refused", () => {
  assert.equal(parseAmount("$1,204.50"), 1204.5);
  for (const bad of ["", "abc", "-4", "4.2.1", "1e5"]) assert.equal(parseAmount(bad), null, bad);
  assert.deepEqual(parseGoal("25%"), { kind: "margin", value: 0.25 });
  assert.deepEqual(parseGoal("$500"), { kind: "month", value: 500 });
  assert.equal(parseGoal("250%"), null);
  assert.equal(goalText({ kind: "margin", value: 0.07 }), "7%");
  const r = parsePastedCosts("SKU\tCost\tGoal\nA-1\t4.20\t25%\nB-1\t$6\n\nC-1\tn/a");
  assert.deepEqual(r.rows, [{ sku: "A-1", cost: 4.2, goal: { kind: "margin", value: 0.25 } }, { sku: "B-1", cost: 6, goal: null }]);
  assert.deepEqual(r.bad, ["C-1\tn/a"]);
});
