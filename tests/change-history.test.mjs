// Amazon Ads change history → readable changes and Action Log suggestions. Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { categoryOf, changeStatus, describe, parseEvent, suggestEntry, toMillis } from "../src/lib/changes/rules.ts";

const idOf = (k) => k;
const ev = (over = {}) => ({
  entityType: "KEYWORD",
  changeType: "BID_AMOUNT",
  entityId: 111,
  timestamp: 1764600000000, // 2025-12-01T14:40:00Z
  previousValue: "1.2",
  newValue: "1.5",
  metadata: { campaignId: "c1", adGroupId: "ag1", keyword: "cast iron trivet", keywordType: "KEYWORD_EXACT" },
  ...over,
});
const parse = (e, tz = "America/Los_Angeles") => parseEvent(e, "p1", tz, idOf);

test("parses an event: ids as strings, campaign from metadata, local date, stable id", () => {
  const c = parse(ev());
  assert.equal(c.entityId, "111");
  assert.equal(c.campaignId, "c1");
  assert.equal(c.adGroupId, "ag1");
  assert.equal(c.changeDate, "2025-12-01");
  assert.equal(c.changedAt, "2025-12-01T14:40:00.000Z");
  assert.equal(parse(ev()).id, c.id, "same event, same id: re-syncing never duplicates");
  assert.notEqual(parse(ev({ newValue: "1.6" })).id, c.id);
});

test("campaign events use their own id as the campaign; timestamps in seconds or ms both work", () => {
  const c = parse(ev({ entityType: "CAMPAIGN", changeType: "BUDGET_AMOUNT", entityId: "c9", timestamp: 1764600000, metadata: {} }));
  assert.equal(c.campaignId, "c9");
  assert.equal(c.changedAt, "2025-12-01T14:40:00.000Z");
  assert.equal(toMillis("1764600000000"), 1764600000000);
  assert.equal(toMillis(undefined), null);
});

test("Amazon's own budget state and malformed events are dropped", () => {
  assert.equal(parse(ev({ entityType: "CAMPAIGN", changeType: "IN_BUDGET", newValue: "false" })), null);
  assert.equal(parse(ev({ entityType: "THEME" })), null);
  assert.equal(parse(ev({ timestamp: undefined })), null);
  assert.equal(parse(ev({ entityId: "" })), null);
});

test("plain-English descriptions", () => {
  assert.equal(describe(parse(ev())), "Bid $1.20 → $1.50 · “cast iron trivet” (exact)");
  assert.equal(describe(parse(ev({ entityType: "CAMPAIGN", changeType: "BUDGET_AMOUNT", previousValue: "50", newValue: "75", metadata: { campaignBudgetType: "DAILY" } }))), "Daily budget $50.00 → $75.00");
  assert.equal(
    describe(parse(ev({ entityType: "NEGATIVE_KEYWORD", changeType: "STATUS", previousValue: null, newValue: "CREATED", metadata: { keyword: "free", negativeTargetingType: "NEGATIVE_KEYWORD_PHRASE" } }))),
    "Negative keyword added · “free” (negative phrase)",
  );
  assert.equal(describe(parse(ev({ changeType: "STATUS", previousValue: "ENABLED", newValue: "PAUSED" }))), "Keyword paused · “cast iron trivet” (exact) (was enabled)");
  assert.equal(describe(parse(ev({ entityType: "CAMPAIGN", changeType: "STATUS", previousValue: "ENABLED", newValue: "PAUSED", metadata: {} }))), "Campaign paused (was enabled)");
  assert.equal(
    describe(parse(ev({ entityType: "CAMPAIGN", changeType: "PLACEMENT_GROUP", previousValue: "0", newValue: "35", metadata: { placementGroupPosition: "TOP_OF_SEARCH" } }))),
    "Top of search bid adjustment 0% → 35%",
  );
  assert.equal(
    describe(parse(ev({ entityType: "CAMPAIGN", changeType: "SMART_BIDDING_STRATEGY", previousValue: "LEGACY", newValue: "OPTIMIZE_FOR_SALES", metadata: {} }))),
    "Bidding strategy Dynamic bids – down only → Dynamic bids – up and down",
  );
  assert.equal(
    describe(parse(ev({ entityType: "PRODUCT_TARGETING", previousValue: "0.7", newValue: "0.85", metadata: { targetingExpression: 'asin="B0DEMO1234"' } }))),
    "Bid $0.70 → $0.85 · target asin=b0demo1234",
  );
});

test("Action Log category per change", () => {
  assert.equal(categoryOf(parse(ev())), "bid");
  assert.equal(categoryOf(parse(ev({ entityType: "CAMPAIGN", changeType: "BUDGET_AMOUNT" }))), "budget");
  assert.equal(categoryOf(parse(ev({ entityType: "NEGATIVE_KEYWORD", changeType: "STATUS", newValue: "CREATED" }))), "negative");
  assert.equal(categoryOf(parse(ev({ changeType: "STATUS", newValue: "PAUSED" }))), "pause");
  assert.equal(categoryOf(parse(ev({ entityType: "CAMPAIGN", changeType: "STATUS", newValue: "CREATED" }))), "launch");
  assert.equal(categoryOf(parse(ev({ entityType: "CAMPAIGN", changeType: "PLACEMENT_GROUP" }))), "bid");
});

test("one Action Log entry for several selected changes: summary with numbers, shared campaign, earliest date", () => {
  const bids = [
    parse(ev({ entityId: 1, previousValue: "1.00", newValue: "1.15" })),
    parse(ev({ entityId: 2, previousValue: "2.00", newValue: "2.30", timestamp: 1764500000000 })),
  ];
  const s = suggestEntry(bids);
  assert.equal(s.category, "bid");
  assert.equal(s.campaignId, "c1");
  assert.equal(s.actionDate, "2025-11-30");
  assert.equal(s.description, "Raised bids on 2 keywords/targets (avg +15%)");

  const negs = ["free", "used"].map((k, i) =>
    parse(ev({ entityId: 10 + i, entityType: "NEGATIVE_KEYWORD", changeType: "STATUS", previousValue: null, newValue: "CREATED", metadata: { campaignId: i ? "c2" : "c1", keyword: k } })),
  );
  const n = suggestEntry(negs);
  assert.equal(n.category, "negative");
  assert.equal(n.campaignId, null, "different campaigns → no single campaign");
  assert.equal(n.description, "Added 2 negative keywords: “free”, “used”");

  assert.equal(suggestEntry([bids[0]]).description, "Bid $1.00 → $1.15 · “cast iron trivet” (exact)");
});

test("status: logged, not needed, open, and before tracking started", () => {
  const since = "2025-12-01T00:00:00.000Z";
  assert.equal(changeStatus({ actionId: "a", skipReason: null, changedAt: "2025-12-02T00:00:00Z" }, since), "logged");
  assert.equal(changeStatus({ actionId: null, skipReason: "automation", changedAt: "2025-12-02T00:00:00Z" }, since), "skipped");
  assert.equal(changeStatus({ actionId: null, skipReason: null, changedAt: "2025-12-02T00:00:00.000Z" }, since), "open");
  assert.equal(changeStatus({ actionId: null, skipReason: null, changedAt: "2025-11-20T00:00:00.000Z" }, since), "before");
});
