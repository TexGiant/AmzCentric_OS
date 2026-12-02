import Link from "next/link";
import { ChangeList, SyncNowForm, type ChangeItem } from "@/components/change-list";
import { Alert, Card, CardHeader, Kpi, PageHeader, Segmented } from "@/components/ui";
import { changeStore } from "@/lib/changes/store";
import { ACTION_CATEGORIES } from "@/lib/data/types";
import { addDays, shortDate } from "@/lib/dates";
import { brandClock, getBrandOr404, param, type BrandParams, type SearchParams } from "@/lib/page";
import { allowedActionCategories, can } from "@/lib/rbac";

export const metadata = { title: "Change history" };

const RANGES = [7, 14, 30, 90];

const ago = (iso: string | null) => {
  if (!iso) return "never";
  const m = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  return m < 60 ? `${m} min ago` : m < 48 * 60 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
};

export default async function ChangeHistoryPage({ params, searchParams }: { params: BrandParams; searchParams: SearchParams }) {
  const { brand: slug } = await params;
  const sp = await searchParams;
  const brand = await getBrandOr404(slug, "actions.view");
  const access = brand.access;
  const clock = await brandClock(slug);
  const days = RANGES.includes(Number(param(sp, "days"))) ? Number(param(sp, "days")) : 14;
  const from = addDays(clock.today, -(days - 1));
  const store = changeStore();

  let items: ChangeItem[] = [];
  let sync: Awaited<ReturnType<typeof store.syncState>> = [];
  let notReady = false;
  try {
    [items, sync] = await Promise.all([store.list(slug, from, clock.today), store.syncState(slug)]);
  } catch (e) {
    // Before migration 0011 the tables don't exist: say so instead of an error page.
    console.error("change history unavailable", e);
    notReady = true;
  }
  const open = items.filter((c) => c.status === "open").length;
  const logged = items.filter((c) => c.status === "logged").length;
  const skipped = items.filter((c) => c.status === "skipped").length;
  const lastRun = sync.map((s) => s.lastRunAt).filter(Boolean).sort().at(-1) ?? null;
  const errors = sync.filter((s) => s.lastError);
  const trackingSince = sync.map((s) => s.trackingSince).sort()[0] ?? null;
  const canLog = can(access, "actions.log", slug);

  return (
    <>
      <PageHeader
        eyebrow="Change history"
        title="Every change in Amazon, logged"
        subtitle={`${brand.name} · changes made in Amazon Ads (Sponsored Products and Brands), pulled every 2 hours`}
        right={<Segmented items={RANGES.map((n) => ({ href: `/dashboard/${slug}/changes?days=${n}`, label: `${n} days`, active: n === days }))} />}
      />

      {notReady ? (
        <Alert tone="warn" title="Change history isn't set up yet">
          Run <code>supabase/migrations/0011_change_history.sql</code> in the Supabase SQL editor. The first sync runs within 2 hours.
        </Alert>
      ) : (
        <>
          <Alert tone={open ? "bad" : "good"} title={open ? `${open} change${open === 1 ? "" : "s"} not logged yet (mandatory)` : "Every change is logged"}>
            Every change made in Amazon must be in the Action Log by the end of the next working day: select it below and press <b>Add to Action Log</b> (one entry can
            cover several changes), or <b>Mark not needed</b> with a reason for automated or undone changes. Sponsored Display changes don&apos;t appear here, so log those
            by hand in the{" "}
            <Link href={`/dashboard/${slug}/actions`} className="font-semibold underline">
              Action Log
            </Link>
            .
          </Alert>

          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Kpi size="sm" label="Not logged" value={String(open)} sub={`last ${days} days`} />
            <Kpi size="sm" label="Logged" value={String(logged)} />
            <Kpi size="sm" label="Not needed" value={String(skipped)} sub="automation, undo, test" />
            <Kpi
              size="sm"
              label="Last sync"
              value={ago(lastRun)}
              sub={trackingSince ? `Tracking since ${shortDate(trackingSince.slice(0, 10))}` : "Waiting for the first sync"}
            />
          </div>
          {errors.length > 0 && (
            <p className="mt-3 rounded-lg bg-gold-100 px-3 py-2 text-xs font-semibold text-gold-800">
              Last sync failed for {errors.length} profile{errors.length === 1 ? "" : "s"}: {errors[0].lastError}. It retries every 2 hours.
            </p>
          )}

          <Card className="mt-4">
            <CardHeader title="Changes" sub={`${shortDate(from)} – ${shortDate(clock.today)} · newest first · times in ${clock.status.timezone}`} right={can(access, "settings") ? <SyncNowForm brand={slug} /> : undefined} />
            <ChangeList
              brand={slug}
              items={items}
              timezone={clock.status.timezone}
              canLog={canLog}
              allowedCategories={allowedActionCategories(access, ACTION_CATEGORIES.map((c) => c.value))}
            />
          </Card>
        </>
      )}
    </>
  );
}
