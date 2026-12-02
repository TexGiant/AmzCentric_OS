// Screenshots + spotlight boxes for the Change history video SOP (demo mode on :3100).
// node docs/intro-video/capture-changes.js <out dir> [base url]
const { chromium } = require('playwright');
const fs = require('fs');
const OUT = process.argv[2];
const BASE = process.argv[3] || 'http://localhost:3100';
const BRAND = '/dashboard/harbor-pine';

const card = "(t) => [...document.querySelectorAll('section')].find((s) => s.querySelector('h2')?.textContent.trim().startsWith(t))";
const pages = [
  { id: 'changes', url: `${BRAND}/changes`, targets: { alert: "[...document.querySelectorAll('main div')].find((d) => d.className.includes('rounded-xl border') && d.textContent.includes('not logged yet'))", list: "card('Changes')" } },
  {
    id: 'changes-log',
    url: `${BRAND}/changes`,
    prepare: async (p) => {
      const boxes = p.locator('input[type=checkbox]:not([disabled])');
      for (let i = 0; i < 5; i++) await boxes.nth(i).check();
      await p.click('button:has-text("Add to Action Log")');
      await p.fill('input[name=description]', 'Raised bids on 5 keywords/targets (avg +15%). Why: ACOS 18% vs 25% target, room to scale');
    },
    targets: { picked: "document.querySelector('main li.bg-brand-soft')?.parentElement", form: "document.querySelector('main .sticky')" },
  },
  {
    id: 'changes-skip',
    url: `${BRAND}/changes`,
    prepare: async (p) => {
      const row = p.locator('li', { hasText: 'Top of search bid adjustment' }).first();
      await row.locator('input[type=checkbox]').check();
      await p.click('button:has-text("Mark not needed")');
      await p.selectOption('select[name=reason]', 'automation');
      await p.fill('input[name=note]', 'Placement rule: +35% top of search when CVR > 12%');
    },
    targets: { row: "document.querySelector('main li.bg-brand-soft')", form: "document.querySelector('main .sticky')" },
  },
  { id: 'overview', url: BRAND, targets: { attention: "card('Attention required')" } },
];

(async () => {
  const b = await chromium.launch();
  const meta = {};
  for (const pg of pages) {
    const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
    await ctx.addCookies([{ name: 'amz_demo_user', value: 'demo-ppc', url: BASE }]);
    const p = await ctx.newPage();
    await p.goto(BASE + pg.url, { waitUntil: 'networkidle' });
    await p.waitForTimeout(500);
    if (pg.prepare) await pg.prepare(p);
    await p.evaluate(() => {
      for (const el of document.querySelectorAll('aside div')) if (el.textContent.trim().startsWith('Demo data')) el.style.display = 'none';
      for (const el of document.querySelectorAll('aside form')) if (el.textContent.includes('Dev')) el.style.display = 'none';
      // Keep the action bar in place in a full-page shot.
      for (const el of document.querySelectorAll('main .sticky')) el.style.position = 'relative';
    });
    const fullH = await p.evaluate(() => document.documentElement.scrollHeight);
    await p.setViewportSize({ width: 1440, height: Math.max(900, fullH) });
    await p.waitForTimeout(400);
    const boxes = await p.evaluate(
      ({ targets, cardSrc }) => {
        const card = eval(cardSrc);
        void card;
        const out = {};
        for (const [k, expr] of Object.entries(targets)) {
          const el = eval(expr);
          if (!el) { out[k] = null; continue; }
          const r = el.getBoundingClientRect();
          out[k] = { x: r.x + scrollX, y: r.y + scrollY, w: r.width, h: r.height };
        }
        return { ...out, pageH: document.documentElement.scrollHeight };
      },
      { targets: pg.targets, cardSrc: card },
    );
    await p.screenshot({ path: `${OUT}/${pg.id}.png` });
    meta[pg.id] = { url: pg.url, ...boxes };
    console.log(pg.id, JSON.stringify(boxes));
    await ctx.close();
  }
  fs.writeFileSync(`${OUT}/meta.json`, JSON.stringify(meta, null, 1));
  await b.close();
})();
