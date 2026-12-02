/*
 * Amazon Ads change history → readable changes for the Change history tab and the Action Log.
 * Pure (no server imports) so the sync, pages and tests share it.
 *
 * Source: POST /history (Amazon Ads API "Change history", v3). It covers Sponsored Products and
 * Sponsored Brands only (not Sponsored Display), up to 90 days back, and doesn't say who made a
 * change. Values arrive as strings: amounts in the marketplace currency, statuses as
 * CREATED / ENABLED / PAUSED / ARCHIVED, placement adjustments as a percent.
 */

import type { ActionCategory } from "@/lib/data/types";

export const ENTITY_TYPES = ["CAMPAIGN", "AD_GROUP", "AD", "KEYWORD", "NEGATIVE_KEYWORD", "PRODUCT_TARGETING"] as const;
export type EntityType = (typeof ENTITY_TYPES)[number];

/** Raw event from /history (fields as Amazon names them). */
export type HistoryEvent = {
  changeType?: string;
  entityId?: string | number;
  entityType?: string;
  timestamp?: number | string;
  previousValue?: string | number | boolean | null;
  newValue?: string | number | boolean | null;
  metadata?: Record<string, unknown> | null;
};

export type AdChange = {
  /** Stable id (profile + entity + change + time + new value), so re-syncing never duplicates. */
  id: string;
  profileId: string;
  changedAt: string; // ISO
  changeDate: string; // YYYY-MM-DD in the profile's timezone
  entityType: EntityType;
  entityId: string;
  campaignId: string | null;
  adGroupId: string | null;
  changeType: string;
  previousValue: string | null;
  newValue: string | null;
  metadata: Record<string, string>;
};

/** Changes that aren't someone's decision (Amazon's own budget state), so they're never stored. */
const SYSTEM_CHANGES = new Set(["IN_BUDGET"]);

/** Amazon documents `timestamp` as "unix time" without the unit; accept seconds or milliseconds. */
export function toMillis(ts: number | string | undefined): number | null {
  const n = Number(ts);
  if (!Number.isFinite(n) || n <= 0) return null;
  return n < 1e12 ? n * 1000 : n;
}

export function localDate(ms: number, tz: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms));
}

const str = (v: unknown): string | null => (v === null || v === undefined || v === "" ? null : String(v));

/** One /history event → a stored change, or null for events we don't keep (system or malformed). */
export function parseEvent(e: HistoryEvent, profileId: string, tz: string, idOf: (key: string) => string): AdChange | null {
  const entityType = String(e.entityType ?? "") as EntityType;
  const changeType = String(e.changeType ?? "");
  const entityId = str(e.entityId);
  const ms = toMillis(e.timestamp);
  if (!ENTITY_TYPES.includes(entityType) || !changeType || !entityId || ms == null) return null;
  if (SYSTEM_CHANGES.has(changeType)) return null;
  const meta: Record<string, string> = {};
  for (const [k, v] of Object.entries(e.metadata ?? {})) {
    const s = str(v);
    if (s != null && s.length <= 500) meta[k] = s;
  }
  const previousValue = str(e.previousValue);
  const newValue = str(e.newValue);
  return {
    id: idOf([profileId, entityType, entityId, changeType, ms, previousValue ?? "", newValue ?? ""].join("|")),
    profileId,
    changedAt: new Date(ms).toISOString(),
    changeDate: localDate(ms, tz),
    entityType,
    entityId,
    campaignId: entityType === "CAMPAIGN" ? entityId : (meta.campaignId ?? null),
    adGroupId: entityType === "AD_GROUP" ? entityId : (meta.adGroupId ?? null),
    changeType,
    previousValue,
    newValue,
    metadata: meta,
  };
}

// ── Plain English ─────────────────────────────────────────────────────

const STATUS_WORD: Record<string, string> = { CREATED: "added", ENABLED: "enabled", PAUSED: "paused", ARCHIVED: "archived" };
const STRATEGY: Record<string, string> = {
  LEGACY: "Dynamic bids – down only",
  LEGACY_FOR_SALES: "Dynamic bids – down only",
  OPTIMIZE_FOR_SALES: "Dynamic bids – up and down",
  AUTO_FOR_SALES: "Dynamic bids – up and down",
  MANUAL: "Fixed bids",
};
const MATCH: Record<string, string> = {
  KEYWORD_BROAD: "broad",
  KEYWORD_EXACT: "exact",
  KEYWORD_PHRASE: "phrase",
  NEGATIVE_KEYWORD_BROAD: "negative broad",
  NEGATIVE_KEYWORD_EXACT: "negative exact",
  NEGATIVE_KEYWORD_PHRASE: "negative phrase",
};
const PLACEMENT: Record<string, string> = { TOP_OF_SEARCH: "Top of search", DETAIL_PAGE: "Product pages", REST_OF_SEARCH: "Rest of search" };
const ENTITY_WORD: Record<EntityType, string> = {
  CAMPAIGN: "Campaign",
  AD_GROUP: "Ad group",
  AD: "Ad",
  KEYWORD: "Keyword",
  NEGATIVE_KEYWORD: "Negative keyword",
  PRODUCT_TARGETING: "Target",
};

export function money(v: string | null): string {
  const n = Number(v);
  return v != null && Number.isFinite(n) ? `$${n.toFixed(2)}` : (v ?? "—");
}

/** What the change was made on: keyword text + match, target expression, or the entity kind. */
export function subject(c: Pick<AdChange, "entityType" | "metadata">): string {
  const m = c.metadata;
  if (c.entityType === "KEYWORD" || c.entityType === "NEGATIVE_KEYWORD") {
    const match = MATCH[m.keywordType ?? m.negativeTargetingType ?? ""];
    return m.keyword ? `“${m.keyword}”${match ? ` (${match})` : ""}` : ENTITY_WORD[c.entityType].toLowerCase();
  }
  if (c.entityType === "PRODUCT_TARGETING") {
    const t = m.targetingExpression ?? m.predefinedTarget;
    return t ? `target ${t.toLowerCase().replace(/"/g, "")}` : "product target";
  }
  return ENTITY_WORD[c.entityType].toLowerCase();
}

/** One line, e.g. "Bid $1.20 → $1.50 · “cast iron trivet” (exact)". */
export function describe(c: Pick<AdChange, "entityType" | "changeType" | "previousValue" | "newValue" | "metadata">): string {
  const from = c.previousValue;
  const to = c.newValue;
  const what = subject(c);
  switch (c.changeType) {
    case "BID_AMOUNT":
      return `Bid ${money(from)} → ${money(to)} · ${what}`;
    case "DEFAULT_BID_AMOUNT":
      return `Ad group default bid ${money(from)} → ${money(to)}`;
    case "BUDGET_AMOUNT":
      return `${c.metadata.campaignBudgetType === "LIFETIME_BUDGET" ? "Lifetime budget" : "Daily budget"} ${money(from)} → ${money(to)}`;
    case "PLACEMENT_GROUP": {
      const p = PLACEMENT[c.metadata.placementGroupPosition ?? ""] ?? "Placement";
      return `${p} bid adjustment ${from ?? 0}% → ${to ?? 0}%`;
    }
    case "SMART_BIDDING_STRATEGY":
      return `Bidding strategy ${STRATEGY[from ?? ""] ?? from ?? "—"} → ${STRATEGY[to ?? ""] ?? to ?? "—"}`;
    case "STATUS": {
      const word = STATUS_WORD[to ?? ""] ?? (to ?? "").toLowerCase();
      if (c.entityType === "NEGATIVE_KEYWORD" && to === "CREATED") return `Negative keyword added · ${what}`;
      const head = c.entityType === "KEYWORD" || c.entityType === "NEGATIVE_KEYWORD" || c.entityType === "PRODUCT_TARGETING" ? `${ENTITY_WORD[c.entityType]} ${word} · ${what}` : `${ENTITY_WORD[c.entityType]} ${word}`;
      return from && to !== "CREATED" ? `${head} (was ${(STATUS_WORD[from] ?? from).toLowerCase()})` : head;
    }
    case "NAME":
      return `${ENTITY_WORD[c.entityType]} renamed “${from ?? ""}” → “${to ?? ""}”`;
    case "START_DATE":
    case "END_DATE": {
      const d = (v: string | null) => {
        const ms = toMillis(v ?? undefined);
        return ms ? new Date(ms).toISOString().slice(0, 10) : "none";
      };
      return `${c.changeType === "START_DATE" ? "Start" : "End"} date ${d(from)} → ${d(to)}`;
    }
    case "PORTFOLIO":
      return `Portfolio changed${to ? ` to ${to}` : " (removed)"}`;
    default:
      return `${ENTITY_WORD[c.entityType]} ${c.changeType.toLowerCase().replace(/_/g, " ")}: ${from ?? "—"} → ${to ?? "—"}`;
  }
}

/** Action Log category for a change. */
export function categoryOf(c: Pick<AdChange, "entityType" | "changeType" | "newValue">): ActionCategory {
  if (c.entityType === "NEGATIVE_KEYWORD") return "negative";
  switch (c.changeType) {
    case "BID_AMOUNT":
    case "DEFAULT_BID_AMOUNT":
    case "PLACEMENT_GROUP":
    case "SMART_BIDDING_STRATEGY":
      return "bid";
    case "BUDGET_AMOUNT":
      return "budget";
    case "STATUS":
      if (c.newValue === "PAUSED" || c.newValue === "ARCHIVED") return "pause";
      if (c.newValue === "CREATED") return "launch";
      return "other";
    default:
      return "other";
  }
}

const pctChange = (from: string | null, to: string | null): number | null => {
  const a = Number(from);
  const b = Number(to);
  return Number.isFinite(a) && Number.isFinite(b) && a > 0 ? (b - a) / a : null;
};

/**
 * A suggested Action Log entry for one or more selected changes: the most common category,
 * the campaign when they share one, the earliest date, and a description with numbers.
 */
export function suggestEntry(changes: Array<Pick<AdChange, "entityType" | "changeType" | "previousValue" | "newValue" | "metadata" | "campaignId" | "changeDate">>): {
  category: ActionCategory;
  campaignId: string | null;
  actionDate: string;
  description: string;
} {
  if (!changes.length) throw new Error("No changes selected");
  const cats = changes.map(categoryOf);
  const category = [...new Set(cats)].sort((a, b) => cats.filter((x) => x === b).length - cats.filter((x) => x === a).length)[0];
  const campaigns = [...new Set(changes.map((c) => c.campaignId).filter(Boolean))];
  const actionDate = changes.map((c) => c.changeDate).sort()[0];
  if (changes.length === 1) return { category, campaignId: changes[0].campaignId, actionDate, description: describe(changes[0]) };

  const bids = changes.filter((c) => c.changeType === "BID_AMOUNT");
  let description: string;
  if (bids.length === changes.length) {
    const moves = bids.map((c) => pctChange(c.previousValue, c.newValue)).filter((x): x is number => x != null);
    const avg = moves.length ? moves.reduce((s, x) => s + x, 0) / moves.length : null;
    const up = moves.filter((x) => x > 0).length;
    const down = moves.filter((x) => x < 0).length;
    const dir = up && !down ? "Raised" : down && !up ? "Lowered" : "Changed";
    description = `${dir} bids on ${bids.length} keywords/targets${avg != null ? ` (avg ${avg > 0 ? "+" : ""}${Math.round(avg * 100)}%)` : ""}`;
  } else if (changes.every((c) => c.entityType === "NEGATIVE_KEYWORD" && c.newValue === "CREATED")) {
    const words = changes.map((c) => c.metadata.keyword).filter(Boolean);
    description = `Added ${changes.length} negative keywords${words.length ? `: ${words.slice(0, 4).map((w) => `“${w}”`).join(", ")}${words.length > 4 ? ` and ${words.length - 4} more` : ""}` : ""}`;
  } else if (changes.every((c) => c.changeType === "STATUS" && c.newValue === "PAUSED")) {
    description = `Paused ${changes.length} ${new Set(changes.map((c) => c.entityType)).size === 1 ? `${ENTITY_WORD[changes[0].entityType].toLowerCase()}s` : "items"}`;
  } else {
    const lines = changes.slice(0, 3).map(describe);
    description = `${lines.join("; ")}${changes.length > 3 ? ` and ${changes.length - 3} more changes` : ""}`;
  }
  return { category, campaignId: campaigns.length === 1 ? (campaigns[0] as string) : null, actionDate, description: description.slice(0, 500) };
}

// ── Status of a change in the team's records ─────────────────────────────

export const SKIP_REASONS = ["automation", "correction", "test", "other"] as const;
export type SkipReason = (typeof SKIP_REASONS)[number];
export const SKIP_LABELS: Record<SkipReason, string> = {
  automation: "Automated rule or bid tool",
  correction: "Fixing a mistake (undo)",
  test: "Test / setup, no effect",
  other: "Other",
};

export type ChangeStatus = "open" | "logged" | "skipped" | "before";
export const CHANGE_STATUS_LABELS: Record<ChangeStatus, string> = {
  open: "Not logged",
  logged: "Logged",
  skipped: "Not needed",
  before: "Before tracking",
};

/** Open = needs action. Changes from before tracking started for that profile aren't nagged about. */
export function changeStatus(c: { actionId: string | null; skipReason: string | null; changedAt: string }, trackingSince: string | null): ChangeStatus {
  if (c.actionId) return "logged";
  if (c.skipReason) return "skipped";
  if (trackingSince && c.changedAt < trackingSince) return "before";
  return "open";
}
