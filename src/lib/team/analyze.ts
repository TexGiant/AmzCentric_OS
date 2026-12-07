import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import * as z from "zod/v4";
import { loadAccess } from "@/lib/access";
import { demoSource } from "@/lib/data/demo";
import { adminSource } from "@/lib/data/supabase";
import { isDemoMode } from "@/lib/env";
import { analysisEnabled } from "@/lib/meetings/analyze";
import { TASK_PRIORITIES, meetingStore, type Task } from "@/lib/meetings/store";
import { visibleBrands } from "@/lib/rbac";
import { collabStore } from "@/lib/tasks/collab";
import { taskChanged } from "@/lib/tasks/notify";
import { displayName } from "@/lib/tasks/notify-rules";
import { membersOf, resolveTeamTasks } from "@/lib/team/rules";
import { teamStore } from "@/lib/team/store";

/*
 * A pasted team-meeting transcript (e.g. from MeetGeek) → a short summary and tasks. A team
 * meeting covers several brands, so Claude files each task under the brand it's about and
 * assigns it to the teammate who took it on. The summary and the new tasks are posted in the
 * team chat; owners get the usual "assigned" bell and email.
 */

const MODEL = "claude-opus-5-5";

const Schema = z.object({
  summary: z.string().describe("3–5 sentences: what the team discussed and decided."),
  tasks: z.array(
    z.object({
      brand: z.string().nullable().describe("The brand slug from the brand list this task is about. Null if it isn't about one brand."),
      title: z.string().describe("Starts with a verb; specific enough to act on without the transcript."),
      detail: z.string().nullable(),
      owner_email: z.string().nullable().describe("Only an email from the team list, when the transcript clearly says that teammate will do it."),
      due_date: z.string().nullable().describe("YYYY-MM-DD, resolved from phrases like 'by Friday' relative to the meeting date. Null if none was given."),
      priority: z.enum(TASK_PRIORITIES),
    }),
  ),
});

const SYSTEM = `You are the team coordinator at AmzCentric, an Amazon advertising agency. After the team's internal meeting (a brand manager and the people who work with them on several client brands), you turn the transcript into a short summary and a task list.

- Create a task for each concrete commitment or next step someone took on. Skip vague ideas nobody committed to, and don't duplicate an open task.
- File each task under the brand it's about, using the slug from the brand list. Use null only when it isn't about a single brand.
- Set owner_email only when the transcript clearly says which teammate will do it (by name or email). Speaker labels in the transcript are names; match them to the team list.
- Priority: high for anything costing money now or time-sensitive; low for nice-to-haves.
- Write plainly and briefly.`;

export async function analyzeTranscript(id: string): Promise<void> {
  const store = teamStore();
  const t = await store.getTranscript(id);
  if (!t) return;
  if (!analysisEnabled()) {
    await store.updateTranscript(id, { status: "skipped", error: "Automatic tasks are off: add ANTHROPIC_API_KEY in Vercel → Settings → Environment Variables, then redeploy." });
    await store.addMessage({ teamId: t.teamId, author: null, kind: "system", body: `Transcript “${t.title}” saved. Automatic tasks are off until an admin adds the Claude API key.`, mentions: [], meta: {} });
    return;
  }
  await store.updateTranscript(id, { status: "processing", error: null });
  try {
    const users = await store.users();
    const lead = users.find((u) => u.userId === t.teamId);
    if (!lead) throw new Error("This team's manager no longer has an account.");
    const members = membersOf(t.teamId, users);
    const ds = isDemoMode() ? demoSource : adminSource;
    const access = await loadAccess(lead.userId, lead.email);
    const brands = visibleBrands(access, await ds.listBrands()).map((b) => ({ slug: b.slug, name: b.name }));
    const slugs = brands.map((b) => b.slug);
    const [byBrand, people, open] = await Promise.all([
      collabStore().peopleByBrand(slugs),
      collabStore().everyone(),
      Promise.all(slugs.map((b) => meetingStore().listTasks({ brand: b, status: ["open", "in_progress"], limit: 40 }))).then((x) => x.flat()),
    ]);
    const memberEmails = new Set(members.map((m) => m.email));

    const prompt = `Meeting: ${t.title}
Meeting date: ${t.meetingDate} (${new Date(`${t.meetingDate}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" })})

<team>
${members.map((m) => `${displayName(m.email, people)} <${m.email}> (${m.roles.join(", ") || "no role"})`).join("\n")}
</team>

<brands>
${brands.map((b) => `${b.slug}: ${b.name}`).join("\n") || "(none)"}
</brands>

<open_tasks>
${open.map((x) => `- [${x.brandSlug}] ${x.title}${x.ownerEmail ? ` (owner: ${x.ownerEmail})` : ""}`).join("\n") || "(none)"}
</open_tasks>

<transcript>
${t.notes}
</transcript>`;

    const response = await new Anthropic().beta.messages.parse({
      model: MODEL,
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "medium", format: betaZodOutputFormat(Schema) },
      system: SYSTEM,
      messages: [{ role: "user", content: prompt }],
    });
    if (response.stop_reason === "refusal") throw new Error("Claude declined to read this transcript.");
    if (response.stop_reason === "max_tokens") throw new Error("The transcript is too long to read in one go. Try pasting it in two parts.");
    const parsed = response.parsed_output;
    if (!parsed) throw new Error("Claude's answer couldn't be read. Paste the transcript again to retry.");

    const canOwn = (email: string, brand: string) => memberEmails.has(email) && (byBrand.get(brand) ?? []).some((p) => p.email.toLowerCase() === email);
    const { tasks, unfiled } = resolveTeamTasks(parsed.tasks, brands, canOwn);
    const created: Task[] = await meetingStore().createTasks(tasks.map((x) => ({ ...x, source: "ai" as const, createdBy: t.createdBy })));
    for (const c of created) await taskChanged({ before: null, after: c, actor: t.createdBy ?? "claude" });

    const name = (slug: string) => brands.find((b) => b.slug === slug)?.name ?? slug;
    await store.updateTranscript(id, { status: "done", summary: parsed.summary.trim(), taskIds: created.map((c) => c.id), error: null, analyzedAt: new Date().toISOString() });
    await store.addMessage({
      teamId: t.teamId,
      author: null,
      kind: "summary",
      body: parsed.summary.trim().slice(0, 4000) || "Meeting notes saved.",
      mentions: [],
      meta: {
        title: t.title,
        date: t.meetingDate,
        tasks: created.map((c) => ({ id: c.id, title: c.title, owner: c.ownerEmail ? displayName(c.ownerEmail, people) : c.ownerName, brand: name(c.brandSlug) })),
        unfiled,
      },
    });
  } catch (e) {
    let message = e instanceof Error ? e.message : "Reading the transcript failed.";
    if (e instanceof Anthropic.AuthenticationError) message = "The ANTHROPIC_API_KEY was rejected. Check the key in Vercel.";
    else if (e instanceof Anthropic.RateLimitError) message = "Claude API rate limit hit. Try again in a minute.";
    else if (e instanceof Anthropic.APIError) message = `Claude API error${e.status ? ` (${e.status})` : ""}: ${e.message}`;
    console.error("team transcript analysis failed", id, e);
    await store.updateTranscript(id, { status: "failed", error: message.slice(0, 1000) });
    await store.addMessage({ teamId: t.teamId, author: null, kind: "system", body: `Couldn't create tasks from “${t.title}”: ${message.slice(0, 300)}`, mentions: [], meta: {} });
  }
}
