// Team boards: who's on which board, meeting times, reminders, the calendar invite, transcript
// tasks, and the chat itself on demo data. Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";

process.env.DEMO_MODE = "true";
const r = await import("../src/lib/team/rules.ts");
const { loadBoard, postMessage, sendMeetingReminders } = await import("../src/lib/team/service.ts");
const { teamStore } = await import("../src/lib/team/store.ts");
const { collabStore } = await import("../src/lib/tasks/collab.ts");
const { demoUser } = await import("../src/lib/demo-users.ts");

const users = [
  { userId: "zain", email: "zain@x.com", roles: ["admin"], reportsTo: null },
  { userId: "sara", email: "sara@x.com", roles: ["brand_manager"], reportsTo: "zain" },
  { userId: "ali", email: "ali@x.com", roles: ["ppc_manager"], reportsTo: "sara" },
  { userId: "nina", email: "nina@x.com", roles: ["catalog_manager"], reportsTo: "sara" },
  { userId: "omar", email: "omar@x.com", roles: ["brand_manager"], reportsTo: "zain" },
  { userId: "solo", email: "solo@x.com", roles: ["ppc_manager"], reportsTo: null },
];

test("boards: brand managers own one, reports join their manager's, admins see all", () => {
  assert.deepEqual(r.managers(users).map((u) => u.userId).sort(), ["omar", "sara", "zain"]);
  assert.deepEqual(r.membersOf("sara", users).map((u) => u.userId), ["sara", "ali", "nina"]);
  assert.deepEqual(r.boardsFor(users[2], users), ["sara"], "Ali: Sara's board only");
  assert.deepEqual(r.boardsFor(users[1], users).sort(), ["sara", "zain"], "Sara: her own and Zain's (she reports to him)");
  assert.equal(r.boardsFor(users[0], users).length, 3, "admin: every board");
  assert.deepEqual(r.boardsFor(users[5], users), [], "nobody to report to: no board");
  assert.equal(r.canOpenBoard(users[2], "omar", users), false, "Ali can't open Omar's board");
  assert.equal(r.canManageBoard(users[1], "sara"), true);
  assert.equal(r.canManageBoard(users[2], "sara"), false, "members chat but don't change the meeting");
  assert.equal(r.canManageBoard(users[0], "sara"), true);
});

test("office time → UTC, including a DST timezone", () => {
  assert.equal(r.zonedToUtc("2026-12-12", "11:00", "Asia/Karachi").toISOString(), "2026-12-12T06:00:00.000Z");
  assert.equal(r.zonedToUtc("2026-07-11", "11:00", "America/New_York").toISOString(), "2026-07-11T15:00:00.000Z");
  assert.equal(r.zonedToUtc("2026-12-12", "11:00", "America/New_York").toISOString(), "2026-12-12T16:00:00.000Z");
  assert.equal(r.time12("00:05"), "12:05 AM");
  assert.equal(r.time12("14:30"), "2:30 PM");
});

const sat = {
  teamId: "sara",
  title: "Team meeting",
  link: "https://meet.google.com/abc-defg-hij",
  frequency: "weekly",
  weekday: 6,
  timeLocal: "11:00",
  timezone: "Asia/Karachi",
  durationMin: 60,
  remindMin: 30,
  enabled: true,
  lastRemindedOn: null,
  updatedBy: "sara@x.com",
  updatedAt: "2026-12-01T10:00:00Z",
};
const MON_FRI = [1, 2, 3, 4, 5];

test("next meeting: weekly on Saturday, and daily on work days", () => {
  // Monday Dec 7 2026, 10:00 Karachi.
  const mon = new Date("2026-12-07T05:00:00Z");
  assert.equal(r.nextMeeting(sat, mon, MON_FRI).date, "2026-12-12");
  // Saturday during the meeting: still today's until it ends.
  assert.equal(r.nextMeeting(sat, new Date("2026-12-12T06:30:00Z"), MON_FRI).date, "2026-12-12");
  assert.equal(r.nextMeeting(sat, new Date("2026-12-12T07:01:00Z"), MON_FRI).date, "2026-12-19");
  const daily = { ...sat, frequency: "daily", weekday: null, timeLocal: "09:30" };
  assert.equal(r.nextMeeting(daily, new Date("2026-12-11T06:00:00Z"), MON_FRI).date, "2026-12-14", "Friday after the meeting → Monday");
  assert.equal(r.nextMeeting(daily, new Date("2026-12-11T05:00:00Z"), MON_FRI).date, "2026-12-11", "Friday 10:00, during the 9:30 meeting: still today");
  assert.equal(r.nextMeeting({ ...sat, enabled: false }, mon, MON_FRI), null);
  assert.equal(r.scheduleLabel(sat, MON_FRI), "Every Saturday at 11:00 AM");
  assert.equal(r.scheduleLabel(daily, [1, 2, 3, 4, 5, 6]), "Every work day (Mon–Sat) at 9:30 AM");
});

test("reminders: inside the window, once per meeting day", () => {
  const at = (iso) => r.reminderDue(sat, new Date(iso), MON_FRI);
  assert.equal(at("2026-12-12T05:20:00Z"), null, "40 min before: too early");
  assert.equal(at("2026-12-12T05:31:00Z").date, "2026-12-12", "29 min before");
  assert.equal(at("2026-12-12T06:05:00Z").date, "2026-12-12", "a few minutes late still sends");
  assert.equal(at("2026-12-12T06:20:00Z"), null, "20 min into the meeting: skip");
  assert.equal(r.reminderDue({ ...sat, lastRemindedOn: "2026-12-12" }, new Date("2026-12-12T05:45:00Z"), MON_FRI), null, "already sent today");
});

test("calendar invite: repeating event in office time, lines folded", () => {
  const ics = r.meetingIcs({ s: sat, teamName: "Sara's team", firstDate: "2026-12-12", boardUrl: "https://os.example.com/team/sara", workDays: MON_FRI, now: new Date("2026-12-07T05:00:00Z") });
  assert.match(ics, /DTSTART;TZID=Asia\/Karachi:20261212T110000\r\n/);
  assert.match(ics, /RRULE:FREQ=WEEKLY;BYDAY=SA\r\n/);
  assert.match(ics, /DURATION:PT60M/);
  assert.match(ics, /TRIGGER:-PT30M/);
  assert.match(ics, /SUMMARY:Team meeting · Sara's team/);
  for (const line of ics.split("\r\n")) assert.ok(Buffer.byteLength(line) <= 75, `line too long: ${line}`);
  const daily = r.meetingIcs({ s: { ...sat, frequency: "daily", weekday: null }, teamName: "T", firstDate: "2026-12-07", boardUrl: "x", workDays: MON_FRI, now: new Date() });
  assert.match(daily, /BYDAY=MO,TU,WE,TH,FR/);
});

test("meeting links: https only", () => {
  assert.equal(r.cleanLink("https://zoom.us/j/123?pwd=abc"), "https://zoom.us/j/123?pwd=abc");
  assert.equal(r.cleanLink("http://meet.google.com/x"), null);
  assert.equal(r.cleanLink("javascript:alert(1)"), null);
  assert.equal(r.cleanLink("https://user:pw@evil.com"), null);
  assert.equal(r.cleanLink("meet.google.com/abc"), null);
});

test("transcript tasks: filed under the team's brands, owners only from the team", () => {
  const brands = [
    { slug: "harbor-pine", name: "Harbor & Pine" },
    { slug: "lumen-labs", name: "Lumen Labs" },
  ];
  const canOwn = (email, brand) => email === "ali@x.com" && brand === "harbor-pine";
  const { tasks, unfiled } = r.resolveTeamTasks(
    [
      { brand: "harbor-pine", title: "Cut broad bids 15%", detail: null, owner_email: "ALI@x.com", due_date: "2026-12-11", priority: "high" },
      { brand: "Lumen Labs", title: "Check A+ chart", detail: null, owner_email: "ali@x.com", due_date: "Friday", priority: "medium" },
      { brand: "kodiak-trail", title: "Not our brand", detail: null, owner_email: null, due_date: null, priority: "low" },
      { brand: null, title: "Update the team SOP", detail: null, owner_email: null, due_date: null, priority: "low" },
      { brand: "harbor-pine", title: "  ", detail: null, owner_email: null, due_date: null, priority: "low" },
    ],
    brands,
    canOwn,
  );
  assert.equal(tasks.length, 2);
  assert.deepEqual([tasks[0].brandSlug, tasks[0].ownerEmail, tasks[0].dueDate], ["harbor-pine", "ali@x.com", "2026-12-11"]);
  assert.deepEqual([tasks[1].brandSlug, tasks[1].ownerEmail, tasks[1].ownerName, tasks[1].dueDate], ["lumen-labs", null, "ali@x.com", null], "Ali isn't on Lumen Labs: unassigned");
  assert.deepEqual(unfiled, ["Not our brand", "Update the team SOP"]);
});

test("chat (demo): members post, @mentions ring the bell, outsiders can't open the board", async () => {
  const sara = demoUser("demo-bm");
  const board = await loadBoard(sara, "demo-bm");
  assert.ok(board?.canManage);
  assert.deepEqual(board.members.map((m) => m.email), ["sara@amzcentric.com", "ali@amzcentric.com", "nina@amzcentric.com", "omar@amzcentric.com"]);
  assert.equal((await loadBoard(demoUser("demo-ppc"), "demo-bm"))?.canManage, false, "Ali can open it, not manage it");
  assert.equal(await loadBoard(demoUser("demo-new"), "demo-bm"), null);
  assert.equal(await loadBoard(demoUser("demo-ppc"), "demo-cat"), null, "not a board");

  const m = await postMessage(board, sara.email, "Saturday agenda: gift set ACOS. @ali @sara @demo");
  assert.deepEqual(m.mentions, ["ali@amzcentric.com"], "not herself, not a non-member");
  const notes = await collabStore().listNotifications("ali@amzcentric.com");
  assert.equal(notes[0].kind, "team_mention");
  assert.equal(notes[0].link, "/team/demo-bm");
});

test("reminder cron (demo): posts the link in the chat once per meeting", async () => {
  // Saturday Dec 12 2026, 10:40 Karachi: 20 minutes before Sara's 11:00 demo meeting.
  const now = new Date("2026-12-12T05:40:00Z");
  const first = await sendMeetingReminders(now);
  assert.equal(first.reminded, 1);
  const again = await sendMeetingReminders(new Date("2026-12-12T05:55:00Z"));
  assert.equal(again.reminded, 0, "the next cron run doesn't repeat it");
  const msgs = await teamStore().messages("demo-bm");
  const last = msgs.at(-1);
  assert.equal(last.kind, "meeting");
  assert.equal(last.meta.link, "https://meet.google.com/abc-defg-hij");
  const bell = await collabStore().listNotifications("nina@amzcentric.com");
  assert.equal(bell[0].kind, "team_meeting");
});
