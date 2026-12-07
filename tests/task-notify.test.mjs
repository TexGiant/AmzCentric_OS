// Who is notified about tasks, @mentions, and the emails. Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { assignRecipients, canSee, commentRecipients, digestEmail, displayName, matchPeople, mentionable, parseMentions, statusRecipients, taskEmail } from "../src/lib/tasks/notify-rules.ts";

const people = [
  { email: "demo@amzcentric.com", name: "Zain", roles: ["admin"] },
  { email: "sara@amzcentric.com", name: "", roles: ["brand_manager"] },
  { email: "ali@amzcentric.com", name: "", roles: ["ppc_manager"] },
  { email: "nina@amzcentric.com", name: "", roles: ["catalog_manager"] },
];
const task = { id: "t1", brandSlug: "harbor-pine", brandName: "Harbor & Pine", title: "Cut broad bids 15%", ownerEmail: "ali@amzcentric.com", createdBy: "sara@amzcentric.com", dueDate: "2026-12-05", priority: "high", status: "open" };

test("visibility mirrors the tasks policy: admins and brand managers see all, others own or created", () => {
  assert.equal(canSee(people[0], task), true);
  assert.equal(canSee(people[1], task), true);
  assert.equal(canSee(people[2], task), true, "owner");
  assert.equal(canSee(people[3], task), false, "catalog manager, not owner or creator");
  assert.deepEqual(mentionable(people, task).map((p) => p.email), ["demo@amzcentric.com", "sara@amzcentric.com", "ali@amzcentric.com"]);
});

test("@mentions by first part of the email or the full email; unknown names ignored", () => {
  assert.deepEqual(parseMentions("@ali can you check? cc @Sara.", people), ["ali@amzcentric.com", "sara@amzcentric.com"]);
  assert.deepEqual(parseMentions("ping @demo@amzcentric.com", people), ["demo@amzcentric.com"]);
  assert.deepEqual(parseMentions("email me at ali@amzcentric.com, @nobody", people), []);
});

test("assignment notifies the new owner, never someone assigning themselves", () => {
  assert.deepEqual(assignRecipients(task, "sara@amzcentric.com"), [{ email: "ali@amzcentric.com", kind: "assigned" }]);
  assert.deepEqual(assignRecipients(task, "ALI@amzcentric.com"), []);
  assert.deepEqual(assignRecipients({ ...task, ownerEmail: null }, "sara@amzcentric.com"), []);
});

test("done notifies creator and owner (not the closer); reopen notifies the owner", () => {
  assert.deepEqual(statusRecipients(task, "ali@amzcentric.com", "done", "open"), [{ email: "sara@amzcentric.com", kind: "done" }]);
  assert.deepEqual(statusRecipients(task, "demo@amzcentric.com", "done", "in_progress").map((r) => r.email), ["sara@amzcentric.com", "ali@amzcentric.com"]);
  assert.deepEqual(statusRecipients(task, "sara@amzcentric.com", "open", "done"), [{ email: "ali@amzcentric.com", kind: "reopened" }]);
  assert.deepEqual(statusRecipients(task, "sara@amzcentric.com", "in_progress", "open"), []);
});

test("comments: mentions first, then owner, creator and earlier commenters; only people who can see it; never the author", () => {
  const r = commentRecipients(task, "sara@amzcentric.com", ["ali@amzcentric.com", "nina@amzcentric.com"], ["demo@amzcentric.com"], people);
  assert.deepEqual(r, [
    { email: "ali@amzcentric.com", kind: "mention" },
    { email: "demo@amzcentric.com", kind: "comment" },
  ]);
});

test("names and emails: links, escaping, digest", () => {
  assert.equal(displayName("ali.khan@amzcentric.com"), "Ali Khan");
  assert.equal(displayName("demo@amzcentric.com", people), "Zain");
  const e = taskEmail({ site: "https://os.amzcentric.com", kind: "comment", actorName: "Sara", task: { ...task, title: "<b>x</b>" }, comment: "Done <script>" });
  assert.match(e.subject, /Sara commented on/);
  assert.ok(e.html.includes("https://os.amzcentric.com/tasks/t1"));
  assert.ok(!e.html.includes("<script>") && !e.html.includes("<b>x</b>"), "user text is escaped");
  const d = digestEmail({ site: "https://os.amzcentric.com", name: "Ali", date: "2026-12-04", unread: 2, overdue: [{ ...task, overdue: true }], dueToday: [] });
  assert.equal(d.subject, "1 task needs you today (1 overdue)");
  assert.match(d.text, /overdue since Sat, Dec 5/);
  assert.match(taskEmail({ site: "x", kind: "assigned", actorName: "Sara", task }).text, /Due Sat, Dec 5/);
});

test("assigning by name: email, first name or full name; ambiguous names return every match", () => {
  const team = [...people, { email: "ali.raza@amzcentric.com", name: "", roles: ["ppc_manager"] }];
  assert.deepEqual(matchPeople("Zain", team).map((p) => p.email), ["demo@amzcentric.com"]);
  assert.deepEqual(matchPeople("ali.raza", team).map((p) => p.email), ["ali.raza@amzcentric.com"], "exact local part beats first name");
  assert.deepEqual(matchPeople("Ali Raza", team).map((p) => p.email), ["ali.raza@amzcentric.com"]);
  assert.deepEqual(matchPeople("@ali", team).map((p) => p.email), ["ali@amzcentric.com"], "exact 'ali' wins over ali.raza");
  assert.deepEqual(matchPeople("sara", team).map((p) => p.email), ["sara@amzcentric.com"]);
  assert.deepEqual(matchPeople("the client", team), []);
});
