export const dynamic = "force-dynamic";

import { redirect } from "next/navigation";
import { Eyebrow, Logo } from "@/components/ui";
import { isDemoMode } from "@/lib/env";
import { mfaRequired } from "@/lib/mfa";
import { safeNext } from "@/lib/safe-next";
import { TwoStepSetup } from "./two-step-setup";

/** Set up or remove the authenticator app for two-step sign-in. The proxy requires a signed-in session. */
export default async function SecurityPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  if (isDemoMode()) redirect("/dashboard");
  const { next } = await searchParams;
  const required = mfaRequired(process.env);
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center px-4 py-12" style={{ background: "var(--hero-gradient)" }}>
      <div className="w-full max-w-[440px]">
        <div className="mb-8 flex justify-center">
          <Logo size="lg" />
        </div>
        <div className="rounded-[22px] border border-line bg-surface p-8 shadow-[var(--shadow-overlay)]">
          <Eyebrow>Account security</Eyebrow>
          <h1 className="mt-2 font-display text-2xl font-semibold tracking-[-0.01em] text-ink">Two-step sign-in</h1>
          <p className="mt-1.5 text-sm text-muted">
            {required
              ? "AmzCentric OS asks for a code from an authenticator app each time you sign in. Set it up to continue."
              : "Ask for a code from an authenticator app each time you sign in, on top of your password."}
          </p>
          <TwoStepSetup next={safeNext(next)} required={required} />
        </div>
      </div>
    </main>
  );
}
