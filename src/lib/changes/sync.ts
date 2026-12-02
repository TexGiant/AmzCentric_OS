import "server-only";
import { adsRequest, AdsApiError, type AdsAccount } from "@/lib/amazon/ads";
import { ENTITY_TYPES, parseEvent, type AdChange, type HistoryEvent } from "@/lib/changes/rules";
import { changeId } from "@/lib/changes/store";
import { createAdminClient } from "@/lib/supabase/admin";

/*
 * Pulls Amazon Ads change history (POST /history) for every enabled profile into ad_changes.
 * Read-only on Amazon's side. Runs every 2 hours from /api/cron/change-history.
 * First run per profile looks back FIRST_RUN_DAYS; later runs continue from the last sync with
 * a 2-hour overlap (duplicates are ignored by id).
 */

const FIRST_RUN_DAYS = 30;
const MAX_LOOKBACK_DAYS = 89; // Amazon keeps 90 days; leave slack for clock drift
const OVERLAP_MS = 2 * 3600_000;
const PAGE_SIZE = 200;
const MAX_PAGES = 50; // 10,000 changes per profile per run
const ACCEPTS = ["application/json", "application/vnd.historyresponse.v1.1+json"];

type Profile = { profile_id: string; timezone: string; account: AdsAccount };
type HistoryResponse = { events?: HistoryEvent[]; nextToken?: string | null };

export type SyncResult = { profiles: number; added: number; errors: string[] };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Every change type on every entity the API supports, for the profile's own advertiser. */
export function historyRequest(fromMs: number, toMs: number, nextToken?: string) {
  return {
    eventTypes: Object.fromEntries(ENTITY_TYPES.map((t) => [t, { parents: [{ useProfileIdAdvertiser: true }] }])),
    fromDate: fromMs,
    toDate: toMs,
    count: PAGE_SIZE,
    sort: { key: "DATE", direction: "ASC" },
    ...(nextToken ? { nextToken } : {}),
  };
}

async function fetchPage(p: Profile, body: ReturnType<typeof historyRequest>): Promise<HistoryResponse> {
  let last: unknown;
  for (const accept of ACCEPTS) {
    try {
      return await adsRequest<HistoryResponse>(p.account, "/history", { method: "POST", profileId: p.profile_id, body, accept });
    } catch (e) {
      // Amazon doesn't document the default media type; try the versioned one if this one is refused.
      if (e instanceof AdsApiError && (e.status === 406 || e.status === 415)) {
        last = e;
        continue;
      }
      throw e;
    }
  }
  throw last;
}

async function store(rows: AdChange[]): Promise<number> {
  let added = 0;
  const db = createAdminClient();
  for (let i = 0; i < rows.length; i += 500) {
    const chunk = rows.slice(i, i + 500).map((c) => ({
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
    }));
    const { data, error } = await db.from("ad_changes").upsert(chunk, { onConflict: "id", ignoreDuplicates: true }).select("id");
    if (error) throw new Error(error.message);
    added += (data ?? []).length;
  }
  return added;
}

export async function syncChangeHistory(opts: { profileIds?: string[]; deadline?: number } = {}): Promise<SyncResult> {
  const db = createAdminClient();
  let q = db.from("amazon_profiles").select("profile_id, timezone, account:amazon_accounts(id, region, refresh_token)").eq("enabled", true);
  if (opts.profileIds?.length) q = q.in("profile_id", opts.profileIds);
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  const profiles: Profile[] = (data ?? []).map((p) => ({
    profile_id: p.profile_id as string,
    timezone: p.timezone as string,
    account: (Array.isArray(p.account) ? p.account[0] : p.account) as AdsAccount,
  }));
  const result: SyncResult = { profiles: 0, added: 0, errors: [] };

  for (const p of profiles) {
    if (opts.deadline && Date.now() > opts.deadline) {
      result.errors.push(`${p.profile_id}: skipped, out of time (next run continues)`);
      continue;
    }
    const { data: state } = await db.from("ad_change_sync").select("synced_through").eq("profile_id", p.profile_id).maybeSingle();
    // The first run starts tracking now; older changes show as "before tracking".
    if (!state) await db.from("ad_change_sync").upsert({ profile_id: p.profile_id }, { onConflict: "profile_id", ignoreDuplicates: true });
    const now = Date.now();
    const floor = now - MAX_LOOKBACK_DAYS * 86_400_000;
    const last = state?.synced_through ? Date.parse(state.synced_through as string) - OVERLAP_MS : now - FIRST_RUN_DAYS * 86_400_000;
    const fromMs = Math.max(floor, last);
    try {
      const rows: AdChange[] = [];
      let token: string | undefined;
      for (let page = 0; page < MAX_PAGES; page++) {
        const res = await fetchPage(p, historyRequest(fromMs, now, token));
        for (const e of res.events ?? []) {
          const c = parseEvent(e, p.profile_id, p.timezone, changeId);
          if (c) rows.push(c);
        }
        token = res.nextToken ?? undefined;
        if (!token) break;
        await sleep(1500); // Amazon throttles this endpoint hard (about 1 call every 2 seconds)
      }
      result.added += await store(rows);
      result.profiles++;
      await db
        .from("ad_change_sync")
        .update({ synced_through: new Date(token ? Date.parse(rows.at(-1)?.changedAt ?? new Date(now).toISOString()) : now).toISOString(), last_run_at: new Date().toISOString(), last_error: null })
        .eq("profile_id", p.profile_id);
    } catch (e) {
      const msg = e instanceof AdsApiError ? `${e.message}: ${e.body.slice(0, 300)}` : e instanceof Error ? e.message : String(e);
      console.error("change history sync failed", p.profile_id, e);
      result.errors.push(`${p.profile_id}: ${msg}`);
      await db.from("ad_change_sync").update({ last_run_at: new Date().toISOString(), last_error: msg.slice(0, 500) }).eq("profile_id", p.profile_id);
    }
  }
  return result;
}
