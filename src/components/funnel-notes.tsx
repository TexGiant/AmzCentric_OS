import Link from "next/link";
import { Alert } from "@/components/ui";
import { shortDate } from "@/lib/dates";
import type { FunnelPageData } from "@/lib/funnel/load";

/** Says what Seller Central data is missing and what it will add. */
export function SellerDataNotice({ d, isAdmin }: { d: FunnelPageData; isAdmin: boolean }) {
  if (!d.ready)
    return (
      <Alert tone="warn" title="The funnel tables aren't set up yet">
        Run <code>supabase/migrations/0015_product_funnel.sql</code> (after 0012) in the Supabase SQL editor. Until then this page shows ad data only.
      </Alert>
    );
  if (!d.linked)
    return (
      <Alert tone="info" title="Showing ad data only">
        Cart adds, page visits and organic sales come from Seller Central.{" "}
        {isAdmin ? (
          <Link href="/settings/seller-central" className="font-semibold underline">
            Connect this brand
          </Link>
        ) : (
          "Ask an admin to connect this brand in Settings → Seller Central."
        )}
      </Alert>
    );
  if (!d.hasTraffic && !d.hasSearch)
    return (
      <Alert tone="info" title="Showing ad data only">
        Cart adds, page visits and organic sales fill in once Amazon grants the Brand Analytics role and its first reports arrive.
      </Alert>
    );
  if (!d.hasSearch)
    return (
      <Alert tone="info" title="No search data for these dates">
        Amazon reports search data in full Sunday–Saturday weeks. Pick a range that covers at least one, or the diagram shows ads only.
      </Alert>
    );
  if (!d.hasTraffic) return <Alert tone="info" title="Page visits haven't arrived for these dates">Page visits and total sales fill in a few days at a time after connecting.</Alert>;
  return null;
}

export function FunnelMethod({ d }: { d: FunnelPageData }) {
  return (
    <details className="mt-4 text-xs text-muted">
      <summary className="cursor-pointer font-semibold hover:text-ink">How these numbers work</summary>
      <ul className="mt-2 max-w-3xl list-disc space-y-1 pl-5 leading-relaxed">
        <li>Funnel bars use a log scale so the small stages stay visible. Read the numbers, not the heights, for exact differences.</li>
        <li>A product needs attention when a step runs at least 25% below the brand&apos;s rate with enough traffic to judge.</li>
        <li>&quot;Could add&quot; is an estimate: the sales gained if that one step reached the brand&apos;s rate and nothing else changed.</li>
        <li>&quot;Prior period&quot; is the same number of days just before.{d.hasSearch && " Search counts are compared per full week, because the two periods can hold a different number of weeks."}</li>
        {d.hasSearch && d.weekFrom && d.weekTo && (
          <li>
            Search stages cover the full weeks {shortDate(d.weekFrom)} – {shortDate(d.weekTo)}.
          </li>
        )}
        {(d.hasSearch || d.hasTraffic) && (
          <li>Organic = total − Sponsored Products, so it&apos;s an estimate: ad impressions also include product-page placements, and Sponsored Brands / Display sales count as organic because Amazon doesn&apos;t split them by product here.</li>
        )}
        <li>Ad data is Sponsored Products with Amazon&apos;s 7-day attribution.{d.hasTraffic && " Ad visits are ad clicks."}{d.trafficThrough && ` Page visits through ${shortDate(d.trafficThrough)}.`}</li>
      </ul>
    </details>
  );
}
