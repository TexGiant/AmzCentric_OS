/*
 * Two-step sign-in (authenticator app, Supabase Auth TOTP). No imports, so it can be
 * unit-tested directly (tests/two-step.test.mjs).
 *
 * - Anyone who has set up an authenticator must enter a code after their password
 *   (session at aal1 while aal2 is possible) before any signed-in page or API answers.
 * - With MFA_REQUIRED=true, anyone without an authenticator is sent to set one up first.
 */

/** Where people enter their 6-digit code after signing in. Under /login, so it's a public path. */
export const MFA_VERIFY_PATH = "/login/mfa";
/** Where people set up or remove their authenticator app. Needs a signed-in session. */
export const MFA_SETUP_PATH = "/account/security";

export type MfaGate = "verify" | "enroll" | null;

/**
 * What a signed-in request to a non-public path must do first.
 * currentLevel / nextLevel come from supabase.auth.mfa.getAuthenticatorAssuranceLevel():
 * nextLevel is "aal2" only when the account has a verified authenticator.
 */
export function mfaGate(opts: { path: string; currentLevel: string | null; nextLevel: string | null; required: boolean }): MfaGate {
  const { path, currentLevel, nextLevel, required } = opts;
  if (nextLevel === "aal2" && currentLevel !== "aal2") return "verify";
  if (required && nextLevel !== "aal2" && path !== MFA_SETUP_PATH) return "enroll";
  return null;
}

/** Is two-step sign-in required for everyone (env MFA_REQUIRED=true)? */
export function mfaRequired(env: Record<string, string | undefined>): boolean {
  return env.MFA_REQUIRED === "true";
}

/** A 6-digit code as typed (spaces and dashes allowed), or null if it isn't one. */
export function cleanCode(raw: string): string | null {
  const code = raw.replace(/[\s-]/g, "");
  return /^\d{6}$/.test(code) ? code : null;
}
