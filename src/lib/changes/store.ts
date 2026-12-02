import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { demoSource } from "@/lib/data/demo";
import { addDays, todayInTz } from "@/lib/dates";
import { isDemoMode } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/admin";
import { changeStatus, describe, categoryOf, parseEvent, type AdChange, type ChangeStatus, type SkipReason } from "@/lib/changes/rules";
import type { ActionCategory } from "@/lib/data/types";

/**
 * Stored Amazon Ads changes per brand. Service role: callers check the person's access to
 * the brand first (requirePerm). Demo mode keeps sample changes in memory.
 */

export type ChangeView = AdChange & {
  campaignName: string | null;
  adProduct: string | null;
  actionId: string | null;
  skipReason: SkipReason | null;
  skipNote: string | null;
  handledBy: string | null;
  status: ChangeStatus;
  text: string;
  category: ActionCategory;
};

export type SyncState = { profileId: string; trackingSince: string; syncedThrough: string | null; lastRunAt: string | null; lastError: string | null };

export interface ChangeStore {
  list(brand: string, from: string, to: string): Promise<ChangeView[]>;
  /** Changes on this brand still needing someone to log or skip them, since tracking started. */
  openCount(brand: string, sinceDate: string): Promise<number>;
  syncState(brand: string): Promise<SyncState[]>;
  /** Only changes of this brand; returns how many were updated. Only open/before changes are touched. */
  markLogged(brand: string, ids: string[], actionId: string, by: string): Promise<number>;
  markSkipped(brand: string, ids: string[], reason: SkipReason, note: string | null, by: string): Promise<number>;
  reopen(brand: string, ids: string[]): Promise<number>;
}

export const changeId = (key: string) => createHash("sha256").update(key).digest("hex").slice(0, 32);

type Row = {
  id: string;
  profile_id: string;
  changed_at: string;
  change_date: string;
  entity_type: AdChange["entityType"];
  entity_id: string;
  campaign_id: string | null;
  ad_group_id: string | null;
  change_type: string;
  previous_value: string | null;
  new_value: string | null;
  metadata: Record<string, string> | null;
  action_id: string | null;
  skip_reason: SkipReason | null;
  skip_note: string | null;
  handled_by: string | null;
};

function view(r: Row, names: Map<string, { name: string; adProduct: string }>, since: Map<string, string>): ChangeView {
  const c: AdChange = {
    id: r.id,
    profileId: r.profile_id,
    changedAt: new Date(r.changed_at).toISOString(),
    changeDate: r.change_date,
    entityType: r.entity_type,
    entityId: r.entity_id,
    campaignId: r.campaign_id,
    adGroupId: r.ad_group_id,
    changeType: r.change_type,
    previousValue: r.previous_value,
    newValue: r.new_value,
    metadata: r.metadata ?? {},
  };
  const camp = c.campaignId ? names.get(c.campaignId) : undefined;
  return {
    ...c,
    campaignName: camp?.name ?? null,
    adProduct: camp?.adProduct ?? null,
    actionId: r.action_id,
    skipReason: r.skip_reason,
    skipNote: r.skip_note,
    handledBy: r.handled_by,
    status: changeStatus({ actionId: r.action_id, skipReason: r.skip_reason, changedAt: c.changedAt }, since.get(c.profileId) ?? null),
    text: describe(c),
    category: categoryOf(c),
  };
}

function check<T>(res: { data: T; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message);
  return res.data;
}

async function brandProfiles(brand: string): Promise<string[]> {
  const rows = check(await createAdminClient().from("amazon_profiles").select("profile_id").eq("brand_slug", brand)) as Array<{ profile_id: string }>;
  return rows.map((r) => r.profile_id);
}

async function sinceMap(profiles: string[]): Promise<Map<string, string>> {
  if (!profiles.length) return new Map();
  const rows = check(await createAdminClient().from("ad_change_sync").select("profile_id, tracking_since").in("profile_id", profiles)) as Array<{
    profile_id: string;
    tracking_since: string;
  }>;
  return new Map(rows.map((r) => [r.profile_id, new Date(r.tracking_since).toISOString()]));
}

const supabaseStore: ChangeStore = {
  async list(brand, from, to) {
    const profiles = await brandProfiles(brand);
    if (!profiles.length) return [];
    const db = createAdminClient();
    const rows = check(
      await db.from("ad_changes").select("*").in("profile_id", profiles).gte("change_date", from).lte("change_date", to).order("changed_at", { ascending: false }).limit(5000),
    ) as Row[];
    const ids = [...new Set(rows.map((r) => r.campaign_id).filter((x): x is string => !!x))];
    const camps = ids.length
      ? ((check(await db.from("campaigns").select("campaign_id, name, ad_product").in("campaign_id", ids.slice(0, 1000))) ?? []) as Array<{ campaign_id: string; name: string; ad_product: string }>)
      : [];
    const names = new Map(camps.map((c) => [c.campaign_id, { name: c.name, adProduct: c.ad_product }]));
    const since = await sinceMap(profiles);
    return rows.map((r) => view(r, names, since));
  },
  async openCount(brand, sinceDate) {
    const profiles = await brandProfiles(brand);
    if (!profiles.length) return 0;
    const since = await sinceMap(profiles);
    let total = 0;
    for (const p of profiles) {
      const tracking = since.get(p);
      if (!tracking) continue;
      const { count, error } = await createAdminClient()
        .from("ad_changes")
        .select("id", { count: "exact", head: true })
        .eq("profile_id", p)
        .gte("change_date", sinceDate)
        .gte("changed_at", tracking)
        .is("action_id", null)
        .is("skip_reason", null);
      if (error) throw new Error(error.message);
      total += count ?? 0;
    }
    return total;
  },
  async syncState(brand) {
    const profiles = await brandProfiles(brand);
    if (!profiles.length) return [];
    const rows = check(await createAdminClient().from("ad_change_sync").select("*").in("profile_id", profiles)) as Array<{
      profile_id: string;
      tracking_since: string;
      synced_through: string | null;
      last_run_at: string | null;
      last_error: string | null;
    }>;
    return rows.map((r) => ({ profileId: r.profile_id, trackingSince: r.tracking_since, syncedThrough: r.synced_through, lastRunAt: r.last_run_at, lastError: r.last_error }));
  },
  async markLogged(brand, ids, actionId, by) {
    const profiles = await brandProfiles(brand);
    const data = check(
      await createAdminClient()
        .from("ad_changes")
        .update({ action_id: actionId, skip_reason: null, skip_note: null, handled_by: by, handled_at: new Date().toISOString() })
        .in("id", ids)
        .in("profile_id", profiles)
        .is("action_id", null)
        .select("id"),
    );
    return (data ?? []).length;
  },
  async markSkipped(brand, ids, reason, note, by) {
    const profiles = await brandProfiles(brand);
    const data = check(
      await createAdminClient()
        .from("ad_changes")
        .update({ skip_reason: reason, skip_note: note, handled_by: by, handled_at: new Date().toISOString() })
        .in("id", ids)
        .in("profile_id", profiles)
        .is("action_id", null)
        .select("id"),
    );
    return (data ?? []).length;
  },
  async reopen(brand, ids) {
    const profiles = await brandProfiles(brand);
    const data = check(
      await createAdminClient()
        .from("ad_changes")
        .update({ skip_reason: null, skip_note: null, handled_by: null, handled_at: null })
        .in("id", ids)
        .in("profile_id", profiles)
        .is("action_id", null)
        .select("id"),
    );
    return (data ?? []).length;
  },
};

// ── Demo ────────────────────────────────────────────────────────────────

type MemEntry = { rows: Row[]; since: string; names: Map<string, { name: string; adProduct: string }> };
type Mem = Map<string, MemEntry>;
const g = globalThis as unknown as { __amzChanges?: Mem };

const KEYWORDS = ["cast iron trivet", "bamboo cutting board", "linen napkins", "serving tray acacia", "kitchen gift set", "trivet for hot pots", "wooden board large"];

async function demoBrand(brand: string): Promise<MemEntry> {
  const mem = (g.__amzChanges ??= new Map());
  const hit = mem.get(brand);
  if (hit) return hit;
  const tz = "America/Los_Angeles";
  const today = todayInTz(tz);
  const camps = await demoSource.campaigns(brand, addDays(today, -7), addDays(today, -1));
  const names = new Map(camps.map((c) => [c.campaignId, { name: c.name, adProduct: c.adProduct }]));
  const sp = camps.filter((c) => c.adProduct !== "SD");
  const now = Date.now();
  const rows: Row[] = [];
  const add = (hoursAgo: number, entityType: AdChange["entityType"], changeType: string, from: string | null, to: string | null, campIdx: number, meta: Record<string, string> = {}) => {
    const camp = sp[campIdx % Math.max(1, sp.length)];
    if (!camp) return;
    const ms = now - hoursAgo * 3600_000;
    const entityId = entityType === "CAMPAIGN" ? camp.campaignId : `${camp.campaignId}-${entityType.toLowerCase()}-${rows.length}`;
    const c = parseEvent(
      { entityType, changeType, entityId, timestamp: ms, previousValue: from, newValue: to, metadata: { campaignId: camp.campaignId, adGroupId: `${camp.campaignId}-ag`, ...meta } },
      `${brand}-profile`,
      tz,
      changeId,
    );
    if (!c) return;
    rows.push({
      id: c.id,
      profile_id: c.profileId,
      changed_at: c.changedAt,
      change_date: c.changeDate,
      entity_type: c.entityType,
      entity_id: c.entityId,
      campaign_id: c.campaignId,
      ad_group_id: c.adGroupId,
      change_type: c.changeType,
      previous_value: c.previousValue,
      new_value: c.newValue,
      metadata: c.metadata,
      action_id: null,
      skip_reason: null,
      skip_note: null,
      handled_by: null,
    });
  };
  // Today and the last few days: a mix of open, logged and skipped changes.
  [
    ["1.20", "1.38"],
    ["0.95", "1.09"],
    ["1.50", "1.73"],
    ["0.80", "0.92"],
    ["1.10", "1.27"],
  ].forEach(([a, b], i) => add(3 + i * 0.1, "KEYWORD", "BID_AMOUNT", a, b, 0, { keyword: KEYWORDS[i], keywordType: "KEYWORD_EXACT" }));
  add(5, "CAMPAIGN", "BUDGET_AMOUNT", "50", "75", 1, { campaignBudgetType: "DAILY" });
  add(26, "NEGATIVE_KEYWORD", "STATUS", null, "CREATED", 2, { keyword: "free", negativeTargetingType: "NEGATIVE_KEYWORD_PHRASE" });
  add(26.1, "NEGATIVE_KEYWORD", "STATUS", null, "CREATED", 2, { keyword: "used", negativeTargetingType: "NEGATIVE_KEYWORD_PHRASE" });
  add(30, "CAMPAIGN", "PLACEMENT_GROUP", "0", "35", 0, { placementGroupPosition: "TOP_OF_SEARCH" });
  add(50, "KEYWORD", "STATUS", "ENABLED", "PAUSED", 3, { keyword: KEYWORDS[5], keywordType: "KEYWORD_BROAD" });
  add(52, "CAMPAIGN", "SMART_BIDDING_STRATEGY", "LEGACY", "OPTIMIZE_FOR_SALES", 1);
  add(74, "CAMPAIGN", "BUDGET_AMOUNT", "40", "50", 2, { campaignBudgetType: "DAILY" });
  add(98, "PRODUCT_TARGETING", "BID_AMOUNT", "0.70", "0.85", 3, { targetingExpression: 'asin="B0DEMO1234"' });
  add(122, "CAMPAIGN", "STATUS", null, "CREATED", 0);
  add(400, "KEYWORD", "BID_AMOUNT", "1.00", "1.20", 0, { keyword: KEYWORDS[6], keywordType: "KEYWORD_PHRASE" });
  // Some already handled.
  const byText = (pred: (r: Row) => boolean) => rows.filter(pred);
  byText((r) => r.change_type === "BUDGET_AMOUNT" && r.new_value === "50").forEach((r) => Object.assign(r, { action_id: randomUUID(), handled_by: "sara@amzcentric.com" }));
  byText((r) => r.change_type === "BID_AMOUNT" && r.entity_type === "PRODUCT_TARGETING").forEach((r) => Object.assign(r, { skip_reason: "automation", skip_note: "Bid rule: +20% on targets under 15% ACOS", handled_by: "ali@amzcentric.com" }));
  const since = new Date(now - 14 * 86_400_000).toISOString();
  const entry: MemEntry = { rows, since, names };
  mem.set(brand, entry);
  return entry;
}

const demoStore: ChangeStore = {
  async list(brand, from, to) {
    const b = await demoBrand(brand);
    const since = new Map([[`${brand}-profile`, b.since]]);
    return b.rows
      .filter((r) => r.change_date >= from && r.change_date <= to)
      .sort((x, y) => y.changed_at.localeCompare(x.changed_at))
      .map((r) => view(r, b.names, since));
  },
  async openCount(brand, sinceDate) {
    const b = await demoBrand(brand);
    return b.rows.filter((r) => r.change_date >= sinceDate && r.changed_at >= b.since && !r.action_id && !r.skip_reason).length;
  },
  async syncState(brand) {
    const b = await demoBrand(brand);
    return [{ profileId: `${brand}-profile`, trackingSince: b.since, syncedThrough: new Date(Date.now() - 40 * 60_000).toISOString(), lastRunAt: new Date(Date.now() - 40 * 60_000).toISOString(), lastError: null }];
  },
  async markLogged(brand, ids, actionId, by) {
    const b = await demoBrand(brand);
    let n = 0;
    for (const r of b.rows) {
      if (!ids.includes(r.id) || r.action_id) continue;
      Object.assign(r, { action_id: actionId, skip_reason: null, skip_note: null, handled_by: by });
      n++;
    }
    return n;
  },
  async markSkipped(brand, ids, reason, note, by) {
    const b = await demoBrand(brand);
    let n = 0;
    for (const r of b.rows) {
      if (!ids.includes(r.id) || r.action_id) continue;
      Object.assign(r, { skip_reason: reason, skip_note: note, handled_by: by });
      n++;
    }
    return n;
  },
  async reopen(brand, ids) {
    const b = await demoBrand(brand);
    let n = 0;
    for (const r of b.rows) {
      if (!ids.includes(r.id) || r.action_id) continue;
      Object.assign(r, { skip_reason: null, skip_note: null, handled_by: null });
      n++;
    }
    return n;
  },
};

export function changeStore(): ChangeStore {
  return isDemoMode() ? demoStore : supabaseStore;
}
