# Intro video

Re-records the team intro video (`AmzCentric-OS-Intro.mp4`, 1920×1080, ~110 s) from the app's demo data.

```bash
# 1. Build and run the app in demo mode (no Supabase env) on :3100
npm run build && PORT=3100 npm start

# 2. In a work folder (e.g. /tmp/intro): fonts, logo, screenshots
mkdir -p /tmp/intro/shots /tmp/intro/fonts
cp public/brand/amzcentric-logo.png /tmp/intro/logo.png
#    fonts/local.css + Manrope/Montserrat .woff2 files (Google Fonts, latin subset)
node docs/intro-video/capture.js /tmp/intro/shots

# 3. Compose and render (Playwright + ffmpeg)
node docs/intro-video/build-video.js /tmp/intro
node docs/intro-video/render-video.js /tmp/intro preview 10,30,60   # stills to check
node docs/intro-video/render-video.js /tmp/intro render /tmp/intro/intro-silent.mp4 30

# 4. Music (licensed track, not stored in the repo) faded in/out
ffmpeg -i /tmp/intro/intro-silent.mp4 -i music.mp3 \
  -filter_complex "[1:a]volume=0.85,afade=t=in:d=0.8,afade=t=out:st=106.9:d=3.5[a]" \
  -map 0:v -map "[a]" -c:v copy -c:a aac -b:a 192k -shortest AmzCentric-OS-Intro.mp4
```

Scenes, captions and spotlight timings live in `build-video.js`. Music: "A Beginning" (Rymdklang Soundtracks), Epidemic Sound, edited to 110.4 s.

## Claude connector launch video

`AmzCentric-OS-Claude-Connector-Launch.mp4` (~69 s). Build the app with `NEXT_PUBLIC_SITE_URL=http://localhost:3100` in demo mode, run it on :3100, then:

```bash
node docs/intro-video/launch-data.mjs /tmp/launch/shots   # connects like Claude, records real tool answers + consent/settings screenshots
# crop the consent card to shots/consent-crop.png, copy fonts/ and logo.png into /tmp/launch
node docs/intro-video/build-launch.js /tmp/launch
node docs/intro-video/render-video.js /tmp/launch render /tmp/launch/launch-silent.mp4 30
```

## HR video SOP

`AmzCentric-OS-HR-Guide.mp4` (~96 s): check-in, leave requests, the policy, who approves, My Day, and the admin HR pages. Run the app in demo mode on :3100 (`DEMO_MODE=true npm run build && PORT=3100 npm start`), then:

```bash
mkdir -p /tmp/hr/shots && cp -r <fonts dir> /tmp/hr/fonts && cp public/brand/amzcentric-logo.png /tmp/hr/logo.png
node docs/intro-video/capture-hr.js /tmp/hr/shots     # screenshots + spotlight boxes (clears and restores a demo machine ID for the check-in shot)
node docs/intro-video/build-hr.js /tmp/hr
node docs/intro-video/render-video.js /tmp/hr render /tmp/hr/hr-silent.mp4 30
```

Music: "Safe Momentum" (Imprismed), Epidemic Sound, edited to 96.4 s; mixed in with the same ffmpeg command as the intro video.

## Change history video SOP

`AmzCentric-OS-Change-History.mp4` (~69 s, marked mandatory): open Change history, add changes to the Action Log, mark automated ones not needed, and the red nudges. Run the app in demo mode on :3100, then:

```bash
mkdir -p /tmp/changes/shots && cp -r <fonts dir> /tmp/changes/fonts && cp public/brand/amzcentric-logo.png /tmp/changes/logo.png
node docs/intro-video/capture-changes.js /tmp/changes/shots
node docs/intro-video/build-changes.js /tmp/changes
node docs/intro-video/render-video.js /tmp/changes render /tmp/changes/changes-silent.mp4 30
```

Music: "Safe Momentum" (Imprismed), Epidemic Sound, edited to 68.8 s.

## Tasks video

`AmzCentric-OS-Tasks.mp4` (~93 s): who can assign to whom, New task, the email, the bell, @mentions, the task conversation, Assigned by me, and assigning from Claude. The capture plays the story for real in demo mode (a brand manager assigns, the PPC manager replies, the task is started), so restart the server before re-running it. Run the app in demo mode on :3100, then:

```bash
mkdir -p /tmp/tasks/shots && cp -r <fonts dir> /tmp/tasks/fonts && cp public/brand/amzcentric-logo.png /tmp/tasks/logo.png
node docs/intro-video/capture-tasks.js /tmp/tasks/shots   # also renders the real assignment email into an inbox frame
node docs/intro-video/build-tasks.js /tmp/tasks
node docs/intro-video/render-video.js /tmp/tasks render /tmp/tasks/tasks-silent.mp4 30
```

Music: "Safe Momentum" (Imprismed), Epidemic Sound, edited to 92.6 s.

## Team board video

`AmzCentric-OS-Team-Board.mp4` (~93 s): what the team board is and who's on it, the chat with @mentions, setting up the weekly meeting (Saturday), the reminder in the chat and the bell, the calendar invite email, recording with MeetGeek's free plan, and pasting the transcript so Claude posts a summary and creates the tasks. The capture plays the story for real in demo mode, so restart the server before re-running it. Run the app in demo mode on :3100 with `CRON_SECRET` set (the capture calls the reminder cron), then:

```bash
mkdir -p /tmp/team/shots && cp -r <fonts dir> /tmp/team/fonts && cp public/brand/amzcentric-logo.png /tmp/team/logo.png
node --import ./tests/support/alias.mjs docs/intro-video/capture-team.js /tmp/team/shots   # also renders the real invite email into an inbox frame
node docs/intro-video/build-team.js /tmp/team
node docs/intro-video/render-video.js /tmp/team render /tmp/team/team-silent.mp4 30
```

The summary step needs Claude to read the transcript: run the capture with `ANTHROPIC_API_KEY` set, or the board shows "Automatic tasks are off" instead of the summary.

Music: "Safe Momentum" (Imprismed), Epidemic Sound, edited to 93.0 s.
