"use server";

import { requireUser } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { isDemoMode } from "@/lib/env";
import { createClient } from "@/lib/supabase/server";

export type TwoStepEvent = "enrolled" | "removed" | "verified";

/**
 * Audit-log a two-step sign-in change the browser just made with Supabase Auth.
 * The entry records what the account's factors look like now (read on the server),
 * so a browser can't log something that didn't happen.
 */
export async function recordTwoStep(event: TwoStepEvent): Promise<void> {
  if (isDemoMode()) return;
  const me = await requireUser();
  const { data } = await (await createClient()).auth.mfa.listFactors();
  const authenticators = data?.totp.length ?? 0;
  await audit({ action: `auth.mfa_${event}`, actor: { userId: me.id, email: me.email }, detail: { authenticators } });
}
