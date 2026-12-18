"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { startNavigation } from "@/components/nav-progress";
import { buttonClass, cn, inputClass } from "@/components/ui";
import { cleanCode } from "@/lib/mfa";
import { createClient } from "@/lib/supabase/client";
import { recordTwoStep } from "@/app/security-actions";

export function CodeForm({ next }: { next: string }) {
  const router = useRouter();
  const [factorId, setFactorId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const supabase = createClient();
    (async () => {
      const { data: u } = await supabase.auth.getUser();
      if (!u.user) return router.replace("/login");
      const { data, error } = await supabase.auth.mfa.listFactors();
      if (error) return setError(error.message);
      const factor = data.totp[0];
      // No authenticator on this account: nothing to verify here.
      if (!factor) return router.replace(next);
      setFactorId(factor.id);
    })();
  }, [router, next]);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!factorId) return;
    const code = cleanCode(String(new FormData(e.currentTarget).get("code") ?? ""));
    if (!code) return setError("Enter the 6 digits from your authenticator app.");
    setBusy(true);
    setError("");
    const { error } = await createClient().auth.mfa.challengeAndVerify({ factorId, code });
    if (error) {
      setBusy(false);
      return setError(error.code === "mfa_verification_failed" ? "That code didn't work. Check the time on your phone and try the newest code." : error.message);
    }
    await recordTwoStep("verified");
    startNavigation();
    router.replace(next);
    router.refresh();
  }

  async function signOut() {
    await createClient().auth.signOut();
    router.replace("/login");
  }

  return (
    <form onSubmit={onSubmit} className="mt-6 space-y-4">
      <input
        name="code"
        inputMode="numeric"
        autoComplete="one-time-code"
        placeholder="123 456"
        maxLength={9}
        autoFocus
        aria-label="6-digit code"
        className={cn(inputClass, "text-center text-lg tracking-[0.3em]")}
        required
      />
      {error && <p className="text-xs font-semibold text-bad">{error}</p>}
      <button className={cn(buttonClass.primary, "h-12 w-full text-base")} disabled={busy || !factorId}>
        {busy && <Loader2 className="size-4 animate-spin" strokeWidth={2} />}
        {busy ? "Checking…" : "Continue"}
      </button>
      <p className="text-center text-xs text-muted">
        Lost your phone? Ask an AmzCentric admin to reset your two-step sign-in.{" "}
        <button type="button" onClick={signOut} className="font-semibold text-ink-2 underline">
          Sign out
        </button>
      </p>
    </form>
  );
}
