"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, ShieldCheck } from "lucide-react";
import { startNavigation } from "@/components/nav-progress";
import { buttonClass, cn, inputClass } from "@/components/ui";
import { cleanCode } from "@/lib/mfa";
import { createClient } from "@/lib/supabase/client";
import { recordTwoStep } from "@/app/security-actions";

type Setup = { factorId: string; qr: string; secret: string };

/** Supabase returns the QR code as SVG markup or as a data URL, depending on version. */
function qrSrc(qr: string) {
  return qr.startsWith("data:") ? qr : `data:image/svg+xml;utf-8,${encodeURIComponent(qr)}`;
}

export function TwoStepSetup({ next, required }: { next: string; required: boolean }) {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [setup, setSetup] = useState<Setup | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const { data, error } = await createClient().auth.mfa.listFactors();
    if (error) setError(error.message);
    setActiveId(data?.totp[0]?.id ?? null);
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function start() {
    setBusy(true);
    setError("");
    const supabase = createClient();
    // An earlier setup that was never finished blocks a new one with the same name.
    const { data: list } = await supabase.auth.mfa.listFactors();
    for (const f of list?.all ?? []) {
      if (f.factor_type === "totp" && f.status === "unverified") await supabase.auth.mfa.unenroll({ factorId: f.id });
    }
    const { data, error } = await supabase.auth.mfa.enroll({ factorType: "totp", friendlyName: "Authenticator app", issuer: "AmzCentric OS" });
    setBusy(false);
    if (error) return setError(error.message);
    setSetup({ factorId: data.id, qr: data.totp.qr_code, secret: data.totp.secret });
  }

  async function confirm(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!setup) return;
    const code = cleanCode(String(new FormData(e.currentTarget).get("code") ?? ""));
    if (!code) return setError("Enter the 6 digits your authenticator app shows.");
    setBusy(true);
    setError("");
    const { error } = await createClient().auth.mfa.challengeAndVerify({ factorId: setup.factorId, code });
    if (error) {
      setBusy(false);
      return setError(error.code === "mfa_verification_failed" ? "That code didn’t work. Try the newest code." : error.message);
    }
    await recordTwoStep("enrolled");
    startNavigation();
    router.replace(next);
    router.refresh();
  }

  async function remove() {
    if (!activeId) return;
    setBusy(true);
    setError("");
    const { error } = await createClient().auth.mfa.unenroll({ factorId: activeId });
    if (error) {
      setBusy(false);
      return setError(error.message);
    }
    await recordTwoStep("removed");
    await load();
    setBusy(false);
  }

  if (loading) return <Loader2 className="mt-6 size-5 animate-spin text-muted" />;

  if (activeId) {
    return (
      <div className="mt-6 space-y-4">
        <p className="flex items-center gap-2 text-sm font-semibold text-ink">
          <ShieldCheck className="size-5 text-good" /> Two-step sign-in is on.
        </p>
        {error && <p className="text-xs font-semibold text-bad">{error}</p>}
        <div className="flex flex-wrap gap-3">
          <button type="button" onClick={() => router.replace(next)} className={cn(buttonClass.primary, buttonClass.small)}>
            Continue
          </button>
          {!required && (
            <button type="button" onClick={remove} disabled={busy} className={buttonClass.danger}>
              {busy && <Loader2 className="size-3.5 animate-spin" />}
              Turn off
            </button>
          )}
        </div>
      </div>
    );
  }

  if (!setup) {
    return (
      <div className="mt-6 space-y-4">
        <p className="text-sm text-ink-2">You need an authenticator app on your phone, such as Google Authenticator, Microsoft Authenticator or 1Password.</p>
        {error && <p className="text-xs font-semibold text-bad">{error}</p>}
        <button type="button" onClick={start} disabled={busy} className={cn(buttonClass.primary, "h-12 w-full text-base")}>
          {busy && <Loader2 className="size-4 animate-spin" strokeWidth={2} />}
          Set up authenticator app
        </button>
      </div>
    );
  }

  return (
    <form onSubmit={confirm} className="mt-6 space-y-4">
      <p className="text-sm text-ink-2">1. In your authenticator app, add an account and scan this code.</p>
      <img src={qrSrc(setup.qr)} alt="QR code to add AmzCentric OS to your authenticator app" className="mx-auto size-48 rounded-lg bg-white p-2" />
      <details className="text-xs text-muted">
        <summary className="cursor-pointer font-semibold">Can’t scan it? Enter this key instead</summary>
        <code className="mt-2 block break-all rounded-lg bg-canvas p-2 font-mono text-ink">{setup.secret}</code>
      </details>
      <p className="text-sm text-ink-2">2. Type the 6-digit code the app shows.</p>
      <input
        name="code"
        inputMode="numeric"
        autoComplete="one-time-code"
        placeholder="123 456"
        maxLength={9}
        aria-label="6-digit code"
        className={cn(inputClass, "text-center text-lg tracking-[0.3em]")}
        required
      />
      {error && <p className="text-xs font-semibold text-bad">{error}</p>}
      <button className={cn(buttonClass.primary, "h-12 w-full text-base")} disabled={busy}>
        {busy && <Loader2 className="size-4 animate-spin" strokeWidth={2} />}
        {busy ? "Checking…" : "Turn on two-step sign-in"}
      </button>
    </form>
  );
}
