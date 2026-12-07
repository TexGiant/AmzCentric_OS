// Screenshots + spotlight boxes for the Team board video, from the app in demo mode on :3100.
// It plays the story for real: Sara (brand manager) sets the team meeting, a reminder goes out
// (a meeting due in 20 minutes, then the cron is called with CRON_SECRET), Ali sees it, Sara pastes the transcript and the summary
// lands in the chat. The summary needs ANTHROPIC_API_KEY on the server (Claude reads the
// transcript); restart the server before re-running.
// node --import ./tests/support/alias.mjs docs/intro-video/capture-team.js <out dir> [base url]
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const OUT = process.argv[2];
const BASE = process.argv[3] || 'http://localhost:3100';
const SECRET = process.env.CRON_SECRET || 'video-local';
const LINK = 'https://meet.google.com/abc-defg-hij';
const TRANSCRIPT = `Sara: Morning everyone. Let's start with Harbor & Pine.
Ali: The gift set is at 34% ACOS against a 25% target. Most of it is broad match.
Sara: Ali, cut broad match bids on the gift set by 15% before Friday next week. Leave exact alone.
Ali: Will do.
Omar: Lumen Labs' new A+ content went live on Tuesday.
Sara: Omar, compare conversion before and after it by the 21st so we have it for the client call.
Nina: The client asked for new photos for the gift set listing.
Sara: Nina, send them the photo brief by Thursday.`;

const card = "(t) => [...document.querySelectorAll('h2')].find((h) => h.textContent.trim().startsWith(t))?.closest('section, div.rounded-2xl, [class*=rounded]')";

async function open(b, user, url) {
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  await ctx.addCookies([{ name: 'amz_demo_user', value: user, url: BASE }]);
  const p = await ctx.newPage();
  await p.goto(BASE + url, { waitUntil: 'networkidle' });
  await p.waitForTimeout(800);
  return { ctx, p };
}

// Hide demo-only chrome (demo notice, "view as" switcher) and, where asked, the app's own notes
// in the chat (meeting set / transcript saved) so each scene shows one step.
const tidy = (p, { hideNotes = false, hideMeeting = false } = {}) =>
  p.evaluate(
    ({ hideNotes, hideMeeting }) => {
      for (const el of document.querySelectorAll('aside div')) if (el.textContent.trim().startsWith('Demo data') && !el.querySelector('div')) el.style.display = 'none';
      for (const el of document.querySelectorAll('aside form')) if (el.textContent.includes('Dev')) el.style.display = 'none';
      if (hideNotes) for (const el of document.querySelectorAll('main p.max-w-lg')) el.style.display = 'none';
      if (hideMeeting) for (const el of document.querySelectorAll('main div.max-w-md')) el.style.display = 'none';
      for (const el of document.querySelectorAll('nextjs-portal')) el.style.display = 'none';
    },
    { hideNotes, hideMeeting },
  );

// Window-sized shots (full-page captures paint blank bands on this page); `scrollTo` brings a
// part of the page into the middle of the window first.
async function shot(p, id, url, targets, meta, opts = {}) {
  await tidy(p, opts);
  if (opts.scrollTo) await p.evaluate((expr) => eval(expr).scrollIntoView({ block: 'center' }), opts.scrollTo);
  await p.waitForTimeout(400);
  const boxes = await p.evaluate(
    ({ targets, cardSrc }) => {
      const card = eval(cardSrc);
      void card;
      const out = {};
      for (const [k, expr] of Object.entries(targets)) {
        const el = eval(expr);
        if (!el) throw new Error(`target not found: ${k}`);
        const r = el.getBoundingClientRect();
        out[k] = { x: r.x, y: r.y, w: r.width, h: r.height };
      }
      return out;
    },
    { targets, cardSrc: card },
  );
  await p.screenshot({ path: `${OUT}/${id}.png` });
  meta[id] = { url, ...boxes, pageH: 900 };
  console.log(id, JSON.stringify(boxes));
}

const chatCard = "document.querySelector('textarea[aria-label=Message]').closest('[class*=rounded]').parentElement.closest('[class*=rounded]')";
const karachiPlus = (min) => {
  const d = new Date(Date.now() + min * 60_000);
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Karachi', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d);
};

(async () => {
  const b = await chromium.launch();
  const meta = {};

  // 1. Sara's board, as it opens.
  {
    const { ctx, p } = await open(b, 'demo-bm', '/team');
    await p.waitForURL(/\/team\/demo-bm/);
    await shot(p, 'board', '/team/demo-bm', {
      nav: "[...document.querySelectorAll('aside a')].find((a) => a.textContent.trim() === 'Team board')",
      chat: chatCard,
      meeting: "[...document.querySelectorAll('main h2')].find((h) => h.textContent.trim().startsWith('Team meeting')).parentElement",
    }, meta);
    await ctx.close();
  }

  // 2. Sara sets the team meeting: every Saturday at 11:00 (the form, before saving).
  {
    const { ctx, p } = await open(b, 'demo-bm', '/team/demo-bm');
    await p.click('text=Change the meeting');
    await p.fill('input[name=link]', LINK);
    await p.selectOption('select[name=frequency]', 'weekly');
    await p.selectOption('select[name=weekday]', '6');
    await p.fill('input[name=time]', '11:00');
    await p.evaluate(() => document.activeElement?.blur());
    await shot(p, 'setup', '/team/demo-bm', {
      form: "document.querySelector('input[name=link]').closest('form')",
      link: "document.querySelector('input[name=link]').closest('label')",
      when: "document.querySelector('select[name=frequency]').closest('label')",
      button: "[...document.querySelectorAll('main button')].find((x) => x.textContent.includes('Save changes'))",
    }, meta, { hideNotes: true, hideMeeting: true });
    await p.click('button:has-text("Save changes")');
    await p.getByText(/^Saved/).waitFor({ timeout: 20000 });
    await ctx.close();
  }

  // 3. To show the reminder now: a meeting starting in 20 minutes, then the reminder cron posts the
  // link in the chat. Saturday 11:00 is put back afterwards.
  {
    const { ctx, p } = await open(b, 'demo-bm', '/team/demo-bm');
    await p.click('text=Change the meeting');
    await p.selectOption('select[name=frequency]', 'daily');
    await p.fill('input[name=time]', karachiPlus(20));
    await p.click('button:has-text("Save changes")');
    await p.getByText(/^Saved/).waitFor({ timeout: 20000 });
    await ctx.close();
    const r = await fetch(`${BASE}/api/cron/task-emails`, { headers: { Authorization: `Bearer ${SECRET}` } });
    console.log('cron', r.status, await r.text());
  }
  {
    const { ctx, p } = await open(b, 'demo-ppc', '/team/demo-bm');
    await p.locator('button[aria-label^="Notifications"]:visible').click();
    await p.getByText(/starts at/).first().waitFor();
    await p.waitForTimeout(600);
    await shot(p, 'reminder', '/team/demo-bm', {
      meeting: "document.querySelector('main div.max-w-md')",
      panel: "document.querySelector('[role=dialog]')",
    }, meta, { hideNotes: true });
    await ctx.close();
  }

  {
    const { ctx, p } = await open(b, 'demo-bm', '/team/demo-bm');
    await p.click('text=Change the meeting');
    await p.selectOption('select[name=frequency]', 'weekly');
    await p.selectOption('select[name=weekday]', '6');
    await p.fill('input[name=time]', '11:00');
    await p.click('button:has-text("Save changes")');
    await p.getByText(/^Saved/).waitFor({ timeout: 20000 });
    await ctx.close();
  }

  // 4. The calendar invite everyone gets (the real email HTML), in a plain inbox frame.
  {
    const { inviteEmail, scheduleLabel, occurrenceLabel } = await import(path.resolve(__dirname, '../../src/lib/team/rules.ts'));
    const s = { teamId: 'demo-bm', title: 'Team meeting', link: LINK, frequency: 'weekly', weekday: 6, timeLocal: '11:00', timezone: 'Asia/Karachi', durationMin: 60, remindMin: 30, enabled: true, lastRemindedOn: null, updatedBy: 'sara@amzcentric.com', updatedAt: new Date().toISOString() };
    const e = inviteEmail({ site: 'https://os.amzcentric.com', teamId: 'demo-bm', teamName: "Sara's team", s, label: scheduleLabel(s, [1, 2, 3, 4, 5]), firstLabel: occurrenceLabel('2026-12-12', '11:00'), setBy: 'Sara' });
    const esc = (x) => x.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
    const page = `<!doctype html><html><head><meta charset="utf-8"><style>
      body{margin:0;font-family:Arial,Helvetica,sans-serif;background:#fff;color:#1f2937}
      .bar{display:flex;align-items:center;gap:14px;padding:18px 32px;border-bottom:1px solid #e5e7eb}
      .bar b{font-size:20px}.bar span{color:#6b7280;font-size:14px}
      .hd{padding:24px 32px 8px}.hd h1{margin:0;font-size:24px;font-weight:600;color:#111827}
      .from{display:flex;align-items:center;gap:12px;margin-top:16px}.av{width:40px;height:40px;border-radius:50%;background:#000f22;color:#f8a42e;display:grid;place-items:center;font-weight:bold}
      .from b{font-size:15px}.from span{font-size:13px;color:#6b7280;display:block;margin-top:2px}.when{margin-left:auto;font-size:13px;color:#6b7280}
      .cal{margin:14px 32px 0;display:flex;align-items:center;gap:14px;border:1px solid #e5e7eb;border-radius:12px;padding:12px 16px;width:fit-content}
      .cal i{width:36px;height:36px;border-radius:8px;background:#1a73e8;color:#fff;font-style:normal;font-weight:bold;display:grid;place-items:center;font-size:13px}
      .cal b{font-size:14px}.cal span{display:block;font-size:12px;color:#6b7280;margin-top:2px}.cal em{margin-left:18px;font-style:normal;font-size:13px;font-weight:bold;color:#1a73e8;border:1px solid #c6dafc;border-radius:999px;padding:6px 14px}
      iframe{border:0;width:100%;height:560px;display:block}
    </style></head><body>
      <div class="bar"><b>Inbox</b><span>ali@amzcentric.com</span></div>
      <div class="hd"><h1>${esc(e.subject)}</h1>
        <div class="from"><div class="av">A</div><div><b>AmzCentric OS</b><span>tasks@notify.amzcentric.com · to me</span></div><div class="when">10:42 AM</div></div></div>
      <div class="cal" id="cal"><i>12</i><div><b>team-meeting.ics</b><span>Team meeting · Sara's team · Every Saturday 11:00 AM</span></div><em>Add to calendar</em></div>
      <iframe id="mail" srcdoc="${esc(e.html.replace('https://os.amzcentric.com/brand/', BASE + '/brand/'))}"></iframe></body></html>`;
    fs.writeFileSync(`${OUT}/email.html`, page);
    const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
    const p = await ctx.newPage();
    await p.goto('file://' + path.resolve(OUT, 'email.html'));
    await p.waitForTimeout(1200);
    const frame = p.frames().find((f) => f !== p.mainFrame());
    const inner = await frame.evaluate(() => {
      const card = document.querySelector('table table');
      const btn = [...document.querySelectorAll('a')].find((a) => a.textContent.includes('Join the meeting'));
      const r = card.getBoundingClientRect(), q = btn.getBoundingClientRect();
      return { card: [r.x, r.y, r.width, r.height], btn: [q.x, q.y, q.width, q.height] };
    });
    const off = await p.evaluate(() => { const r = document.getElementById('mail').getBoundingClientRect(); return [r.x, r.y]; });
    const cal = await p.evaluate(() => { const r = document.getElementById('cal').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; });
    const box = (a) => ({ x: a[0] + off[0], y: a[1] + off[1], w: a[2], h: a[3] });
    await p.screenshot({ path: `${OUT}/email.png` });
    meta.email = { url: 'Inbox', label: 'mail · Inbox', cal, card: box(inner.card), btn: box(inner.btn), pageH: 900 };
    console.log('email', JSON.stringify(meta.email));
    await ctx.close();
  }

  // 5. The MeetGeek guide, then 6. the transcript pasted, then 7. the summary in the chat.
  {
    const { ctx, p } = await open(b, 'demo-bm', '/team/demo-bm');
    await shot(p, 'guide', '/team/demo-bm', {
      guide: "[...document.querySelectorAll('main summary')].find((s) => s.textContent.includes('MeetGeek')).closest('details')",
      steps: "[...document.querySelectorAll('main summary')].find((s) => s.textContent.includes('MeetGeek')).closest('details').querySelector('ol')",
      free: "[...document.querySelectorAll('main summary')].find((s) => s.textContent.includes('MeetGeek')).closest('details').querySelector('p')",
    }, meta, { hideNotes: true, hideMeeting: true, scrollTo: "[...document.querySelectorAll('main summary')].find((s) => s.textContent.includes('MeetGeek')).closest('details')" });
    await ctx.close();
  }
  {
    const { ctx, p } = await open(b, 'demo-bm', '/team/demo-bm');
    await p.fill('input[name=meeting_date]', '2026-12-12');
    await p.fill('textarea[name=notes]', TRANSCRIPT);
    await p.evaluate(() => document.activeElement?.blur());
    await shot(p, 'paste', '/team/demo-bm', {
      form: "document.querySelector('textarea[name=notes]').closest('form')",
      box: "document.querySelector('textarea[name=notes]')",
      button: "[...document.querySelectorAll('main button')].find((x) => /Create tasks|Save transcript/.test(x.textContent))",
    }, meta, { hideNotes: true, hideMeeting: true });
    await p.click('button:has-text("Create tasks from it"), button:has-text("Save transcript")');
    await p.getByText(/^Saved/).waitFor({ timeout: 20000 });
    await ctx.close();
  }
  {
    const { ctx, p } = await open(b, 'demo-ppc', '/team/demo-bm');
    await p.getByText('MEETING SUMMARY', { exact: false }).first().waitFor({ timeout: 30000 });
    await p.evaluate(() => {
      const list = document.querySelector('textarea[aria-label=Message]').closest('[class*=rounded]').parentElement.previousElementSibling;
      list.scrollTop = list.scrollHeight;
    });
    await p.waitForTimeout(500);
    await shot(p, 'summary', '/team/demo-bm', {
      summary: "[...document.querySelectorAll('main p')].find((x) => x.textContent.includes('Meeting summary')).parentElement",
      tasks: "[...document.querySelectorAll('main p')].find((x) => /tasks? created/.test(x.textContent)).nextElementSibling",
    }, meta, { hideNotes: true, hideMeeting: true });
    await ctx.close();
  }

  fs.writeFileSync(`${OUT}/meta.json`, JSON.stringify(meta, null, 1));
  await b.close();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
