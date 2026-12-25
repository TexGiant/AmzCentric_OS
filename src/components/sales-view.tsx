"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { cn, segmentedClass, segmentedItemClass } from "@/components/ui";
import { SALES_VIEWS, SALES_VIEW_COOKIE, type SalesView } from "@/lib/sales/view";

/** Total / Ad / Organic sales. Remembered in a cookie, so it holds across pages and brands. */
export function SalesViewSwitch({ value, available }: { value: SalesView; available: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const shown = available ? value : "ad";
  return (
    <div role="group" aria-label="Sales shown" aria-busy={pending} className={cn(segmentedClass, pending && "opacity-60")}>
      {SALES_VIEWS.map((v) => {
        const off = !available && v.key !== "ad";
        return (
          <button
            key={v.key}
            type="button"
            aria-pressed={shown === v.key}
            disabled={off}
            title={off ? "Not available yet: see the note on this page" : undefined}
            onClick={() => {
              if (shown === v.key) return;
              document.cookie = `${SALES_VIEW_COOKIE}=${v.key}; path=/; max-age=31536000; samesite=lax`;
              start(() => router.refresh());
            }}
            className={cn(segmentedItemClass(shown === v.key), off && "cursor-not-allowed opacity-45 hover:text-muted")}
          >
            {v.label}
          </button>
        );
      })}
    </div>
  );
}
