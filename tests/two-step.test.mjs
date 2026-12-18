// Two-step sign-in and password rules. Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { MFA_SETUP_PATH, MFA_VERIFY_PATH, cleanCode, mfaGate, mfaRequired } from "../src/lib/mfa.ts";
import { MIN_PASSWORD_LENGTH, passwordProblem } from "../src/lib/password-rules.ts";
import { isPublicPath } from "../src/lib/public-paths.ts";

test("passwords need at least 12 characters", () => {
  assert.equal(MIN_PASSWORD_LENGTH, 12);
  assert.equal(passwordProblem("a".repeat(11), "a".repeat(11)), "Use at least 12 characters.");
  assert.equal(passwordProblem("a".repeat(12), "a".repeat(12)), null);
  assert.equal(passwordProblem("a".repeat(12), "b".repeat(12)), "Passwords don't match.");
});

test("someone with an authenticator must enter a code before anything else", () => {
  for (const required of [true, false]) {
    for (const path of ["/dashboard", MFA_SETUP_PATH, "/settings/team"]) {
      assert.equal(mfaGate({ path, currentLevel: "aal1", nextLevel: "aal2", required }), "verify", `${path} ${required}`);
    }
  }
  assert.equal(mfaGate({ path: "/dashboard", currentLevel: "aal2", nextLevel: "aal2", required: true }), null);
});

test("without MFA_REQUIRED, people without an authenticator carry on as before", () => {
  assert.equal(mfaGate({ path: "/dashboard", currentLevel: "aal1", nextLevel: "aal1", required: false }), null);
});

test("with MFA_REQUIRED, people without an authenticator are sent to set one up, and the setup page itself stays open", () => {
  assert.equal(mfaGate({ path: "/dashboard", currentLevel: "aal1", nextLevel: "aal1", required: true }), "enroll");
  assert.equal(mfaGate({ path: MFA_SETUP_PATH, currentLevel: "aal1", nextLevel: "aal1", required: true }), null);
});

test("MFA_REQUIRED only switches on with the exact value true", () => {
  assert.equal(mfaRequired({ MFA_REQUIRED: "true" }), true);
  for (const v of [undefined, "", "false", "TRUE", "1"]) assert.equal(mfaRequired({ MFA_REQUIRED: v }), false, String(v));
});

test("the code page can be reached before the second step, the setup page can't be reached signed out", () => {
  assert.equal(isPublicPath(MFA_VERIFY_PATH), true);
  assert.equal(isPublicPath(MFA_SETUP_PATH), false);
});

test("codes are 6 digits, spaces and dashes ignored", () => {
  assert.equal(cleanCode("123456"), "123456");
  assert.equal(cleanCode(" 123 456 "), "123456");
  assert.equal(cleanCode("123-456"), "123456");
  for (const bad of ["12345", "1234567", "abcdef", ""]) assert.equal(cleanCode(bad), null, bad);
});
