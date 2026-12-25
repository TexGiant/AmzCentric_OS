import Link from "next/link";
import { notFound } from "next/navigation";
import { CalendarClock, ChevronDown, Mic, NotebookPen, Users, Video } from "lucide-react";
import { MeetingForm, TeamChat, TranscriptForm, type ChatPerson, type MeetingDefaults } from "@/components/team-board";
import { Alert, Avatar, Card, Pill, buttonClass, cn } from "@/components/ui";
import { requireAccess } from "@/lib/access";
import { hrStore } from "@/lib/hr/store";
import { localParts } from "@/lib/hr/policy";
import { analysisEnabled } from "@/lib/meetings/analyze";
import { toOption } from "@/lib/tasks/team";
import { nextMeeting, occurrenceLabel, scheduleLabel } from "@/lib/team/rules";
import { loadBoard, myBoards } from "@/lib/team/service";
import { teamStore, type Transcript } from "@/lib/team/store";

// Saving a transcript runs Claude after the response (and saving the meeting sends invites): give it time.
export const maxDuration = 300;

const STATUS: Record<Transcript["status"], { label: string; tone: "neutral" | "good" | "bad" | "warn" | "info" }> = {
  pending: { label: "Waiting", tone: "neutral" },
  processing: { label: "Reading…", tone: "info" },
  done: { label: "Tasks created", tone: "good" },
  failed: { label: "Failed", tone: "bad" },
  skipped: { label: "Saved", tone: "warn" },
};

export default async function TeamBoardPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const a = await requireAccess();
  if (!/^[0-9a-z-]{1,64}$/i.test(id)) notFound();
  const board = await loadBoard(a, id);
  if (!board) notFound();

  const store = teamStore();
  // Before migration 0014 the board's tables don't exist: show the board, explain the rest.
  const loaded = await Promise.all([store.getSchedule(id), store.messages(id, { limit: 100 }), store.listTranscripts(id, 5)]).catch((e: unknown) => {
    console.error("team board unavailable", id, e);
    return null;
  });
  const [schedule, messages, transcripts] = loaded ?? [null, [], []];
  const [policy, boards] = await Promise.all([hrStore().getPolicy(), myBoards(a)]);
  const now = new Date();
  const next = schedule ? nextMeeting(schedule, now, policy.workDays) : null;
  const today = localParts(now, policy.timezone).date;
  const lead = board.members.find((m) => m.userId === id);

  // Names for everyone who can post here: members, plus admins (who can open every board).
  const chatPeople: ChatPerson[] = board.people
    .filter((p) => board.members.some((m) => m.email === p.email.toLowerCase()) || p.roles.includes("admin"))
    .map((p) => toOption(p, board.people));
  const memberOptions = board.members.map((m) => toOption(board.people.find((p) => p.email.toLowerCase() === m.email) ?? { email: m.email, name: "", roles: m.roles }, board.people));
  const defaults: MeetingDefaults = {
    title: schedule?.title ?? "Team meeting",
    link: schedule?.link ?? "",
    frequency: schedule?.frequency ?? "weekly",
    weekday: schedule?.weekday ?? 6,
    time: schedule?.timeLocal ?? "11:00",
    duration: schedule?.durationMin ?? 60,
    remind: schedule?.remindMin ?? 30,
  };

  return (
    <>
      <header className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] font-bold tracking-[0.14em] text-faint uppercase">Team board</p>
          <h1 className="mt-1 font-display text-[26px] leading-tight font-semibold text-ink sm:text-[30px]">{board.name}</h1>
        </div>
        {boards.length > 1 && (
          <Link href="/team" className="text-sm font-semibold text-brand-ink hover:underline">
            All boards ({boards.length})
          </Link>
        )}
      </header>

      {!loaded && (
        <div className="mb-5">
          <Alert tone="warn" title="The team board isn't switched on yet">
            The database needs one update (migration 0014). {a.roles.includes("admin") ? "Run it in the Supabase SQL editor." : "Ask an admin to run it."}
          </Alert>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        <Card className="min-w-0 self-start overflow-hidden p-0 lg:sticky lg:top-[calc(1.5rem+var(--topbar,0px))]">
          {next && schedule && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line bg-canvas px-4 py-3 sm:px-6">
              <Video className="size-4 shrink-0 text-brand-ink" />
              <span className="min-w-0 flex-1 text-sm">
                <span className="font-bold text-ink">Next meeting: {occurrenceLabel(next.date, schedule.timeLocal)}</span>
                <span className="text-muted"> · {scheduleLabel(schedule, policy.workDays)}</span>
              </span>
              <a href={schedule.link} target="_blank" rel="noopener noreferrer" className={cn(buttonClass.primary, buttonClass.small)}>
                Join
              </a>
            </div>
          )}
          <TeamChat teamId={id} me={a.email} people={chatPeople} initial={messages} tz={policy.timezone} />
        </Card>

        <div className="space-y-6">
          <Card className="p-5">
            <h2 className="flex items-center gap-2 text-base font-bold text-ink">
              <CalendarClock className="size-4 text-brand-ink" /> Team meeting
            </h2>
            {schedule ? (
              <div className="mt-3 text-sm">
                <p className="font-semibold text-ink">{scheduleLabel(schedule, policy.workDays)}</p>
                <p className="mt-0.5 text-xs text-muted">
                  {schedule.durationMin} min · {policy.timezone} · the link is posted here and emailed {schedule.remindMin < 60 ? `${schedule.remindMin} min` : `${schedule.remindMin / 60} hour${schedule.remindMin > 60 ? "s" : ""}`} before
                </p>
                <a href={schedule.link} target="_blank" rel="noopener noreferrer" className="mt-2 block truncate text-xs font-semibold text-brand-ink hover:underline">
                  {schedule.link}
                </a>
              </div>
            ) : (
              <p className="mt-2 text-sm text-muted">
                No meeting set yet.{" "}
                {board.canManage ? "Paste your Google Meet or Zoom link below; everyone gets a calendar invite." : `Ask ${lead ? memberOptions[0]?.name : "your manager"} to set one up.`}
              </p>
            )}
            {board.canManage && loaded && (
              <details className="group mt-4" open={!schedule}>
                <summary className="flex cursor-pointer list-none items-center gap-1.5 text-sm font-bold text-ink">
                  <ChevronDown className="size-4 transition-transform group-open:rotate-180" /> {schedule ? "Change the meeting" : "Set up the meeting"}
                </summary>
                <div className="mt-3">
                  <MeetingForm teamId={id} d={defaults} exists={!!schedule} tz={policy.timezone} />
                </div>
              </details>
            )}
          </Card>

          {board.canManage && loaded && (
            <Card className="p-5">
              <h2 className="flex items-center gap-2 text-base font-bold text-ink">
                <NotebookPen className="size-4 text-brand-ink" /> Meeting notes → tasks
              </h2>
              <p className="mt-1 mb-4 text-xs text-muted">Paste the transcript after the meeting. Claude writes a summary, creates the tasks under the right brand and assigns them; owners get notified.</p>
              <TranscriptForm teamId={id} today={today} aiEnabled={analysisEnabled()} />
              {transcripts.length > 0 && (
                <ul className="mt-4 divide-y divide-line border-t border-line">
                  {transcripts.map((t) => (
                    <li key={t.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                      <span className="min-w-0">
                        <span className="block truncate font-semibold text-ink">{t.title}</span>
                        <span className="text-xs text-muted">
                          {occurrenceLabel(t.meetingDate, "00:00").split(" · ")[0]}
                          {t.status === "done" ? ` · ${t.taskIds.length} task${t.taskIds.length === 1 ? "" : "s"}` : ""}
                          {t.error && t.status === "failed" ? ` · ${t.error.slice(0, 80)}` : ""}
                        </span>
                      </span>
                      <Pill tone={STATUS[t.status].tone}>{STATUS[t.status].label}</Pill>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          )}

          <Card className="p-5">
            <details className="group" open={board.canManage && !transcripts.length}>
              <summary className="flex cursor-pointer list-none items-center gap-2 text-base font-bold text-ink">
                <Mic className="size-4 text-brand-ink" /> <span className="flex-1">Recording meetings with MeetGeek</span>
                <ChevronDown className="size-4 text-muted transition-transform group-open:rotate-180" />
              </summary>
              <ol className="mt-4 space-y-3.5 text-sm text-ink-2">
                {[
                  ["Set it up once", "The person who hosts the meeting signs up free at meetgeek.ai with their work Google account and connects their Google Calendar. The meeting invite from this board is already in their calendar, so MeetGeek can join it on its own. You can also paste the meeting link into MeetGeek to send its notetaker in."],
                  ["In the meeting", "Let the MeetGeek notetaker in when it asks to join. When you hand out work, say the name, the brand and the deadline out loud: “Ali, cut the broad bids on Harbor & Pine by Friday.” That's what turns into a clear task."],
                  ["After the meeting", "Open the meeting in MeetGeek, copy the transcript (or its summary) and paste it into Meeting notes → tasks on this board. Claude posts the summary here, files each task under its brand and assigns it; owners get a notification and an email."],
                ].map(([title, body], i) => (
                  <li key={title} className="flex gap-3">
                    <span className="grid size-6 shrink-0 place-items-center rounded-full bg-brand-soft text-xs font-bold text-brand-ink">{i + 1}</span>
                    <span>
                      <span className="block font-semibold text-ink">{title}</span>
                      {body}
                    </span>
                  </li>
                ))}
              </ol>
              <p className="mt-4 rounded-xl bg-canvas px-3 py-2.5 text-xs leading-relaxed text-muted">
                <span className="font-semibold text-ink-2">Free plan:</span> MeetGeek's free plan has a small monthly transcription allowance (3 hours when this was written) and keeps transcripts for a few months. That covers the weekly meeting if it stays around an hour. Paste each transcript here soon after the meeting; the summary and tasks stay in the app for good.
              </p>
            </details>
          </Card>

          <Card className="p-5">
            <h2 className="flex items-center gap-2 text-base font-bold text-ink">
              <Users className="size-4 text-brand-ink" /> Members <span className="font-semibold text-muted">· {board.members.length}</span>
            </h2>
            <ul className="mt-3 space-y-2.5">
              {memberOptions.map((p, i) => (
                <li key={p.email} className="flex items-center gap-3 text-sm">
                  <Avatar email={p.email} tone={i === 0 ? "gold" : "navy"} />
                  <span className="min-w-0">
                    <span className="block truncate font-semibold text-ink">
                      {p.name}
                      {p.email === a.email ? " (you)" : ""}
                    </span>
                    <span className="text-xs text-muted">{i === 0 ? "Manager" : p.role}</span>
                  </span>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-xs text-muted">The manager plus everyone whose “Reports to” is them (Settings → Team).</p>
          </Card>
        </div>
      </div>
    </>
  );
}
