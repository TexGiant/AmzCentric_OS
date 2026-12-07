// Builds the Tasks video (assign, email, bell, conversation, Claude), 1920x1080 HTML with CSS
// animations on one timeline, same look as the other videos. Screenshots from capture-tasks.js;
// render-video.js renders it.
const fs = require('fs');
const path = require('path');
const V = process.argv[2];
const meta = JSON.parse(fs.readFileSync(path.join(V, 'shots/meta.json'), 'utf8'));

const FRAME = { x: 800, y: 178, w: 1010, chrome: 42 };
const S = FRAME.w / 1440; // screenshot css px → video px
const VIEW_H = 640; // visible content height in video px
const VIEW_CSS = VIEW_H / S;

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
let t0 = 0;
const css = [];
const html = [];
let uid = 0;
const anim = (name, dur, delay, extra = '') => `animation:${name} ${dur}s cubic-bezier(.22,1,.36,1) ${delay.toFixed(3)}s both;${extra}`;

function sceneShell(dur, inner, bg = '') {
  const id = `s${uid++}`;
  const f = (0.45 / dur) * 100;
  css.push(`@keyframes v${id}{0%{opacity:0}${f.toFixed(3)}%{opacity:1}${(100 - f).toFixed(3)}%{opacity:1}100%{opacity:0}}`);
  html.push(`<section class="scene ${bg}" style="animation:v${id} ${dur}s linear ${t0.toFixed(3)}s both">${inner}</section>`);
  t0 += dur;
}

function caption(start, c) {
  let out = `<div class="cap">`;
  out += `<div class="eyebrow" style="${anim('up', 0.7, start + 0.25)}">[ ${esc(c.eyebrow)} ]</div>`;
  out += `<h2 style="${anim('up', 0.8, start + 0.45)}">${esc(c.title)}</h2>`;
  if (c.body) out += `<p class="body" style="${anim('up', 0.8, start + 0.7)}">${esc(c.body)}</p>`;
  (c.bullets || []).forEach((b, i) => {
    out += `<div class="bullet" style="${anim('up', 0.7, start + 1.2 + i * 0.45)}"><span class="tick"></span><span>${esc(b)}</span></div>`;
  });
  return out + `</div>`;
}

function appScene(dur, c) {
  const start = t0;
  const m = meta[c.shot];
  const maxScroll = Math.max(0, m.pageH - VIEW_CSS);
  const center = (b) => Math.min(maxScroll, Math.max(0, b.y + b.h / 2 - VIEW_CSS / 2));
  // Scroll keyframes: hold, then glide to each spotlight that needs it.
  const id = `sc${uid++}`;
  const stops = [{ t: 0, y: 0 }];
  for (const sp of c.spots) {
    const y = sp.noScroll ? stops.at(-1).y : center(m[sp.target]);
    if (y !== stops.at(-1).y) stops.push({ t: sp.at - 0.9, y: stops.at(-1).y }, { t: sp.at - 0.1, y });
  }
  stops.push({ t: dur, y: stops.at(-1).y });
  const kf = stops.map((s) => `${((s.t / dur) * 100).toFixed(3)}%{transform:translateY(${(-s.y * S).toFixed(1)}px)}`).join('');
  css.push(`@keyframes ${id}{${kf}}`);
  let spots = '';
  c.spots.forEach((sp, i) => {
    const b = m[sp.target];
    if (!b) throw new Error(`missing target ${c.shot}.${sp.target}`);
    const until = c.spots[i + 1]?.at ?? dur - 0.2;
    const sid = `sp${uid++}`;
    const a = (sp.at / dur) * 100, a2 = ((sp.at + 0.5) / dur) * 100, z = ((until - 0.3) / dur) * 100, z2 = (until / dur) * 100;
    css.push(`@keyframes ${sid}{0%,${a.toFixed(3)}%{opacity:0;transform:scale(1.04)}${a2.toFixed(3)}%,${z.toFixed(3)}%{opacity:1;transform:scale(1)}${z2.toFixed(3)}%,100%{opacity:0;transform:scale(1)}}`);
    const pad = 8;
    spots += `<div class="spot" style="left:${(b.x * S - pad).toFixed(1)}px;top:${(b.y * S - pad).toFixed(1)}px;width:${(b.w * S + pad * 2).toFixed(1)}px;height:${(b.h * S + pad * 2).toFixed(1)}px;animation:${sid} ${dur}s linear ${start.toFixed(3)}s both"></div>`;
  });
  const frame = `<div class="frame" style="${anim('slide', 0.9, start + 0.15)}">
    <div class="chrome"><i></i><i></i><i></i><div class="url">${esc(m.label ?? `os.amzcentric.com${m.url.replace(/^(\/tasks\/[0-9a-f]{4})[0-9a-f-]+$/i, "$1…")}`)}</div></div>
    <div class="view"><div class="page" style="animation:${id} ${dur}s linear ${start.toFixed(3)}s both">
      <img src="shots/${c.shot}.png" style="width:${FRAME.w}px">${spots}</div></div></div>`;
  sceneShell(dur, caption(start, c) + frame + `<div class="step">${esc(c.step)}</div>`);
}

// ── Scenes ──────────────────────────────────────────────────────────────
sceneShell(5.4, `<div class="center">
  <div class="newchip" style="${anim('pop', 0.8, 0.2)}">New in AmzCentric OS</div>
  <h1 style="${anim('up', 0.9, 0.6)}">Assign it. Talk about it. Never miss it.</h1>
  <p class="sub" style="${anim('up', 0.9, 1.1)}">Tasks for the whole team · a one-minute guide</p>
  <img class="logo-l" src="logo.png" style="${anim('pop', 0.9, 1.6)}"></div>`, 'hero');

{
  const s = t0;
  const roles = [
    ['Admins', 'Anyone on the brand', 'Brand managers, PPC and catalog managers'],
    ['Brand managers', 'Their own team', 'Whoever has them as “Reports to” in Settings → Team'],
    ['PPC & catalog managers', 'Themselves', 'And they can comment on and update their tasks'],
  ];
  let inner = `<div class="cap wide"><div class="eyebrow" style="${anim('up', 0.7, s + 0.2)}">[ Who can assign ]</div>
    <h2 style="${anim('up', 0.8, s + 0.4)}">Work goes to the right people.</h2></div><div class="roles">`;
  roles.forEach(([who, what, note], i) => {
    inner += `<div class="role" style="${anim('up', 0.7, s + 1.2 + i * 0.6)}"><em>${who}</em><b>${what}</b><span>${note}</span></div>`;
  });
  inner += `</div><p class="pfoot" style="${anim('up', 0.8, s + 3.4)}">Anyone who can open a task can comment on it, and a task only goes to someone who works on that brand.</p>`;
  sceneShell(8.4, inner);
}

appScene(10.0, {
  shot: 'newtask', step: '01 / 06', eyebrow: 'Assign', title: 'New task. Pick who it’s for.',
  body: 'My Tasks → New task. Choose the brand, then the person.',
  bullets: ['Only people you can assign are listed', 'Add a due date and priority', '“Assign to Ali”: he gets an email and a notification'],
  spots: [{ target: 'owner', at: 2.2 }, { target: 'button', at: 6.2 }],
});
appScene(8.4, {
  shot: 'email', step: '02 / 06', eyebrow: 'Email', title: 'They hear about it right away.',
  body: 'Assigned, @mentioned, replied to, or done: each one sends an email.',
  bullets: ['One click opens the task', 'Everyone can turn emails off in My Tasks'],
  spots: [{ target: 'card', at: 2.0 }, { target: 'btn', at: 5.0 }],
});
appScene(8.2, {
  shot: 'bell', step: '03 / 06', eyebrow: 'The bell', title: 'Everything lands under the bell.',
  body: 'Bottom of the sidebar. The red number is what you haven’t read.',
  bullets: ['Updates on its own every 30 seconds', 'Click one to open the task'],
  spots: [{ target: 'bell', at: 1.8 }, { target: 'panel', at: 4.4 }],
});
appScene(8.4, {
  shot: 'mention', step: '04 / 06', eyebrow: 'Talk on the task', title: 'Type @ to bring someone in.',
  body: 'Every task has its own conversation, like monday.com or ClickUp.',
  bullets: ['Owner, creator and everyone who replied are notified', '@mention anyone else who works on the brand'],
  spots: [{ target: 'box', at: 2.0 }, { target: 'list', at: 4.8 }],
});
appScene(9.4, {
  shot: 'task', step: '05 / 06', eyebrow: 'One place', title: 'The whole story, on the task.',
  body: 'Comments and every change in order: who assigned it, when it started, what was decided.',
  bullets: ['Start, Mark done, Edit or reassign', 'Mark done and whoever assigned it hears back'],
  spots: [{ target: 'thread', at: 2.0 }, { target: 'head', at: 6.0 }],
});
appScene(9.0, {
  shot: 'delegated', step: '06 / 06', eyebrow: 'Follow up', title: 'See what you’ve handed out.',
  body: 'My Tasks → Assigned by me.',
  bullets: ['Status, due date and replies at a glance', 'A morning email lists what’s overdue and due today'],
  spots: [{ target: 'tabs', at: 2.0 }, { target: 'list', at: 4.0 }, { target: 'prefs', at: 6.4 }],
});

{
  const s = t0;
  const msgs = [
    ['you', 'Assign Ali a task on Harbor & Pine: cut broad match bids 15% on the gift set by Friday. High priority.'],
    ['claude', 'Done. Assigned to Ali (PPC manager), due Fri, Dec 11, high priority. He’s been emailed.', 'create_task'],
    ['you', 'What did Ali say on that task?'],
    ['claude', 'Ali: “On it. I’ll cut them tonight and share the ACOS change tomorrow.” Sara replied to keep exact match as is.', 'get_task'],
  ];
  let chat = '';
  msgs.forEach(([who, text, tool], i) => {
    const at = s + 1.4 + i * 1.7;
    chat += `<div class="msg ${who}" style="${anim('up', 0.6, at)}">${tool ? `<i>${tool}</i>` : ''}${text}</div>`;
  });
  const inner = caption(s, {
    eyebrow: 'Claude connector', title: 'Or just ask Claude.',
    body: 'Admins and brand managers can assign from Claude, with the same rules as the app.',
    bullets: ['Say the name: “assign it to Ali”', 'Read or reply to a task’s conversation'],
  }) + `<div class="chat" style="${anim('slide', 0.9, s + 0.15)}"><div class="chathead">Claude · AmzCentric OS connector</div>${chat}</div>`;
  sceneShell(10.0, inner);
}

{
  const s = t0;
  const steps = [
    ['Assign', 'Pick the brand and the person'],
    ['Notify', 'Email and the bell, right away'],
    ['Discuss', 'Comments and @mentions on the task'],
    ['Done', 'Whoever assigned it hears back'],
  ];
  let inner = `<div class="cap wide dark"><div class="eyebrow" style="${anim('up', 0.7, s + 0.2)}">[ How it works ]</div>
    <h2 style="${anim('up', 0.8, s + 0.4)}">From assigned to done, in one place.</h2></div><div class="loop">`;
  steps.forEach(([n, d], i) => {
    inner += `<div class="lstep${i === 2 ? ' hot' : ''}" style="${anim('up', 0.7, s + 1.4 + i * 0.9)}"><em>${i + 1}</em><b>${n}</b><span>${d}</span></div>`;
    if (i < 3) inner += `<div class="arrow" style="${anim('fade', 0.5, s + 1.9 + i * 0.9)}">→</div>`;
  });
  inner += `<p class="foot" style="${anim('up', 0.8, s + 5.4)}">Keep updates on the task, so everyone sees them.</p>`;
  sceneShell(9.2, inner, 'navy');
}

sceneShell(6.2, `<div class="center">
  <h1 class="big" style="${anim('up', 0.9, t0 + 0.3)}">Less chasing. <span class="gold">More done.</span></h1>
  <img class="logo-l" src="logo.png" style="${anim('pop', 0.9, t0 + 1.2)}">
  <p class="sub" style="${anim('up', 0.8, t0 + 1.8)}">Start on My Tasks: os.amzcentric.com/tasks</p></div>`, 'hero');

const TOTAL = t0;
css.push(`@keyframes prog{from{transform:scaleX(0)}to{transform:scaleX(1)}}`);
const doc = `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="fonts/local.css"><style>
*{box-sizing:border-box;margin:0;padding:0}
html,body{width:1920px;height:1080px;overflow:hidden;background:#fff;font-family:Manrope,sans-serif;color:#334155}
.scene{position:absolute;inset:0;background:#fff}
.scene.hero{background:linear-gradient(180deg,#fff 0%,#fdeeda 52%,#fbb55a 100%)}
.scene.navy{background:#000f22;color:#c4cedb}
.center{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center}
.logo-xl{height:132px}.logo-l{height:84px;margin-top:56px}
.os-chip{margin-top:22px;background:#000f22;color:#fff;font:700 26px Montserrat;letter-spacing:.12em;padding:8px 18px;border-radius:8px}
.os-chip.sm{font-size:15px;padding:5px 10px;margin:12px 0 0}
h1{font:600 64px/1.1 Montserrat;color:#000f22;margin-top:56px;letter-spacing:-.01em}
h1.big{font-size:84px;max-width:1500px;margin:0}
.gold{color:#d4830f}
.sub{margin-top:22px;font-size:30px;color:#475569;font-weight:500}
.cap{position:absolute;left:120px;top:210px;width:600px}
.cap.wide{top:120px;width:1680px}
.eyebrow{font:700 22px Manrope;letter-spacing:.06em;color:#d4830f;text-transform:uppercase}
.dark .eyebrow{color:#f8a42e}
h2{font:600 60px/1.1 Montserrat;color:#000f22;margin-top:18px;letter-spacing:-.01em}
.dark h2{color:#fff}
.body{font-size:27px;line-height:1.5;margin-top:26px;color:#475569}
.bullet{display:flex;gap:16px;align-items:flex-start;font-size:24px;line-height:1.45;margin-top:22px;color:#1f2937;font-weight:600}
.tick{flex:none;width:28px;height:28px;border-radius:50%;background:#fef4e3;margin-top:3px;position:relative}
.tick::after{content:"";position:absolute;left:9px;top:6px;width:7px;height:12px;border:solid #d4830f;border-width:0 3px 3px 0;transform:rotate(45deg)}
.frame{position:absolute;left:${FRAME.x}px;top:${FRAME.y}px;width:${FRAME.w}px;border-radius:18px;overflow:hidden;box-shadow:0 30px 80px rgba(0,15,34,.22),0 0 0 1px rgba(0,15,34,.12);background:#fff}
.chrome{height:${FRAME.chrome}px;background:#f1f5f9;display:flex;align-items:center;gap:8px;padding:0 16px;border-bottom:1px solid rgba(0,15,34,.1)}
.chrome i{width:12px;height:12px;border-radius:50%;background:#cbd5e1}
.url{margin-left:18px;flex:1;max-width:560px;height:26px;border-radius:999px;background:#fff;font-size:14px;line-height:26px;padding:0 14px;color:#64748b;border:1px solid rgba(0,15,34,.1)}
.view{height:${VIEW_H}px;overflow:hidden;position:relative}
.page{position:relative}.page img{display:block}
.spot{position:absolute;border:3px solid #f8a42e;border-radius:16px;box-shadow:0 0 0 4000px rgba(0,15,34,.34),0 0 30px rgba(248,164,46,.6)}
.step{position:absolute;left:120px;bottom:84px;font:700 18px Manrope;letter-spacing:.14em;color:#94a3b8}
.flow{position:absolute;left:120px;top:360px;width:1680px;height:440px}
.src{position:absolute;left:0;width:560px;height:120px;border:1px solid rgba(0,15,34,.16);border-radius:18px;padding:22px 26px;box-shadow:0 2px 6px rgba(0,15,34,.07);background:#fff}
.src:nth-child(1){top:0}.src:nth-child(2){top:150px}.src:nth-child(3){top:300px}
.src b{display:block;font:700 26px Montserrat;color:#000f22}.src span{display:block;font-size:20px;margin-top:8px;color:#475569}
.src em{position:absolute;right:22px;top:22px;font-style:normal;font-weight:700;font-size:16px;background:#fef4e3;color:#b06a0c;padding:5px 12px;border-radius:999px}
.src.soon{opacity:.75}.src.soon em{background:#f1f5f9;color:#475569}
.wires{position:absolute;left:580px;top:-10px;width:300px;height:440px;overflow:visible}
.wires path{fill:none;stroke:#f8a42e;stroke-width:4}.wires .dash{stroke:#cbd5e1;stroke-dasharray:10 10}
.hub{position:absolute;left:900px;top:80px;width:620px;height:260px;border-radius:26px;background:#000f22;display:flex;flex-direction:column;align-items:center;justify-content:center;box-shadow:0 30px 70px rgba(0,15,34,.3)}
.hub img{height:58px;filter:brightness(0) invert(1)}
.hub span{margin-top:20px;font-size:22px;color:#c4cedb;font-weight:600}
.loop{position:absolute;left:120px;top:380px;width:1680px;display:flex;align-items:stretch;gap:0}
.lstep{flex:1;border-radius:20px;background:#081a2e;border:1px solid rgba(255,255,255,.12);padding:28px 26px;min-height:200px}
.lstep em{font:700 20px Montserrat;font-style:normal;color:#f8a42e}
.lstep b{display:block;font:700 34px Montserrat;color:#fff;margin-top:14px}
.lstep span{display:block;font-size:21px;line-height:1.4;margin-top:12px;color:#c4cedb}
.lstep.hot{background:#f8a42e;border-color:#f8a42e}.lstep.hot em,.lstep.hot b,.lstep.hot span{color:#000814}
.arrow{width:56px;display:flex;align-items:center;justify-content:center;font-size:36px;color:#7c93b3}
.back{position:absolute;left:120px;top:620px;width:1680px;height:70px}
.backline{position:absolute;left:150px;right:150px;top:0;height:46px;border:3px solid #2d527e;border-top:0;border-radius:0 0 18px 18px}
.back span{position:absolute;left:0;right:0;top:60px;text-align:center;font-size:22px;color:#8da0b8;font-weight:600}
.foot{position:absolute;left:120px;right:120px;top:820px;text-align:center;font:600 40px Montserrat;color:#fff}
.tips{position:absolute;left:120px;top:340px;width:1680px;display:grid;grid-template-columns:1fr 1fr;gap:28px}
.tip{border:1px solid rgba(0,15,34,.16);border-radius:20px;padding:32px 34px;box-shadow:0 2px 6px rgba(0,15,34,.07);border-left:6px solid #f8a42e}
.tip b{display:block;font:700 30px Montserrat;color:#000f22}.tip span{display:block;font-size:24px;line-height:1.45;margin-top:12px;color:#475569}
.pol{position:absolute;left:120px;top:360px;width:1680px;display:grid;grid-template-columns:repeat(5,1fr);gap:24px}
.rule{border:1px solid rgba(0,15,34,.16);border-radius:20px;padding:30px 28px;box-shadow:0 2px 6px rgba(0,15,34,.07);border-top:6px solid #f8a42e}
.rule b{display:block;font:700 26px Montserrat;color:#000f22}
.rule strong{display:inline-block;font:700 76px/1 Montserrat;color:#000f22;margin-top:22px}
.rule em{font-style:normal;font-size:22px;color:#64748b;margin-left:10px;font-weight:600}
.rule span{display:block;font-size:22px;margin-top:18px;color:#475569;font-weight:600}
.pfoot{position:absolute;left:120px;right:120px;top:720px;font-size:26px;color:#475569;font-weight:600}
.newchip{font:800 22px Montserrat;letter-spacing:.14em;text-transform:uppercase;color:#000814;background:#f8a42e;padding:10px 22px;border-radius:999px;box-shadow:0 10px 30px rgba(248,164,46,.35)}
.roles{position:absolute;left:120px;top:360px;width:1680px;display:grid;grid-template-columns:repeat(3,1fr);gap:28px}
.role{border:1px solid rgba(0,15,34,.16);border-radius:20px;padding:34px 32px;box-shadow:0 2px 6px rgba(0,15,34,.07);border-top:6px solid #f8a42e;min-height:300px}
.role em{font-style:normal;font:700 22px Manrope;letter-spacing:.06em;text-transform:uppercase;color:#d4830f}
.role b{display:block;font:700 42px/1.15 Montserrat;color:#000f22;margin-top:22px}
.role span{display:block;font-size:23px;line-height:1.45;margin-top:18px;color:#475569}
.chat{position:absolute;left:800px;top:178px;width:1010px;height:682px;border-radius:18px;background:#faf9f5;box-shadow:0 30px 80px rgba(0,15,34,.22),0 0 0 1px rgba(0,15,34,.12);padding:0 40px 30px;overflow:hidden}
.chathead{margin:0 -40px 34px;padding:0 24px;height:42px;line-height:42px;background:#f1f5f9;border-bottom:1px solid rgba(0,15,34,.1);font-size:15px;color:#64748b;font-weight:600}
.msg{font-size:25px;line-height:1.45;margin-top:22px;max-width:780px;color:#1f2937}
.msg.you{margin-left:auto;background:#ece9e1;border-radius:22px;padding:18px 24px;width:fit-content}
.msg.claude{padding:4px 4px}
.msg i{display:block;width:fit-content;font-style:normal;font:700 15px Manrope;color:#b06a0c;background:#fef4e3;border-radius:999px;padding:5px 12px;margin-bottom:12px}
.must{font:800 24px Montserrat;letter-spacing:.16em;text-transform:uppercase;color:#fff;background:#dc2626;padding:10px 22px;border-radius:999px;box-shadow:0 10px 30px rgba(220,38,38,.35)}
.progress{position:absolute;left:0;bottom:0;height:6px;width:100%;background:#f8a42e;transform-origin:0 50%;animation:prog ${TOTAL}s linear 0s both;z-index:10}
@keyframes up{from{opacity:0;transform:translateY(28px)}to{opacity:1;transform:none}}
@keyframes fade{from{opacity:0}to{opacity:1}}
@keyframes pop{from{opacity:0;transform:scale(.92)}to{opacity:1;transform:none}}
@keyframes slide{from{opacity:0;transform:translateX(70px)}to{opacity:1;transform:none}}
@keyframes slideR{from{opacity:0;transform:translateX(-50px)}to{opacity:1;transform:none}}
${css.join('\n')}
</style></head><body>${html.join('\n')}<div class="progress"></div>
<script>window.TOTAL=${TOTAL};window.seek=t=>{for(const a of document.getAnimations()){a.pause();a.currentTime=t*1000}};</script></body></html>`;
fs.writeFileSync(path.join(V, 'index.html'), doc);
console.log('total seconds', TOTAL.toFixed(1));
