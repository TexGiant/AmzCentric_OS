import { Store } from "lucide-react";
import { disconnectSellerAction, renameSellerAction } from "@/app/seller-actions";
import { PendingButton } from "@/components/settings-forms";
import { FcRegionForm, LinkBrandForm, SyncSellerNowForm } from "@/components/stock-forms";
import { Alert, Card, CardHeader, Empty, PageHeader, Pill, buttonClass, cn, inputClass } from "@/components/ui";
import { requireAdminAccess } from "@/lib/access";
import { data } from "@/lib/data";
import { isDemoMode, siteUrl } from "@/lib/env";
import { param, type SearchParams } from "@/lib/page";
import { SP_REGIONS, spConfigured, type SpRegion } from "@/lib/spapi/client";
import { BRAND_ANALYTICS_REPORTS, REPORT, brandAnalyticsEnabled } from "@/lib/spapi/sync";
import { locateFc } from "@/lib/stock/rules";
import { createAdminClient } from "@/lib/supabase/admin";

export const metadata = { title: "Seller Central" };
export const maxDuration = 60;

const ERRORS: Record<string, string> = {
  demo: "Demo mode: connect Supabase and set up the SP-API app to connect Seller Central.",
  not_configured: "The SP-API app isn't set up yet: add SPAPI_APP_ID, SPAPI_LWA_CLIENT_ID and SPAPI_LWA_CLIENT_SECRET in Vercel and redeploy.",
  bad_callback: "Amazon's sign-in hand-off was incomplete. Start again from Connect.",
};
const TYPE_LABEL: Record<string, string> = {
  [REPORT.ledger]: "Stock by FC",
  [REPORT.reserved]: "Reserved",
  [REPORT.shipments]: "Shipments by state",
  [REPORT.searchCatalog]: "Search by shipping speed",
  [REPORT.salesTraffic]: "Sales & Traffic",
  [REPORT.feePreview]: "Fee estimates",
};

type Account = { id: string; name: string; region: SpRegion; selling_partner_id: string; last_error: string | null; created_at: string };
type Link = { brand_slug: string; sp_account_id: string; marketplace_id: string };
type Job = { brand_slug: string; report_type: string; status: string; data_start: string | null; processed_at: string | null; error: string | null; created_at: string };

export default async function SellerCentralPage({ searchParams }: { searchParams: SearchParams }) {
  await requireAdminAccess();
  const sp = await searchParams;
  const brands = await data().listBrands();
  const demo = isDemoMode();
  const configured = spConfigured();
  const err = param(sp, "error");
  const connected = param(sp, "connected");

  let accounts: Account[] = [];
  let links: Link[] = [];
  let jobs: Job[] = [];
  let unknownFcs: string[] = [];
  let overrides: Array<{ fc: string; state: string | null; region: string | null; note: string | null }> = [];
  let ready = true;
  if (!demo) {
    const db = createAdminClient();
    const [a, l, j, f, o] = await Promise.all([
      db.from("sp_accounts").select("id, name, region, selling_partner_id, last_error, created_at").order("created_at"),
      db.from("brand_sp_links").select("*"),
      db.from("sp_report_jobs").select("brand_slug, report_type, status, data_start, processed_at, error, created_at").order("created_at", { ascending: false }).limit(200),
      db.from("fba_fc_stock").select("fc").gte("stock_date", new Date(Date.now() - 14 * 86_400_000).toISOString().slice(0, 10)).limit(20000),
      db.from("fc_regions").select("*").order("fc"),
    ]);
    if (a.error) {
      // Before migration 0012 the tables don't exist.
      console.error("seller central settings unavailable", a.error);
      ready = false;
    } else {
      accounts = (a.data ?? []) as Account[];
      links = (l.data ?? []) as Link[];
      jobs = (j.data ?? []) as Job[];
      overrides = (o.data ?? []) as typeof overrides;
      const known = new Set(overrides.map((x) => x.fc));
      unknownFcs = [...new Set(((f.data ?? []) as Array<{ fc: string }>).map((x) => x.fc))].filter((fc) => !known.has(fc) && !locateFc(fc).region).sort();
    }
  }
  const linkOf = new Map(links.map((l) => [l.brand_slug, l]));
  const brandAnalytics = brandAnalyticsEnabled();
  const latestJobs = (brand: string) => {
    const seen = new Map<string, Job>();
    for (const j of jobs) {
      // Old Brand Analytics failures aren't news while those reports are switched off.
      if (!brandAnalytics && BRAND_ANALYTICS_REPORTS.includes(j.report_type)) continue;
      if (j.brand_slug === brand && !seen.has(j.report_type)) seen.set(j.report_type, j);
    }
    return [...seen.values()];
  };
  const site = siteUrl();

  return (
    <>
      <PageHeader
        eyebrow="Settings"
        title="Seller Central"
        subtitle="Connect Seller Central (Selling Partner API) so Stock & Prime can show FBA stock by region, shipments by state and fast-delivery share. Read-only."
        right={(Object.keys(SP_REGIONS) as SpRegion[]).map((r) => (
          <a key={r} href={`/api/spapi/authorize?region=${r}`} target="_blank" rel="noopener noreferrer" className={r === "NA" ? buttonClass.primary : buttonClass.secondary}>
            <Store className="size-4" strokeWidth={1.5} /> Connect {r}
          </a>
        ))}
      />
      {err && (
        <Alert tone={err === "demo" ? "warn" : "bad"} title={err === "demo" ? "Demo mode" : "Couldn't connect"}>
          {ERRORS[err] ?? err}
        </Alert>
      )}
      {connected && <Alert tone="good" title="Seller Central connected">Now link it to the brand(s) it sells below; the first reports are requested right away.</Alert>}
      {!ready && (
        <Alert tone="warn" title="Seller Central isn't set up yet">
          Run <code>supabase/migrations/0012_seller_central.sql</code> in the Supabase SQL editor.
        </Alert>
      )}

      {!configured && (
        <Card className="mb-4">
          <CardHeader title="Set up the SP-API app (once)" sub="Amazon reviews new apps; this usually takes days to a few weeks. Full steps: docs/seller-central-setup.md." />
          <ol className="list-decimal space-y-2 px-10 py-5 text-sm text-ink-2">
            <li>
              Seller Central → <b>Partner Network → Develop apps</b>: register as a developer (solution provider) and request the roles <b>Amazon Fulfillment</b>,{" "}
              <b>Inventory and Order Tracking</b> and <b>Brand Analytics</b>.
            </li>
            <li>
              Create the app. Log-in URI: <code className="rounded bg-canvas px-1.5">{site}/api/spapi/login</code> · Redirect URI:{" "}
              <code className="rounded bg-canvas px-1.5">{site}/api/spapi/callback</code>
            </li>
            <li>
              In Vercel add <code>SPAPI_APP_ID</code>, <code>SPAPI_LWA_CLIENT_ID</code>, <code>SPAPI_LWA_CLIENT_SECRET</code> (and <code>SPAPI_DRAFT_APP=true</code> while the app is in
              draft), then redeploy.
            </li>
            <li>Come back here and press Connect; then link each brand to its seller account.</li>
          </ol>
        </Card>
      )}

      <Card>
        <CardHeader title="Connected seller accounts" right={configured && !demo ? <SyncSellerNowForm /> : undefined} />
        {accounts.length === 0 ? (
          <Empty icon={<Store className="size-8" strokeWidth={1.5} />} title={demo ? "Demo mode uses sample data" : "No seller account connected"}>
            {demo ? "Stock & Prime shows generated stock and search data for each demo brand." : "Press Connect NA and approve the app in Seller Central (the account owner or an admin user must do this)."}
          </Empty>
        ) : (
          <ul className="divide-y divide-line">
            {accounts.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center gap-3 px-6 py-3.5">
                <form action={renameSellerAction} className="flex items-center gap-2">
                  <input type="hidden" name="id" value={a.id} />
                  <input name="name" defaultValue={a.name} className={cn(inputClass, "h-9 w-56 text-sm font-semibold")} aria-label="Account name" />
                  <button className={cn(buttonClass.ghost, buttonClass.small)}>Rename</button>
                </form>
                <span className="text-xs text-muted">
                  {SP_REGIONS[a.region].label} · seller …{a.selling_partner_id.slice(-4)} · {links.filter((l) => l.sp_account_id === a.id).length} brand(s)
                </span>
                {a.last_error && <Pill tone="bad">{a.last_error.slice(0, 80)}</Pill>}
                <form action={disconnectSellerAction} className="ml-auto">
                  <input type="hidden" name="id" value={a.id} />
                  <PendingButton pendingText="Removing…" className={buttonClass.danger}>
                    Disconnect
                  </PendingButton>
                </form>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {accounts.length > 0 && (
        <Card className="mt-4">
          <CardHeader
            title="Brands"
            sub={
              brandAnalytics
                ? "Which seller account and marketplace each brand's stock and search data come from."
                : "Which seller account and marketplace each brand's stock data come from. Brand Analytics reports (search by shipping speed, Sales & Traffic) are off until SPAPI_BRAND_ANALYTICS=true is set in Vercel."
            }
          />
          <ul className="divide-y divide-line">
            {brands.map((b) => {
              const l = linkOf.get(b.slug);
              const latest = latestJobs(b.slug);
              return (
                <li key={b.slug}>
                  <LinkBrandForm brand={b.slug} name={b.name} accounts={accounts.map((a) => ({ id: a.id, name: a.name }))} current={l ? { accountId: l.sp_account_id, marketplaceId: l.marketplace_id } : null} />
                  {latest.length > 0 && (
                    <div className="flex flex-wrap gap-2 px-6 pb-3.5">
                      {latest.map((j) => (
                        <span key={j.report_type} title={j.error ?? undefined}>
                          <Pill tone={j.status === "done" ? "good" : j.status === "failed" ? "bad" : j.status === "empty" ? "neutral" : "warn"} dot>
                            {TYPE_LABEL[j.report_type] ?? j.report_type}: {j.status}
                            {j.data_start ? ` · ${j.data_start}` : ""}
                          </Pill>
                        </span>
                      ))}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </Card>
      )}

      <Card className="mt-4">
        <CardHeader
          title="Fulfillment center locations"
          sub="Regions come from each FC code's airport prefix (ONT8 → near Ontario, CA). Correct a FC here, or place one the app can't."
        />
        {unknownFcs.length > 0 && (
          <p className="mx-6 mt-4 rounded-lg bg-gold-100 px-3 py-2 text-xs font-semibold text-gold-800">
            Stock sits in FCs the app can't place yet: {unknownFcs.join(", ")}. Add each one below so its units count in the right region.
          </p>
        )}
        <FcRegionForm />
        {overrides.length > 0 && (
          <ul className="divide-y divide-line border-t border-line">
            {overrides.map((o) => (
              <li key={o.fc} className="flex gap-4 px-6 py-2.5 text-sm">
                <b className="w-20 text-ink">{o.fc}</b>
                <span className="w-16 text-ink-2">{o.state ?? "—"}</span>
                <span className="w-28 text-ink-2">{o.region}</span>
                <span className="text-muted">{o.note}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
