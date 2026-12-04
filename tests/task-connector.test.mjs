// The Claude connector's task tools (assign by name, who can I assign, comments), on demo data. Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";

process.env.DEMO_MODE = "true";
const { registerMeetingTools } = await import("../src/lib/mcp/meeting-tools.ts");
const { demoUser } = await import("../src/lib/demo-users.ts");
const { meetingStore } = await import("../src/lib/meetings/store.ts");
const { collabStore } = await import("../src/lib/tasks/collab.ts");

/** The tools as a given demo user sees them: name → handler. */
function toolsAs(userId) {
  const access = demoUser(userId);
  const tools = new Map();
  const server = { registerTool: (name, _def, handler) => tools.set(name, handler) };
  registerMeetingTools(server, {
    user: { email: access.email },
    access,
    brandOf: async (s) => ({ slug: s, name: s }),
    today: async () => "2026-12-04",
    run: (fn) => fn,
    fail: (m) => {
      throw new Error(m);
    },
  });
  return (name, args) => tools.get(name)(args);
}

const sara = toolsAs("demo-bm"); // brand manager on harbor-pine; Ali, Nina and Omar report to her
const ali = toolsAs("demo-ppc"); // PPC manager on harbor-pine
const nina = toolsAs("demo-cat");
const [task] = await meetingStore().createTasks([
  { brandSlug: "harbor-pine", title: "Pause the gift set SD campaign", ownerEmail: "ali@amzcentric.com", createdBy: "sara@amzcentric.com", source: "manual" },
]);

test("list_assignees: brand managers see their team on the brand, PPC managers only themselves", async () => {
  const s = await sara("list_assignees", { brand: "harbor-pine" });
  const emails = s.assignees.map((p) => p.email);
  assert.ok(emails.includes("sara@amzcentric.com") && emails.includes("ali@amzcentric.com"));
  assert.ok(!emails.includes("demo@amzcentric.com"), "not the admin (not a report)");
  assert.equal(s.assignees.find((p) => p.email === "ali@amzcentric.com").roles[0], "ppc_manager");
  const a = await ali("list_assignees", { brand: "harbor-pine" });
  assert.deepEqual(a.assignees.map((p) => p.email), ["ali@amzcentric.com"]);
});

test("create_task: a PPC manager can't assign to their manager by name or email", async () => {
  await assert.rejects(ali("create_task", { brand: "harbor-pine", title: "Review bids", owner: "Sara" }), /can't assign tasks to sara@amzcentric.com/);
  await assert.rejects(ali("create_task", { brand: "harbor-pine", title: "Review bids", owner: "sara@amzcentric.com" }), /can't assign/);
});

test("comment_on_task: posts, @mentions notify, followers hear about it; hidden tasks look missing", async () => {
  const r = await sara("comment_on_task", { task_id: task.id, text: "@ali please pause it before the weekend" });
  assert.equal(r.posted, true);
  assert.deepEqual(r.mentioned, ["ali@amzcentric.com"]);
  const notes = await collabStore().listNotifications("ali@amzcentric.com");
  assert.ok(notes.some((n) => n.taskId === task.id && n.kind === "mention"));

  await ali("comment_on_task", { task_id: task.id, text: "Done, paused." });
  const back = await collabStore().listNotifications("sara@amzcentric.com");
  assert.ok(back.some((n) => n.taskId === task.id && n.kind === "comment"), "creator hears the reply");

  const thread = await ali("get_task", { task_id: task.id });
  assert.deepEqual(thread.comments.map((c) => c.text), ["@ali please pause it before the weekend", "Done, paused."]);
  await assert.rejects(nina("get_task", { task_id: task.id }), /No task with id/);
  await assert.rejects(nina("comment_on_task", { task_id: task.id, text: "hi" }), /No task with id/);
});
