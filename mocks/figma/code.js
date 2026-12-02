const W = 390, H = 844, TODAY = '2026-11-29', D0 = '2026-11-29', D1 = '2026-12-12', NOWMIN = 581;
const HOL0 = '2026-12-24', HOL1 = '2027-01-01';
const WINTER = ['2026-12-21', '2026-12-22', '2026-12-23'];
const MONTHS = ['2026-09', '2026-10', '2026-11', '2026-12', '2027-01', '2027-02', '2027-03', '2027-04', '2027-05'];
const C = {
  ink: '#1f2328', sub: '#6b7280', faint: '#9ca3af', line: '#e5e7eb', soft: '#f3f4f6', white: '#ffffff', dark: '#111827',
  acc: '#c2410c', accSoft: '#fff1e8', red: '#b91c1c', green: '#15803d',
  teach: '#dcefe3', teachInk: '#14532d', mine: '#dbe8fb', mineInk: '#1e3a8a', kid: '#efe1fb', kidInk: '#581c87',
};
const F = { r: { family: 'Inter', style: 'Regular' }, m: { family: 'Inter', style: 'Medium' }, s: { family: 'Inter', style: 'Semi Bold' }, b: { family: 'Inter', style: 'Bold' } };

function hex(h) { return { r: parseInt(h.slice(1, 3), 16) / 255, g: parseInt(h.slice(3, 5), 16) / 255, b: parseInt(h.slice(5, 7), 16) / 255 }; }
function solid(h, o) { return o == null ? { type: 'SOLID', color: hex(h) } : { type: 'SOLID', color: hex(h), opacity: o }; }

const pad2 = (n) => String(n).padStart(2, '0');
function s2d(s) { const [y, m, d] = s.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); }
function d2s(d) { return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`; }
function addD(s, n) { const d = s2d(s); d.setUTCDate(d.getUTCDate() + n); return d2s(d); }
const dow = (s) => s2d(s).getUTCDay();
const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const WDL = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MO = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MOL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const mon = (s) => s2d(s).getUTCMonth(), dd = (s) => s2d(s).getUTCDate(), yr = (s) => s2d(s).getUTCFullYear();
const dShort = (s) => `${WD[dow(s)]}, ${MO[mon(s)]} ${dd(s)}`;
const dLong = (s) => `${WDL[dow(s)]}, ${MOL[mon(s)]} ${dd(s)}`;
const dTitle = (s) => s === TODAY ? `Today · ${dShort(s)}` : s === addD(TODAY, 1) ? `Tomorrow · ${dShort(s)}` : dLong(s);
function tm(m) { let h = Math.floor(m / 60); const mi = m % 60, ap = h >= 12 ? 'PM' : 'AM'; h = h % 12 || 12; return mi ? `${h}:${pad2(mi)} ${ap}` : `${h} ${ap}`; }
function tmr(a, b) { const A = tm(a), B2 = tm(b); return A.slice(-2) === B2.slice(-2) ? `${A.slice(0, -3)}–${B2}` : `${A}–${B2}`; }
const money = (n) => '$' + (Number.isInteger(n) ? String(n) : n.toFixed(2));
const cardFee = (p) => Math.round(((p + 0.3) / (1 - 0.029) - p) * 100) / 100;
const inDrawn = (d) => d >= D0 && d <= D1;
const DAYS_END = '2026-12-05';
const inDays = (d) => d >= D0 && d <= DAYS_END;

let PAGE, PARTS;
const REG = new Map(), QUEUE = [], LINKS = [], PLACED = [], ICONS = {}, COMP = {};

function ref(id, build) { if (!REG.has(id)) { REG.set(id, { build, node: null }); QUEUE.push(id); } return id; }
function L(node, to) { if (to == null || to === false || to === '') throw new Error('Missing link on ' + node.name); LINKS.push([node, to]); return node; }
function place(id, frame, group, note) { PLACED.push({ id, frame, group: group || 'Other', note }); const r = REG.get(id); if (r) r.node = frame; }

function T(s, o = {}) {
  const t = figma.createText();
  t.fontName = F[o.w || 'r'];
  t.fontSize = o.size || 15;
  t.characters = String(s);
  t.fills = [solid(o.color || C.ink)];
  if (o.align) t.textAlignHorizontal = o.align;
  if (o.lh) t.lineHeight = { value: o.lh, unit: 'PIXELS' };
  if (o.strike) t.textDecoration = 'STRIKETHROUGH';
  return t;
}

function B(dir, o = {}) {
  const f = figma.createFrame();
  f.name = o.name || 'box';
  f.layoutMode = dir === 'h' ? 'HORIZONTAL' : 'VERTICAL';
  f.itemSpacing = o.gap || 0;
  const p = o.pad == null ? [0, 0, 0, 0] : typeof o.pad === 'number' ? [o.pad, o.pad, o.pad, o.pad] : o.pad.length === 2 ? [o.pad[0], o.pad[1], o.pad[0], o.pad[1]] : o.pad;
  f.paddingTop = p[0]; f.paddingRight = p[1]; f.paddingBottom = p[2]; f.paddingLeft = p[3];
  f.fills = o.fill ? [solid(o.fill, o.op)] : [];
  if (o.r) f.cornerRadius = o.r;
  if (o.stroke) { f.strokes = [solid(o.stroke)]; f.strokeWeight = 1; f.strokeAlign = 'INSIDE'; if (o.dash) f.dashPattern = [4, 3]; }
  f.primaryAxisSizingMode = 'AUTO';
  f.counterAxisSizingMode = 'AUTO';
  f.primaryAxisAlignItems = o.main || 'MIN';
  f.counterAxisAlignItems = o.cross || (dir === 'h' ? 'CENTER' : 'MIN');
  f.clipsContent = false;
  return f;
}

function A(parent, child, o = {}) {
  parent.appendChild(child);
  if (o.fill) child.layoutSizingHorizontal = 'FILL';
  if (o.grow) child.layoutGrow = 1;
  return child;
}

function fix(f, w, h) { f.primaryAxisSizingMode = 'FIXED'; f.counterAxisSizingMode = 'FIXED'; f.resize(w, h); return f; }
function fixW(f, w) { f.counterAxisSizingMode = 'FIXED'; f.resize(w, Math.max(1, f.height)); f.primaryAxisSizingMode = 'AUTO'; return f; }
function topLine(f) { f.strokes = [solid(C.line)]; f.strokeAlign = 'INSIDE'; f.strokeTopWeight = 1; f.strokeRightWeight = 0; f.strokeBottomWeight = 0; f.strokeLeftWeight = 0; }
function spacer(p) { const s = A(p, B('h', { name: 'space' }), { fill: true }); return s; }

const SVG = {
  cal: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.5 3.4-5.5 6.5-5.5s5.7 2 6.5 5.5"/><circle cx="17" cy="9" r="2.5"/><path d="M16 14.6c2.6.1 4.6 1.8 5.3 4.6"/>',
  chat: '<path d="M4 5h16v11H9l-5 4z"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l5 5"/>',
  me: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1-4.5 4.2-6.5 8-6.5s7 2 8 6.5"/>',
  bell: '<path d="M6 16V11a6 6 0 1112 0v5l2 2H4z"/><path d="M10 20a2 2 0 004 0"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01"/>',
  back: '<path d="M15 5l-7 7 7 7"/>',
  left: '<path d="M15 5l-7 7 7 7"/>',
  right: '<path d="M9 5l7 7-7 7"/>',
  down: '<path d="M6 9l6 6 6-6"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7"/>',
};

function icon(name, color, size = 22) {
  const k = `${name}|${color}|${size}`;
  if (!ICONS[k]) {
    const svg = `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${SVG[name]}</svg>`;
    const n = figma.createNodeFromSvg(svg);
    const comp = figma.createComponentFromNode(n);
    comp.name = `Icon / ${name} / ${color}`;
    PARTS.appendChild(comp);
    comp.x = Object.keys(ICONS).length * 40; comp.y = 600;
    ICONS[k] = comp;
  }
  return ICONS[k].createInstance();
}

function pill(text, fill = C.red) { const p = B('h', { pad: [1, 6], fill, r: 9, name: 'Badge' }); A(p, T(text, { size: 11, w: 's', color: C.white })); return p; }

const BTN_STYLE = {
  primary: { fill: C.dark, ink: C.white, pad: [13, 16], size: 15 },
  secondary: { fill: C.white, stroke: C.line, ink: C.ink, pad: [13, 16], size: 15 },
  danger: { fill: C.white, stroke: C.line, ink: C.red, pad: [13, 16], size: 15 },
  mini: { fill: C.dark, ink: C.white, pad: [7, 12], size: 13 },
  miniLight: { fill: C.white, stroke: C.line, ink: C.ink, pad: [7, 12], size: 13 },
};

function makeBtn(kind) {
  const st = BTN_STYLE[kind];
  const c = figma.createComponent();
  c.name = 'Button / ' + kind;
  c.layoutMode = 'HORIZONTAL';
  c.primaryAxisAlignItems = 'CENTER';
  c.counterAxisAlignItems = 'CENTER';
  c.primaryAxisSizingMode = 'AUTO';
  c.counterAxisSizingMode = 'AUTO';
  c.paddingTop = c.paddingBottom = st.pad[0];
  c.paddingLeft = c.paddingRight = st.pad[1];
  c.cornerRadius = kind.startsWith('mini') ? 9 : 12;
  c.fills = [solid(st.fill)];
  if (st.stroke) { c.strokes = [solid(st.stroke)]; c.strokeWeight = 1; }
  const t = T('Button', { w: 's', size: st.size, color: st.ink });
  c.appendChild(t);
  const key = c.addComponentProperty('Label', 'TEXT', 'Button');
  t.componentPropertyReferences = { characters: key };
  PARTS.appendChild(c);
  c.x = Object.keys(COMP).length * 160; c.y = 0;
  COMP['btn:' + kind] = { c, key };
}

function btn(p, label, to, kind = 'primary', fill = true) {
  const { c, key } = COMP['btn:' + kind];
  const i = c.createInstance();
  p.appendChild(i);
  if (fill) i.layoutSizingHorizontal = 'FILL';
  i.setProperties({ [key]: label });
  i.name = 'Tap · ' + label;
  L(i, to);
  return i;
}
function mini(p, label, to, light) { return btn(p, label, to, light ? 'miniLight' : 'mini', false); }

async function makeOpt(type) {
  const mk = (on) => {
    const c = figma.createComponent();
    c.name = 'State=' + (on ? 'On' : 'Off');
    c.layoutMode = 'HORIZONTAL';
    c.resize(320, 48);
    c.primaryAxisSizingMode = 'FIXED';
    c.counterAxisSizingMode = 'AUTO';
    c.counterAxisAlignItems = 'CENTER';
    c.itemSpacing = 12;
    c.paddingTop = c.paddingBottom = 12; c.paddingLeft = c.paddingRight = 14;
    c.cornerRadius = 12;
    c.fills = [solid(on ? C.accSoft : C.white)];
    c.strokes = [solid(on ? C.acc : C.line)]; c.strokeWeight = 1;
    const m = figma.createFrame();
    m.resize(20, 20);
    m.cornerRadius = type === 'radio' ? 10 : 5;
    m.fills = [solid(on ? C.acc : C.white)];
    m.strokes = [solid(on ? C.acc : C.faint)]; m.strokeWeight = 1.5;
    c.appendChild(m);
    const t = T('Option', { size: 15 });
    c.appendChild(t);
    t.layoutSizingHorizontal = 'FILL';
    return { c, t };
  };
  const on = mk(true), off = mk(false);
  PARTS.appendChild(on.c); PARTS.appendChild(off.c);
  on.c.x = 0; on.c.y = 0; off.c.x = 0; off.c.y = 70;
  const set = figma.combineAsVariants([on.c, off.c], PARTS);
  set.name = 'Option / ' + type;
  set.x = type === 'radio' ? 0 : 400; set.y = 200;
  const key = set.addComponentProperty('Label', 'TEXT', 'Option');
  on.t.componentPropertyReferences = { characters: key };
  off.t.componentPropertyReferences = { characters: key };
  await off.c.setReactionsAsync([{ trigger: { type: 'ON_CLICK' }, actions: [{ type: 'NODE', destinationId: on.c.id, navigation: 'CHANGE_TO', transition: null }] }]);
  await on.c.setReactionsAsync([{ trigger: { type: 'ON_CLICK' }, actions: [{ type: 'NODE', destinationId: off.c.id, navigation: 'CHANGE_TO', transition: null }] }]);
  COMP['opt:' + type] = { on: on.c, off: off.c, key };
}

function opt(p, label, type, selected) {
  const o = COMP['opt:' + type];
  const i = (selected ? o.on : o.off).createInstance();
  p.appendChild(i);
  i.layoutSizingHorizontal = 'FILL';
  i.setProperties({ [o.key]: label });
  return i;
}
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
const PROV = {
  alex: { id: 'alex', name: 'Alex Rivera', call: 'Coach Alex', kind: 'coach', area: 'Fremont & San Jose', head: 'USPTA pro · adult doubles and junior development', rate: 90, place: 'Fremont Tennis Center', venmo: 'alex-rivera-tennis', zelle: 'alex@riveratennis.com', methods: ['venmo', 'zelle', 'card', 'cash'], cancel: 24, verified: true, lv: ['kids', 'beg', 'int', 'adv'], days: [1, 2, 3, 4, 5, 6], times: ['morning', 'afternoon', 'evening'], slots: [['2026-12-01', 540]] },
  lee: { id: 'lee', name: 'Lee Park', call: 'Coach Lee', kind: 'coach', area: 'San Jose', head: 'Former college coach · strokes and match strategy', rate: 90, place: 'San Jose Municipal Tennis Center', venmo: 'leepark-tennis', zelle: '(408) 555-0177', methods: ['venmo', 'zelle', 'card'], cancel: 24, lv: ['kids', 'int', 'adv'], days: [1, 2, 3, 4, 6], times: ['morning', 'afternoon', 'evening'], slots: [['2026-12-02', 1080], ['2026-12-05', 540]] },
  maria: { id: 'maria', name: 'Maria Santos', call: 'Coach Maria', kind: 'coach', area: 'Milpitas', head: 'Kids specialist · red, orange and green ball', rate: 75, place: 'Milpitas Sports Center', venmo: 'maria-santos-tennis', zelle: 'maria@santostennis.com', methods: ['venmo', 'zelle', 'card'], cancel: 24, lv: ['kids', 'beg'], days: [0, 2, 4, 6], times: ['morning', 'afternoon'], slots: [['2026-12-04', 960]] },
  sam: { id: 'sam', name: 'Sam Ortiz', call: 'Sam', kind: 'hitter', area: 'Fremont', head: 'Former D1 player · consistent, heavy ball', rating: 'UTR 10.5', rate: 60, place: 'Central Park courts, Fremont', venmo: 'sam-ortiz-hits', zelle: 'sam.ortiz@gmail.com', methods: ['card', 'venmo', 'zelle'], cancel: 12, lv: ['int', 'adv'], days: [1, 2, 3, 6], times: ['evening', 'morning'], slots: [['2026-12-01', 1140], ['2026-12-05', 600]] },
  marco: { id: 'marco', name: 'Marco Rossi', call: 'Marco', kind: 'hitter', area: 'San Jose', head: 'Steady 4.5 baseliner · good for match prep', rating: 'NTRP 4.5', rate: 45, place: 'Almaden courts, San Jose', venmo: 'marco-hits', zelle: '(408) 555-0190', methods: ['venmo', 'zelle', 'cash'], cancel: 12, lv: ['beg', 'int'], days: [0, 3, 5, 6], times: ['evening', 'morning'], slots: [['2026-12-02', 1140]] },
};
const pname = (p) => p.kind === 'coach' ? p.call : p.name;
const METHOD = { card: 'card', venmo: 'Venmo', zelle: 'Zelle', cash: 'cash' };

const CLASSES = [
  { id: 'c_mon', prov: 'alex', title: 'Monday adult group', aud: 'Adults', level: 'NTRP 3.0–3.5', lv: ['beg', 'int'], wd: 1, start: 1080, dur: 90, price: 40, taken: 6, cap: 8 },
  { id: 'c_tue', prov: 'alex', title: 'Tuesday adult group', aud: 'Adults', level: 'NTRP 3.5–4.0', lv: ['int', 'adv'], wd: 2, start: 1080, dur: 90, price: 40, taken: 8, cap: 8 },
  { id: 'c_wed', prov: 'alex', title: 'Junior Development (10–14)', aud: 'Kids only', level: 'Green ball, Intermediate', ages: '10–14', lv: ['kids'], wd: 3, start: 990, dur: 90, price: 35, taken: 5, cap: 6 },
  { id: 'c_sat', prov: 'alex', title: 'Saturday orange ball', aud: 'Kids only', level: 'Orange ball', ages: '7–10', lv: ['kids'], wd: 6, start: 540, dur: 90, price: 30, taken: 4, cap: 6 },
  { id: 'c_match', prov: 'alex', title: 'Saturday Match Play', aud: 'Adults', level: 'NTRP 3.5–4.5', lv: ['int', 'adv'], wd: 6, start: 660, dur: 90, price: 30, taken: 8, cap: 8 },
  { id: 'c_clinic', prov: 'lee', title: 'Saturday junior clinic', aud: 'Kids only', level: 'UTR 4–7', ages: '11–16', lv: ['kids'], wd: 6, start: 840, dur: 90, price: 45, taken: 8, cap: 8 },
  { id: 'c_cardio', prov: 'maria', title: 'Sunday cardio tennis', aud: 'Adults', level: 'Beginner to Intermediate', lv: ['beg', 'int'], wd: 0, start: 540, dur: 60, price: 25, taken: 5, cap: 10 },
  { id: 'c_red', prov: 'maria', title: 'Little aces (red ball)', aud: 'Kids only', level: 'Red ball', ages: '5–7', lv: ['kids'], wd: 4, start: 930, dur: 60, price: 28, taken: 3, cap: 6 },
];
const CAMPS = {
  winter: { id: 'winter', prov: 'alex', title: 'Winter Junior Camp', dates: WINTER, range: 'Dec 21–23', start: 540, end: 720, day: 85, all: 225, ages: '8–14', amin: 8, amax: 14, level: 'Orange ball, Green ball, Beginner, Intermediate', left: 6, cap: 12, place: 'Fremont Tennis Center', payBy: 'Mon, Dec 14, 9 AM', refund: 'Full refund up to 7 days before (Mon, Dec 14). After that, half back.' },
  mini: { id: 'mini', prov: 'maria', title: 'Holiday Mini Camp', dates: ['2026-12-28', '2026-12-29', '2026-12-30'], range: 'Dec 28–30', start: 540, end: 660, day: 60, all: 160, ages: '5–8', amin: 5, amax: 8, level: 'Red ball, Orange ball', left: 4, cap: 10, place: 'Milpitas Sports Center', payBy: 'Mon, Dec 21, 9 AM', refund: 'Full refund up to 7 days before. After that, no refund.' },
};
const WAIVER = 'I understand tennis involves physical activity and some risk of injury. I allow my child to take part and agree to follow the coaches’ instructions.';

const PEOPLE = {
  a: { name: 'Alex Rivera', first: 'Alex', tabs: ['cal', 'students', 'chat', 'find', 'me'], prov: 'alex', rating: 'UTR 9.4 · NTRP 5.0', plays: true, defView: 'week', filters: [['all', 'All'], ['teach', 'Teaching'], ['mine', 'My lessons'], ['sofia', 'Sofia']], kids: [{ first: 'Sofia', name: 'Sofia Rivera', age: 13, born: 2013, level: 'UTR 5.2' }], coaches: ['lee'], phone: '(415) 555-0101' },
  e: { name: 'Emma Liu', first: 'Emma', tabs: ['cal', 'find', 'chat', 'me'], prov: null, rating: 'NTRP 4.0', plays: true, defView: 'list', filters: null, kids: [], coaches: ['alex', 'sam'], phone: '(415) 555-0123' },
  d: { name: 'Dave Chen', first: 'Dave', tabs: ['cal', 'find', 'chat', 'me'], prov: null, rating: null, plays: false, defView: 'list', filters: [['all', 'All'], ['mia', 'Mia'], ['leo', 'Leo']], kids: [{ first: 'Mia', name: 'Mia Chen', age: 11, born: 2015, level: 'UTR 3.1' }, { first: 'Leo', name: 'Leo Chen', age: 9, born: 2017, level: 'Orange ball' }], coaches: ['alex'], phone: '(415) 555-0105' },
  s: { name: 'Sam Ortiz', first: 'Sam', tabs: ['cal', 'find', 'chat', 'me'], prov: 'sam', rating: 'UTR 10.5', plays: true, defView: 'week', filters: [['all', 'All'], ['hit', 'Hitting sessions'], ['mine', 'My lessons']], kids: [], coaches: ['lee'], phone: '(415) 555-0102' },
  n: { name: 'Jen Morales', first: 'Jen', tabs: ['cal', 'find', 'chat', 'me'], prov: null, rating: null, plays: false, defView: 'list', filters: null, kids: [{ first: 'Nora', name: 'Nora Morales', age: 10, born: 2016, level: 'Green ball' }], coaches: ['alex'], phone: '(415) 555-0199' },
};

const FT = 'Fremont Tennis Center', SJ = 'San Jose Municipal Tennis Center', CP = 'Central Park courts, Fremont';
const SERIES = {
  a: [
    { id: 'a_mon', kind: 'teach', f: 'teach', days: [1], start: 1080, dur: 90, from: '2026-09-14', title: 'Monday adult group', short: 'Mon group', place: FT, cap: 8, roster: ['ana', 'maya', 'laura', 'nina', 'chris', 'dan'], chat: 't_mon' },
    { id: 'a_tue', kind: 'teach', f: 'teach', days: [2], start: 1080, dur: 90, from: '2026-09-08', title: 'Tuesday adult group', short: 'Tue group', place: FT, cap: 8, roster: ['emma', 'sarah', 'raj', 'ben', 'omar', 'hana', 'paul', 'grace'], chat: 't_tue', over: { '2026-11-10': { cancelled: 'Rained out' }, '2026-12-01': { wait: ['ana'] } } },
    { id: 'a_wed', kind: 'teach', f: 'teach', days: [3], start: 990, dur: 90, from: '2026-09-09', title: 'Junior Development (10–14)', short: 'Juniors', place: FT, cap: 6, roster: ['mia', 'ravi', 'kai', 'ava', 'zoe'], chat: 't_wed', over: { '2026-11-25': { check: { student: 'mia', payer: 'Dave', pron: 'he', amount: 35, forWho: ' for Mia' } } } },
    { id: 'a_fri', kind: 'teach', f: 'teach', days: [5], start: 1020, dur: 60, from: '2026-09-11', title: 'Leo’s private lesson', short: 'Leo', place: FT, cap: 1, roster: ['leo'], priv: true, over: { '2026-12-11': { cancelled: 'Leo is off (school play)' } } },
    { id: 'a_sat', kind: 'teach', f: 'teach', days: [6], start: 540, dur: 90, from: '2026-09-12', title: 'Saturday orange ball', short: 'Orange ball', place: FT, cap: 6, roster: ['leo', 'ren', 'ethan', 'lily'], chat: 't_sat' },
    { id: 'a_match', kind: 'teach', f: 'teach', days: [6], start: 660, dur: 90, from: '2026-09-12', title: 'Saturday Match Play', short: 'Match play', place: FT, cap: 8, roster: ['sarah', 'raj', 'ben', 'paul', 'grace', 'hana', 'maya', 'chris'], over: { '2026-12-12': { wait: ['emma'] } } },
    { id: 'a_camp', kind: 'teach', f: 'teach', dates: WINTER, start: 540, dur: 180, title: 'Winter Junior Camp', short: 'Camp', place: FT, cap: 12, roster: ['leo', 'ravi', 'kai', 'ren', 'zoe', 'lily'], chat: 't_winter', camp: true },
    { id: 'a_lee', kind: 'mine', f: 'mine', days: [4], start: 1140, dur: 60, from: '2026-09-10', title: 'Private lesson', short: 'Coach Lee', prov: 'lee', place: SJ, price: 90, method: 'venmo', over: { '2026-12-03': { pay: 'due' } } },
    { id: 'a_sofia', kind: 'kid', f: 'sofia', who: 'Sofia', days: [1], start: 960, dur: 60, from: '2026-09-14', title: 'Private lesson', short: 'Sofia', prov: 'lee', place: SJ, price: 90, method: 'card' },
    { id: 'a_sw', kind: 'wait', f: 'sofia', who: 'Sofia', dates: ['2026-12-05'], start: 840, dur: 90, title: 'Saturday junior clinic', short: 'Sofia · waitlist', prov: 'lee', place: SJ, price: 45, spot: true },
  ],
  e: [
    { id: 'e_tue', kind: 'mine', days: [2], start: 1080, dur: 90, from: '2026-09-08', title: 'Tuesday adult group', short: 'Tue group', prov: 'alex', place: FT, price: 40, method: 'venmo', over: { '2026-11-10': { cancelled: 'Rained out' }, '2026-12-01': { pay: 'due' } } },
    { id: 'e_hit', kind: 'mine', days: [3], start: 1080, dur: 60, from: '2026-10-07', title: 'Paid hit', short: 'Hit · Sam', prov: 'sam', place: CP, price: 60, method: 'card' },
    { id: 'e_wait', kind: 'wait', dates: ['2026-12-12'], start: 660, dur: 90, title: 'Saturday Match Play', short: 'Waitlist', prov: 'alex', place: FT, price: 30, pos: 2 },
  ],
  d: [
    { id: 'd_mia', kind: 'kid', f: 'mia', who: 'Mia', days: [3], start: 990, dur: 90, from: '2026-09-09', title: 'Junior Development (10–14)', short: 'Mia', prov: 'alex', place: FT, price: 35, method: 'venmo', over: { '2026-11-25': { pay: 'sent' }, '2026-12-02': { pay: 'due' } } },
    { id: 'd_leo', kind: 'kid', f: 'leo', who: 'Leo', days: [5], start: 1020, dur: 60, from: '2026-09-11', title: 'Private lesson', short: 'Leo', prov: 'alex', place: FT, price: 90, method: 'card', over: { '2026-12-11': { cancelled: 'Off this week (school play)' } } },
    { id: 'd_leosat', kind: 'kid', f: 'leo', who: 'Leo', days: [6], start: 540, dur: 90, from: '2026-09-12', title: 'Saturday orange ball', short: 'Leo', prov: 'alex', place: FT, price: 30, method: 'zelle' },
    { id: 'd_camp', kind: 'kid', f: 'leo', who: 'Leo', dates: WINTER, start: 540, dur: 180, title: 'Winter Junior Camp', short: 'Leo · camp', prov: 'alex', place: FT, price: 225, method: 'card', pay: 'paid', camp: true },
  ],
  s: [
    { id: 's_emma', kind: 'hit', f: 'hit', days: [3], start: 1080, dur: 60, from: '2026-10-07', title: 'Paid hit with Emma', short: 'Emma', place: CP, cap: 1, roster: ['emma'], priv: true, over: { '2026-11-25': { check: { student: 'emma', payer: 'Emma', pron: 'she', amount: 60, forWho: '' } } } },
    { id: 's_maya', kind: 'hit', f: 'hit', days: [1], start: 1140, dur: 60, from: '2026-09-14', title: 'Paid hit with Maya', short: 'Maya', place: FT, cap: 1, roster: ['maya'], priv: true },
    { id: 's_ben', kind: 'hit', f: 'hit', days: [6], start: 480, dur: 60, from: '2026-09-12', title: 'Paid hit with Ben', short: 'Ben', place: CP, cap: 1, roster: ['ben'], priv: true },
    { id: 's_lee', kind: 'mine', f: 'mine', days: [5], start: 1080, dur: 60, from: '2026-09-11', title: 'Private lesson', short: 'Coach Lee', prov: 'lee', place: SJ, price: 90, method: 'venmo', over: { '2026-12-04': { pay: 'due' } } },
  ],
  n: [
    { id: 'n_camp', kind: 'kid', f: 'nora', who: 'Nora', dates: WINTER, start: 540, dur: 180, title: 'Winter Junior Camp', short: 'Nora · camp', prov: 'alex', place: FT, price: 225, method: 'venmo', pay: 'due', camp: true },
  ],
};

function datesFor(s) {
  const out = [];
  for (let d = s.from; d <= '2027-05-31'; d = addD(d, 1)) {
    if (s.days.includes(dow(d)) && !(d >= HOL0 && d <= HOL1)) out.push(d);
  }
  return out;
}
const ITEMS = {};
for (const pid of Object.keys(SERIES)) {
  const out = [];
  for (const s of SERIES[pid]) {
    for (const d of s.dates || datesFor(s)) {
      const o = Object.assign({}, s, { id: `${s.id}@${d}`, sid: s.id, date: d, end: s.start + s.dur }, (s.over && s.over[d]) || {});
      delete o.over; delete o.days; delete o.dates;
      out.push(o);
    }
  }
  out.sort((x, y) => x.date < y.date ? -1 : x.date > y.date ? 1 : x.start - y.start);
  ITEMS[pid] = out;
}
const EXTRA = {};
function findItem(pid, iid) { return ITEMS[pid].find((x) => x.id === iid) || EXTRA[`${pid}|${iid}`]; }
const STUDENTS = {
  a: [
    { id: 'emma', name: 'Emma Liu', level: 'NTRP 4.0', groups: ['tue'], came: [11, 12], notes: 'Working on a kick second serve. Likes the ad side.', last: '2026-11-24' },
    { id: 'sarah', name: 'Sarah Patel', level: 'NTRP 4.0', groups: ['tue', 'match'], fam: 'patel', came: [12, 13], last: '2026-11-28' },
    { id: 'ava', name: 'Ava Patel', junior: true, age: 10, level: 'Green ball', groups: ['wed', 'summer'], fam: 'patel', parent: 'Sarah Patel', came: [10, 11], notes: 'Shy at first, loves games.', last: '2026-11-25' },
    { id: 'raj', name: 'Raj Mehta', level: 'UTR 6.2', groups: ['tue', 'match'], came: [9, 12], last: '2026-11-28' },
    { id: 'ben', name: 'Ben Carter', level: 'NTRP 4.5', groups: ['tue', 'match'], came: [12, 12], last: '2026-11-28' },
    { id: 'omar', name: 'Omar Haddad', level: 'NTRP 4.0', groups: ['tue'], came: [8, 12], last: '2026-11-24', unpaid: '$40 for Tue, Nov 24 isn’t paid yet.' },
    { id: 'hana', name: 'Hana Sato', level: 'NTRP 3.5', groups: ['tue', 'match'], came: [11, 12], last: '2026-11-28' },
    { id: 'paul', name: 'Paul Novak', level: 'NTRP 4.0', groups: ['tue', 'match'], came: [10, 12], last: '2026-11-28' },
    { id: 'grace', name: 'Grace Liu', level: 'NTRP 3.5', groups: ['tue', 'match'], came: [12, 12], last: '2026-11-28' },
    { id: 'ana', name: 'Ana Gomez', level: 'NTRP 3.5', groups: ['mon'], came: [11, 11], last: '2026-11-23' },
    { id: 'maya', name: 'Maya Chen', level: 'NTRP 3.5', groups: ['mon', 'match'], came: [12, 12], last: '2026-11-28' },
    { id: 'laura', name: 'Laura Kim', level: 'NTRP 3.0', groups: ['mon'], came: [9, 11], last: '2026-11-23' },
    { id: 'nina', name: 'Nina Shah', level: 'NTRP 3.0', groups: ['mon'], came: [10, 11], last: '2026-11-23' },
    { id: 'chris', name: 'Chris Young', level: 'NTRP 3.5', groups: ['mon', 'match'], came: [11, 11], last: '2026-11-28' },
    { id: 'dan', name: 'Dan Ortega', level: 'Beginner', groups: ['mon'], came: [6, 6], last: '2026-11-23' },
    { id: 'kevin', name: 'Kevin Wu', level: 'NTRP 3.5', groups: [], came: [4, 4], last: '2026-10-13' },
    { id: 'mia', name: 'Mia Chen', junior: true, age: 11, level: 'UTR 3.1', groups: ['wed', 'summer', 'squad'], fam: 'chen', parent: 'Dave Chen', came: [11, 12], notes: 'Big forehand. Second serve needs work.', last: '2026-11-25' },
    { id: 'leo', name: 'Leo Chen', junior: true, age: 9, level: 'Orange ball', groups: ['sat', 'summer', 'winter'], fam: 'chen', parent: 'Dave Chen', came: [22, 24], last: '2026-11-28' },
    { id: 'ravi', name: 'Ravi Kumar', junior: true, age: 13, level: 'UTR 4.1', groups: ['wed', 'summer', 'squad', 'winter'], parent: 'Anil Kumar', came: [12, 12], last: '2026-11-25' },
    { id: 'kai', name: 'Kai Ito', junior: true, age: 12, level: 'Intermediate', groups: ['wed', 'summer', 'squad', 'winter'], fam: 'ito', parent: 'Ken Ito', came: [10, 12], last: '2026-11-25' },
    { id: 'ren', name: 'Ren Ito', junior: true, age: 8, level: 'Orange ball', groups: ['sat', 'summer', 'winter'], fam: 'ito', parent: 'Ken Ito', came: [11, 12], last: '2026-11-28' },
    { id: 'zoe', name: 'Zoe Park', junior: true, age: 11, level: 'Green ball', groups: ['wed', 'summer', 'winter'], parent: 'Jin Park', came: [12, 12], last: '2026-11-25' },
    { id: 'ethan', name: 'Ethan Wu', junior: true, age: 9, level: 'Orange ball', groups: ['sat', 'summer'], parent: 'Lisa Wu', came: [9, 12], last: '2026-11-28' },
    { id: 'lily', name: 'Lily Brooks', junior: true, age: 8, level: 'Orange ball', groups: ['sat', 'winter'], parent: 'Megan Brooks', came: [7, 8], last: '2026-11-28' },
    { id: 'lucas', name: 'Lucas Brown', junior: true, age: 12, level: 'Intermediate', groups: ['summer'], parent: 'Tom Brown', came: [5, 5], last: '2026-07-17' },
  ],
  s: [
    { id: 'emma', name: 'Emma Liu', level: 'NTRP 4.0', groups: [], came: [8, 8], notes: 'Wants deep crosscourt rallies, then serve practice.', last: '2026-11-25' },
    { id: 'maya', name: 'Maya Chen', level: 'NTRP 3.5', groups: [], came: [10, 11], last: '2026-11-23' },
    { id: 'ben', name: 'Ben Carter', level: 'NTRP 4.5', groups: [], came: [11, 12], notes: 'Likes to play points the last 15 minutes.', last: '2026-11-28' },
  ],
};
const studentOf = (pid, sid) => STUDENTS[pid].find((s) => s.id === sid);
const firstOf = (name) => name.replace(/^Coach /, '').split(' ')[0];

const GROUPS = [
  { id: 'mon', label: 'Monday adult group', chat: 't_mon', kids: false },
  { id: 'tue', label: 'Tuesday adult group', chat: 't_tue', kids: false },
  { id: 'wed', label: 'Junior Development (10–14)', chat: 't_wed', kids: true },
  { id: 'sat', label: 'Saturday orange ball', chat: 't_sat', kids: true },
  { id: 'match', label: 'Saturday Match Play', chat: null, kids: false },
  { id: 'winter', label: 'Winter Junior Camp', chat: 't_winter', kids: true, camp: 'Dec 21–23' },
  { id: 'summer', label: 'Summer Junior Camp 2026 (ended)', chat: 't_summer', kids: true, camp: 'Jul 13–17', ended: true },
  { id: 'squad', label: 'Tournament squad', chat: 't_squad', kids: true, custom: true },
];
const NEW_GROUP = { id: 'new', label: 'Wednesday doubles', chat: null, kids: false, custom: true, members: ['emma', 'sarah', 'grace', 'hana'] };
const BUILTIN = [{ id: 'all', label: 'All' }, { id: 'juniors', label: 'Juniors' }, { id: 'adults', label: 'Adults' }, { id: 'away', label: 'Haven’t been back in 30+ days' }];

const THREADS = {
  a: [
    { id: 't_dave', kind: 'direct', title: 'Dave Chen', sub: 'Mia & Leo’s dad', unread: 1, msgs: [['Dave Chen', 'Hi Coach, Leo has a school play on Friday the 11th. Can we skip that lesson?', 'Fri'], ['me', 'No problem, I’ll take him off Dec 11.', 'Fri'], ['Dave Chen', 'Thanks! Also sent $35 for Mia by Venmo.', 'Yesterday']] },
    { id: 't_tue', kind: 'group', title: 'Tuesday adult group', sub: 'Group chat · you and 8 players', unread: 2, msgs: [['Sarah Patel', 'Anyone want to hit before class Tuesday?', 'Yesterday'], ['Raj Mehta', 'I’m in, 5:30?', 'Yesterday'], ['Grace Liu', 'Count me in too', '9:02 AM']] },
    { id: 't_lee', kind: 'direct', title: 'Coach Lee', sub: 'Your coach', prov: 'lee', msgs: [['me', 'Can we look at my backhand slice Thursday?', '8:31 AM'], ['Coach Lee', 'Thursday works. Let’s look at your backhand slice.', '8:40 AM']] },
    { id: 't_emma', kind: 'direct', title: 'Emma Liu', sub: 'Tuesday adult group', msgs: [['Emma Liu', 'Hi Alex! Could we work on my second serve on Tuesday?', 'Wed'], ['me', 'Absolutely. Bring a basket of balls and we’ll start with the toss.', 'Wed']] },
    { id: 't_wed', kind: 'group', title: 'Junior Development (10–14)', sub: 'Group chat · you and 5 families', msgs: [['Ken Ito', 'Kai will be 10 minutes late on Wednesday.', 'Thu'], ['me', 'Thanks Ken, no problem.', 'Thu']] },
    { id: 't_mon', kind: 'group', title: 'Monday adult group', sub: 'Group chat · you and 6 players', msgs: [['me', 'Great work on the volleys last week, everyone.', 'Tue']] },
    { id: 't_sat', kind: 'group', title: 'Saturday orange ball', sub: 'Group chat · you and 4 families', msgs: [['Megan Brooks', 'Lily loved last week!', 'Sat']] },
    { id: 't_squad', kind: 'group', title: 'Tournament squad', sub: 'Group chat · you and 3 families', msgs: [['me', 'Fremont Open sign-ups close Friday.', 'Mon']] },
    { id: 't_winter', kind: 'announce', title: 'Winter Junior Camp', sub: 'Announcements · 6 families · only you post', owner: 'me', msgs: [['me', 'Welcome to camp! Courts 1–4, bring water and a hat.', 'Nov 20']] },
    { id: 't_summer', kind: 'announce', title: 'Summer Junior Camp 2026', sub: 'Announcements · 9 families · only you post', owner: 'me', msgs: [['me', 'Thanks for a great summer, everyone!', 'Jul 17']] },
  ],
  e: [
    { id: 't_alex', kind: 'direct', title: 'Coach Alex', sub: 'Your coach', prov: 'alex', msgs: [['me', 'Hi Alex! Could we work on my second serve on Tuesday?', 'Wed'], ['Coach Alex', 'Absolutely. Bring a basket of balls and we’ll start with the toss.', 'Wed']] },
    { id: 't_tue', kind: 'group', title: 'Tuesday adult group', sub: 'Group chat · Coach Alex and 8 players', unread: 2, msgs: [['Sarah Patel', 'Anyone want to hit before class Tuesday?', 'Yesterday'], ['Raj Mehta', 'I’m in, 5:30?', 'Yesterday'], ['Grace Liu', 'Count me in too', '9:02 AM']] },
    { id: 't_sam', kind: 'direct', title: 'Sam Ortiz', sub: 'Your hitting partner', prov: 'sam', msgs: [['Sam Ortiz', 'Same time Wednesday?', 'Mon'], ['me', 'Yes, see you at 6.', 'Mon']] },
  ],
  d: [
    { id: 't_alex', kind: 'direct', title: 'Coach Alex', sub: 'About Mia and Leo', prov: 'alex', msgs: [['me', 'Hi Coach, Leo has a school play on Friday the 11th. Can we skip that lesson?', 'Fri'], ['Coach Alex', 'No problem, I’ll take him off Dec 11.', 'Fri'], ['me', 'Thanks! Also sent $35 for Mia by Venmo.', 'Yesterday']] },
    { id: 't_winter', kind: 'announce', title: 'Winter Junior Camp', sub: 'Announcements from Coach Alex', owner: 'Coach Alex', prov: 'alex', unread: 1, msgs: [['Coach Alex', 'Welcome to camp! Courts 1–4, bring water and a hat.', 'Nov 20']] },
    { id: 't_wed', kind: 'group', title: 'Junior Development (10–14)', sub: 'Group chat · Coach Alex and 5 families', msgs: [['Ken Ito', 'Kai will be 10 minutes late on Wednesday.', 'Thu'], ['Coach Alex', 'Thanks Ken, no problem.', 'Thu']] },
  ],
  s: [
    { id: 't_emma', kind: 'direct', title: 'Emma Liu', sub: 'Hits with you', unread: 1, msgs: [['me', 'Same time Wednesday?', 'Mon'], ['Emma Liu', 'Yes, see you at 6.', 'Mon'], ['Emma Liu', 'Sent $60 by Venmo for last week.', 'Thu']] },
    { id: 't_lee', kind: 'direct', title: 'Coach Lee', sub: 'Your coach', prov: 'lee', msgs: [['Coach Lee', 'See you Friday.', 'Yesterday']] },
    { id: 't_ben', kind: 'direct', title: 'Ben Carter', sub: 'Hits with you', msgs: [['Ben Carter', 'Can we do 8:30 instead of 8 next Saturday?', 'Fri']] },
    { id: 't_maya', kind: 'direct', title: 'Maya Chen', sub: 'Hits with you', msgs: [['me', 'Mondays at 7 still good?', 'Nov 16'], ['Maya Chen', 'Perfect.', 'Nov 16']] },
  ],
  n: [
    { id: 't_winter', kind: 'announce', title: 'Winter Junior Camp', sub: 'Announcements from Coach Alex', owner: 'Coach Alex', prov: 'alex', unread: 1, msgs: [['Coach Alex', 'Welcome to camp! Courts 1–4, bring water and a hat.', 'Nov 20']] },
  ],
};
const QUESTIONS = {
  a: [{ id: 'q_priya', name: 'Priya Shah', text: 'Hi! Do you have room for a 3.0 adult on weekday mornings? I’m free before 11.', at: '8:12 AM' }],
  s: [{ id: 'q_jordan', name: 'Jordan Park', text: 'Hi Sam, do you hit with juniors? My son is UTR 8 and wants match practice before sectionals.', at: 'Yesterday' }],
};

function needsOf(pid) {
  if (pid === 'a') return [
    { text: 'Dave says he sent $35 by Venmo for Mia’s Wednesday group (Nov 25). Did it arrive?', to: item('a', 'a_wed@2026-11-25'), btns: [['Yes', toast('Marked paid. Dave is told.')], ['No', noArrive('a', 'Dave')]] },
    { text: 'Ana Gomez wants a spot in the full Tuesday group (Dec 1). Admit Ana?', to: item('a', 'a_tue@2026-12-01'), btns: [['Admit', admitDlg('a', 'a_tue@2026-12-01', 'ana')]] },
    { text: 'New question from Priya Shah', to: question('a', 'q_priya') },
    { text: 'Pay Coach Lee $90 for Thursday, by Wed 7 PM', to: item('a', 'a_lee@2026-12-03') },
    { text: 'A spot opened in Saturday’s clinic for Sofia. Confirm by 6 PM today', to: item('a', 'a_sw@2026-12-05') },
  ];
  if (pid === 'e') return [
    { text: 'Pay Coach Alex $40 for Tuesday’s group, by Mon 6 PM', to: item('e', 'e_tue@2026-12-01') },
  ];
  if (pid === 'd') return [
    { text: 'Pay Coach Alex $35 for Mia’s Wednesday group, by Tue 4:30 PM', to: item('d', 'd_mia@2026-12-02') },
    { text: 'Coach Alex invited Mia to Winter Junior Camp (Dec 21–23). Sign her up?', to: camp('d', 'winter') },
  ];
  if (pid === 's') return [
    { text: 'Emma says she sent $60 by Venmo for Wednesday’s hit (Nov 25). Did it arrive?', to: item('s', 's_emma@2026-11-25'), btns: [['Yes', toast('Marked paid. Emma is told.')], ['No', noArrive('s', 'Emma')]] },
    { text: 'Pay Coach Lee $90 for Friday, by Thu 6 PM', to: item('s', 's_lee@2026-12-04') },
    { text: 'New question from Jordan Park', to: question('s', 'q_jordan') },
  ];
  return [
    { text: 'Pay Coach Alex $225 for Nora’s camp, by Mon, Dec 14', to: item('n', 'n_camp@2026-12-21') },
  ];
}

function bellOf(pid) {
  if (pid === 'a') return [
    ['Emma Liu booked Tuesday adult group for Dec 8', '9:12 AM', item('a', 'a_tue@2026-12-08')],
    ['Coach Lee: “Thursday works. Let’s look at your backhand slice.”', '8:40 AM', thread('a', 't_lee')],
    ['Priya Shah asked a question', '8:12 AM', question('a', 'q_priya')],
    ['Ana Gomez joined the waitlist for Tuesday adult group', 'Yesterday', item('a', 'a_tue@2026-12-01')],
    ['Ken Ito signed Ren up for Winter Junior Camp', 'Fri', item('a', 'a_camp@2026-12-21')],
  ];
  if (pid === 'e') return [
    ['New in Tuesday adult group: “Count me in too”', '9:02 AM', thread('e', 't_tue')],
    ['Reminder: pay Coach Alex $40 for Tuesday’s group by Mon 6 PM', '9:00 AM', item('e', 'e_tue@2026-12-01')],
    ['Sam Ortiz confirmed Wednesday’s hit', 'Yesterday', item('e', 'e_hit@2026-12-02')],
  ];
  if (pid === 'd') return [
    ['Coach Alex took Leo off Fri, Dec 11', 'Fri', item('d', 'd_leo@2026-12-11')],
    ['Coach Alex invited Mia to Winter Junior Camp', 'Thu', camp('d', 'winter')],
    ['New announcement in Winter Junior Camp', 'Nov 20', thread('d', 't_winter')],
  ];
  if (pid === 's') return [
    ['Emma says she sent $60 by Venmo', 'Thu', item('s', 's_emma@2026-11-25')],
    ['Jordan Park asked a question', 'Yesterday', question('s', 'q_jordan')],
    ['Coach Lee: “See you Friday.”', 'Yesterday', thread('s', 't_lee')],
  ];
  return [
    ['You signed Nora up for Winter Junior Camp', 'Just now', item('n', 'n_camp@2026-12-21')],
    ['Coach Alex posted in Winter Junior Camp', 'Just now', thread('n', 't_winter')],
  ];
}

function tabBadge(pid, t) {
  if (t === 'cal') return needsOf(pid).length || null;
  if (t === 'chat') return THREADS[pid].reduce((a, x) => a + (x.unread || 0), 0) + (QUESTIONS[pid] || []).length || null;
  return null;
}
function tabRoot(pid, t) {
  if (t === 'cal') return calDefault(pid);
  if (t === 'students') return students(pid, 'all');
  if (t === 'chat') return chat(pid);
  if (t === 'find') return find(pid, 'root', '');
  return me(pid);
}
const DRAWN_NOTE = 'This mock draws single days for Nov 29 – Dec 5. The real calendar runs from September 2026 to May 2027.';
const MONTH_NOTE = 'This mock draws November and December here. Coach Alex has every month, September 2026 to May 2027.';
const monthsFor = (pid) => pid === 'a' ? MONTHS : ['2026-11', '2026-12'];

function line(it) {
  const p = it.prov && PROV[it.prov];
  if (it.kind === 'teach') return it.priv ? `You’re teaching · ${it.title}` : `You’re teaching · ${it.title} · ${it.roster.length} of ${it.cap}`;
  if (it.kind === 'hit') return it.title;
  if (it.kind === 'mine') return it.title === 'Paid hit' ? `Your paid hit with ${p.call}` : it.title === 'Private lesson' ? `Your lesson with ${p.call}` : `Your ${it.title} with ${p.call}`;
  if (it.kind === 'kid') return it.title === 'Private lesson' ? `${it.who}’s lesson with ${p.call}` : `${it.who}’s ${it.title} with ${p.call}`;
  return `Waitlist · ${it.who ? it.who + '’s' : 'Your'} ${it.title} with ${p.call}`;
}
function kindStyle(it) {
  if (it.cancelled) return { fill: C.soft, ink: C.sub, stroke: C.line };
  if (it.kind === 'teach' || it.kind === 'hit') return { fill: C.teach, ink: C.teachInk };
  if (it.kind === 'mine') return { fill: C.mine, ink: C.mineInk };
  if (it.kind === 'kid') return { fill: C.kid, ink: C.kidInk };
  return { fill: C.white, ink: C.faint, stroke: C.faint, dash: true };
}
function cardSub(it) {
  if (it.cancelled) return 'Cancelled · ' + it.cancelled;
  if (it.kind === 'wait') return it.spot ? 'A spot opened · confirm by 6 PM today' : `You’re #${it.pos || 1} on the waitlist`;
  return it.place;
}
function itemsFor(pid, filter, extraKey) {
  let its = ITEMS[pid].slice();
  if (extraKey) its = its.concat(EXTRA_SETS[extraKey] || []);
  if (filter && filter !== 'all') its = its.filter((x) => x.f === filter);
  return its.sort((x, y) => x.date < y.date ? -1 : x.date > y.date ? 1 : x.start - y.start);
}
const EXTRA_SETS = {};

function calDefault(pid) { return PEOPLE[pid].defView === 'list' ? calList(pid, 'all') : calWeek(pid, 0, 'all'); }
const vid = (pid, view, arg, filter, extra) => `${pid}:cal:${view}:${arg}:${filter || 'all'}${extra ? ':+' + extra : ''}`;

function calRight(pid) {
  const P = PEOPLE[pid];
  const r = [{ icon: 'bell', to: bell(pid), badge: bellOf(pid).length }];
  if (P.prov) { r.push({ icon: 'list', to: offers(pid) }); r.push({ icon: 'plus', to: addSheet(pid) }); }
  return r;
}

function calNote(pid, view) {
  const P = PEOPLE[pid];
  const base = {
    list: 'Coming up: the next 4 weeks as a simple list. People who don’t offer anything start here.',
    week: 'Week view. Coaches and hitting partners start here. The arrows move a week at a time and stop at September 2026 and May 2027. There’s no endless list of weeks.',
    day: 'Day view: one day as a timeline. Tap any session to open it.',
    month: 'Month view. The range is fixed, September 2026 to May 2027, so the arrows stop at both ends.',
  }[view];
  const who = P.filters ? ` The person filters (${P.filters.map((f) => f[1]).join(' · ')}) only show for people they apply to.` : ' No filters here because Emma only books for herself.';
  return `${base}${view === 'list' || view === 'week' ? who : ''} Every item says whose it is and which side. “Needs you” mixes both sides, and its count is the Calendar badge.`;
}

function calTop(body, pid, view, filter, arg) {
  const needs = needsOf(pid);
  if (needs.length) {
    if (view === 'list') {
      sec(body, `Needs you (${needs.length})`);
      needRows(body, needs);
    } else {
      row(body, `${needs.length} ${needs.length === 1 ? 'thing needs' : 'things need'} you`, null, needsSheet(pid), { fill: C.accSoft });
    }
  }
  const f = view === 'list' || view === 'week' ? filter : 'all';
  seg(body, [
    ['Coming up', calList(pid, f), view === 'list'],
    ['Day', calDay(pid, TODAY), view === 'day'],
    ['Week', calWeek(pid, 0, f), view === 'week'],
    ['Month', calMonth(pid, '2026-11'), view === 'month'],
  ]);
  const P = PEOPLE[pid];
  if (P.filters && (view === 'list' || view === 'week')) {
    chips(body, P.filters.map(([k, label]) => [label, view === 'list' ? calList(pid, k) : calWeek(pid, arg, k), k === filter]));
  }
}

function needRows(p, needs) {
  for (const n of needs) {
    const c = A(p, B('v', { gap: 8, pad: [12, 14], fill: C.accSoft, r: 12, name: 'Tap · need' }), { fill: true });
    const r = A(c, B('h', { gap: 8 }), { fill: true });
    A(r, T(n.text, { size: 14, w: 'm', lh: 20 }), { fill: true });
    A(r, T('›', { size: 20, color: C.faint }));
    if (n.btns) { const b = A(c, B('h', { gap: 8 })); for (const [label, to] of n.btns) mini(b, label, to, label === 'No'); }
    L(c, n.to);
  }
}

function needsSheet(pid) {
  return sheet(`${pid}:needs`, { title: 'Needs you', text: 'Things waiting on you, from both sides.', group: grp(pid, 'Pop-ups'), note: 'The same “Needs you” list, opened from Week, Day or Month.' }, (sh) => needRows(sh, needsOf(pid)));
}

function calCard(p, pid, it) {
  const k = kindStyle(it);
  const c = A(p, B('h', { gap: 10, pad: [10, 12], fill: k.fill, stroke: k.stroke, dash: k.dash, r: 12, name: 'Tap · ' + line(it), cross: 'MIN' }), { fill: true });
  const tc = A(c, B('v', { gap: 1 }));
  fixW(tc, 64);
  A(tc, T(tm(it.start), { size: 13, w: 's', color: k.ink }));
  A(tc, T(tm(it.end), { size: 12, color: k.ink }));
  const v = A(c, B('v', { gap: 2 }), { fill: true });
  A(v, T(line(it), { size: 14, w: 'm', color: k.ink, strike: !!it.cancelled, lh: 19 }), { fill: true });
  A(v, T(cardSub(it), { size: 12, color: C.sub }), { fill: true });
  L(c, item(pid, it.id));
}

function calList(pid, filter, extra) {
  const id = vid(pid, 'list', 0, filter, extra);
  return ref(id, () => {
    const { body } = screen(id, { name: `${WHO[pid]} · Calendar · Coming up${filter !== 'all' ? ' · ' + filter : ''}${extra ? ' · after booking' : ''}`, title: 'Calendar', big: true, right: calRight(pid), tabs: pid, active: 'cal', group: grp(pid, 'Calendar'), note: calNote(pid, 'list') });
    if (extra) banner(body, 'Done. It’s on your calendar below.');
    calTop(body, pid, 'list', filter, 0);
    const its = itemsFor(pid, filter, extra);
    for (let i = 0; i < 14; i++) {
      const d = addD(TODAY, i);
      const day = its.filter((x) => x.date === d);
      if (!day.length && i > 1) continue;
      sec(body, dTitle(d));
      if (!day.length) para(body, `Nothing on ${i ? 'tomorrow' : 'today'}.`);
      for (const it of day) calCard(body, pid, it);
    }
    const later = its.filter((x) => x.camp && x.date > addD(TODAY, 13) && x.date <= addD(TODAY, 27));
    if (later.length) { sec(body, 'Later this month'); for (const it of later) calCard(body, pid, it); }
    btn(body, 'See later months in Month', calMonth(pid, '2026-12'), 'secondary');
  });
}

function navRow(p, label, prev, next, todayTo) {
  const r = A(p, B('h', { gap: 4, name: 'Range' }), { fill: true });
  const pv = A(r, B('h', { pad: 6, name: 'Tap · previous' })); A(pv, icon('left', prev.dim ? C.faint : C.ink)); L(pv, prev.to);
  A(r, T(label, { size: 15, w: 's', align: 'CENTER' }), { fill: true });
  const nx = A(r, B('h', { pad: 6, name: 'Tap · next' })); A(nx, icon('right', next.dim ? C.faint : C.ink)); L(nx, next.to);
  if (todayTo) textBtn(r, 'Today', todayTo, C.acc, { size: 14 });
}

function calWeek(pid, w, filter, extra) {
  const id = vid(pid, 'week', w, filter, extra);
  return ref(id, () => {
    const ws = addD(D0, 7 * w), we = addD(ws, 6);
    const { body } = screen(id, { name: `${WHO[pid]} · Calendar · Week of ${dShort(ws)}${filter !== 'all' ? ' · ' + filter : ''}${extra ? ' · after adding' : ''}`, title: 'Calendar', big: true, right: calRight(pid), tabs: pid, active: 'cal', group: grp(pid, 'Calendar'), note: calNote(pid, 'week') });
    if (extra) banner(body, 'Added. It’s on your calendar.');
    calTop(body, pid, 'week', filter, w);
    navRow(body, `${MO[mon(ws)]} ${dd(ws)} – ${MO[mon(we)]} ${dd(we)}, ${yr(we)}`,
      w === 0 ? { to: toast(DRAWN_NOTE), dim: false } : { to: calWeek(pid, w - 1, filter) },
      w === 1 ? { to: toast(DRAWN_NOTE), dim: false } : { to: calWeek(pid, w + 1, filter) },
      w === 0 ? null : calWeek(pid, 0, filter));
    weekGrid(body, pid, ws, itemsFor(pid, filter, extra));
  });
}

function weekGrid(p, pid, ws, its) {
  const HH = 34, TOP = 46, G = 30, GW = 358, CW = (GW - G) / 7, H0 = 7, H1 = 21;
  const g = figma.createFrame();
  g.name = 'Week grid'; g.fills = []; g.clipsContent = true;
  g.resize(GW, TOP + (H1 - H0) * HH + 4);
  p.appendChild(g);
  for (let h = H0; h <= H1; h++) {
    const y = TOP + (h - H0) * HH;
    const ln = figma.createRectangle(); ln.resize(GW - G, 1); ln.x = G; ln.y = y; ln.fills = [solid(C.line)]; g.appendChild(ln);
    if (h < H1) { const lb = T(h === 12 ? '12p' : h > 12 ? `${h - 12}p` : `${h}a`, { size: 9, color: C.faint }); g.appendChild(lb); lb.x = 2; lb.y = y + 2; }
  }
  for (let i = 0; i < 7; i++) {
    const d = addD(ws, i);
    const hd = B('v', { cross: 'CENTER', gap: 2, name: 'Tap · ' + dShort(d), r: 8, fill: d === TODAY ? C.accSoft : null });
    fix(hd, CW - 2, TOP - 6);
    hd.primaryAxisAlignItems = 'CENTER';
    g.appendChild(hd); hd.x = G + i * CW + 1; hd.y = 0;
    A(hd, T(WD[dow(d)], { size: 10, color: C.sub }));
    A(hd, T(String(dd(d)), { size: 14, w: 's', color: d === TODAY ? C.acc : C.ink }));
    L(hd, inDays(d) ? calDay(pid, d) : toast(DRAWN_NOTE));
    const day = its.filter((x) => x.date === d);
    for (const it of day) {
      const k = kindStyle(it);
      const blk = figma.createFrame();
      blk.name = 'Tap · ' + line(it);
      blk.resize(CW - 2, Math.max(16, (it.end - it.start) / 60 * HH - 2));
      blk.x = G + i * CW + 1; blk.y = TOP + (it.start - H0 * 60) / 60 * HH + 1;
      blk.cornerRadius = 5; blk.fills = [solid(k.fill)]; blk.clipsContent = true;
      if (k.stroke) { blk.strokes = [solid(k.stroke)]; blk.strokeWeight = 1; if (k.dash) blk.dashPattern = [3, 2]; }
      g.appendChild(blk);
      const t = T(it.short, { size: 9, w: 's', color: k.ink, strike: !!it.cancelled });
      blk.appendChild(t); t.x = 3; t.y = 2; t.resize(CW - 8, Math.max(10, blk.height - 4)); t.textAutoResize = 'NONE';
      L(blk, item(pid, it.id));
    }
  }
}

function calDay(pid, date, extra) {
  const id = vid(pid, 'day', date, 'all', extra);
  return ref(id, () => {
    const { body } = screen(id, { name: `${WHO[pid]} · Calendar · Day ${dShort(date)}${extra ? ' · after booking' : ''}`, title: 'Calendar', big: true, right: calRight(pid), tabs: pid, active: 'cal', group: grp(pid, 'Days & months'), note: extra ? 'After booking, the new session shows on the calendar right away, on the right day.' : calNote(pid, 'day') });
    if (extra) banner(body, 'You’re booked. Here it is.');
    calTop(body, pid, 'day', 'all', 0);
    navRow(body, dTitle(date),
      { to: date > D0 ? calDay(pid, addD(date, -1)) : toast(DRAWN_NOTE) },
      { to: date < DAYS_END ? calDay(pid, addD(date, 1)) : toast(DRAWN_NOTE) },
      date === TODAY ? null : calDay(pid, TODAY));
    const its = itemsFor(pid, 'all', extra).filter((x) => x.date === date);
    if (!its.length) para(body, 'Nothing on this day.');
    dayGrid(body, pid, its);
  });
}

function dayGrid(p, pid, its) {
  const HH = 48, G = 40, GW = 358, H0 = 7, H1 = 21;
  const g = figma.createFrame();
  g.name = 'Day grid'; g.fills = []; g.clipsContent = true;
  g.resize(GW, (H1 - H0) * HH + 8);
  p.appendChild(g);
  for (let h = H0; h <= H1; h++) {
    const y = 4 + (h - H0) * HH;
    const ln = figma.createRectangle(); ln.resize(GW - G, 1); ln.x = G; ln.y = y; ln.fills = [solid(C.line)]; g.appendChild(ln);
    if (h < H1) { const lb = T(tm(h * 60), { size: 10, color: C.faint }); g.appendChild(lb); lb.x = 0; lb.y = y + 2; }
  }
  const lanes = [];
  const placed = its.map((it) => {
    let lane = lanes.findIndex((end) => end <= it.start);
    if (lane < 0) { lane = lanes.length; lanes.push(0); }
    lanes[lane] = it.end;
    return { it, lane };
  });
  const n = Math.max(1, lanes.length), LW = (GW - G - 4) / n;
  for (const { it, lane } of placed) {
    const k = kindStyle(it);
    const blk = B('v', { gap: 2, pad: [6, 8], r: 8, fill: k.fill, stroke: k.stroke, dash: k.dash, name: 'Tap · ' + line(it) });
    fix(blk, LW - 4, Math.max(26, (it.end - it.start) / 60 * HH - 3));
    blk.clipsContent = true;
    g.appendChild(blk); blk.x = G + 2 + lane * LW; blk.y = 5 + (it.start - H0 * 60) / 60 * HH;
    A(blk, T(line(it), { size: 13, w: 's', color: k.ink, strike: !!it.cancelled, lh: 17 }), { fill: true });
    A(blk, T(`${tmr(it.start, it.end)} · ${cardSub(it)}`, { size: 11, color: C.sub }), { fill: true });
    L(blk, item(pid, it.id));
  }
}

function calMonth(pid, ym, extra) {
  const id = vid(pid, 'month', ym, 'all', extra);
  return ref(id, () => {
    const [y, m] = ym.split('-').map(Number);
    const { body } = screen(id, { name: `${WHO[pid]} · Calendar · ${MOL[m - 1]} ${y}${extra ? ' · after adding' : ''}`, title: 'Calendar', big: true, right: calRight(pid), tabs: pid, active: 'cal', group: grp(pid, 'Days & months'), note: calNote(pid, 'month') });
    if (extra) banner(body, 'Added. It’s on your calendar.');
    calTop(body, pid, 'month', 'all', 0);
    const ML = monthsFor(pid), i = ML.indexOf(ym), full = ML === MONTHS;
    navRow(body, `${MOL[m - 1]} ${y}`,
      i === 0 ? { to: toast(full ? 'The calendar starts in September 2026.' : MONTH_NOTE), dim: full } : { to: calMonth(pid, ML[i - 1]) },
      i === ML.length - 1 ? { to: toast(full ? 'The calendar ends in May 2027.' : MONTH_NOTE), dim: full } : { to: calMonth(pid, ML[i + 1]) },
      ym === '2026-11' ? null : calMonth(pid, '2026-11'));
    const hdr = A(body, B('h', { name: 'Weekdays' }), { fill: true });
    for (const w of WD) A(hdr, T(w, { size: 11, color: C.sub, align: 'CENTER' }), { fill: true });
    const first = `${y}-${pad2(m)}-01`;
    let d = addD(first, -dow(first));
    const its = itemsFor(pid, 'all', extra);
    for (let wk = 0; wk < 6; wk++) {
      if (wk > 0 && mon(d) !== m - 1) break;
      const r = A(body, B('h', { gap: 2, name: 'Week' }), { fill: true });
      for (let k = 0; k < 7; k++) {
        const inMonth = mon(d) === m - 1;
        const cell = A(r, B('v', { gap: 4, pad: [4, 2], cross: 'CENTER', r: 8, fill: d === TODAY ? C.accSoft : null, name: inMonth ? 'Tap · ' + dShort(d) : 'blank' }), { fill: true });
        cell.minHeight = 54;
        if (inMonth) {
          A(cell, T(String(dd(d)), { size: 13, w: d === TODAY ? 's' : 'r', color: d === TODAY ? C.acc : C.ink }));
          const day = its.filter((x) => x.date === d);
          const dots = A(cell, B('h', { gap: 2 }));
          for (const it of day.slice(0, 3)) { const dot = figma.createEllipse(); dot.resize(6, 6); dot.fills = [solid(kindStyle(it).ink)]; dots.appendChild(dot); }
          if (day.length > 3) A(dots, T('+', { size: 9, color: C.sub }));
          L(cell, inDays(d) ? calDay(pid, d) : day.length ? toast(DRAWN_NOTE) : toast('Nothing on this day.'));
        }
        d = addD(d, 1);
      }
    }
  });
}
function deadline(it) {
  if (it.camp) return CAMPS.winter.payBy;
  const p = PROV[it.prov];
  const total = it.start - p.cancel * 60;
  const off = Math.floor(total / 1440);
  return `${dShort(addD(it.date, off))}, ${tm(total - off * 1440)}`;
}
function isLate(it) {
  if (it.camp) return false;
  const p = PROV[it.prov];
  const total = it.start - p.cancel * 60;
  const off = Math.floor(total / 1440);
  const d = addD(it.date, off), m = total - off * 1440;
  return d < TODAY || (d === TODAY && m <= NOWMIN);
}
function payState(it) { return it.pay || (it.date < TODAY ? 'paid' : it.method === 'card' ? 'card' : 'later'); }

function item(pid, iid) {
  const id = `${pid}:item:${iid}`;
  return ref(id, () => {
    const it = findItem(pid, iid);
    if (!it) throw new Error('No item ' + iid);
    if (it.kind === 'teach' || it.kind === 'hit') return teachPage(id, pid, it);
    if (it.kind === 'wait') return waitPage(id, pid, it);
    return ownPage(id, pid, it);
  });
}

function teachPage(id, pid, it) {
  const past = it.date < TODAY;
  const { f, body } = screen(id, { name: `${WHO[pid]} · ${it.title} · ${dShort(it.date)}`, title: it.title, sub: `${dLong(it.date)} · ${tmr(it.start, it.end)}`, back: true, tabs: pid, active: 'cal', group: grp(pid, 'Sessions'), note: 'A session you run. Everything is on one page: who’s coming, plus Message, Change time, Cancel and Rain out. Any change tells everyone booked.' });
  if (it.cancelled) banner(body, 'Cancelled · ' + it.cancelled, C.soft);
  const ic = card(body, { fill: C.soft, stroke: false });
  A(ic, T(it.place, { size: 14 }), { fill: true });
  A(ic, T(it.priv ? (it.kind === 'hit' ? 'Paid hitting · 1 hour' : 'Private lesson') : `${it.roster.length} of ${it.cap} booked${it.wait ? ` · ${it.wait.length} on the waitlist` : ''}`, { size: 14, color: C.sub }), { fill: true });
  if (it.check) {
    const c = card(body, { fill: C.accSoft, stroke: false, gap: 10 });
    A(c, T(`${it.check.payer} says ${it.check.pron} sent ${money(it.check.amount)} by Venmo${it.check.forWho}. Did it arrive?`, { size: 14, w: 'm', lh: 20 }), { fill: true });
    const r = A(c, B('h', { gap: 8 }));
    mini(r, 'Yes, it arrived', toast(`Marked paid. ${it.check.payer} is told.`));
    mini(r, 'No', noArrive(pid, it.check.payer), true);
  }
  sec(body, it.priv ? 'Who' : 'Who’s coming');
  for (const sid of it.roster) {
    const s = studentOf(pid, sid);
    row(body, s.name, s.level + (s.junior ? ` · parent ${firstOf(s.parent)}` : ''), student(pid, sid));
  }
  if (it.wait && it.wait.length) {
    sec(body, 'Waitlist');
    for (const w of it.wait) {
      const s = studentOf(pid, w);
      const r = A(body, B('h', { gap: 10, pad: [10, 14], stroke: C.line, r: 12, name: 'Waitlist · ' + s.name }), { fill: true });
      const v = A(r, B('v', { gap: 2 }), { fill: true });
      A(v, T(s.name, { size: 15, w: 'm' }), { fill: true });
      A(v, T(s.level, { size: 13, color: C.sub }), { fill: true });
      mini(r, 'Admit', admitDlg(pid, it.id, w));
    }
  }
  const s0 = it.roster.length ? studentOf(pid, it.roster[0]) : null;
  if (it.isNew) banner(body, 'Just added. No one booked yet.');
  const msgTo = it.chat ? thread(pid, it.chat) : s0 ? dm(pid, s0.junior ? s0.parent : s0.name) : toast('Link copied. Send it to anyone you want to book.');
  const msgLabel = it.chat ? 'Message this group' : s0 ? `Message ${firstOf(s0.junior ? s0.parent : s0.name)}` : 'Share a link to book';
  if (past || it.cancelled) {
    para(body, past ? 'This one is over.' : 'Everyone booked was told.');
    btn(body, msgLabel, msgTo, 'secondary');
  } else {
    btn(body, msgLabel, msgTo, 'primary');
    btn(body, 'Change time', changeSheet(pid, it), 'secondary');
    btn(body, 'Cancel this day', cancelTeachDlg(pid, it), 'danger');
    btn(body, 'Rain out the whole day', rainDlg(pid, it.date), 'danger');
  }
  return f;
}

function ownTitle(it) {
  if (it.kind === 'kid') return it.title === 'Private lesson' ? `${it.who}’s lesson` : `${it.who}’s ${it.title}`;
  return it.title === 'Paid hit' ? 'Your paid hit' : it.title === 'Private lesson' ? 'Your lesson' : it.title;
}

function ownPage(id, pid, it) {
  const p = PROV[it.prov], pn = pname(p), past = it.date < TODAY;
  const { f, body } = screen(id, { name: `${WHO[pid]} · ${ownTitle(it)} · ${dShort(it.date)}`, title: ownTitle(it), sub: `${dLong(it.date)} · ${tmr(it.start, it.end)}`, back: true, tabs: pid, active: 'cal', group: grp(pid, 'Sessions'), note: 'Your own booking (or your child’s): coach, place, how to pay, and exactly what comes back if you can’t make it. Venmo opens filled in. Zelle shows the coach’s email or phone with Copy.' });
  if (it.cancelled) banner(body, 'Cancelled · ' + it.cancelled, C.soft);
  if (it.isNew) banner(body, 'Just booked.');
  const ic = card(body, { fill: C.soft, stroke: false });
  A(ic, T(it.place, { size: 14 }), { fill: true });
  A(ic, T(it.camp ? `Camp · ${CAMPS.winter.range} · 9 AM–12 PM` : `${money(it.price)}${it.kind === 'kid' ? ` · for ${it.who}` : ''}`, { size: 14, color: C.sub }), { fill: true });
  row(body, pn, p.kind === 'coach' ? 'Coach' : 'Hitting partner', prov(pid, it.prov), { avatar: p.name });
  if (!it.cancelled) payBlock(body, pid, it);
  if (!past && !it.cancelled) {
    btn(body, `Message ${pn}`, dm(pid, it.prov), 'secondary');
    btn(body, 'Add to calendar', toast('Added to your phone’s calendar.'), 'secondary');
    btn(body, 'Can’t make it', cantDlg(pid, it), 'danger');
  }
  return f;
}

function payBlock(body, pid, it) {
  const p = PROV[it.prov], pn = pname(p), st = payState(it);
  sec(body, 'Paying');
  const c = card(body, { gap: 10 });
  if (st === 'paid') A(c, T(it.method === 'card' ? `Paid ${money(it.price)} by card.` : `Paid ${money(it.price)} by ${METHOD[it.method]}. ${pn} confirmed it.`, { size: 14, lh: 20 }), { fill: true });
  else if (st === 'sent') A(c, T(`You said you sent ${money(it.price)} by ${METHOD[it.method]}. Waiting for ${pn} to confirm it arrived.`, { size: 14, lh: 20 }), { fill: true });
  else if (st === 'card') { const fee = cardFee(it.price); A(c, T(`Card: ${money(it.price + fee)} (${money(it.price)} + ${money(fee)} card fee) is charged ${deadline(it)}, when free cancelling ends.`, { size: 14, lh: 20 }), { fill: true }); }
  else {
    A(c, T(`Pay ${money(it.price)} by ${deadline(it)}${it.camp ? ', when the full refund ends' : ', when free cancelling ends'}.`, { size: 14, w: 'm', lh: 20 }), { fill: true });
    const r = A(c, B('h', { gap: 8 }), { fill: true });
    r.layoutWrap = 'WRAP'; r.counterAxisSpacing = 8;
    for (const m of p.methods) {
      if (m === 'venmo') mini(r, 'Venmo', venmoSheet(pid, it), true);
      if (m === 'zelle') mini(r, 'Zelle', zelleSheet(pid, it), true);
      if (m === 'cash') mini(r, 'Cash', toast(`Bring ${money(it.price)} cash. ${pn} marks it paid.`), true);
      if (m === 'card') mini(r, 'Card', cardSheet(pid, it), true);
    }
  }
}

function payNote(pid, it) { return `${it.camp ? it.title : it.title === 'Private lesson' ? 'Lesson' : it.title} · ${it.kind === 'kid' ? it.who : PEOPLE[pid].first}`; }
const payKey = (pid, it) => `${pid}:${it.prov}:${it.price}:${it.title}:${it.who || ''}`;

function venmoSheet(pid, it) {
  const p = PROV[it.prov], pn = pname(p);
  return sheet(`venmo:${payKey(pid, it)}`, { title: 'Pay by Venmo', text: 'Venmo opens with this filled in:', group: grp(pid, 'Pop-ups'), note: 'Venmo opens prefilled. It counts as paid only after the coach confirms it arrived.' }, (sh) => {
    const c = card(sh, { fill: C.soft, stroke: false });
    kv(c, 'To', '@' + p.venmo); kv(c, 'Amount', money(it.price)); kv(c, 'Note', payNote(pid, it));
    btn(sh, 'Open Venmo', swapToast('Opening Venmo…'));
    btn(sh, 'I sent it', swapToast(`Thanks. ${pn} is asked to confirm it arrived.`), 'secondary');
    btn(sh, 'Not now', 'CLOSE', 'secondary');
  });
}
function zelleSheet(pid, it) {
  const p = PROV[it.prov], pn = pname(p);
  return sheet(`zelle:${payKey(pid, it)}`, { title: 'Pay by Zelle', text: `Send ${money(it.price)} to ${pn} in your bank’s app, using Zelle:`, group: grp(pid, 'Pop-ups'), note: 'Zelle shows the coach’s email or phone with a Copy button. No screenshot needed.' }, (sh) => {
    field(sh, 'Zelle email or phone', p.zelle, { action: ['Copy', swapToast('Copied.')] });
    para(sh, `Name in Zelle: ${p.name}`);
    btn(sh, 'I sent it', swapToast(`Thanks. ${pn} is asked to confirm it arrived.`));
    btn(sh, 'Not now', 'CLOSE', 'secondary');
  });
}
function cardSheet(pid, it) {
  const fee = cardFee(it.price), total = Math.round((it.price + fee) * 100) / 100;
  return sheet(`card:${payKey(pid, it)}`, { title: 'Pay by card', text: `${money(it.price)} + ${money(fee)} card fee = ${money(total)}`, group: grp(pid, 'Pop-ups'), note: 'Card shows the small fee up front.' }, (sh) => {
    btn(sh, `Pay ${money(total)}`, swapToast('Paid. The receipt is in Payments.'));
    btn(sh, 'Not now', 'CLOSE', 'secondary');
  });
}

function cantDlg(pid, it) {
  const p = PROV[it.prov], pn = pname(p), st = payState(it);
  let back;
  if (it.camp) back = st === 'paid' ? `You get ${money(it.price)} back on your card (full refund until ${CAMPS.winter.payBy.split(',').slice(0, 2).join(',')}).` : 'Nothing was paid, so there’s nothing to refund.';
  else if (isLate(it)) back = `It’s less than ${p.cancel} hours before, so ${pn} may ask for ${money(it.price)} in late cancellation fees.`;
  else if (st === 'paid' || st === 'sent') back = it.method === 'card' ? `You get ${money(it.price)} back on your card.` : `${pn} will send your ${money(it.price)} back by ${METHOD[it.method]}.`;
  else if (st === 'card') back = 'Your card won’t be charged.';
  else back = 'Nothing was paid, so there’s nothing to refund.';
  const what = it.camp ? 'camp' : it.title === 'Paid hit' ? 'hit' : 'lesson';
  const title = it.kind === 'kid' ? `Cancel ${it.who}’s ${what}?` : `Cancel your ${what}?`;
  return dialog(`${pid}:cant:${title}:${back}`, { title, text: `${back} ${pn} will be told.`, group: grp(pid, 'Pop-ups'), note: 'Says exactly what comes back before you cancel.', buttons: [['Cancel it', swapToast(`Cancelled. ${pn} is told.`), 'danger'], ['Keep it', 'CLOSE', 'secondary']] });
}

function waitPage(id, pid, it) {
  const p = PROV[it.prov], pn = pname(p);
  const { f, body } = screen(id, { name: `${WHO[pid]} · Waitlist · ${it.title} · ${dShort(it.date)}`, title: it.title, sub: `${dLong(it.date)} · ${tmr(it.start, it.end)}`, back: true, tabs: pid, active: 'cal', group: grp(pid, 'Sessions'), note: 'Waitlist spots stay on the calendar, greyed out with a dashed edge, so they’re never mistaken for bookings.' });
  const ic = card(body, { fill: C.soft, stroke: false });
  A(ic, T(it.place, { size: 14 }), { fill: true });
  A(ic, T(`${money(it.price)}${it.who ? ` · for ${it.who}` : ''}`, { size: 14, color: C.sub }), { fill: true });
  row(body, pn, 'Coach', prov(pid, it.prov), { avatar: p.name });
  if (it.spot) {
    banner(body, 'A spot opened! Confirm by 6 PM today, or it goes to the next person.');
    btn(body, `Confirm ${it.who}’s spot`, toast(`${it.who}’s in. Pay ${pn} by ${deadline(it)}.`));
    btn(body, 'Give the spot away', dialog(`${pid}:pass:${it.id}`, { title: 'Give the spot away?', text: `${it.who} stays off ${it.title} on ${dShort(it.date)}. The next person gets the spot.`, group: grp(pid, 'Pop-ups'), buttons: [['Give it away', swapToast('Done. The next person gets it.'), 'danger'], ['Keep it', 'CLOSE', 'secondary']] }), 'secondary');
  } else {
    para(body, `You’re #${it.pos || 1} on the waitlist. We’ll text you if a spot opens.`, { color: C.ink });
    btn(body, 'Leave the waitlist', dialog(`${pid}:leave:${it.id}`, { title: 'Leave the waitlist?', text: `You won’t hear about spots in ${it.title} on ${dShort(it.date)}.`, group: grp(pid, 'Pop-ups'), buttons: [['Leave', swapToast('You’re off the waitlist.'), 'danger'], ['Stay on it', 'CLOSE', 'secondary']] }), 'danger');
  }
  return f;
}

function noArrive(pid, payer) {
  return dialog(`${pid}:noarrive:${payer}`, { title: `Tell ${payer} it hasn’t arrived?`, text: 'We ask them to check Venmo. It stays not paid until you say it arrived.', group: grp(pid, 'Pop-ups'), buttons: [[`Tell ${payer}`, swapToast(`${payer} is told it hasn’t arrived yet.`)], ['Not now', 'CLOSE', 'secondary']] });
}
function admitDlg(pid, iid, sid) {
  const it = findItem(pid, iid), s = studentOf(pid, sid), n = it.roster.length;
  return dialog(`${pid}:admit:${iid}:${sid}`, { title: `Admit ${firstOf(s.name)}?`, text: `${it.title} on ${dShort(it.date)} is full (${n} of ${it.cap}). Admitting ${firstOf(s.name)} makes it ${n + 1} of ${it.cap}. ${firstOf(s.name)} is told.`, group: grp(pid, 'Pop-ups'), buttons: [[`Admit ${firstOf(s.name)}`, swapToast(`${firstOf(s.name)} is in and told.`)], ['Not now', 'CLOSE', 'secondary']] });
}
function cancelTeachDlg(pid, it) {
  const n = it.roster.length;
  return dialog(`${pid}:cancel:${it.sid}:${n}`, { title: 'Cancel this day?', text: `Just this ${WDL[dow(it.date)]} of ${it.title}. ${n === 1 ? 'They’re' : `All ${n} are`} told, and anyone who paid gets it back.`, group: grp(pid, 'Pop-ups'), buttons: [['Cancel this day', swapToast('Cancelled. Everyone is told.'), 'danger'], ['Keep it', 'CLOSE', 'secondary']] });
}
function rainDlg(pid, date) {
  const its = ITEMS[pid].filter((x) => x.date === date && (x.kind === 'teach' || x.kind === 'hit') && !x.cancelled);
  const list = its.map((x) => `• ${x.title}, ${tmr(x.start, x.end)}`).join('\n');
  return dialog(`${pid}:rain:${date}`, { title: `Rain out ${dShort(date)}?`, text: `This cancels everything you run that day:\n${list}\nEveryone is told, and anyone who paid gets it back.`, group: grp(pid, 'Pop-ups'), note: 'One tap cancels the whole day.', buttons: [['Rain out the day', swapToast('Rained out. Everyone is told.'), 'danger'], ['Keep it', 'CLOSE', 'secondary']] });
}
function changeSheet(pid, it) {
  return sheet(`${pid}:change:${it.sid}`, { title: 'Change time', text: 'Everyone booked is told about the new time.', group: grp(pid, 'Pop-ups') }, (sh) => {
    field(sh, 'Day', `This ${WDL[dow(it.date)]}`);
    field(sh, 'Starts', tm(it.start));
    field(sh, 'Length', it.end - it.start === 60 ? '1 hour' : it.end - it.start === 90 ? '1 hour 30 min' : `${(it.end - it.start) / 60} hours`);
    btn(sh, 'Save and tell everyone', swapToast('Moved. Everyone booked is told.'));
    btn(sh, 'Not now', 'CLOSE', 'secondary');
  });
}
function bell(pid) {
  const id = `${pid}:bell`;
  return ref(id, () => {
    const { body } = screen(id, { name: `${WHO[pid]} · Notifications`, title: 'Notifications', back: true, tabs: pid, active: 'cal', group: grp(pid, 'Calendar'), note: 'The bell. Each notification takes you to the right place: a session, a chat, or a question.' });
    for (const [text, when, to] of bellOf(pid)) row(body, text, when, to, { weight: 'r' });
  });
}

const OFFERS = {
  a: [
    { id: 'o_mon', title: 'Monday adult group', sub: 'Mondays 6–7:30 PM · $40 · 6 of 8 · Adults', chat: 't_mon', kind: 'lesson' },
    { id: 'o_tue', title: 'Tuesday adult group', sub: 'Tuesdays 6–7:30 PM · $40 · full (8 of 8) · Adults', chat: 't_tue', kind: 'lesson' },
    { id: 'o_wed', title: 'Junior Development (10–14)', sub: 'Wednesdays 4:30–6 PM · $35 · 5 of 6 · Kids only', chat: 't_wed', kind: 'lesson' },
    { id: 'o_sat', title: 'Saturday orange ball', sub: 'Saturdays 9–10:30 AM · $30 · 4 of 6 · Kids only', chat: 't_sat', kind: 'lesson' },
    { id: 'o_match', title: 'Saturday Match Play', sub: 'Saturdays 11 AM–12:30 PM · $30 · full · Adults', kind: 'lesson' },
    { id: 'o_priv', title: 'Private lesson', sub: '$90 an hour · open times Monday to Saturday', kind: 'lesson' },
    { id: 'o_camp', title: 'Winter Junior Camp', sub: 'Dec 21–23 · 9 AM–12 PM · $85 a day or $225 for all 3 days · 6 of 12', chat: 't_winter', kind: 'camp' },
  ],
  s: [
    { id: 'o_hit', title: 'Hitting session', sub: '$60 an hour · weekday evenings and Saturday mornings', kind: 'hitting' },
  ],
};

function offers(pid) {
  const id = `${pid}:offers`;
  return ref(id, () => {
    const { body } = screen(id, { name: `${WHO[pid]} · What I offer`, title: 'What I offer', back: true, tabs: pid, active: PEOPLE[pid].tabs.includes('students') ? 'cal' : 'cal', group: grp(pid, 'Me'), note: 'Everything people can book from you, in one list. Reached from the Calendar header and from Me.' });
    for (const o of OFFERS[pid]) row(body, o.title, o.sub, offer(pid, o.id));
    btn(body, pid === 's' ? 'Add hitting times' : 'Add something new', addSheet(pid), 'secondary');
  });
}

function offer(pid, oid) {
  const id = `${pid}:offer:${oid}`;
  return ref(id, () => {
    const o = OFFERS[pid].find((x) => x.id === oid);
    const p = PROV[PEOPLE[pid].prov];
    const { body } = screen(id, { name: `${WHO[pid]} · ${o.title}`, title: o.title, back: true, tabs: pid, active: 'cal', group: grp(pid, 'Me'), note: 'One thing you offer. Edit uses the same simple form as adding.' });
    const c = card(body, { fill: C.soft, stroke: false });
    A(c, T(o.sub, { size: 14, lh: 20 }), { fill: true });
    A(c, T(`Free cancellation up to ${p.cancel} hours before.`, { size: 13, color: C.sub }), { fill: true });
    btn(body, 'See it on the calendar', calWeek(pid, 0, 'all'), 'secondary');
    if (o.chat) btn(body, 'Message this group', thread(pid, o.chat), 'secondary');
    if (pid === 'a') btn(body, 'Invite students', students(pid, 'all'), 'secondary');
    else btn(body, 'Share my page', toast('Link copied: vamoverse.app/p/sam-ortiz'), 'secondary');
    btn(body, 'Edit', form(pid, o.kind, oid));
  });
}

const ADD_LABELS = { lesson: 'Add a lesson', hitting: 'Add hitting times', camp: 'New camp', tournament: 'New tournament' };
function addSheet(pid) {
  const kinds = pid === 's' ? ['hitting'] : ['lesson', 'camp', 'tournament'];
  return sheet(`${pid}:add`, { title: 'Add to your calendar', group: grp(pid, 'Pop-ups'), note: 'The + button. Coaches get lessons, camps and tournaments. Hitting partners get hitting times.' }, (sh) => {
    for (const k of kinds) row(sh, ADD_LABELS[k], null, form(pid, k));
  });
}

const FORM_ADDED = {
  lesson: { title: 'Private lesson', short: 'New lesson', date: '2026-12-03', start: 600, dur: 60, view: ['week', 0] },
  hitting: { title: 'Paid hit (open)', short: 'Open hit', date: '2026-12-03', start: 600, dur: 60, view: ['week', 0] },
  camp: { title: 'Presidents’ Day Camp', short: 'Camp', date: '2027-02-15', start: 540, dur: 180, view: ['month', '2027-02'], more: ['2027-02-16', '2027-02-17'] },
  tournament: { title: 'Fremont Junior Open', short: 'Tournament', date: '2027-01-16', start: 480, dur: 480, view: ['month', '2027-01'] },
};

function form(pid, kind, editId) {
  const id = `${pid}:form:${kind}${editId ? ':' + editId : ''}`;
  return ref(id, () => {
    const edit = editId && OFFERS[pid].find((x) => x.id === editId);
    const { body } = screen(id, { name: `${WHO[pid]} · ${edit ? 'Edit ' + edit.title : ADD_LABELS[kind]}`, title: edit ? 'Edit' : ADD_LABELS[kind], back: true, group: grp(pid, 'Me'), note: 'One short form. Price is required. Fields can’t be typed in a Figma prototype; values show what a coach would enter. Tap the ticks to switch them on and off.' });
    if (kind === 'lesson') {
      field(body, 'Name', edit ? edit.title : 'Private lesson');
      sec(body, 'Kind'); opt(body, 'Private (1 person)', 'radio', !edit || edit.id === 'o_priv'); opt(body, 'Group', 'radio', !!edit && edit.id !== 'o_priv');
      sec(body, 'Who can book'); opt(body, 'Adults', 'radio', true); opt(body, 'Kids only', 'radio', false);
      field(body, 'Day', 'Thu, Dec 3'); field(body, 'Starts', '10 AM'); field(body, 'Length', '1 hour');
      opt(body, 'Repeat every week', 'check', false);
      field(body, 'Spots', '1'); field(body, 'Price (required)', '$90');
    } else if (kind === 'hitting') {
      field(body, 'Name', 'Hitting session'); field(body, 'Day', 'Thu, Dec 3'); field(body, 'Starts', '10 AM'); field(body, 'Length', '1 hour');
      opt(body, 'Repeat every week', 'check', false); field(body, 'Price (required)', '$60');
    } else if (kind === 'camp') {
      field(body, 'Name', edit ? edit.title : 'Presidents’ Day Camp'); field(body, 'First day', edit ? 'Mon, Dec 21' : 'Mon, Feb 15'); field(body, 'Last day', edit ? 'Wed, Dec 23' : 'Wed, Feb 17');
      field(body, 'Each day', '9 AM–12 PM'); field(body, 'Ages', '8–14'); field(body, 'Spots', '12');
      field(body, 'Price per day (required)', '$85'); field(body, 'Price for all days', '$225');
    } else {
      field(body, 'Name', 'Fremont Junior Open'); field(body, 'Day', 'Sat, Jan 16'); field(body, 'Starts', '8 AM'); field(body, 'Ages', '10–14'); field(body, 'Spots', '32'); field(body, 'Entry fee (required)', '$40');
    }
    sec(body, 'How people can pay');
    opt(body, 'Card (players pay the card fee)', 'check', true); opt(body, 'Venmo', 'check', true); opt(body, 'Zelle', 'check', true); opt(body, 'Cash', 'check', false);
    if (edit) { btn(body, 'Save', toast('Saved. Everyone booked is told.')); return; }
    const a = FORM_ADDED[kind];
    const key = `${pid}-added-${kind}`;
    const base = { kind: kind === 'hitting' ? 'hit' : 'teach', f: kind === 'hitting' ? 'hit' : 'teach', title: a.title, short: a.short, start: a.start, dur: a.dur, end: a.start + a.dur, place: PROV[PEOPLE[pid].prov].place, cap: kind === 'lesson' || kind === 'hitting' ? 1 : 12, roster: [], priv: kind === 'lesson' || kind === 'hitting', isNew: true };
    EXTRA_SETS[key] = [a.date].concat(a.more || []).map((d) => Object.assign({}, base, { id: `new-${kind}@${d}`, date: d }));
    for (const x of EXTRA_SETS[key]) EXTRA[`${pid}|${x.id}`] = x;
    btn(body, 'Save', a.view[0] === 'week' ? calWeek(pid, 0, 'all', key) : calMonth(pid, a.view[1], key));
  });
}

function chipMembers(pid, chip) {
  const all = STUDENTS[pid];
  if (chip === 'all') return all;
  if (chip === 'juniors') return all.filter((s) => s.junior);
  if (chip === 'adults') return all.filter((s) => !s.junior);
  if (chip === 'away') return all.filter((s) => s.last < '2026-10-30');
  if (chip === 'new') return all.filter((s) => NEW_GROUP.members.includes(s.id));
  return all.filter((s) => s.groups.includes(chip));
}
function chipLabel(chip) { const g = BUILTIN.concat(GROUPS, [NEW_GROUP]).find((x) => x.id === chip); return g.label; }
function nextFor(pid, sid) {
  const it = ITEMS[pid].find((x) => x.date >= TODAY && !x.cancelled && x.roster && x.roster.includes(sid));
  return it ? `Next: ${dShort(it.date)}, ${tm(it.start)}` : 'Nothing booked';
}
function inText(s) {
  const labels = s.groups.map((g) => GROUPS.find((x) => x.id === g).label);
  if (s.id === 'leo') labels.unshift('Private lessons');
  return labels.length ? labels.slice(0, 2).join(' · ') + (labels.length > 2 ? ` +${labels.length - 2}` : '') : 'Not in a group';
}
function units(list) {
  const out = [], seen = {};
  for (const s of list) {
    const k = s.fam || s.id;
    if (!seen[k]) { seen[k] = []; out.push(seen[k]); }
    seen[k].push(s);
  }
  return out;
}
function unitTitle(u) {
  const last = u[0].name.split(' ').slice(1).join(' ');
  const firsts = u.map((s) => firstOf(s.name)).join(' & ');
  const kids = u.filter((s) => s.junior);
  if (kids.length === u.length) return `${u.length > 1 ? firsts + ' ' + last : u[0].name} · parent ${firstOf(u[0].parent)}`;
  return `${firsts} ${last}`;
}

function memberRow(p, pid, s) {
  const r = A(p, B('h', { gap: 10, pad: [8, 0], name: 'Tap · ' + s.name }), { fill: true });
  const v = A(r, B('v', { gap: 2 }), { fill: true });
  A(v, T(s.name, { size: 15, w: 'm' }), { fill: true });
  A(v, T(`${s.junior ? s.age + ' · ' : ''}${s.level} · ${inText(s)}`, { size: 13, color: C.sub, lh: 18 }), { fill: true });
  A(v, T(nextFor(pid, s.id), { size: 13, color: C.sub }), { fill: true });
  A(r, T('›', { size: 20, color: C.faint }));
  L(r, student(pid, s.id));
}

function studentList(body, pid, list) {
  for (const u of units(list)) {
    if (u.length === 1 && !u[0].junior) { const s = u[0]; row(body, s.name, [`${s.level} · ${inText(s)}`, nextFor(pid, s.id)], student(pid, s.id)); continue; }
    const c = card(body, { gap: 0, pad: [10, 14] });
    A(c, T(unitTitle(u), { size: 13, w: 's', color: C.sub }), { fill: true });
    for (const s of u) memberRow(c, pid, s);
  }
}

function students(pid, chip, search) {
  const id = `${pid}:students:${chip}${search ? ':q' : ''}`;
  return ref(id, () => {
    const isA = pid === 'a';
    const right = isA ? [{ text: 'Invite', to: invite(pid, false) }] : [];
    const { body } = screen(id, { name: `${WHO[pid]} · Students${chip !== 'all' ? ' · ' + chipLabel(chip) : ''}${search ? ' · search' : ''}`, title: 'Students', big: isA, back: !isA, right, tabs: pid, active: isA ? 'students' : 'me', group: grp(pid, 'Students'), note: isA ? 'Students moved from the menu into its own tab. Families show together. Chips filter by group, including past camps, so you can invite last summer’s camp kids to Winter camp in one go.' : 'For a hitting partner, the people they hit with stay a “Students” row in Me, as today.' });
    field(body, null, search ? 'pa' : '', { placeholder: 'Search by name', iconName: 'search', to: search ? students(pid, chip) : students(pid, chip, true) });
    let list = chipMembers(pid, chip);
    if (search) list = list.filter((s) => (s.name + ' ' + (s.parent || '')).toLowerCase().includes('pa'));
    if (isA && !search) {
      const extra = chip === 'new' ? [NEW_GROUP] : [];
      chips(body, BUILTIN.concat(GROUPS, extra).map((g) => [g.label, students(pid, g.id), g.id === chip]).concat([['+ New group', newGroupSheet(pid), false]]));
      if (chip !== 'all') {
        const r = A(body, B('h', { gap: 8 }), { fill: true });
        const g = GROUPS.concat([NEW_GROUP]).find((x) => x.id === chip);
        btn(r, 'Message this group', g && g.chat ? thread(pid, g.chat) : msgGroupSheet(pid, chip), 'primary');
        btn(r, 'Invite to…', inviteToSheet(pid, chip), 'secondary');
      }
    }
    para(body, `${list.length} ${list.length === 1 ? 'person' : 'people'}`);
    studentList(body, pid, list);
  });
}

const KID_TARGETS = ['winter', 'wed', 'sat'], ADULT_TARGETS = ['mon', 'tue', 'match'];
function inviteToSheet(pid, chip) {
  const members = chipMembers(pid, chip);
  const kids = members.every((s) => s.junior), adults = members.every((s) => !s.junior);
  const targets = kids ? KID_TARGETS : adults ? ADULT_TARGETS : KID_TARGETS.concat(ADULT_TARGETS);
  return sheet(`${pid}:inviteTo:${chip}`, { title: `Invite ${chipLabel(chip)} to…`, text: 'Pick a lesson or camp. You confirm before anything is sent.', group: grp(pid, 'Pop-ups') }, (sh) => {
    for (const t of targets.filter((t) => t !== chip)) row(sh, GROUPS.find((g) => g.id === t).label, null, swap(inviteDlg(pid, chip, t)));
  });
}
function inviteDlg(pid, chip, target) {
  const members = chipMembers(pid, chip), already = members.filter((s) => s.groups.includes(target)), todo = members.length - already.length;
  const kids = members.every((s) => s.junior), tl = GROUPS.find((g) => g.id === target).label;
  const text = todo === 0 ? `Everyone in ${chipLabel(chip)} is already in ${tl}.` : `${already.length ? `${already.length} already ${already.length === 1 ? 'is' : 'are'} in it. ` : ''}${kids ? 'Their parents get' : 'They get'} a text with the link.`;
  return dialog(`${pid}:invite:${chip}:${target}`, { title: todo ? `Invite ${todo} ${kids ? (todo === 1 ? 'kid' : 'kids') : (todo === 1 ? 'person' : 'people')} to ${tl}?` : 'Nothing to send', text, group: grp(pid, 'Pop-ups'), buttons: todo ? [[`Invite ${todo}`, swapToast(`Invited ${todo}. They show on ${tl} once they sign up.`)], ['Not now', 'CLOSE', 'secondary']] : [['OK', 'CLOSE']] });
}
function msgGroupSheet(pid, chip) {
  const n = units(chipMembers(pid, chip)).length;
  return sheet(`${pid}:msg:${chip}`, { title: `Message ${chipLabel(chip)}`, text: 'Each family gets it as a private message. Replies come to you.', group: grp(pid, 'Pop-ups') }, (sh) => {
    field(sh, null, 'Hi! Winter Junior Camp is open, Dec 21–23. Want a spot?');
    btn(sh, `Send to ${n} ${n === 1 ? 'family' : 'families'}`, swapToast(`Sent to ${n} ${n === 1 ? 'family' : 'families'}.`));
  });
}
function newGroupSheet(pid) {
  return sheet(`${pid}:newgroup`, { title: 'New group', text: 'Your own group, like a doubles team or a tournament squad. Only you see it.', group: grp(pid, 'Pop-ups') }, (sh) => {
    field(sh, 'Name', NEW_GROUP.label);
    for (const sid of ['emma', 'sarah', 'grace', 'hana', 'raj']) opt(sh, studentOf(pid, sid).name, 'check', NEW_GROUP.members.includes(sid));
    btn(sh, 'Create group', students(pid, 'new'));
  });
}
function student(pid, sid) {
  const id = `${pid}:student:${sid}`;
  return ref(id, () => {
    const s = studentOf(pid, sid), isA = pid === 'a';
    const contact = s.junior ? s.parent : s.name;
    const { body } = screen(id, { name: `${WHO[pid]} · Student · ${s.name}`, title: s.name, sub: s.junior ? `${s.age} · ${s.level} · parent ${s.parent}` : s.level, back: true, tabs: pid, active: isA ? 'students' : 'me', group: grp(pid, 'Students'), note: 'One student. Message goes to the parent for juniors. Notes are private. Money is one quiet line, and only when something isn’t paid.' });
    btn(body, `Message ${firstOf(contact)}`, dm(pid, contact));
    if (s.unpaid) { const r = A(body, B('h', { gap: 8 }), { fill: true }); A(r, T(s.unpaid, { size: 13, color: C.sub }), { fill: true }); mini(r, 'Mark paid', toast('Marked paid.'), true); }
    sec(body, 'Private notes');
    const n = card(body, { gap: 8 });
    A(n, T(s.notes || 'Add a note…', { size: 15, color: s.notes ? C.ink : C.faint, lh: 21 }), { fill: true });
    const nr = A(n, B('h', { gap: 8 }), { fill: true });
    A(nr, T('Only you see these.', { size: 12, color: C.sub }), { fill: true });
    mini(nr, 'Save notes', toast('Saved. Only you see these.'), true);
    sec(body, 'Coming up');
    const up = ITEMS[pid].filter((x) => x.date >= TODAY && !x.cancelled && x.roster && x.roster.includes(sid)).slice(0, 3);
    if (!up.length) para(body, 'Nothing booked.');
    for (const it of up) row(body, it.title, `${dShort(it.date)} · ${tmr(it.start, it.end)}`, item(pid, it.id));
    sec(body, 'Attendance');
    para(body, `Came to ${s.came[0]} of ${s.came[1]} since September.`, { color: C.ink });
    const camps = s.groups.map((g) => GROUPS.find((x) => x.id === g)).filter((g) => g.camp);
    if (camps.length) {
      sec(body, 'Camps');
      for (const g of camps) row(body, g.label.replace(' (ended)', ''), g.ended ? `${g.camp} · came every day` : `${g.camp} · signed up`, g.ended ? students(pid, g.id) : item(pid, 'a_camp@2026-12-21'));
    }
    if (isA) btn(body, 'Add to group', addToGroupSheet(pid, sid), 'secondary');
    btn(body, 'Remove from my students', dialog(`${pid}:remove`, { title: 'Remove from your students?', text: 'They leave your Students list. Bookings already made stay.', group: grp(pid, 'Pop-ups'), buttons: [['Remove', swapToast('Removed. Their bookings stay.'), 'danger'], ['Keep', 'CLOSE', 'secondary']] }), 'danger');
  });
}

function addToGroupSheet(pid, sid) {
  return sheet(`${pid}:addgroup`, { title: 'Add to a group', text: 'Your own groups. Lesson and camp groups fill up from bookings.', group: grp(pid, 'Pop-ups') }, (sh) => {
    opt(sh, 'Tournament squad', 'check', false);
    opt(sh, NEW_GROUP.label, 'check', false);
    btn(sh, 'Save', swapToast('Saved.'));
    textBtn(sh, '+ New group', swap(newGroupSheet(pid)), C.acc, { center: true, fill: true });
  });
}

function invite(pid, added) {
  const id = `${pid}:invite${added ? ':added' : ''}`;
  return ref(id, () => {
    const { body } = screen(id, { name: `${WHO[pid]} · Invite students${added ? ' · added' : ''}`, title: 'Invite students', back: true, tabs: pid, active: 'students', group: grp(pid, 'Students'), note: 'Paste box first, then your share link, then “Invited, not joined yet” below the box.' });
    if (added) banner(body, 'Added 2. Tap Text or Email to send each invite from your phone.');
    para(body, 'Paste from a spreadsheet or your contacts: one person per line, with a name and an email or mobile number.');
    field(body, null, 'Grace Ho, grace.ho@example.com\nOwen Diaz, (510) 555-0175');
    btn(body, 'Add them', invite(pid, true));
    sec(body, 'Or share your link');
    field(body, null, 'vamoverse.app/p/alex-rivera', { action: ['Copy', toast('Link copied.')] });
    btn(body, 'Share', toast('Opens your phone’s share menu.'), 'secondary');
    const list = [['Tom Lee', '(415) 555-0142', 'Text'], ['Jess Wong', 'jess.wong@example.com', 'Email']].concat(added ? [['Grace Ho', 'grace.ho@example.com', 'Email'], ['Owen Diaz', '(510) 555-0175', 'Text']] : []);
    sec(body, `Invited, not joined yet (${list.length})`);
    para(body, 'They show up in Students once they join or book.');
    for (const [name, contact, how] of list) {
      const r = A(body, B('h', { gap: 10, pad: [10, 14], stroke: C.line, r: 12, name: 'Invite · ' + name }), { fill: true });
      const v = A(r, B('v', { gap: 2 }), { fill: true });
      A(v, T(name, { size: 15, w: 'm' }), { fill: true });
      A(v, T(contact, { size: 13, color: C.sub }), { fill: true });
      mini(r, how, toast(how === 'Text' ? 'Opens Messages with the invite ready to send.' : 'Opens Mail with the invite ready to send.'), true);
    }
  });
}

function chat(pid) {
  const id = `${pid}:chat`;
  return ref(id, () => {
    const { body } = screen(id, { name: `${WHO[pid]} · Chat`, title: 'Chat', big: true, tabs: pid, active: 'chat', group: grp(pid, 'Chat'), note: 'A normal chat app. Questions from people who haven’t booked yet sit on top. Group chats: everyone posts. Announcements (a whole camp): only the coach posts, and replies go to the coach privately. For juniors, messages go to the parent, one chat per family.' });
    const qs = QUESTIONS[pid] || [];
    if (qs.length) {
      sec(body, 'Questions · from people who haven’t booked yet');
      for (const q of qs) row(body, q.name, q.text, question(pid, q.id), { avatar: q.name, right: q.at, fill: C.accSoft });
    }
    sec(body, 'Chats');
    for (const t of THREADS[pid]) {
      const last = t.msgs[t.msgs.length - 1];
      const kindLabel = t.kind === 'group' ? 'Group chat' : t.kind === 'announce' ? 'Announcements' : t.sub;
      row(body, t.title, `${kindLabel} · ${last[0] === 'me' ? 'You: ' : ''}${last[1]}`, thread(pid, t.id), { avatar: t.title, right: last[2], badge: t.unread });
    }
  });
}

function threadScreen(id, pid, t, o = {}) {
  const msgs = t.msgs.concat(o.extra || []);
  const owner = t.kind === 'announce' && t.owner !== 'me' ? t.owner : null;
  const draft = t.kind === 'announce' ? 'Reminder: camp starts at 9 AM sharp.' : t.kind === 'group' ? 'See everyone there!' : 'Sounds good, see you then!';
  const { body } = screen(id, {
    name: `${WHO[pid]} · Chat · ${t.title}${o.sent ? ' · sent' : ''}`, title: t.title, sub: t.sub, back: true, tabs: pid, active: 'chat', group: grp(pid, 'Chat'),
    note: owner ? 'Announcements: only the coach posts. Replies go to the coach privately, so a 9-family camp chat doesn’t fill up.' : t.kind === 'group' ? 'Group chat for a lesson series or a small coach-made group: everyone can post.' : 'One-on-one chat.',
    footer: (ft) => {
      if (owner) { para(ft, `Only ${owner} posts here. Replies go to ${owner} privately.`); btn(ft, `Reply to ${owner}`, dm(pid, t.prov)); }
      else if (o.sent) composer(ft, '', toast('Type a message first.'));
      else composer(ft, draft, o.sentTo || threadSent(pid, t, id, draft));
    },
  });
  if (!msgs.length) para(body, o.empty || 'No messages yet.', { color: C.sub });
  for (const [from, text] of msgs) bubble(body, from, text, from === 'me', t.kind !== 'direct');
}

function threadSent(pid, t, baseId, draft) {
  const id = baseId + ':sent';
  return ref(id, () => { threadScreen(id, pid, t, { extra: [['me', draft, 'now']], sent: true }); return REG.get(id).node || PLACED[PLACED.length - 1].frame; });
}

function thread(pid, tid) {
  const id = `${pid}:thread:${tid}`;
  return ref(id, () => { const t = THREADS[pid].find((x) => x.id === tid); threadScreen(id, pid, t); return PLACED[PLACED.length - 1].frame; });
}

function question(pid, qid) {
  const id = `${pid}:question:${qid}`;
  return ref(id, () => {
    const q = QUESTIONS[pid].find((x) => x.id === qid);
    const { body } = screen(id, {
      name: `${WHO[pid]} · Question · ${q.name}`, title: q.name, sub: 'Hasn’t booked with you yet', back: true, tabs: pid, active: 'chat', group: grp(pid, 'Chat'),
      note: 'Anyone can message a coach or hitting partner before booking. Reply turns it into a normal chat. Block stops them.',
      footer: (ft) => {
        const r = A(ft, B('h', { gap: 8 }), { fill: true });
        btn(r, 'Block', dialog(`${pid}:block:${qid}`, { title: `Block ${q.name}?`, text: `${firstOf(q.name)} won’t be able to message you again.`, group: grp(pid, 'Pop-ups'), buttons: [['Block', swapToast(`Blocked. ${firstOf(q.name)} can’t message you.`), 'danger'], ['Not now', 'CLOSE', 'secondary']] }), 'danger');
        btn(r, 'Reply', replied(pid, q));
      },
    });
    bubble(body, q.name, q.text, false, false);
  });
}

function replied(pid, q) {
  const id = `${pid}:replied:${q.id}`;
  return ref(id, () => { threadScreen(id, pid, { id: q.id, kind: 'direct', title: q.name, sub: 'Now a normal chat', msgs: [[q.name, q.text, q.at]] }); return PLACED[PLACED.length - 1].frame; });
}

function dm(pid, key) {
  const p = PROV[key];
  const name = p ? pname(p) : key;
  const found = THREADS[pid].find((t) => (p && t.prov === key) || t.title === name);
  if (found) return thread(pid, found.id);
  const id = `${pid}:dm:${key}`;
  return ref(id, () => {
    threadScreen(id, pid, { id: 'dm-' + key, kind: 'direct', title: name, sub: p ? 'You haven’t booked yet. Ask anything.' : 'New chat', msgs: [] }, { empty: p ? 'Ask a question. You don’t need to book first.' : 'Say hello.' });
    return PLACED[PLACED.length - 1].frame;
  });
}
const TIMEOF = (m) => m < 720 ? 'morning' : m < 1020 ? 'afternoon' : 'evening';
const LEVELS = [['', 'Any level'], ['kids', 'Kids'], ['beg', 'New to tennis or beginner'], ['int', 'Intermediate (NTRP 3.0–3.5)'], ['adv', 'Advanced (NTRP 4.0+)']];
const DAYS = [['', 'Any day'], ['wkday', 'Weekdays'], ['wkend', 'Weekends']];
const TIMES = [['', 'Any time'], ['morning', 'Mornings'], ['afternoon', 'Afternoons'], ['evening', 'Evenings']];
const TYPES = [['coaches', 'Coaches'], ['hitters', 'Hitting partners'], ['classes', 'Group classes'], ['camps', 'Camps']];

function catalog(pid) {
  const own = PEOPLE[pid].prov, out = [];
  for (const p of Object.values(PROV)) {
    if (p.id === own) continue;
    out.push({ type: p.kind === 'coach' ? 'coaches' : 'hitters', name: p.kind === 'coach' ? `Coach ${p.name}` : p.name, sub: `${p.kind === 'coach' ? 'Coach' : 'Hitting partner'} · ${p.area}${p.rating ? ' · plays ' + p.rating : ''}`, right: `${money(p.rate)}/hr`, lv: p.lv, days: p.days, times: p.times, to: prov(pid, p.id) });
  }
  for (const c of CLASSES) {
    if (c.prov === own) continue;
    out.push({ type: 'classes', name: c.title, sub: `${c.aud} · ${WDL[c.wd]}s ${tmr(c.start, c.start + c.dur)} · ${PROV[c.prov].call}`, right: c.taken >= c.cap ? 'Full' : `${c.cap - c.taken} left`, lv: c.lv, days: [c.wd], times: [TIMEOF(c.start)], to: cls(pid, c.id) });
  }
  for (const k of Object.values(CAMPS)) {
    if (k.prov === own) continue;
    out.push({ type: 'camps', name: k.title, sub: `Kids only · ages ${k.ages} · ${k.range} · ${PROV[k.prov].call}`, right: `${money(k.day)}/day`, lv: ['kids'], days: k.dates.map(dow), times: ['morning'], to: camp(pid, k.id) });
  }
  return out;
}

function find(pid, mode, key) {
  const id = `${pid}:find:${mode}:${key}`;
  return ref(id, () => {
    const P = PEOPLE[pid];
    const label = mode === 'root' ? '' : mode === 'q' ? ' · search “Lee”' : ` · ${(mode === 'type' ? TYPES : mode === 'level' ? LEVELS : mode === 'day' ? DAYS : TIMES).find((x) => x[0] === key)[1]}`;
    const { body } = screen(id, { name: `${WHO[pid]} · Find${label}`, title: 'Find', big: true, tabs: pid, active: 'find', group: grp(pid, 'Find & book'), note: 'Your coaches first, for one-tap rebooking. Then search, type chips and three filters that really filter. Classes say Adults or Kids only. Coaches use Find too.' });
    if (mode === 'root' && P.coaches.length) {
      sec(body, 'Your coaches');
      const r = A(body, B('h', { gap: 8 }), { fill: true });
      for (const c of P.coaches) {
        const p = PROV[c];
        const cc = A(r, B('v', { gap: 6, pad: 12, stroke: C.line, r: 12, cross: 'CENTER', name: 'Tap · ' + pname(p) }), { fill: true });
        A(cc, avatar(p.name, 44));
        A(cc, T(pname(p), { size: 14, w: 's' }));
        A(cc, T('Book again', { size: 13, w: 'm', color: C.acc }));
        L(cc, prov(pid, c));
      }
    }
    field(body, null, mode === 'q' ? 'Lee' : '', { placeholder: 'Search coaches, classes, camps', iconName: 'search', to: mode === 'q' ? find(pid, 'root', '') : find(pid, 'q', '') });
    chips(body, TYPES.map(([k, l]) => [l, mode === 'type' && key === k ? find(pid, 'root', '') : find(pid, 'type', k), mode === 'type' && key === k]));
    const fr = A(body, B('h', { gap: 8 }), { fill: true });
    for (const [kind, list, title] of [['level', LEVELS, 'Level'], ['day', DAYS, 'Day'], ['time', TIMES, 'Time']]) {
      const on = mode === kind;
      const b = A(fr, B('h', { gap: 4, pad: [8, 10], r: 10, stroke: on ? null : C.line, fill: on ? C.dark : C.white, main: 'CENTER', name: 'Tap · ' + title }), { fill: true });
      A(b, T(on ? list.find((x) => x[0] === key)[1].split(' (')[0] : title, { size: 13, w: 'm', color: on ? C.white : C.ink }));
      A(b, icon('down', on ? C.white : C.sub, 14));
      L(b, filterSheet(pid, kind, list, title));
    }
    let res = catalog(pid);
    if (mode === 'type') res = res.filter((x) => x.type === key);
    if (mode === 'level') res = res.filter((x) => x.lv.includes(key));
    if (mode === 'day') res = res.filter((x) => x.days.some((d) => key === 'wkend' ? d === 0 || d === 6 : d >= 1 && d <= 5));
    if (mode === 'time') res = res.filter((x) => x.times.includes(key));
    if (mode === 'q') res = res.filter((x) => (x.name + ' ' + x.sub).toLowerCase().includes('lee'));
    if (!res.length) para(body, 'No one matches. Try another filter.');
    for (const [k, l] of TYPES) {
      const g = res.filter((x) => x.type === k);
      if (!g.length) continue;
      sec(body, l);
      for (const x of g) row(body, x.name, x.sub, x.to, { right: x.right });
    }
  });
}

function filterSheet(pid, kind, list, title) {
  return sheet(`${pid}:filter:${kind}`, { title, group: grp(pid, 'Pop-ups') }, (sh) => {
    for (const [k, l] of list) row(sh, l, null, k ? find(pid, kind, k) : find(pid, 'root', ''));
  });
}

function prov(pid, provId) {
  const id = `${pid}:prov:${provId}`;
  return ref(id, () => {
    const p = PROV[provId];
    const { body } = screen(id, { name: `${WHO[pid]} · ${pname(p)}`, title: p.kind === 'coach' ? `Coach ${p.name}` : p.name, sub: `${p.kind === 'coach' ? 'Coach' : 'Hitting partner'} · ${p.area}`, back: true, tabs: pid, active: 'find', group: grp(pid, 'Find & book'), note: 'A coach or hitting partner’s page. Ask a question works before booking. Open times, classes, camps and the cancel rule are all here.' });
    const c = card(body, { fill: C.soft, stroke: false });
    A(c, T(p.head, { size: 14, lh: 20 }), { fill: true });
    A(c, T(`${money(p.rate)} an hour${p.rating ? ' · plays ' + p.rating : ''}${p.verified ? ' · safety check completed' : ''}`, { size: 13, color: C.sub }), { fill: true });
    btn(body, 'Ask a question', dm(pid, provId), 'secondary');
    sec(body, 'Open times');
    const r = A(body, B('h', { gap: 8 }), { fill: true });
    r.layoutWrap = 'WRAP'; r.counterAxisSpacing = 8;
    p.slots.forEach(([d, m], i) => btn(r, `${dShort(d)} · ${tm(m)}`, bookStart(pid, `slot:${provId}:${i}`), 'miniLight', false));
    para(body, `Free cancellation up to ${p.cancel} hours before.`);
    const cl = CLASSES.filter((x) => x.prov === provId);
    if (cl.length) { sec(body, 'Group classes'); for (const x of cl) row(body, x.title, `${x.aud} · ${WDL[x.wd]}s ${tmr(x.start, x.start + x.dur)}`, cls(pid, x.id), { right: x.taken >= x.cap ? 'Full' : `${x.cap - x.taken} left` }); }
    const ca = Object.values(CAMPS).filter((x) => x.prov === provId);
    if (ca.length) { sec(body, 'Camps'); for (const x of ca) row(body, x.title, `Kids only · ${x.range} · ${money(x.day)} a day or ${money(x.all)} for all 3 days`, camp(pid, x.id)); }
  });
}

function nextWd(wd) { let d = addD(TODAY, 1); while (dow(d) !== wd) d = addD(d, 1); return d; }
function offerOf(key) {
  const [kind, a, b] = key.split(':');
  if (kind === 'slot') { const p = PROV[a], [d, m] = p.slots[Number(b)]; return { prov: a, date: d, start: m, dur: 60, price: p.rate, title: p.kind === 'coach' ? 'Private lesson' : 'Paid hit', aud: 'any', place: p.place }; }
  const c = CLASSES.find((x) => x.id === a);
  return { prov: c.prov, date: nextWd(c.wd), start: c.start, dur: c.dur, price: c.price, title: c.title, aud: c.aud, place: PROV[c.prov].place };
}
function whoOptions(pid, o) {
  const P = PEOPLE[pid], out = [];
  if (o.aud !== 'Kids only' && P.plays) out.push('me');
  if (o.aud !== 'Adults') for (const k of P.kids) out.push(k.first);
  return out;
}

function bookStart(pid, key) {
  const o = offerOf(key), who = whoOptions(pid, o);
  if (!who.length) return noOneSheet(pid, o);
  if (who.length === 1) return bookPage(pid, key, who[0]);
  const id = `${pid}:book:${key}:who`;
  return ref(id, () => {
    const { body } = screen(id, { name: `${WHO[pid]} · Book · who’s playing`, title: 'Who’s playing?', sub: `${o.title} · ${dShort(o.date)}, ${tm(o.start)}`, back: true, group: grp(pid, 'Find & book'), note: 'Step 1 of booking, only for people who book for more than one person.' });
    for (const w of who) row(body, w === 'me' ? 'Me' : w, w === 'me' ? PEOPLE[pid].rating : PEOPLE[pid].kids.find((k) => k.first === w).level, bookPage(pid, key, w));
  });
}
function noOneSheet(pid, o) {
  return sheet(`${pid}:noone:${o.aud}`, { title: o.aud === 'Kids only' ? 'This one is for kids' : 'This one is for adults', text: o.aud === 'Kids only' ? 'Add a child in Me, then book for them.' : 'Turn on “I play tennis” in Me to book for yourself.', group: grp(pid, 'Pop-ups') }, (sh) => {
    btn(sh, o.aud === 'Kids only' ? 'Add a child' : 'Go to Me', o.aud === 'Kids only' ? kids(pid) : me(pid));
    btn(sh, 'Not now', 'CLOSE', 'secondary');
  });
}

function conflictOf(pid, o, who) {
  return ITEMS[pid].find((x) => x.date === o.date && !x.cancelled && x.kind !== 'wait' && x.start < o.start + o.dur && o.start < x.end && (who === 'me' ? ['teach', 'hit', 'mine'].includes(x.kind) : x.kind === 'kid' && x.who === who));
}
function plainName(x) { return x.kind === 'teach' || x.kind === 'hit' || x.kind === 'kid' ? x.title : line(x).replace(/^Your /, 'your '); }

function bookPage(pid, key, who) {
  const id = `${pid}:book:${key}:${who}`;
  return ref(id, () => {
    const o = offerOf(key), p = PROV[o.prov], pn = pname(p), fee = cardFee(o.price);
    const total = Math.round((o.price + fee) * 100) / 100;
    const due = deadline({ prov: o.prov, date: o.date, start: o.start });
    const { body } = screen(id, { name: `${WHO[pid]} · Book · ${o.title} · ${who}`, title: 'Book', back: true, group: grp(pid, 'Find & book'), note: 'One page: what you’re booking, how to pay, then Book. If it overlaps something already on your calendar, you’re asked first. The pay choices toggle when tapped.' });
    const c = card(body, { fill: C.soft, stroke: false });
    A(c, T(`${o.title} with ${pn}`, { size: 15, w: 's' }), { fill: true });
    A(c, T(`${dLong(o.date)} · ${tmr(o.start, o.start + o.dur)}`, { size: 14 }), { fill: true });
    A(c, T(`${o.place} · ${money(o.price)}${who !== 'me' ? ` · for ${who}` : ''}`, { size: 13, color: C.sub }), { fill: true });
    sec(body, 'How to pay');
    p.methods.forEach((m, i) => {
      const label = m === 'card' ? `Card\n${money(total)} (${money(o.price)} + ${money(fee)} card fee), charged now` : m === 'venmo' ? `Venmo\nPay by ${due}. Venmo opens filled in.` : m === 'zelle' ? `Zelle\nSend to ${p.zelle} by ${due}.` : `Cash\nBring ${money(o.price)} to the court.`;
      opt(body, label, 'radio', i === 0);
    });
    para(body, `Free cancellation up to ${p.cancel} hours before.`);
    const conf = conflictOf(pid, o, who);
    const done = booked(pid, key, who);
    btn(body, 'Book', conf ? dialog(`${pid}:conflict:${key}:${who}`, { title: 'Already booked then', text: `${who === 'me' ? 'You’re' : who + ' is'} already at ${plainName(conf)}, ${tmr(conf.start, conf.end)}. Book anyway?`, group: grp(pid, 'Pop-ups'), note: 'Double-booking check before booking.', buttons: [['Book anyway', done], ['Pick another time', 'CLOSE', 'secondary']] }) : done);
  });
}

function booked(pid, key, who) {
  const id = `${pid}:booked:${key}:${who}`;
  return ref(id, () => {
    const o = offerOf(key), p = PROV[o.prov], pn = pname(p);
    const iid = `bk-${key.replace(/:/g, '-')}-${who}@${o.date}`;
    const it = { id: iid, sid: 'bk', kind: who === 'me' ? 'mine' : 'kid', who: who === 'me' ? null : who, f: who === 'me' ? 'mine' : who.toLowerCase(), prov: o.prov, title: o.title, short: who === 'me' ? pn : who, place: o.place, date: o.date, start: o.start, end: o.start + o.dur, price: o.price, method: 'venmo', isNew: true };
    EXTRA[`${pid}|${iid}`] = it;
    EXTRA_SETS[`${pid}-${iid}`] = [it];
    const { body } = screen(id, { name: `${WHO[pid]} · You’re booked · ${o.title}`, title: 'You’re booked', group: grp(pid, 'Find & book'), note: 'Booked. “See it on your calendar” opens the day with the new booking on it.' });
    const ok = A(body, B('h', { main: 'CENTER', cross: 'CENTER', fill: C.teach, r: 32 }));
    fix(ok, 64, 64); A(ok, icon('check', C.teachInk, 32));
    A(body, T(`${line(it)}`, { size: 17, w: 's', lh: 23 }), { fill: true });
    para(body, `${dLong(o.date)} · ${tmr(o.start, o.start + o.dur)} · ${o.place}`, { color: C.ink });
    para(body, `Card is charged now. Venmo, Zelle or cash: pay by ${deadline({ prov: o.prov, date: o.date, start: o.start })}. ${pn} is told.`);
    btn(body, 'See it on your calendar', calDay(pid, o.date, `${pid}-${iid}`));
    btn(body, `Message ${pn}`, dm(pid, o.prov), 'secondary');
  });
}

function cls(pid, cid) {
  const id = `${pid}:class:${cid}`;
  return ref(id, () => {
    const c = CLASSES.find((x) => x.id === cid), p = PROV[c.prov], full = c.taken >= c.cap;
    const { body } = screen(id, { name: `${WHO[pid]} · ${c.title}`, title: c.title, sub: `${c.aud} · ${p.call}`, back: true, tabs: pid, active: 'find', group: grp(pid, 'Find & book'), note: 'A group class. Labelled Adults or Kids only, so parents and adults know at a glance.' });
    const k = card(body, { fill: C.soft, stroke: false });
    A(k, T(`${WDL[c.wd]}s · ${tmr(c.start, c.start + c.dur)}`, { size: 15, w: 's' }), { fill: true });
    A(k, T(`${p.place}\nLevel: ${c.level}${c.ages ? ` · ages ${c.ages}` : ''}\n${money(c.price)} a session · ${full ? 'Full' : `${c.cap - c.taken} of ${c.cap} spots left`}`, { size: 14, color: C.sub, lh: 20 }), { fill: true });
    row(body, pname(p), 'Coach', prov(pid, c.prov), { avatar: p.name });
    if (full) btn(body, 'Join the waitlist', toast('You’re on the waitlist. We’ll text you if a spot opens.'));
    else btn(body, `Book ${dShort(nextWd(c.wd))}`, bookStart(pid, `class:${cid}`));
    btn(body, 'Ask a question', dm(pid, c.prov), 'secondary');
  });
}

function campBody(body, pid, k, kidsList, signedUp, doneTo, addKidTo) {
  const p = PROV[k.prov];
  const c = card(body, { fill: C.soft, stroke: false });
  A(c, T(`${dShort(k.dates[0])} – ${dShort(k.dates[k.dates.length - 1])} · ${tmr(k.start, k.end)}`, { size: 15, w: 's' }), { fill: true });
  A(c, T(`${k.place}\nKids only · ages ${k.ages}\nLevel: ${k.level}\n${money(k.day)} a day, or ${money(k.all)} for all 3 days · ${k.left} spots left`, { size: 14, color: C.sub, lh: 20 }), { fill: true });
  para(body, k.refund);
  if (!doneTo) return;
  sec(body, 'Who’s going');
  const ok = kidsList.filter((x) => x.age >= k.amin && x.age <= k.amax && !signedUp.includes(x.first));
  for (const x of kidsList.filter((x) => signedUp.includes(x.first))) para(body, `${x.first} · already signed up`);
  for (const x of kidsList.filter((x) => !signedUp.includes(x.first) && !(x.age >= k.amin && x.age <= k.amax))) para(body, `${x.first} · this camp is for ages ${k.ages}`);
  if (!ok.length) { para(body, 'Add a child to sign up.', { color: C.ink }); btn(body, 'Add a child', addKidTo); return; }
  ok.forEach((x, i) => opt(body, `${x.name}\n${x.age} · ${x.level}`, 'radio', i === 0));
  sec(body, 'Which days');
  opt(body, `All 3 days · ${money(k.all)}`, 'radio', true);
  k.dates.forEach((d) => opt(body, `${dShort(d)} only · ${money(k.day)}`, 'check', false));
  sec(body, 'How to pay');
  opt(body, `Card\n${money(k.all)} + card fee, charged now`, 'radio', true);
  opt(body, `Venmo\nPay ${p.call} by ${k.payBy}, when the full refund ends`, 'radio', false);
  opt(body, `Zelle\nSend to ${p.zelle} by ${k.payBy}`, 'radio', false);
  const wr = A(body, B('h', { gap: 8 }), { fill: true });
  const wo = opt(wr, 'I agree to the camp waiver', 'check', false);
  mini(wr, 'Read it', sheet(`waiver:${pid}`, { title: 'Camp waiver', text: WAIVER, group: grp(pid, 'Pop-ups') }, (sh) => btn(sh, 'Close', 'CLOSE', 'secondary')), true);
  btn(body, `Sign up ${ok[0].first}`, doneTo);
}

function camp(pid, kid) {
  const id = `${pid}:camp:${kid}`;
  return ref(id, () => {
    const k = CAMPS[kid], P = PEOPLE[pid];
    const signed = ITEMS[pid].filter((x) => x.camp && x.kind === 'kid').map((x) => x.who);
    const { body } = screen(id, { name: `${WHO[pid]} · ${k.title}`, title: k.title, sub: `${PROV[k.prov].call} · ${k.range}`, back: true, tabs: pid, active: 'find', group: grp(pid, 'Find & book'), note: 'A camp page, signed in: pick the child, whole camp or single days, and how to pay.' });
    const kidOk = P.kids.find((x) => x.age >= k.amin && x.age <= k.amax && !signed.includes(x.first));
    campBody(body, pid, k, P.kids, signed, kidOk ? campDone(pid, kid, kidOk.first) : null, kids(pid));
    if (!kidOk) {
      for (const x of P.kids) para(body, signed.includes(x.first) ? `${x.first} · already signed up` : `${x.first} · this camp is for ages ${k.ages}`);
      para(body, 'Add a child to sign up.', { color: C.ink });
      btn(body, 'Add a child', kids(pid));
    }
    btn(body, `Ask ${PROV[k.prov].call} a question`, dm(pid, k.prov), 'secondary');
  });
}

function campDone(pid, kid, who) {
  const id = `${pid}:campdone:${kid}:${who}`;
  return ref(id, () => {
    const k = CAMPS[kid], p = PROV[k.prov];
    const key = `${pid}-camp-${kid}-${who}`;
    EXTRA_SETS[key] = k.dates.map((d) => ({ id: `cs-${kid}-${who}@${d}`, kind: 'kid', who, f: who.toLowerCase(), prov: k.prov, title: k.title, short: `${who} · camp`, place: k.place, date: d, start: k.start, end: k.end, price: k.all, method: 'card', pay: 'paid', camp: true, isNew: true }));
    for (const x of EXTRA_SETS[key]) EXTRA[`${pid}|${x.id}`] = x;
    const { body } = screen(id, { name: `${WHO[pid]} · ${who} is signed up`, title: `${who} is signed up`, group: grp(pid, 'Find & book'), note: 'Signed up. It shows on the calendar right away.' });
    const ok = A(body, B('h', { main: 'CENTER', cross: 'CENTER', fill: C.teach, r: 32 }));
    fix(ok, 64, 64); A(ok, icon('check', C.teachInk, 32));
    para(body, `${k.title} · ${k.range} · ${tmr(k.start, k.end)} · ${k.place}`, { color: C.ink });
    para(body, `${p.call} is told. If you picked Venmo or Zelle, pay by ${k.payBy}.`);
    btn(body, 'See it on your calendar', calList(pid, 'all', key));
    btn(body, `Message ${p.call}`, dm(pid, k.prov), 'secondary');
  });
}
const PAYS = {
  a: { pay: [['Coach Lee · your lesson Thu, Dec 3', '$90 · pay by Wed, Dec 2, 7 PM', 'a_lee@2026-12-03'], ['Coach Lee · Sofia’s lesson Mon, Nov 30', '$90 + card fee · charged Sun, Nov 29, 4 PM', 'a_sofia@2026-11-30']], paid: 'Paid in November: $720', get: 'November so far: $3,240 from 61 sessions', getRows: [['Dave says he sent $35 by Venmo', 'For Mia, Wed, Nov 25 · did it arrive?', ['item', 'a_wed@2026-11-25']], ['Omar Haddad · $40 not paid yet', 'Tuesday adult group, Nov 24', ['student', 'omar']]] },
  e: { pay: [['Coach Alex · Tuesday adult group, Dec 1', '$40 · pay by Mon, Nov 30, 6 PM', 'e_tue@2026-12-01'], ['Sam Ortiz · paid hit, Wed, Dec 2', '$60 + card fee · charged Wed, Dec 2, 6 AM', 'e_hit@2026-12-02']], paid: 'Paid in November: $340' },
  d: { pay: [['Coach Alex · Mia’s group, Wed, Dec 2', '$35 · pay by Tue, Dec 1, 4:30 PM', 'd_mia@2026-12-02'], ['Coach Alex · Leo’s lesson, Fri, Dec 4', '$90 + card fee · charged Thu, Dec 3, 5 PM', 'd_leo@2026-12-04'], ['Winter Junior Camp · Leo', '$225 · paid by card on Nov 12', 'd_camp@2026-12-21']], paid: 'Paid in November: $610' },
  s: { pay: [['Coach Lee · your lesson Fri, Dec 4', '$90 · pay by Thu, Dec 3, 6 PM', 's_lee@2026-12-04']], paid: 'Paid in November: $360', get: 'November so far: $1,080 from 18 hits', getRows: [['Emma says she sent $60 by Venmo', 'Wed, Nov 25 · did it arrive?', ['item', 's_emma@2026-11-25']]] },
  n: { pay: [['Coach Alex · Winter Junior Camp, Nora', '$225 · pay by Mon, Dec 14', 'n_camp@2026-12-21']], paid: null },
};

function meRows(body, pid) {
  const P = PEOPLE[pid];
  row(body, 'Kids', P.kids.length ? P.kids.map((k) => `${k.first} · ${k.level}`).join('  ·  ') : 'Add a child', kids(pid));
  row(body, 'Payments', P.prov ? 'You pay · You get paid' : 'You pay', payments(pid));
  if (P.prov) {
    row(body, 'What I offer', null, offers(pid));
    row(body, 'Getting paid', 'Venmo, Zelle, cards', gettingPaid(pid));
    row(body, 'Cancellation rule', `Free cancellation up to ${PROV[P.prov].cancel} hours before`, cancelRule(pid));
  }
  if (pid === 's') row(body, 'Students', 'People you hit with', students('s', 'all'));
  if (!P.prov) row(body, 'Start coaching or offer paid hitting', 'Turn it on any time', startProv(pid));
  row(body, 'Notifications & texts', null, texts(pid));
  row(body, 'Calendar sync', 'Apple, Google or Outlook', calSync(pid));
  textBtn(body, 'Sign out', dialog(`${pid}:signout`, { title: 'Sign out?', text: 'Sign back in with your phone number and password.', group: grp(pid, 'Pop-ups'), buttons: [['Sign out', siMain(), 'danger'], ['Stay signed in', 'CLOSE', 'secondary']] }), C.red, { pad: [12, 4] });
}

function me(pid) {
  const id = `${pid}:me`;
  return ref(id, () => {
    const P = PEOPLE[pid];
    const { body } = screen(id, { name: `${WHO[pid]} · Me`, title: 'Me', big: true, tabs: pid, active: 'me', group: grp(pid, 'Me'), note: P.prov === 'alex' ? 'Payments is one row, not a tab. Coaches set Getting paid and their Cancellation rule here. Students is a tab for coaches, so it isn’t repeated here.' : P.prov ? 'Hitting partner: Students stays a row here, as today.' : 'Players and parents: Kids, Payments, and a way to start coaching or offer paid hitting later.' });
    row(body, P.name, [P.rating || 'Doesn’t play', P.phone], profile(pid), { avatar: P.name });
    meRows(body, pid);
  });
}

function simple(pid, key, title, note, build, back = true) {
  const id = `${pid}:${key}`;
  return ref(id, () => { const { body } = screen(id, { name: `${WHO[pid]} · ${title}`, title, back, tabs: pid, active: 'me', group: grp(pid, 'Me'), note }); build(body); });
}

function profile(pid) {
  const P = PEOPLE[pid];
  return simple(pid, 'profile', 'Profile', 'Name, rating, phone. Email is optional and lives here.', (b) => {
    field(b, 'Your name', P.name);
    opt(b, 'I play tennis', 'check', P.plays);
    if (P.plays) field(b, 'Rating', P.rating);
    field(b, 'Mobile number', P.phone, { action: ['Change', toast('We’ll text a code to the new number.')] });
    field(b, 'Email (optional)', '', { placeholder: 'Add an email' });
    btn(b, 'Save', toast('Saved.'));
  });
}

function kids(pid) {
  const P = PEOPLE[pid];
  return simple(pid, 'kids', 'Kids', 'Each child has a rating or a level, so coaches can place them.', (b) => {
    if (!P.kids.length) para(b, 'No kids added yet.');
    for (const k of P.kids) row(b, k.name, `Born ${k.born} · ${k.level}`, sheet(`${pid}:kid:${k.first}`, { title: k.name, group: grp(pid, 'Pop-ups') }, (sh) => {
      field(sh, 'Name', k.name); field(sh, 'Birth year', String(k.born)); field(sh, 'Rating or level', k.level);
      btn(sh, 'Save', swapToast('Saved.')); btn(sh, 'Not now', 'CLOSE', 'secondary');
    }));
    btn(b, 'Add a child', addKidSheet(pid), 'secondary');
  });
}
function addKidSheet(pid) {
  return sheet(`${pid}:addkid`, { title: 'Add a child', text: 'A rating or a level is required.', group: grp(pid, 'Pop-ups') }, (sh) => {
    field(sh, 'Child’s name', 'Sam Lee'); field(sh, 'Birth year', '2016'); field(sh, 'Rating (UTR, NTRP or WTN)', '', { placeholder: 'e.g. UTR 3.5' }); field(sh, 'No rating? Pick a level', 'Green ball');
    btn(sh, 'Save', swapToast('Added.')); btn(sh, 'Not now', 'CLOSE', 'secondary');
  });
}

function payments(pid) {
  const P = PEOPLE[pid], d = PAYS[pid];
  return simple(pid, 'payments', 'Payments', 'Two parts: what you pay, and what you get paid. Each part shows only if it applies. Kept light on purpose.', (b) => {
    if (d.pay && d.pay.length) {
      sec(b, 'You pay');
      for (const [t, s, iid] of d.pay) row(b, t, s, item(pid, iid));
      if (d.paid) para(b, d.paid);
    }
    if (P.prov && d.get) {
      sec(b, 'You get paid');
      para(b, d.get, { color: C.ink });
      for (const [t, s, [kind, k]] of d.getRows) row(b, t, s, kind === 'item' ? item(pid, k) : student(pid, k));
      para(b, 'Card payments reach your bank in 2 days.');
    }
  });
}

function texts(pid) {
  return simple(pid, 'texts', 'Notifications & texts', 'Texts only for things that change plans.', (b) => {
    opt(b, 'Texts about your bookings\nOnly for things that change your plans: cancellations, moved lessons, spots opening up, payment problems.', 'check', true);
    opt(b, 'Phone notifications', 'check', true);
    opt(b, 'Email\nAdd an email in your profile first.', 'check', false);
    btn(b, 'Save', toast('Saved.'));
  });
}
function calSync(pid) {
  return simple(pid, 'calsync', 'Calendar sync', 'Shows Vamoverse sessions in the phone’s own calendar.', (b) => {
    para(b, 'Show your Vamoverse calendar in your phone’s calendar. It updates by itself.', { color: C.ink });
    btn(b, 'Add to Apple Calendar', toast('Added to Apple Calendar.'), 'secondary');
    btn(b, 'Add to Google Calendar', toast('Added to Google Calendar.'), 'secondary');
    btn(b, 'Copy calendar link', toast('Link copied.'), 'secondary');
  });
}
function gettingPaid(pid) {
  const p = PROV[PEOPLE[pid].prov];
  return simple(pid, 'gettingpaid', 'Getting paid', 'Venmo username and Zelle email or phone. No screenshot needed; the QR code is optional.', (b) => {
    field(b, 'Venmo username', '@' + p.venmo);
    field(b, 'Zelle email or phone', p.zelle);
    para(b, 'No screenshot needed. Players see these with a Copy button.');
    const r = A(b, B('h', { gap: 8 }), { fill: true });
    A(r, T('Zelle QR code (optional)', { size: 14 }), { fill: true });
    mini(r, 'Add', toast('Pick a photo of your Zelle QR code.'), true);
    sec(b, 'Cards');
    para(b, 'Card payments are on. Players pay the card fee on top of your price.', { color: C.ink });
    mini(b, 'Change bank account', toast('Opens Stripe to change your bank account.'), true);
    btn(b, 'Save', toast('Saved.'));
  });
}
function cancelRule(pid) {
  return simple(pid, 'cancelrule', 'Cancellation rule', 'What players see before they book. Tap to pick.', (b) => {
    sec(b, 'Free cancellation');
    for (const [l, on] of [['Up to 24 hours before', true], ['Up to 12 hours before', false], ['Up to 48 hours before', false], ['Any time before start', false]]) opt(b, l, 'radio', on);
    sec(b, 'Later than that');
    for (const [l, on] of [['No late-cancel fee', true], ['50% fee for later cancellations', false], ['Full price', false]]) opt(b, l, 'radio', on);
    para(b, 'Players see: Free cancellation up to 24 hours before; no late-cancel fee; no no-show fee.');
    btn(b, 'Save', toast('Saved.'));
  });
}
function startProv(pid) {
  return simple(pid, 'startprov', 'Start coaching or offer paid hitting', 'Same app, no separate mode. Turning this on adds the + button, What I offer and Getting paid.', (b) => {
    opt(b, 'I coach tennis\nRun lessons, get paid, manage your students', 'check', false);
    opt(b, 'I’m a paid hitting partner\nOffer hitting sessions by the hour', 'check', false);
    para(b, 'You keep everything you have now. Calendar gets a + button, and Me gets What I offer and Getting paid.');
    btn(b, 'Turn on', toast('Done. Add your first lesson with + on Calendar.'));
  });
}

function flow(id, o, build) {
  return ref(id, () => { const { body } = screen(id, { name: o.name, title: o.title, sub: o.sub, big: o.big, back: o.back, right: o.right, group: o.group, note: o.note }); build(body); });
}
const SU = 'Sign up', SI = 'Sign in';
function suCamp() {
  return flow('su:camp', { name: 'Sign up 1 · Camp link (signed out)', title: 'Winter Junior Camp', sub: 'Coach Alex Rivera · Dec 21–23', right: [{ text: 'Sign in', to: siMain() }], group: SU, note: 'A new parent opens Coach Alex’s camp link. They see the whole camp before making an account.' }, (b) => {
    campBody(b, 'n', CAMPS.winter, [], [], null, null);
    para(b, 'Bring water and a hat.', { color: C.ink });
    btn(b, 'Sign up', suPhone());
    btn(b, 'Ask Coach Alex a question', suPhone(), 'secondary');
    para(b, 'You make an account first, so Coach Alex can write back.');
  });
}
function suPhone() {
  return flow('su:phone', { name: 'Sign up 2 · Phone', title: 'Your mobile number', back: true, group: SU, note: 'Phone first. US and Canada numbers. No email, no Apple or Google buttons.' }, (b) => {
    para(b, 'We’ll text you a 6-digit code. US or Canada numbers.');
    field(b, 'Mobile number', '(415) 555-0199');
    btn(b, 'Text me a code', suCode());
    textBtn(b, 'Already have an account? Sign in', siMain(), C.acc, { center: true, fill: true });
  });
}
function codeScreen(id, name, group, phone, next, other) {
  return flow(id, { name, title: 'Enter the code', back: true, group, note: 'Six digits, with a resend countdown and “Use a different number”.' }, (b) => {
    para(b, `We texted a code to ${phone}.`);
    codeBoxes(b, ['4', '8', '2', '9', '1', '7']);
    btn(b, 'Verify', next);
    textBtn(b, 'Send a new code in 24s', toast('You can ask for a new code in 24 seconds.'), C.faint, { center: true, fill: true });
    textBtn(b, 'Use a different number', other, C.acc, { center: true, fill: true });
  });
}
function suCode() { return codeScreen('su:code', 'Sign up 3 · Code', SU, '(415) 555-0199', suPass(), suPhone()); }
function suPass() {
  return flow('su:pass', { name: 'Sign up 4 · Password', title: 'Set a password', back: true, group: SU, note: 'A password, so next time it’s phone + password.' }, (b) => {
    field(b, 'Password', '••••••••••');
    para(b, 'At least 8 characters. Next time, sign in with your phone number and this password.');
    btn(b, 'Continue', suAbout());
  });
}
function suAbout() {
  return flow('su:about', { name: 'Sign up 5 · About you', title: 'About you', back: true, group: SU, note: 'One short page. If “I play tennis” is ticked, a rating or level is required. Coaching or paid hitting is optional and can be turned on later in Me. Tap the ticks to switch them.' }, (b) => {
    field(b, 'Your name', 'Jen Morales');
    opt(b, 'I’m 18 or older', 'check', true);
    opt(b, 'I play tennis\nThen add your rating, or pick a level. Required if ticked.', 'check', false);
    opt(b, 'I book for my kids', 'check', true);
    sec(b, 'Do you coach or offer paid hitting? (optional)');
    opt(b, 'I coach tennis', 'check', false);
    opt(b, 'I’m a paid hitting partner', 'check', false);
    para(b, 'You can turn these on later in Me.');
    btn(b, 'Continue', suChild());
  });
}
function suChild() {
  return flow('su:child', { name: 'Sign up 6 · Add a child', title: 'Add your child', back: true, group: SU, note: 'Name, birth year, and a rating or level (required).' }, (b) => {
    field(b, 'Child’s name', 'Nora Morales');
    field(b, 'Birth year', '2016');
    sec(b, 'Rating or level (required)');
    field(b, 'Rating (UTR, NTRP or WTN)', '', { placeholder: 'e.g. UTR 3.5' });
    field(b, 'No rating? Pick a level', 'Green ball');
    textBtn(b, '+ Add another child', toast('Saved Nora. Add the next child.'), C.acc, { center: true, fill: true });
    btn(b, 'Continue', suCampIn());
  });
}
function suCampIn() {
  return flow('su:campin', { name: 'Sign up 7 · Same camp page, signed in', title: 'Winter Junior Camp', sub: 'Coach Alex Rivera · Dec 21–23', back: true, group: SU, note: 'Back on the same camp page, now signed in: pick the child, whole camp or single days, and how to pay.' }, (b) => {
    campBody(b, 'n', CAMPS.winter, PEOPLE.n.kids, [], suDone(), null);
  });
}
function suDone() {
  return flow('su:done', { name: 'Sign up 8 · Signed up', title: 'Nora is signed up', group: SU, note: 'Done. The camp is on Jen’s calendar.' }, (b) => {
    const ok = A(b, B('h', { main: 'CENTER', cross: 'CENTER', fill: C.teach, r: 32 })); fix(ok, 64, 64); A(ok, icon('check', C.teachInk, 32));
    para(b, 'Winter Junior Camp · Dec 21–23 · 9 AM–12 PM · Fremont Tennis Center', { color: C.ink });
    para(b, 'Coach Alex is told. If you picked Venmo or Zelle, pay by Mon, Dec 14, 9 AM.');
    btn(b, 'See it on your calendar', calList('n', 'all'));
  });
}
function siMain() {
  return flow('si:main', { name: 'Sign in 1 · Phone + password', title: 'Sign in', big: true, group: SI, note: 'Phone and password. “Text me a code instead” and “Forgot password?” are right here. No email, Apple or Google.' }, (b) => {
    field(b, 'Mobile number', '(415) 555-0123');
    field(b, 'Password', '••••••••');
    btn(b, 'Sign in', calDefault('e'));
    textBtn(b, 'Text me a code instead', siCode(), C.acc, { center: true, fill: true });
    textBtn(b, 'Forgot password?', fpPhone(), C.acc, { center: true, fill: true });
    textBtn(b, 'New here? Sign up', suPhone(), C.sub, { center: true, fill: true });
  });
}
function siCode() { return codeScreen('si:code', 'Sign in 2 · Code instead', SI, '(415) 555-0123', calDefault('e'), 'BACK'); }
function fpPhone() {
  return flow('fp:phone', { name: 'Sign in 3 · Forgot password', title: 'Reset your password', back: true, group: SI, note: 'Forgot password: phone, code, new password.' }, (b) => {
    para(b, 'We’ll text a code to your mobile number.');
    field(b, 'Mobile number', '(415) 555-0123');
    btn(b, 'Text me a code', fpCode());
  });
}
function fpCode() { return codeScreen('fp:code', 'Sign in 4 · Reset code', SI, '(415) 555-0123', fpPass(), 'BACK'); }
function fpPass() {
  return flow('fp:pass', { name: 'Sign in 5 · New password', title: 'New password', back: true, group: SI, note: 'Then straight into the app.' }, (b) => {
    field(b, 'New password', '••••••••••');
    para(b, 'At least 8 characters.');
    btn(b, 'Save and sign in', calDefault('e'));
  });
}

function reaction(to) {
  const nodeOf = (id) => { const r = REG.get(id); if (!r || !r.node) throw new Error('Link to missing screen ' + id); return r.node; };
  let action;
  if (to === 'BACK') action = { type: 'BACK' };
  else if (to === 'CLOSE') action = { type: 'CLOSE' };
  else if (typeof to === 'string') action = { type: 'NODE', destinationId: nodeOf(to).id, navigation: 'NAVIGATE', transition: null };
  else if (to.ov) action = { type: 'NODE', destinationId: nodeOf(to.ov).id, navigation: 'OVERLAY', transition: null };
  else if (to.swap) action = { type: 'NODE', destinationId: nodeOf(to.swap).id, navigation: 'SWAP', transition: null };
  else throw new Error('Bad link');
  return { trigger: { type: 'ON_CLICK' }, actions: [action] };
}

function layout() {
  const groups = new Map();
  for (const p of PLACED) { if (!groups.has(p.group)) groups.set(p.group, []); groups.get(p.group).push(p); }
  const order = [...groups.keys()].sort((a, b) => groupRank(a) - groupRank(b));
  let y = 600;
  for (const g of order) {
    const head = T(g, { size: 48, w: 'b' }); head.x = 0; head.y = y; y += 110;
    let x = 0, rowH = 0, col = 0;
    for (const it of groups.get(g)) {
      it.frame.x = x; it.frame.y = y;
      let h = it.frame.height;
      if (it.note) { const n = T(it.note, { size: 18, color: C.sub, lh: 26 }); n.resize(W, 20); n.textAutoResize = 'HEIGHT'; n.x = x; n.y = y + it.frame.height + 24; h += 24 + n.height; }
      rowH = Math.max(rowH, h);
      x += W + 90; col++;
      if (col === 10) { col = 0; x = 0; y += rowH + 160; rowH = 0; }
    }
    y += rowH + 320;
  }
}

function intro() {
  const t = T('Vamoverse · new layout (wireframes for approval)', { size: 72, w: 'b' }); t.x = 0; t.y = 0;
  const s = T('Press the Present button (top right) and pick a flow on the left: Coach Alex, Emma, Dave, Sam, “New parent: camp link → sign up”, or “Sign in”.\nToday in the mock is Sunday, Nov 29, 2026. The note under each screen explains its design choice. Pay and tick choices toggle when tapped; text fields can’t be typed in a Figma prototype.', { size: 26, color: C.sub, lh: 38 });
  s.resize(2400, 40); s.textAutoResize = 'HEIGHT'; s.x = 0; s.y = 120;
}

async function main() {
  await Promise.all(Object.values(F).map((f) => figma.loadFontAsync(f)));
  PAGE = figma.createPage(); PAGE.name = 'Wireframes';
  PARTS = figma.createPage(); PARTS.name = 'Parts';
  await figma.setCurrentPageAsync(PAGE);
  for (const k of Object.keys(BTN_STYLE)) makeBtn(k);
  await makeOpt('radio'); await makeOpt('check');
  const starts = [['Coach Alex Rivera', calDefault('a')], ['Emma Liu', calDefault('e')], ['Dave Chen (parent)', calDefault('d')], ['Sam Ortiz (hitting partner)', calDefault('s')], ['New parent: camp link → sign up', suCamp()], ['Sign in', siMain()]];
  let n = 0;
  while (QUEUE.length) {
    const id = QUEUE.shift();
    REG.get(id).build(id);
    if (!REG.get(id).node) throw new Error('Screen did not build: ' + id);
    if (++n % 40 === 0) { figma.notify(`Building… ${n} screens`, { timeout: 1500 }); await new Promise((r) => setTimeout(r, 0)); }
  }
  let k = 0;
  for (const [node, to] of LINKS) { await node.setReactionsAsync([reaction(to)]); if (++k % 500 === 0) await new Promise((r) => setTimeout(r, 0)); }
  layout();
  intro();
  PAGE.flowStartingPoints = starts.map(([name, id]) => ({ nodeId: REG.get(id).node.id, name }));
  figma.viewport.scrollAndZoomIntoView([REG.get(starts[0][1]).node]);
  figma.closePlugin(`Done: ${n} screens and pop-ups, ${LINKS.length} links. Press Present and pick a flow.`);
}

main().catch((e) => { console.error(e); figma.closePlugin('Something went wrong: ' + (e && e.message ? e.message : String(e))); });
