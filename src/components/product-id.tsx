"use client";

import { ExternalLink } from "lucide-react";
import { useState } from "react";
import { cn } from "@/components/ui";
import type { ProductLabel } from "@/lib/products/rules";

const initials = (name: string) =>
  name
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");

/** The product's picture from Amazon, or its initials when there is none. */
export function ProductImage({ p, className }: { p: ProductLabel; className?: string }) {
  const [broken, setBroken] = useState(false);
  const box = cn("size-12 shrink-0 rounded-xl", className);
  if (p.image && !broken)
    // A plain img: Amazon's image host already serves small, cached files.
    return <img src={p.image} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken(true)} className={cn(box, "border border-line bg-white object-contain p-0.5")} />;
  return (
    <span className={cn(box, "grid place-items-center bg-gold-100 font-display text-sm font-bold text-gold-800")} aria-hidden>
      {initials(p.name)}
    </span>
  );
}

const amazonLink = "hover:text-brand-ink hover:underline hover:underline-offset-[3px]";

/** Name, ASIN and SKU. The name and ASIN open the product page on Amazon in a new tab. */
export function ProductName({ p, className }: { p: ProductLabel; className?: string }) {
  const link = (children: React.ReactNode, cls?: string) =>
    p.amazon ? (
      <a href={p.amazon} target="_blank" rel="noopener noreferrer" title={`${p.name} (opens on Amazon)`} className={cn(amazonLink, cls)}>
        {children}
      </a>
    ) : (
      <span className={cls}>{children}</span>
    );
  return (
    <span className={cn("block min-w-0", className)}>
      <span className="line-clamp-2 text-sm leading-snug font-bold text-ink">{link(p.name)}</span>
      <span className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted">
        {p.name !== p.asin &&
          link(
            <>
              {p.asin}
              {p.amazon && <ExternalLink className="size-3" aria-hidden />}
            </>,
            "inline-flex items-center gap-1 font-semibold",
          )}
        {p.sku && <span className="min-w-0 break-words">SKU {p.sku}</span>}
      </span>
    </span>
  );
}

/** A block that opens `href` in a new tab when clicked anywhere except on a link inside it. Put a real link inside for keyboards. */
export function OpenOnClick({ href, className, children }: { href: string; className?: string; children: React.ReactNode }) {
  return (
    <div
      className={cn("cursor-pointer", className)}
      onClick={(e) => {
        if ((e.target as Element).closest("a, button") || window.getSelection()?.toString()) return;
        window.open(href, "_blank", "noopener");
      }}
    >
      {children}
    </div>
  );
}
