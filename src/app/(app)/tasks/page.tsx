import { Card, CardHeader, Kpi, PageHeader, Tabs } from "@/components/ui";
import { EmailPrefsForm, NewTaskButton } from "@/components/task-collab";
import { TaskList, taskCounts } from "@/components/task-list";
import { requireAccess } from "@/lib/access";
import { data } from "@/lib/data";
import { todayInTz } from "@/lib/dates";
import { meetingStore } from "@/lib/meetings/store";
import { emailConfigured } from "@/lib/notify/email";
import { can, canSeeBrand, taskScope, visibleTasks } from "@/lib/rbac";
import { DEFAULT_PREFS, collabStore } from "@/lib/tasks/collab";
import { assignableOptions } from "@/lib/tasks/team";
import { param, type SearchParams } from "@/lib/page";

const VIEWS = [
  { key: "mine", label: "Mine" },
  { key: "delegated", label: "Assigned by me" },
  { key: "overdue", label: "Overdue" },
  { key: "open", label: "All open" },
  { key: "unassigned", label: "Unassigned" },
] as const;

export default async function MyTasksPage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const a = await requireAccess();
  const collab = collabStore();
  const [brands, rows, prefs] = await Promise.all([data().listBrands(), meetingStore({ asUser: true }).listTasks({ status: ["open", "in_progress"] }), collab.getPrefs(a.email).catch(() => DEFAULT_PREFS)]); // defaults before migration 0013
  // Only brands this person sees, and only tasks their role lets them see.
  const open = visibleTasks(a, rows).filter((t) => canSeeBrand(a, t.brandSlug));
  const taskBrands = brands.filter((b) => can(a, "tasks.view", b.slug));
  const peopleBy = await collab.peopleByBrand(taskBrands.map((b) => b.slug));
  const options = taskBrands.map((b) => ({ slug: b.slug, name: b.name, team: assignableOptions(a, peopleBy.get(b.slug) ?? []) }));
  const team = Object.fromEntries(options.map((b) => [b.slug, b.team.map((p) => p.email)]));
  const today = todayInTz("America/Los_Angeles");
  const me = a.email;
  const teamWord = taskScope(a) === "all" ? "Team" : "My";
  const view = VIEWS.some((v) => v.key === param(sp, "view")) ? param(sp, "view")! : "mine";
  const pick = {
    mine: open.filter((t) => t.ownerEmail === me),
    delegated: open.filter((t) => t.createdBy?.toLowerCase() === me && t.ownerEmail !== me),
    overdue: open.filter((t) => t.dueDate && t.dueDate < today),
    open,
    unassigned: open.filter((t) => !t.ownerEmail && !t.ownerName),
  } as const;
  const shown = pick[view as keyof typeof pick];
  const comments = Object.fromEntries(await collab.commentCounts(shown.map((t) => t.id)));
  const mine = taskCounts(pick.mine, today);
  const brandNames = Object.fromEntries(brands.map((b) => [b.slug, b.name]));
  const canDelegate = options.some((b) => b.team.some((p) => p.email !== me));

  return (
    <>
      <PageHeader
        eyebrow="Tasks"
        title="My tasks"
        subtitle={canDelegate ? "Every brand, in one list. Assign work to your team; they get an email." : "Every brand, in one list"}
      />
      <div className="mb-6">
        <NewTaskButton brands={options} me={me} />
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi size="sm" label="Assigned to me" value={String(mine.open)} />
        <Kpi size="sm" label="My overdue" value={String(mine.overdue)} />
        <Kpi size="sm" label={`${teamWord} open`} value={String(open.length)} />
        <Kpi size="sm" label={`${teamWord} overdue`} value={String(pick.overdue.length)} />
      </div>
      <Card className="mt-6">
        <Tabs items={VIEWS.map((v) => ({ href: `/tasks?view=${v.key}`, label: v.label, active: view === v.key, count: pick[v.key].length }))} />
        <TaskList
          tasks={shown}
          team={team}
          me={a.email}
          canDeleteAll={taskScope(a) === "all"}
          today={today}
          brandNames={brandNames}
          comments={comments}
          empty={view === "mine" ? "Nothing assigned to you. Nice." : view === "delegated" ? "Nothing you've assigned to others is open." : "Nothing here."}
        />
      </Card>
      <Card className="mt-6">
        <CardHeader title="Email settings" sub="What lands in your inbox. Everything also shows under the bell." />
        <EmailPrefsForm instantEmail={prefs.instantEmail} dailyDigest={prefs.dailyDigest} configured={emailConfigured()} />
      </Card>
    </>
  );
}
