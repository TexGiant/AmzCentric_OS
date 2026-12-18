/*
 * Password rules for AmzCentric OS accounts. No imports, so it can be unit-tested directly
 * (tests/two-step.test.mjs). Amazon's SP-API security review asks for at least 12 characters.
 */

export const MIN_PASSWORD_LENGTH = 12;

/** What's wrong with a new password and its confirmation, or null when it can be saved. */
export function passwordProblem(password: string, confirm: string): string | null {
  if (password.length < MIN_PASSWORD_LENGTH) return `Use at least ${MIN_PASSWORD_LENGTH} characters.`;
  if (password !== confirm) return "Passwords don't match.";
  return null;
}
