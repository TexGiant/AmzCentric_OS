# Handover: running AmzCentric OS

Read this after `CLAUDE.md` when you take over the project in a new Claude account or session. It says what's built, what's waiting on Zain, what's in progress, and what access you need. Keep it current: when you finish something or Zain completes a step, update the lists below in the same PR.

Last updated: 2026-12-12.

## What you can and can't reach

| Thing | Where | How Claude works with it |
|---|---|---|
| Code | GitHub `TexGiant/AmzCentric_OS` (public) | Branch, commit, push, open PRs with `gh api repos/TexGiant/AmzCentric_OS/pulls` (GraphQL is blocked in cloud sessions). Zain merges. |
| Live app | https://os.amzcentric.com (Vercel, deploys `main` automatically) | Read-only by browsing. Env vars and redeploys are done by Zain in Vercel. |
| Database | Supabase (production) | **Never connect.** Write a numbered migration in `supabase/migrations/`, test it on a local Postgres, and tell Zain to run it in the SQL editor. |
| Amazon Ads / Seller Central | Amazon | The app only reads. Never add code that changes a client's Amazon account. |
| AmzCentric OS connector | claude.ai connector (MCP) | Lets Claude read brand data, tasks and meetings as the signed-in teammate. Optional for code work. |
| Team SOP | A Claude Doc that Zain owns (he has the link) | It has a section for every feature. Update it when a feature changes. Zain must share it with the new account. |
| Video SOPs | Not in the repo (licensed music, public repo) | The scripts are in `docs/intro-video/` (see its README). Music: Epidemic Sound connector, track "Safe Momentum" (Imprismed). The finished videos, fonts, logo, music edits and an export of the SOP are in `AmzCentric-OS-Handover.zip`, which Zain keeps (ask him for it). |

Secrets (API keys, tokens, client data) never go into code, chat, commits or PRs. If a task needs a key, ask Zain to set it in Vercel or in the cloud environment's settings.

## Access checklist for a new account

Zain does these once:

1. **GitHub**: signed in to claude.ai with the new account, connect GitHub at https://claude.ai/connect-github and make sure the Claude GitHub App is installed on `TexGiant/AmzCentric_OS` (a TexGiant org owner approves it). If the repo moves to a personal GitHub account, transfer it in GitHub (Settings → Danger zone → Transfer). Then update the repo name in this file and reconnect Vercel to the new repo.
2. **Claude Code on the web**: start a new session with this repo selected (a session's repositories are chosen when it starts). In the environment's settings, the network needs the default package registries; nothing else is required for code work.
3. **Connectors** (optional, as needed):
   - AmzCentric OS: add `https://os.amzcentric.com/api/mcp` as a custom connector and sign in.
   - Claude Docs, so the SOP can be updated.
   - Epidemic Sound, for video music.
4. **SOP doc**: share the Team SOP doc with the new account (or export it and import it there).
5. **Vercel and Supabase**: stay with Zain. Claude doesn't need logins to either.

## Features (all merged to `main`)

| Feature | PR | Migration | Setup guide |
|---|---|---|---|
| Dashboards, reports, campaigns, search terms, hourly, action log, goals | early PRs | 0001, 0002, 0004, 0006 | README → Setup |
| Claude connector (OAuth) | early PRs | 0003 | README → Claude connector |
| Meetings & tasks | early PRs | 0005 | README → Meetings & tasks |
| Roles & brand access (RBAC + RLS), Settings → Team, audit log | early PRs | 0007 | README → Roles & access |
| Case study feed | #5 | 0008 | `docs/bots/case-study-bot.md` |
| HR: check-in, leave, fingerprint attendance, app time | #6 | 0009 | `docs/bots/hr-bot.md` |
| Hourly speed-up | #7 | 0010 | n/a |
| Change history (mandatory logging) | #9 | 0011 | README → Change history |
| Stock & Prime health (Seller Central) | #10, #14 | 0012 | `docs/seller-central-setup.md` |
| Tasks: assigning, comments, bell, emails | #12 | 0013 | `docs/email-setup.md` |
| Team board: chat, weekly meeting link, transcripts → tasks | #13 | 0014 | README → Team board |

Crons are in `vercel.json`; all of them use `CRON_SECRET`. Env var names are in `.env.example`.

## Waiting on Zain

Ask Zain which of these are done, then update this list:

- [ ] Run migrations up to **0014** in the Supabase SQL editor (in order; each one is safe to re-run).
- [ ] Settings → Team: set "Reports to" for everyone (this decides who is on each team board).
- [ ] Resend: domain verified, `RESEND_API_KEY` and `EMAIL_FROM` in Vercel (`docs/email-setup.md`). Without them, task and meeting emails aren't sent; the bell and chat still work.
- [ ] `ANTHROPIC_API_KEY` in Vercel. Without it, meeting notes and transcripts are saved but no tasks are created.
- [ ] Each brand manager sets their team meeting on the Team board.

## In progress: Seller Central (SP-API)

Status on 2026-12-07: Amazon approved the **public** developer tier, but **rejected the roles**. Amazon's note says not to reopen that case. Instead, update the developer profile in the Solution Provider Portal and request the roles again.

To do, in order:

1. **Website page.** amzcentric.com has a privacy policy and a contact page, but no page that describes the app. Amazon's website guidelines require one that's public (no login), with:
   - the app name and logo, matching the developer profile;
   - what the app does, matching the roles requested;
   - pricing ("included for clients" is fine);
   - a contact method and a link to the privacy policy.
   Draft the text for Zain; the site isn't in this repo.
2. **Security answers.** The form asks whether passwords are 12+ characters with MFA, 365-day expiry and annual rotation. The app currently requires 10 characters (`src/app/account/set-password/page.tsx`) and has no MFA. Raise the minimum to 12 and add MFA (Supabase Auth supports authenticator-app MFA) before Zain answers "Yes". Zain also needs a written incident response plan (reviewed every 6 months, report to security@amazon.com within 24 hours); offer to draft it.
3. **Resubmit.** Request three roles only: Amazon Fulfillment, Inventory and Order Tracking, Brand Analytics. No restricted roles. The form text is in `docs/seller-central-setup.md`. In the "outside parties" answer, list Supabase and Vercel as the only processors (not Google Sheets, unless the team really copies SP-API data there).
4. **Once roles are approved:** create the app client, set the `SPAPI_*` variables in Vercel, connect one client, and check Stock & Prime (`docs/seller-central-setup.md` steps 2–5).
5. **Draft or Appstore.** An unlisted app can be authorized by at most 25 seller accounts; Amazon describes Draft (`version=beta`) authorization as testing. Start in Draft (`SPAPI_DRAFT_APP=true`). List the app in the Appstore before passing about 20 clients, then remove `SPAPI_DRAFT_APP`.

Amazon's SP-API docs moved to `developer-docs.amazon` (the old `developer-docs.amazon.com` links redirect there).

## Next on the roadmap

See README → Roadmap. The biggest item is SP-API sales & traffic, which brings real total sales and TACOS. It needs the Brand Analytics role from the step above.

## How Zain likes to work

- He describes a feature in a few sentences and wants it simple. Build it, test it in demo mode, open the PR, and tell him exactly what he has to do (migrations, env vars, settings).
- Every feature gets:
  - a section in the Team SOP doc;
  - a short video SOP (scripts in `docs/intro-video/`, about 90 s, brand colours, Epidemic Sound music);
  - a Slack announcement he can paste.
- Commits: `git -c user.name="AmzCentric" -c user.email="noreply@anthropic.com" commit`. No model names in commits, code comments or PRs.
