export const dynamic = "force-dynamic";

import { redirect } from "next/navigation";
import { Eyebrow, Logo } from "@/components/ui";
import { isDemoMode } from "@/lib/env";
import { safeNext } from "@/lib/safe-next";
import { CodeForm } from "./code-form";

/** Second sign-in step: the 6-digit code from the person's authenticator app. */
export default async function MfaPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  if (isDemoMode()) redirect("/dashboard");
  const { next } = await searchParams;
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center px-4 py-12" style={{ background: "var(--hero-gradient)" }}>
      <div className="w-full max-w-[400px]">
        <div className="mb-8 flex justify-center">
          <Logo size="lg" />
        </div>
        <div className="rounded-[22px] border border-line bg-surface p-8 shadow-[var(--shadow-overlay)]">
          <Eyebrow>Two-step sign-in</Eyebrow>
          <h1 className="mt-2 font-display text-2xl font-semibold tracking-[-0.01em] text-ink">Enter your code</h1>
          <p className="mt-1.5 text-sm text-muted">Open your authenticator app and type the 6-digit code for AmzCentric OS.</p>
          <CodeForm next={safeNext(next)} />
        </div>
      </div>
    </main>
  );
}
