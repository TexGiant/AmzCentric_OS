import assert from "node:assert/strict";
import { test } from "node:test";
import { isSectionOpen, parsePinned, toggleSection } from "../src/lib/nav-sections.ts";

const none = { pinned: [], closedHere: null };

test("only the current page's section is open by default", () => {
  assert.equal(isSectionOpen(none, "Workspace", true), true);
  assert.equal(isSectionOpen(none, "Advertising", false), false);
});

test("a section opened by hand stays open until it is closed", () => {
  const opened = toggleSection(none, "Advertising", false);
  assert.equal(isSectionOpen(opened, "Advertising", false), true);
  assert.deepEqual(toggleSection(opened, "Advertising", false), none);
});

test("the current page's section can be closed and reopened", () => {
  const closed = toggleSection({ pinned: ["Workspace"], closedHere: null }, "Workspace", true);
  assert.equal(isSectionOpen(closed, "Workspace", true), false);
  assert.deepEqual(closed.pinned, []);
  assert.equal(isSectionOpen(toggleSection(closed, "Workspace", true), "Workspace", true), true);
});

test("an unreadable saved value means nothing is open", () => {
  assert.deepEqual(parsePinned(null), []);
  assert.deepEqual(parsePinned("{oops"), []);
  assert.deepEqual(parsePinned('{"a":1}'), []);
  assert.deepEqual(parsePinned('["Work",3]'), ["Work"]);
});
