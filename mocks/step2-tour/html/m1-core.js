
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
let HANDLERS = [];
let TOUR_TITLE = 'Step 2: tabs and calendar';
let TOUR_STEPS = [];
const SCR = {};
function on(fn) { HANDLERS.push(fn); return `onclick="R(${HANDLERS.length - 1},event)"`; }
function R(i, ev) { if (ev) ev.stopPropagation(); const keep = HANDLERS[i](ev); if (keep !== false) render(); }

const ICON = {
  cal: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  students: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.5 3.4-5.5 6.5-5.5s5.7 2 6.5 5.5"/><circle cx="17" cy="9" r="2.5"/><path d="M16 14.6c2.6.1 4.6 1.8 5.3 4.6"/>',
  chat: '<path d="M4 5h16v11H9l-5 4z"/>',
  find: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l5 5"/>',
  me: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1-4.5 4.2-6.5 8-6.5s7 2 8 6.5"/>',
};
const svg = (k) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ICON[k]}</svg>`;
const TABNAME = { cal: 'Calendar', students: 'Students', chat: 'Chat', find: 'Find', me: 'Me' };

const S = { pid: 'a', stack: [], ov: null, toast: null, done: {}, chats: {}, mode: 'phone', form: {}, findF: {}, studentChip: 'all', chatF: 'all', search: '', drafts: {} };
const P = () => PEOPLE[S.pid];
const curScr = () => S.stack[S.stack.length - 1];

function rootOf(t, pid = S.pid) {
  const p = PEOPLE[pid];
  if (t === 'cal') return { s: 'cal', tab: 'cal', view: p.def, arg: defArg(p.def), filter: 'all' };
  return { s: t, tab: t };
}
function setPerson(pid, mode) { S.pid = pid; S.mode = mode || 'phone'; S.stack = [rootOf('cal', pid)]; S.ov = null; S.toast = null; S.studentChip = 'all'; S.chatF = 'all'; S.search = ''; S.findF = {}; document.getElementById('panel').classList.remove('open'); }
function push(scr) { S.ov = null; S.toast = null; scr.tab = scr.tab || curScr().tab; S.stack.push(scr); }
function replace(scr) { S.ov = null; S.toast = null; scr.tab = scr.tab || curScr().tab; S.stack[S.stack.length - 1] = scr; }
function back() { S.ov = null; S.toast = null; if (S.stack.length > 1) S.stack.pop(); }
function goTab(t) { S.ov = null; S.toast = null; S.stack = [rootOf(t)]; S.search = ''; }
let toastTimer = null;
function toast(msg) { S.ov = null; S.toast = msg; clearTimeout(toastTimer); toastTimer = setTimeout(() => { S.toast = null; render(); }, 2800); }
function sheet(build) { S.ov = { kind: 'sheet', build }; }
function dialog(build) { S.ov = { kind: 'dlg', build }; }
const isDone = (id) => { const d = S.done[S.pid] || new Set(); if (d.has(id)) return true; const m = /^(inv:new\d+)@/.exec(id); return !!m && [...d].some((x) => x.startsWith(m[1] + '@')); };
function markDone(id) { (S.done[S.pid] = S.done[S.pid] || new Set()).add(id); }

const btn = (label, fn, kind = '') => `<button class="btn ${kind}" ${on(fn)}>${esc(label)}</button>`;
const mini = (label, fn, kind = '') => `<button class="mini ${kind}" ${on(fn)}>${esc(label)}</button>`;
const btns = (...b) => `<div class="btns">${b.join('')}</div>`;
const sec = (t) => `<div class="sec">${esc(t)}</div>`;
const para = (t, ink) => `<div class="p ${ink ? 'ink' : ''}">${esc(t)}</div>`;
const ban = (t, ok) => `<div class="ban ${ok ? 'ok' : ''}">${esc(t)}</div>`;
const initials = (n) => n.replace(/^Coach /, '').split(/\s+/).filter((w) => /^[A-Za-z0-9]/.test(w)).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
const av = (n, l) => photoAv(n, l);
function row(title, sub, fn, o = {}) {
  return `<button class="row" ${on(fn)}>${o.avatar ? av(o.avatar) : ''}<div class="m"><b style="${o.color ? 'color:' + o.color : ''}${o.bold ? ';font-weight:700' : ''}">${esc(title)}</b>${[].concat(sub || []).map((s) => `<small style="${/^Not paid/.test(s) ? 'color:#b91c1c;font-weight:600' : ''}">${esc(s)}</small>`).join('')}</div>${o.right ? `<small style="color:#6b7280;font-size:12px">${esc(o.right)}</small>` : ''}${o.badge ? `<span class="badge">${o.badge}</span>` : ''}<span class="arr">›</span></button>`;
}
const listOf = (rows) => `<div class="list">${rows.join('')}</div>`;
const kv = (k, v) => `<div class="kv"><span>${esc(k)}</span><b>${esc(v)}</b></div>`;
const chipRow = (items) => `<div class="chips">${items.map(([l, fn, onn]) => `<button class="chip ${onn ? 'on' : ''}" ${on(fn)}>${esc(l)}</button>`).join('')}</div>`;
const segRow = (items) => `<div class="seg">${items.map(([l, fn, onn]) => `<button class="${onn ? 'on' : ''}" ${on(fn)}>${esc(l)}</button>`).join('')}</div>`;
function opt(label, onn, fn, ck) { return `<button class="opt ${ck ? 'ck' : ''} ${onn ? 'on' : ''}" ${on(fn)}><i></i><span>${esc(label)}</span></button>`; }
function sw(label, onn, fn, sub) { return `<button class="row" ${on(fn)}><div class="m"><b>${esc(label)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</div><span style="width:51px;height:31px;border-radius:16px;background:${onn ? '#34c759' : '#e5e7eb'};display:flex;align-items:center;padding:2px;justify-content:${onn ? 'flex-end' : 'flex-start'};flex:none"><span style="width:27px;height:27px;border-radius:14px;background:#fff;display:block;box-shadow:0 1px 3px rgba(0,0,0,.25)"></span></span></button>`; }
function fld(label, value, ph, key, type) {
  const ty = type === 'date' ? 'type="date" min="2026-11-30" max="2027-11-30"' : type === 'time' ? 'type="time" step="900"' : type === 'num' ? 'inputmode="decimal"' : 'type="text"';
  const inp = key ? `<input ${ty} value="${esc(value || '')}" placeholder="${esc(ph || '')}" oninput="S.form['${key}']=this.value" onchange="S.form['${key}']=this.value">` : `<div class="fake" style="color:${value ? '#1f2328' : '#9ca3af'}">${esc(value || ph || '')}</div>`;
  return `<div class="fld">${label ? `<label>${esc(label)}</label>` : ''}${inp}</div>`;
}

function tabBar() {
  return `<div class="tabs">${P().tabs.map((t) => { const b = tabBadge(t); return `<button class="tab ${curScr().tab === t ? 'on' : ''}" ${on(() => goTab(t))}>${svg(t)}<span>${TABNAME[t]}</span>${b ? `<span class="badge">${b}</span>` : ''}</button>`; }).join('')}</div>`;
}

function renderPhone() {
  const cur = curScr(), spec = SCR[cur.s](cur);
  const backBtn = S.stack.length > 1 ? `<button class="chev" ${on(back)} aria-label="Back">‹</button>` : '';
  const right = (spec.right || []).concat(spec.fab ? [['+', spec.fab]] : []).map(([l, fn]) => `<button class="ib" ${l === '+' ? 'style="font-size:28px;line-height:1;padding:0 4px" aria-label="Add"' : ''} ${on(fn)}>${esc(l)}</button>`).join('');
  let ov = '';
  if (S.ov) {
    const inner = S.ov.build();
    ov = S.ov.kind === 'sheet' ? `<div class="ov" ${on(() => { S.ov = null; })}><div class="sheet" onclick="event.stopPropagation()"><button class="shx" ${on(() => { S.ov = null; })}>Close</button>${inner}</div></div>`
      : `<div class="ov center" ${on(() => { S.ov = null; })}><div class="dlg" onclick="event.stopPropagation()">${inner}</div></div>`;
  }
  return `<div class="phone ${S.kb ? 'kb' : ''}"><div class="sb"><span>4:25</span><span>100%</span></div>
  <div class="hd">${backBtn}${spec.avatar ? `<div style="margin-right:10px;display:flex;${spec.titleTap ? 'cursor:pointer' : ''}" ${spec.titleTap ? on(spec.titleTap) : ''}>${av(spec.avatar)}</div>` : ''}<div class="t ${spec.big && S.stack.length === 1 ? 'big' : ''}" ${spec.titleTap ? on(spec.titleTap) + ' style="cursor:pointer"' : ''}><b>${esc(spec.title)}</b>${spec.sub ? `<small>${esc(spec.sub)}</small>` : ''}</div>${right}</div>
  <div class="body" id="scroller">${spec.body}</div>${spec.footer || ''}${tabBar()}
${ov}${S.toast ? `<div class="toast">${esc(S.toast)}</div>` : ''}</div>`;
}

let lastNote = '';
function renderPanel() {
  const rows = PIDS.map((pid) => `<button class="who ${S.pid === pid && S.mode === 'phone' ? 'on' : ''}" ${on(() => setPerson(pid))}><b>${esc(PEOPLE[pid].name)} · ${esc(PEOPLE[pid].role)}</b><span>${esc(TAB_LINE[pid].replace(/^[^:]+: /, ''))}</span></button>`).join('');
  const web = `<button class="who ${S.mode === 'web' ? 'on' : ''}" ${on(() => setPerson('a', 'web'))}><b>Website · Alex’s week</b><span>Same tabs as a sidebar. Shown once, since only the layout differs.</span></button>`;
  const steps = TOUR_STEPS.length ? `<div class="sec" style="margin-top:12px">Try these</div>${TOUR_STEPS.map(([l, fn], i) => `<button class="who" ${on(() => { fn(); document.getElementById('panel').classList.remove('open'); })}><b>${i + 1}. ${esc(l)}</b></button>`).join('')}` : '';
  return `<button class="mini s closeP" onclick="togglePanel()">Close</button><h1>${esc(TOUR_TITLE)}</h1><div class="muted">A short tour. “Now” is Mon, Nov 30, 2026, 4:25 PM. Pick a person.</div>${rows}${web}<div class="muted" style="margin-top:10px">Kids have no login. Everything about a kid goes to the parent’s account.</div>${steps}${lastNote ? `<div class="note">${esc(lastNote)}</div>` : ''}`;
}

function render() {
  HANDLERS = [];
  S.kb = false;
  const st = document.getElementById('stage');
  const sc = document.getElementById('scroller');
  const keepScroll = sc && render.lastKey === JSON.stringify(curScr()) ? sc.scrollTop : 0;
  if (S.mode === 'web' && (S.stack.length > 1 || S.ov)) S.mode = 'phone';
  if (S.mode === 'web') { st.innerHTML = renderWeb(); lastNote = 'Website: the same tabs as a sidebar on the left. Coaches start on Week here; everything else matches the iPhone.'; }
  else { const spec = SCR[curScr().s](curScr()); lastNote = spec.note || ''; HANDLERS = []; st.innerHTML = renderPhone(); }
  document.getElementById('panel').innerHTML = renderPanel();
  const sc2 = document.getElementById('scroller');
  if (sc2) sc2.scrollTop = keepScroll;
  render.lastKey = JSON.stringify(curScr());
}
document.addEventListener('focusin', (e) => { if (window.innerWidth <= 820 && e.target.matches('.phone input, .phone textarea')) { S.kb = true; const ph = document.querySelector('.phone'); if (ph) ph.classList.add('kb'); } });
document.addEventListener('focusout', () => { setTimeout(() => { if (!document.activeElement || !document.activeElement.matches('.phone input, .phone textarea')) { S.kb = false; const ph = document.querySelector('.phone'); if (ph) ph.classList.remove('kb'); } }, 100); });
if (window.visualViewport) { const vvFix = () => { const v = window.visualViewport, r = document.documentElement.style; r.setProperty('--vh', v.height + 'px'); r.setProperty('--vt', v.offsetTop + 'px'); }; window.visualViewport.addEventListener('resize', vvFix); window.visualViewport.addEventListener('scroll', vvFix); }
function togglePanel() { document.getElementById('panel').classList.toggle('open'); render(); }
