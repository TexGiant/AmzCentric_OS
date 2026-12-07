# Task emails: setup (about 15 minutes)

AmzCentric OS emails people when a task is assigned to them, when someone comments on or
@mentions them on a task, and when a task they created is done, plus a morning digest of
overdue and due-today tasks. The team board uses the same setup for the team meeting: a
calendar invite when the meeting is set, and the join link before each meeting. Emails go through [Resend](https://resend.com) (free up to
3,000 emails a month). Until it's set up, everything still shows under the bell in the app.

## 1. Run the database update

Supabase → SQL editor → paste `supabase/migrations/0013_task_collaboration.sql` → Run, then
the same for `0014_team_boards.sql` (the team board). Both are safe to run again.

## 2. Create a Resend account and verify a sending domain

1. Sign up at resend.com with the company Google account.
2. **Domains → Add domain** → `notify.amzcentric.com` (a subdomain keeps these emails
   separate from your normal company email).
3. Resend shows 3–4 DNS records (MX, TXT for SPF, TXT for DKIM, optional DMARC). Add each one
   in GoDaddy → amzcentric.com → DNS → **Add new record**, copying the type, name and value
   exactly. In GoDaddy the name is only the part before `.amzcentric.com`
   (e.g. `send.notify`).
4. Back in Resend, click **Verify**. It usually turns green within 10 minutes (up to a few hours).

## 3. Create an API key

Resend → **API Keys → Create API key** → name "AmzCentric OS", permission **Sending access**,
domain `notify.amzcentric.com` → copy the key (starts with `re_`).

## 4. Add it to Vercel

Vercel → the project → Settings → Environment Variables (Production):

| Name | Value |
| --- | --- |
| `RESEND_API_KEY` | the `re_…` key |
| `EMAIL_FROM` | `AmzCentric OS <tasks@notify.amzcentric.com>` |

Then **Deployments → … → Redeploy** so the new variables load.

## 5. Check it

Assign a task to a teammate on My Tasks (or ask them to assign one to you). They should get
the email within a few seconds. If not, look at the newest rows in Supabase →
`notifications` → `email_status` / `email_error`; emails that failed are retried every
15 minutes for 2 hours (cron `/api/cron/task-emails`).

## Who gets what

| When | Who hears (in the app and by email) |
| --- | --- |
| A task is created for someone or reassigned | The new owner (unless they did it themselves) |
| Someone comments | The owner, the creator and everyone who commented before, plus anyone @mentioned |
| A task is marked done | The creator and the owner (not the person who closed it) |
| A done task is reopened | The owner |
| Every work day, an hour before the office opens | Each person with overdue or due-today tasks: one digest |

Nobody is notified about a task they can't open, or about their own changes. Everyone can
turn off instant emails or the digest under **My Tasks → Email settings**.
