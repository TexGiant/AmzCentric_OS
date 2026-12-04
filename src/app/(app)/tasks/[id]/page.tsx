import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Check, Circle, Pencil, Play, RotateCcw } from "lucide-react";
import { TaskEditForm } from "@/components/meeting-forms";
import { CommentBox } from "@/components/task-collab";
import { StatusButton } from "@/components/task-list";
import { Alert, Avatar, Card, Pill, cn } from "@/components/ui";
import { requireAccess } from "@/lib/access";
import { data } from "@/lib/data";
import { shortDate, todayInTz } from "@/lib/dates";
import { hrStore } from "@/lib/hr/store";
import { meetingStore, type Task } from "@/lib/meetings/store";
import { can, canSeeBrand, canSeeTask } from "@/lib/rbac";
import { collabStore, type TaskComment, type TaskEvent } from "@/lib/tasks/collab";
import { displayName, mentionable, type Person } from "@/lib/tasks/notify-rules";
import { brandTeam, toOption } from "@/lib/tasks/team";
import { toRef } from "@/lib/tasks/notify";

const STATUS_LABEL: Record<Task["status"], string> = { open: "Not started", in_progress: "In progress", done: "Done" };
const smallBtn =
  "inline-flex h-8 items-center gap-1.5 rounded-pill border border-line px-3 text-xs font-bold text-ink-2 transition-colors hover:border-brand hover:text-brand-ink disabled:opacity-60";

function eventText(e: TaskEvent, name: (email: string | null | undefined) => string): string {
  const d = e.detail;
  switch (e.kind) {
    case "created":
      return d.owner ? `created this task for ${name(d.owner)}` : "created this task";
    case "assigned":
      return d.to ? `assigned it to ${name(d.to)}` : "unassigned it";
    case "status":
      return d.to === "done" ? "marked it done" : d.to === "in_progress" ? "started it" : d.from === "done" ? "reopened it" : "moved it back to Not started";
    case "due":
      return d.to ? `set the due date to ${shortDate(d.to)}` : "removed the due date";
    case "priority":
      return `set priority to ${d.to === "high" ? "High" : d.to === "low" ? "Low" : "Medium"}`;
    case "edited":
      return "edited the task";
  }
}

/** Comment text with @mentions highlighted (user text is rendered as text, never HTML). */
function CommentBody({ body, people }: { body: string; people: Person[] }) {
  const handles = new Set(people.flatMap((p) => [p.email.toLowerCase(), p.email.toLowerCase().split("@")[0]]));
  const parts = body.split(/(@[a-z0-9._%+-]+(?:@[a-z0-9.-]+\.[a-z]{2,})?)/gi);
  return (
    <p className="text-sm leading-relaxed whitespace-pre-wrap text-ink [overflow-wrap:anywhere]">
      {parts.map((part, i) =>
        part.startsWith("@") && handles.has(part.slice(1).toLowerCase().replace(/[.,]+$/, "")) ? (
          <span key={i} className="rounded bg-brand-soft px-1 font-semibold text-brand-ink">
            {part}
          </span>
        ) : (
          part
        ),
      )}
    </p>
  );
}

export default async function TaskPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const a = await requireAccess();
  if (!/^[0-9a-z-]{1,64}$/i.test(id)) notFound();
  const t = await meetingStore({ asUser: true }).getTask(id);
  // Tasks they can't see look exactly like tasks that don't exist.
  if (!t || !canSeeBrand(a, t.brandSlug) || !can(a, "tasks.view", t.brandSlug) || !canSeeTask(a, t)) notFound();

  const collab = collabStore();
  // Before migration 0013 the conversation tables don't exist: show the task, explain the rest.
  const thread = await Promise.all([collab.listComments(t.id), collab.listEvents(t.id)]).catch((e: unknown) => {
    console.error("task thread unavailable", t.id, e);
    return null;
  });
  const [comments, events] = thread ?? [[], []];
  const [brands, team, policy] = await Promise.all([data().listBrands(), brandTeam(a, t.brandSlug), hrStore().getPolicy()]);
  const people = team.people;
  const brand = brands.find((b) => b.slug === t.brandSlug);
  const name = (email: string | null | undefined) => (email ? (email.includes("@") || email === "claude" ? displayName(email, people) : email) : "someone");
  const when = new Intl.DateTimeFormat("en-US", { timeZone: policy.timezone, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  const today = todayInTz("America/Los_Angeles");
  const done = t.status === "done";
  const overdue = !done && t.dueDate && t.dueDate < today;
  const mentionOptions = mentionable(people, toRef(t))
    .filter((p) => p.email.toLowerCase() !== a.email)
    .map((p) => toOption(p, people));

  type Entry = { at: string; kind: "comment"; c: TaskComment } | { at: string; kind: "event"; e: TaskEvent };
  const timeline: Entry[] = [
    ...comments.map((c) => ({ at: c.createdAt, kind: "comment" as const, c })),
    ...events.map((e) => ({ at: e.createdAt, kind: "event" as const, e })),
  ].sort((x, y) => x.at.localeCompare(y.at));

  return (
    <>
      <Link href="/tasks" className="mb-4 inline-flex items-center gap-1.5 text-sm font-semibold text-muted hover:text-ink">
        <ArrowLeft className="size-4" /> My tasks
      </Link>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0 space-y-6">
          <Card className="p-5 sm:p-6">
            <div className="flex items-start gap-3">
              <StatusButton
                task={t}
                to={done ? "open" : "done"}
                title={done ? "Reopen" : "Mark done"}
                className={cn(
                  "mt-1 grid size-6 shrink-0 place-items-center rounded-full border-2 transition-colors",
                  done ? "border-good bg-good text-white" : "border-line-strong text-transparent hover:border-good hover:text-good",
                )}
              >
                <Check className="size-3.5" strokeWidth={3} />
              </StatusButton>
              <div className="min-w-0 flex-1">
                <h1 className={cn("text-xl leading-snug font-bold [overflow-wrap:anywhere] sm:text-2xl", done ? "text-muted line-through" : "text-ink")}>{t.title}</h1>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <Pill tone={done ? "good" : t.status === "in_progress" ? "info" : "neutral"} dot>
                    {STATUS_LABEL[t.status]}
                  </Pill>
                  {t.priority === "high" && !done && <Pill tone="bad">High priority</Pill>}
                  {overdue && <Pill tone="bad">Overdue</Pill>}
                </div>
              </div>
            </div>
            {t.detail && <p className="mt-4 text-sm leading-relaxed whitespace-pre-wrap text-ink-2 [overflow-wrap:anywhere]">{t.detail}</p>}
            {done && t.completedNote && <p className="mt-3 text-sm text-good-ink">{t.completedNote}</p>}
            <div className="mt-5 flex flex-wrap gap-2">
              {t.status === "open" && (
                <StatusButton task={t} to="in_progress" title="Start" className={smallBtn}>
                  <Play className="size-3.5" /> Start
                </StatusButton>
              )}
              {t.status === "in_progress" && (
                <StatusButton task={t} to="open" title="Not started" className={smallBtn}>
                  <Circle className="size-3.5" /> Not started
                </StatusButton>
              )}
              {!done && (
                <StatusButton task={t} to="done" title="Mark done" className={smallBtn}>
                  <Check className="size-3.5" /> Mark done
                </StatusButton>
              )}
              {done && (
                <StatusButton task={t} to="open" title="Reopen" className={smallBtn}>
                  <RotateCcw className="size-3.5" /> Reopen
                </StatusButton>
              )}
            </div>
          </Card>

          <Card className="p-5 sm:p-6">
            <h2 className="text-base font-bold text-ink">
              Conversation <span className="font-semibold text-muted">· {comments.length}</span>
            </h2>
            <p className="mt-1 text-xs text-muted">Updates, questions and decisions about this task. The owner, the creator and everyone who comments is notified; @mention anyone else.</p>
            <ol className="mt-5 space-y-4">
              {timeline.map((x) =>
                x.kind === "event" ? (
                  <li key={`e-${x.e.id}`} className="flex items-center gap-3 pl-1.5 text-xs text-muted">
                    <span className="size-1.5 shrink-0 rounded-full bg-line-strong" />
                    <span className="min-w-0">
                      <span className="font-semibold text-ink-2">{name(x.e.actor)}</span> {eventText(x.e, name)}
                      <span className="text-faint"> · {when.format(new Date(x.at))}</span>
                    </span>
                  </li>
                ) : (
                  <li key={`c-${x.c.id}`} className="flex gap-3">
                    <Avatar email={x.c.author} tone={x.c.author === a.email ? "gold" : "navy"} />
                    <div className="min-w-0 flex-1 rounded-2xl rounded-tl-sm border border-line bg-canvas px-4 py-3">
                      <div className="mb-1 flex flex-wrap items-baseline gap-x-2 text-xs">
                        <span className="font-bold text-ink">{name(x.c.author)}</span>
                        <span className="text-faint">{when.format(new Date(x.at))}</span>
                      </div>
                      <CommentBody body={x.c.body} people={people} />
                    </div>
                  </li>
                ),
              )}
              {!timeline.length && <li className="text-sm text-muted">No activity yet.</li>}
            </ol>
            <div className="mt-6">
              {thread ? (
                <CommentBox taskId={t.id} people={mentionOptions} />
              ) : (
                <Alert tone="warn" title="Comments aren't switched on yet">
                  The database needs one update (migration 0013). {can(a, "settings") ? "Run it in the Supabase SQL editor." : "Ask an admin to run it."}
                </Alert>
              )}
            </div>
          </Card>
        </div>

        <div className="space-y-6">
          <Card className="p-5">
            <dl className="space-y-3 text-sm">
              {(
                [
                  ["Brand", <Link key="b" href={`/dashboard/${t.brandSlug}/tasks`} className="font-semibold text-brand-ink hover:underline">{brand?.name ?? t.brandSlug}</Link>],
                  ["Assigned to", t.ownerEmail ? name(t.ownerEmail) : (t.ownerName ?? <span className="text-faint">Unassigned</span>)],
                  ["Due", t.dueDate ? <span className={cn(overdue && "font-bold text-bad")}>{shortDate(t.dueDate)}</span> : <span className="text-faint">No date</span>],
                  ["Priority", t.priority === "high" ? "High" : t.priority === "low" ? "Low" : "Medium"],
                  ["Created by", t.createdBy ? name(t.createdBy) : "—"],
                  ["Created", when.format(new Date(t.createdAt))],
                  ["Source", t.source === "ai" ? "Meeting (AI)" : t.source === "claude" ? "Claude" : "Added by hand"],
                ] as const
              ).map(([k, v]) => (
                <div key={k} className="flex items-baseline justify-between gap-3">
                  <dt className="shrink-0 text-xs font-semibold text-muted">{k}</dt>
                  <dd className="min-w-0 text-right text-ink [overflow-wrap:anywhere]">{v}</dd>
                </div>
              ))}
              {t.meetingId && (
                <div className="pt-1 text-right">
                  <Link href={`/dashboard/${t.brandSlug}/meetings/${t.meetingId}`} className="text-xs font-semibold text-brand-ink hover:underline">
                    View the meeting
                  </Link>
                </div>
              )}
            </dl>
          </Card>
          <Card className="p-5">
            <details className="group">
              <summary className="flex cursor-pointer list-none items-center gap-2 text-sm font-bold text-ink">
                <Pencil className="size-4" /> Edit or reassign
              </summary>
              <TaskEditForm task={t} team={team.assignable.map((p) => p.email)} />
              {team.assignable.length <= 1 && (
                <p className="mt-3 text-xs text-muted">You can assign tasks to yourself. Admins can assign anyone; brand managers can assign the people who report to them (Settings → Team → Reports to).</p>
              )}
            </details>
          </Card>
        </div>
      </div>
    </>
  );
}
