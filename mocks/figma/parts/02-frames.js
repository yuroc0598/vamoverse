const WHO = { a: 'Coach Alex', e: 'Emma', d: 'Dave', s: 'Sam', n: 'New parent' };
const AREAS = ['Calendar', 'Days & months', 'Sessions', 'Students', 'Chat', 'Find & book', 'Me', 'Pop-ups'];
const grp = (pid, area) => `${WHO[pid]} · ${area}`;
function groupRank(g) {
  const specials = ['Sign up', 'Sign in', 'Pop-up messages'];
  if (specials.includes(g)) return 1000 + specials.indexOf(g);
  const keys = Object.keys(WHO);
  for (let i = 0; i < keys.length; i++) {
    const w = WHO[keys[i]] + ' · ';
    if (g.startsWith(w)) return i * 20 + AREAS.indexOf(g.slice(w.length));
  }
  return 2000;
}

function statusBar(f) {
  const sb = A(f, B('h', { pad: [14, 28, 8, 28], name: 'Status bar' }), { fill: true });
  A(sb, T('9:41', { w: 's', size: 15 }));
  spacer(sb);
  A(sb, T('100%', { size: 12, w: 'm' }));
}

function iconBtn(p, name, to, badge) {
  const b = A(p, B('h', { gap: 2, pad: [6, 6, 6, 6], name: 'Tap · ' + name }));
  A(b, icon(name, C.ink));
  if (badge) A(b, pill(String(badge)));
  L(b, to);
  return b;
}

function textBtn(p, label, to, color = C.acc, o = {}) {
  const b = A(p, B('h', { pad: o.pad || [6, 4], name: 'Tap · ' + label, main: o.center ? 'CENTER' : 'MIN' }), { fill: !!o.fill });
  A(b, T(label, { size: o.size || 15, w: 'm', color }));
  L(b, to);
  return b;
}

const TABS = { cal: ['Calendar', 'cal'], students: ['Students', 'users'], chat: ['Chat', 'chat'], find: ['Find', 'search'], me: ['Me', 'me'] };

function tabBar(f, pid, active) {
  const bar = A(f, B('h', { pad: [8, 4, 26, 4], name: 'Tab bar', fill: C.white }), { fill: true });
  topLine(bar);
  for (const t of PEOPLE[pid].tabs) {
    const on = t === active;
    const it = A(bar, B('v', { gap: 3, cross: 'CENTER', name: 'Tap · tab ' + TABS[t][0] }), { fill: true });
    const top = A(it, B('h', { gap: 2 }));
    A(top, icon(TABS[t][1], on ? C.acc : C.sub));
    const badge = tabBadge(pid, t);
    if (badge) A(top, pill(String(badge)));
    A(it, T(TABS[t][0], { size: 11, w: on ? 's' : 'm', color: on ? C.acc : C.sub }));
    L(it, tabRoot(pid, t));
  }
}

function screen(id, o) {
  const f = figma.createFrame();
  f.name = o.name || id;
  f.resize(W, H);
  f.layoutMode = 'VERTICAL';
  f.primaryAxisSizingMode = 'FIXED';
  f.counterAxisSizingMode = 'FIXED';
  f.itemSpacing = 0;
  f.fills = [solid(C.white)];
  f.clipsContent = true;
  statusBar(f);
  const hd = A(f, B('h', { pad: [4, 12, 10, o.back ? 6 : 16], gap: 4, name: 'Header' }), { fill: true });
  if (o.back) iconBtn(hd, 'back', o.back === true ? 'BACK' : o.back);
  const tb = A(hd, B('v', { gap: 2, name: 'Title' }), { fill: true });
  A(tb, T(o.title, { size: o.big ? 28 : 17, w: o.big ? 'b' : 's' }), { fill: true });
  if (o.sub) A(tb, T(o.sub, { size: 13, color: C.sub }), { fill: true });
  for (const r of o.right || []) {
    if (r.text) textBtn(hd, r.text, r.to);
    else iconBtn(hd, r.icon, r.to, r.badge);
  }
  const body = A(f, B('v', { pad: [6, 16, 28, 16], gap: 12, name: 'Body' }), { fill: true });
  body.layoutSizingVertical = 'FILL';
  body.clipsContent = true;
  body.overflowDirection = 'VERTICAL';
  if (o.footer) {
    const ft = A(f, B('v', { pad: [10, 16, o.tabs ? 10 : 30, 16], gap: 8, name: 'Footer', fill: C.white }), { fill: true });
    topLine(ft);
    o.footer(ft);
  }
  if (o.tabs) tabBar(f, o.tabs, o.active);
  place(id, f, o.group, o.note);
  return { f, body };
}

function overlayBase(id, name) {
  const f = figma.createFrame();
  f.name = name;
  f.resize(W, H);
  f.layoutMode = 'VERTICAL';
  f.primaryAxisSizingMode = 'FIXED';
  f.counterAxisSizingMode = 'FIXED';
  f.fills = [solid('#000000', 0.35)];
  f.clipsContent = true;
  f.counterAxisAlignItems = 'CENTER';
  return f;
}

function sheet(id, o, build) {
  ref(id, () => {
    const f = overlayBase(id, 'Sheet · ' + o.title);
    const dim = A(f, B('v', { name: 'Tap · close' }), { fill: true });
    dim.layoutGrow = 1;
    L(dim, 'CLOSE');
    const sh = A(f, B('v', { gap: 10, pad: [18, 16, 34, 16], fill: C.white, name: 'Sheet' }), { fill: true });
    sh.topLeftRadius = 20; sh.topRightRadius = 20;
    A(sh, T(o.title, { size: 17, w: 's' }), { fill: true });
    if (o.text) A(sh, T(o.text, { size: 14, color: C.sub, lh: 20 }), { fill: true });
    build(sh);
    place(id, f, o.group, o.note);
    return f;
  });
  return { ov: id };
}

function dialog(id, o) {
  ref(id, () => {
    const f = overlayBase(id, 'Dialog · ' + o.title);
    const top = A(f, B('v', { name: 'Tap · close' }), { fill: true });
    top.layoutGrow = 1;
    L(top, 'CLOSE');
    const card = A(f, B('v', { gap: 12, pad: 20, fill: C.white, r: 16, name: 'Dialog' }));
    card.counterAxisSizingMode = 'FIXED';
    card.resize(330, 100);
    card.primaryAxisSizingMode = 'AUTO';
    A(card, T(o.title, { size: 17, w: 's' }), { fill: true });
    if (o.text) A(card, T(o.text, { size: 15, color: C.ink, lh: 21 }), { fill: true });
    for (const [label, to, kind] of o.buttons) btn(card, label, to, kind || 'primary');
    const bottom = A(f, B('v', { name: 'Tap · close' }), { fill: true });
    bottom.layoutGrow = 1;
    L(bottom, 'CLOSE');
    place(id, f, o.group, o.note);
    return f;
  });
  return { ov: id };
}

function toast(text) {
  const id = 'toast:' + text;
  ref(id, () => {
    const f = B('h', { pad: [14, 18], r: 14, fill: C.dark, gap: 10, name: 'Toast · ' + text });
    f.counterAxisSizingMode = 'AUTO';
    A(f, icon('check', C.white, 18));
    const t = A(f, T(text, { size: 15, w: 'm', color: C.white, lh: 20 }));
    if (text.length > 34) { t.resize(260, 20); t.textAutoResize = 'HEIGHT'; }
    L(f, 'CLOSE');
    place(id, f, 'Pop-up messages', 'Tap to close.');
    return f;
  });
  return { ov: id };
}
const swap = (x) => ({ swap: x.ov });
const swapToast = (text) => swap(toast(text));

function sec(p, title) { return A(p, T(title, { size: 13, w: 's', color: C.sub }), { fill: true }); }
function para(p, text, o = {}) { return A(p, T(text, { size: o.size || 14, color: o.color || C.sub, lh: o.lh || 20, w: o.w }), { fill: true }); }
function card(p, o = {}) {
  return A(p, B('v', { gap: o.gap == null ? 6 : o.gap, pad: o.pad || [12, 14], fill: o.fill || C.white, stroke: o.stroke === false ? null : (o.strokeC || C.line), r: 12, dash: o.dash, name: o.name || 'Card' }), { fill: true });
}
function banner(p, text, fill = C.accSoft) { const c = card(p, { fill, stroke: false }); A(c, T(text, { size: 14, w: 'm', lh: 20 }), { fill: true }); return c; }

function initials(name) { return name.replace(/^Coach /, '').split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase(); }
function avatar(name, size = 36) {
  const a = B('h', { main: 'CENTER', cross: 'CENTER', fill: C.soft, r: size / 2, name: 'Avatar' });
  fix(a, size, size);
  A(a, T(initials(name), { size: size > 40 ? 18 : 13, w: 's', color: C.sub }));
  return a;
}

function row(p, title, sub, to, o = {}) {
  const r = A(p, B('h', { gap: 12, pad: [12, 14], fill: o.fill || C.white, stroke: C.line, r: 12, name: 'Tap · ' + title }), { fill: true });
  if (o.avatar) A(r, avatar(o.avatar));
  const v = A(r, B('v', { gap: 2 }), { fill: true });
  A(v, T(title, { w: o.weight || 'm', size: 15, color: o.color || C.ink, lh: 20 }), { fill: true });
  for (const s of [].concat(sub || [])) A(v, T(s, { size: 13, color: C.sub, lh: 18 }), { fill: true });
  if (o.right) A(r, T(o.right, { size: 12, color: C.sub }));
  if (o.badge) A(r, pill(String(o.badge)));
  A(r, T('›', { size: 20, color: C.faint }));
  L(r, to);
  return r;
}

function chips(p, items) {
  const w = A(p, B('h', { gap: 8, name: 'Chips' }), { fill: true });
  w.layoutWrap = 'WRAP';
  w.counterAxisSpacing = 8;
  for (const [label, to, on] of items) {
    const c = A(w, B('h', { pad: [7, 12], r: 16, fill: on ? C.dark : C.white, stroke: on ? null : C.line, name: 'Tap · ' + label }));
    A(c, T(label, { size: 13, w: 'm', color: on ? C.white : C.ink }));
    L(c, to);
  }
  return w;
}

function seg(p, items) {
  const s = A(p, B('h', { gap: 2, pad: 3, fill: C.soft, r: 10, name: 'Views' }), { fill: true });
  for (const [label, to, on] of items) {
    const it = A(s, B('h', { pad: [7, 4], r: 8, fill: on ? C.white : null, main: 'CENTER', name: 'Tap · ' + label }), { fill: true });
    A(it, T(label, { size: 13, w: on ? 's' : 'm', color: on ? C.ink : C.sub }));
    L(it, to);
  }
  return s;
}

function field(p, label, value, o = {}) {
  const w = A(p, B('v', { gap: 6, name: 'Field · ' + label }), { fill: true });
  if (label) A(w, T(label, { size: 13, w: 'm', color: C.sub }), { fill: true });
  const box = A(w, B('h', { pad: [12, 12], r: 10, stroke: C.line, fill: C.white, gap: 8, name: o.to ? 'Tap · ' + label : 'Input' }), { fill: true });
  if (o.iconName) A(box, icon(o.iconName, C.faint, 18));
  A(box, T(value || o.placeholder || '', { size: 15, color: value ? C.ink : C.faint, lh: 21 }), { fill: true });
  if (o.action) mini(box, o.action[0], o.action[1], true);
  if (o.to) L(box, o.to);
  return w;
}

function kv(p, label, value) {
  const r = A(p, B('h', { gap: 12 }), { fill: true });
  A(r, T(label, { size: 14, color: C.sub }));
  A(r, T(value, { size: 14, w: 'm', align: 'RIGHT' }), { fill: true });
  return r;
}

function bubble(p, from, text, me, showName) {
  const r = A(p, B('h', { main: me ? 'MAX' : 'MIN', name: 'Message' }), { fill: true });
  const b = A(r, B('v', { pad: [8, 12], r: 16, fill: me ? C.dark : C.soft, gap: 2 }));
  if (showName && !me) A(b, T(from, { size: 12, w: 's', color: C.sub }));
  const t = A(b, T(text, { size: 15, color: me ? C.white : C.ink, lh: 20 }));
  const est = Math.min(250, Math.max(30, text.length * 7.6));
  t.resize(est, 20);
  t.textAutoResize = 'HEIGHT';
  return r;
}

function composer(ft, draft, to) {
  const r = A(ft, B('h', { gap: 8 }), { fill: true });
  const inp = A(r, B('h', { pad: [10, 14], r: 20, fill: C.soft, name: 'Message box' }), { fill: true });
  A(inp, T(draft || 'Message', { size: 15, color: draft ? C.ink : C.faint }), { fill: true });
  mini(r, 'Send', to);
}

function codeBoxes(p, digits) {
  const r = A(p, B('h', { gap: 8, name: 'Code' }), { fill: true });
  for (const d of digits) { const b = A(r, B('h', { main: 'CENTER', cross: 'CENTER', stroke: C.line, r: 10 })); fix(b, 46, 54); A(b, T(d, { size: 22, w: 's' })); }
}
