// Screenshots + spotlight boxes for the Tasks video (assign, bell, conversation, email), from the
// app in demo mode on :3100. It plays the story for real: Sara (brand manager) assigns a task
// to Ali (PPC manager), Ali replies with an @mention, Sara answers, Ali starts it.
// node docs/intro-video/capture-tasks.js <out dir> [base url]
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const OUT = process.argv[2];
const BASE = process.argv[3] || 'http://localhost:3100';
const TITLE = 'Cut broad match bids 15% on the gift set';

const card = "(t) => [...document.querySelectorAll('section')].find((s) => s.querySelector('h2')?.textContent.trim().startsWith(t))";

async function open(b, user, url, { full = true } = {}) {
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  await ctx.addCookies([{ name: 'amz_demo_user', value: user, url: BASE }]);
  const p = await ctx.newPage();
  await p.goto(BASE + url, { waitUntil: 'networkidle' });
  await p.waitForTimeout(700);
  p.full = full;
  return { ctx, p };
}

// Hide demo-only chrome: the demo notice and the dev "view as" switcher.
const tidy = (p) =>
  p.evaluate(() => {
    for (const el of document.querySelectorAll('aside div')) if (el.textContent.trim().startsWith('Demo data') && !el.querySelector('div')) el.style.display = 'none';
    for (const el of document.querySelectorAll('aside form')) if (el.textContent.includes('Dev')) el.style.display = 'none';
  });

async function shot(p, id, url, targets, meta) {
  await tidy(p);
  if (p.full) {
    const fullH = await p.evaluate(() => document.documentElement.scrollHeight);
    await p.setViewportSize({ width: 1440, height: Math.max(900, fullH) });
    await p.waitForTimeout(400);
  }
  const boxes = await p.evaluate(
    ({ targets, cardSrc }) => {
      const card = eval(cardSrc);
      void card;
      const out = {};
      for (const [k, expr] of Object.entries(targets)) {
        const el = eval(expr);
        if (!el) throw new Error(`target not found: ${k}`);
        const r = el.getBoundingClientRect();
        out[k] = { x: r.x + scrollX, y: r.y + scrollY, w: r.width, h: r.height };
      }
      return { ...out, pageH: document.documentElement.scrollHeight };
    },
    { targets, cardSrc: card },
  );
  if (!p.full) boxes.pageH = 900; // viewport-only shot
  await p.screenshot({ path: `${OUT}/${id}.png` });
  meta[id] = { url, ...boxes };
  console.log(id, JSON.stringify(boxes));
}

async function comment(p, text) {
  const ta = p.locator('textarea[name=body]');
  await ta.click();
  await ta.pressSequentially(text, { delay: 5 });
  await p.keyboard.press('Escape');
  await p.click('button:has-text("Comment")');
  await p.getByText(text.slice(-20)).first().waitFor({ timeout: 20000 });
}

(async () => {
  const b = await chromium.launch();
  const meta = {};

  // 1. Sara fills in New task for Ali.
  {
    const { ctx, p } = await open(b, 'demo-bm', '/tasks');
    await p.click('button:has-text("New task")');
    await p.fill('input[name=title]', TITLE);
    const owner = p.locator('select').filter({ has: p.locator('option:has-text("(me)")') });
    const label = (await owner.locator('option').allTextContents()).find((o) => o.startsWith('Ali'));
    await owner.selectOption({ label });
    await p.fill('input[name=due_date]', '2026-12-11');
    await p.selectOption('select[name=priority]', 'high');
    await p.fill('textarea[name=detail]', 'ACOS is 34% vs a 25% target. Leave exact match alone.');
    await shot(p, 'newtask', '/tasks', {
      form: "document.querySelector('main form').parentElement",
      owner: "[...document.querySelectorAll('main label')].find((l) => l.textContent.startsWith('Assign to'))",
      button: "[...document.querySelectorAll('main button')].find((x) => x.textContent.startsWith('Assign to'))",
    }, meta);
    await p.click('button:has-text("Assign to Ali")');
    await p.getByText('Ali notified').waitFor({ timeout: 20000 });
    await ctx.close();
  }

  // 2. Ali's bell.
  let taskUrl;
  {
    const { ctx, p } = await open(b, 'demo-ppc', '/tasks', { full: false });
    await p.waitForTimeout(1200);
    await p.locator('button[aria-label^="Notifications"]:visible').click();
    await p.getByText(/Sara assigned you/).first().waitFor();
    await p.waitForTimeout(500);
    await shot(p, 'bell', '/tasks', {
      panel: "document.querySelector('[role=dialog]')",
      bell: "[...document.querySelectorAll('button[aria-label^=Notifications]')].find((x) => x.getClientRects().length > 0)",
    }, meta);
    await p.getByText(/Sara assigned you/).first().click();
    await p.waitForURL(/\/tasks\/.+/);
    taskUrl = new URL(p.url()).pathname;
    await p.waitForLoadState('networkidle');
    await comment(p, "On it, @sara. I'll cut them tonight and share the ACOS change tomorrow.");
    await ctx.close();
  }

  // 3. Sara replies (the @ suggestion list on screen), then Ali starts the task.
  {
    const { ctx, p } = await open(b, 'demo-bm', taskUrl, { full: false });
    const ta = p.locator('textarea[name=body]');
    await ta.click();
    await ta.pressSequentially('Thanks @a', { delay: 5 });
    await p.waitForTimeout(400);
    await shot(p, 'mention', taskUrl, {
      box: "document.querySelector('textarea[name=body]').closest('form')",
      list: "document.querySelector('[role=listbox]')",
    }, meta);
    await ta.press('Enter');
    await ta.pressSequentially("Keep exact match as is, it's converting at 14%.", { delay: 5 });
    await p.click('button:has-text("Comment")');
    await p.getByText('converting at 14%').first().waitFor({ timeout: 20000 });
    await ctx.close();
  }
  {
    const { ctx, p } = await open(b, 'demo-ppc', taskUrl);
    await p.locator('main button:has-text("Start")').first().click();
    await p.getByText('In progress').first().waitFor({ timeout: 20000 });
    await p.evaluate(() => document.activeElement?.blur());
    await p.waitForTimeout(600);
    await shot(p, 'task', taskUrl, {
      head: "document.querySelector('main h1').closest('section')",
      thread: "card('Conversation')",
      details: "document.querySelector('main dl').closest('section')",
    }, meta);
    await ctx.close();
  }

  // 4. Sara: Assigned by me.
  {
    const { ctx, p } = await open(b, 'demo-bm', '/tasks?view=delegated');
    await shot(p, 'delegated', '/tasks', {
      tabs: "[...document.querySelectorAll('main a')].find((a) => a.textContent.startsWith('Assigned by me')).parentElement",
      list: "document.querySelector('main ul')",
      prefs: "card('Email settings')",
    }, meta);
    await ctx.close();
  }

  // 5. The email Ali got, in a plain inbox frame (the real email HTML).
  {
    const { taskEmail } = await import(path.resolve(__dirname, '../../src/lib/tasks/notify-rules.ts'));
    const e = taskEmail({
      site: 'https://os.amzcentric.com',
      kind: 'assigned',
      actorName: 'Sara',
      task: { id: 'x', brandSlug: 'harbor-pine', brandName: 'Harbor & Pine', title: TITLE, ownerEmail: 'ali@amzcentric.com', createdBy: 'sara@amzcentric.com', dueDate: '2026-12-11', priority: 'high', status: 'open' },
    });
    const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
    const page = `<!doctype html><html><head><meta charset="utf-8"><style>
      body{margin:0;font-family:Arial,Helvetica,sans-serif;background:#fff;color:#1f2937}
      .bar{display:flex;align-items:center;gap:14px;padding:18px 32px;border-bottom:1px solid #e5e7eb}
      .bar b{font-size:20px}.bar span{color:#6b7280;font-size:14px}
      .hd{padding:26px 32px 10px}.hd h1{margin:0;font-size:24px;font-weight:600;color:#111827}
      .from{display:flex;align-items:center;gap:12px;margin-top:18px}.av{width:40px;height:40px;border-radius:50%;background:#000f22;color:#f8a42e;display:grid;place-items:center;font-weight:bold}
      .from b{font-size:15px}.from span{font-size:13px;color:#6b7280;display:block;margin-top:2px}.when{margin-left:auto;font-size:13px;color:#6b7280}
      iframe{border:0;width:100%;height:620px;display:block}
    </style></head><body>
      <div class="bar"><b>Inbox</b><span>ali@amzcentric.com</span></div>
      <div class="hd"><h1>${esc(e.subject)}</h1>
        <div class="from"><div class="av">A</div><div><b>AmzCentric OS</b><span>tasks@notify.amzcentric.com · to me</span></div><div class="when">10:42 AM</div></div></div>
      <iframe id="mail" srcdoc="${esc(e.html.replace('https://os.amzcentric.com/brand/', BASE + '/brand/'))}"></iframe></body></html>`;
    fs.writeFileSync(`${OUT}/email.html`, page);
    const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
    const p = await ctx.newPage();
    await p.goto('file://' + path.resolve(OUT, 'email.html'));
    await p.waitForTimeout(1200);
    const frame = p.frames().find((f) => f !== p.mainFrame());
    const inner = await frame.evaluate(() => {
      const card = document.querySelector('table table');
      const btn = [...document.querySelectorAll('a')].find((a) => a.textContent.includes('Open the task'));
      const r = card.getBoundingClientRect(), q = btn.getBoundingClientRect();
      return { card: [r.x, r.y, r.width, r.height], btn: [q.x, q.y, q.width, q.height] };
    });
    const off = await p.evaluate(() => { const r = document.getElementById('mail').getBoundingClientRect(); return [r.x, r.y]; });
    const box = (a) => ({ x: a[0] + off[0], y: a[1] + off[1], w: a[2], h: a[3] });
    await p.screenshot({ path: `${OUT}/email.png` });
    meta.email = { url: 'Inbox', label: 'mail · Inbox', card: box(inner.card), btn: box(inner.btn), pageH: 900 };
    console.log('email', JSON.stringify(meta.email));
    await ctx.close();
  }

  fs.writeFileSync(`${OUT}/meta.json`, JSON.stringify(meta, null, 1));
  await b.close();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
