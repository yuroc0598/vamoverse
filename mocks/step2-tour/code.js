const W = 390, H = 844, WW = 1280, WH = 800, TODAY = '2026-11-30', D0 = '2026-11-29', D1 = '2026-12-12', NOWMIN = 985;
const HOL0 = '2026-12-24', HOL1 = '2027-01-01';
const WINTER = ['2026-12-21', '2026-12-22', '2026-12-23'];
const MONTHS = ['2026-09', '2026-10', '2026-11', '2026-12', '2027-01', '2027-02', '2027-03', '2027-04', '2027-05'];
const C = {
  ink: '#1f2328', sub: '#6b7280', faint: '#9ca3af', line: '#e5e7eb', soft: '#f3f4f6', white: '#ffffff', dark: '#111827',
  acc: '#c2410c', accSoft: '#fff1e8', red: '#b91c1c', green: '#15803d',
  teach: '#dcefe3', teachInk: '#14532d', mine: '#dbe8fb', mineInk: '#1e3a8a', kid: '#efe1fb', kidInk: '#581c87', leo: '#fdecc8', leoInk: '#7c2d12',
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

function refAll(id, build) { if (!REG.has(id)) { REG.set(id, { build, node: null }); QUEUE.push(id); } return id; }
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
function statusBar(f) {
  const sb = A(f, B('h', { pad: [14, 28, 8, 28], name: 'Status bar' }), { fill: true });
  A(sb, T('4:25', { w: 's', size: 15 }));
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
    L(it, tabRoot(pid, t, 'phone'));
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

function overlayBase(id, name, web) {
  const f = figma.createFrame();
  f.name = name;
  f.resize(web ? WW : W, web ? WH : H);
  f.layoutMode = 'VERTICAL';
  f.primaryAxisSizingMode = 'FIXED';
  f.counterAxisSizingMode = 'FIXED';
  f.fills = [solid('#000000', 0.35)];
  f.clipsContent = true;
  f.counterAxisAlignItems = 'CENTER';
  return f;
}

function sheet(id, o, build) {
  if (o.web) return webSheet(id, o, build);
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
    const f = overlayBase(id, 'Dialog · ' + o.title, o.web);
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
const COACH_TABS = ['cal', 'students', 'chat', 'find', 'me'], PLAYER_TABS = ['cal', 'find', 'chat', 'me'];
const PEOPLE = {
  a: { name: 'Alex Rivera', who: 'Coach Alex', role: 'Coach', tabs: COACH_TABS, def: 'day', webDef: 'week', plus: 'coach', chips: [['all', 'All'], ['teach', 'I teach'], ['play', 'I play']], rating: 'UTR 11.2' },
  d: { name: 'Dave Kim', who: 'Dave (parent)', role: 'Parent', tabs: PLAYER_TABS, def: 'list', webDef: 'list', chips: [['all', 'All'], ['noah', 'Noah'], ['leo', 'Leo']], kids: [['Noah Kim', '13 · UTR 4.5'], ['Leo Kim', '9 · Beginner']] },
  m: { name: 'Maya Chen', who: 'Maya (player)', role: 'Player', tabs: PLAYER_TABS, def: 'list', webDef: 'list', rating: 'NTRP 3.5' },
  s: { name: 'Sam Okafor', who: 'Sam (hitting partner)', role: 'Hitting partner', tabs: PLAYER_TABS, def: 'day', webDef: 'week', plus: 'hitter', chips: [['all', 'All'], ['teach', 'Hitting'], ['play', 'I play']], rating: 'UTR 10.5' },
  np: { name: 'Priya Shah', who: 'New player', role: 'New player', tabs: PLAYER_TABS, def: 'list', webDef: 'list', empty: true, rating: 'NTRP 3.0' },
  nc: { name: 'Ben Torres', who: 'New coach', role: 'New coach', tabs: COACH_TABS, def: 'day', webDef: 'week', plus: 'coach', empty: true, rating: 'UTR 9.0' },
};
const PIDS = Object.keys(PEOPLE);
const TAB_LINE = {
  a: 'Coach (Alex Rivera): Calendar · Students · Chat · Find · Me',
  d: 'Parent (Dave Kim; Noah 13 and Leo 9 have no login): Calendar · Find · Chat · Me',
  m: 'Player (Maya Chen): Calendar · Find · Chat · Me',
  s: 'Paid hitting partner who doesn’t coach (Sam Okafor): Calendar · Find · Chat · Me. His Students list stays a row in Me.',
  np: 'New player, nothing booked yet (Priya Shah): Calendar · Find · Chat · Me',
  nc: 'New coach, nothing set up yet (Ben Torres): Calendar · Students · Chat · Find · Me',
};

const STU = {
  noah: { name: 'Noah Kim', parent: 'Dave Kim', pay: 'card' }, ava: { name: 'Ava Patel', parent: 'Sarah Patel', pay: 'venmo', unpaid: true }, ethan: { name: 'Ethan Ito', parent: 'Ken Ito', pay: 'card' },
  lily: { name: 'Lily Shah', parent: 'Priya Shah', pay: 'card' }, ryan: { name: 'Ryan Cole', parent: 'Dana Cole', pay: 'venmo' }, zoe: { name: 'Zoe Park', parent: 'Jin Park', pay: 'card' },
  maya: { name: 'Maya Chen', pay: 'card' }, sarah: { name: 'Sarah Patel', pay: 'venmo' }, ken: { name: 'Ken Ito', pay: 'card' }, tina: { name: 'Tina Ruiz', pay: 'card' },
  omar: { name: 'Omar Haddad', pay: 'venmo', unpaid: true }, grace: { name: 'Grace Ho', pay: 'card' },
  leo: { name: 'Leo Kim', parent: 'Dave Kim', pay: 'card' }, mia: { name: 'Mia Lopez', parent: 'Rosa Lopez', pay: 'card' }, ben: { name: 'Ben Ito', parent: 'Ken Ito', pay: 'card' },
  chloe: { name: 'Chloe Wu', parent: 'Amy Wu', pay: 'venmo' }, max: { name: 'Max Cole', parent: 'Dana Cole', pay: 'card' },
  jon: { name: 'Jon Reyes', pay: 'card' }, ana: { name: 'Ana Silva', pay: 'card' }, raj: { name: 'Raj Mehta', pay: 'venmo' }, li: { name: 'Li Na Wong', pay: 'card' },
  eve: { name: 'Eve Martin', pay: 'card' }, tim: { name: 'Tim Brooks', pay: 'card' }, sue: { name: 'Sue Kim', pay: 'zelle' }, kate: { name: 'Kate Moss', pay: 'card' },
  sam: { name: 'Sam Okafor', pay: 'card' }, alexp: { name: 'Alex Rivera', pay: 'card' }, kenh: { name: 'Ken Ito', pay: 'venmo', unpaid: true }, mayah: { name: 'Maya Chen', pay: 'zelle' },
};
const COACHES = { alex: { call: 'Coach Alex', full: 'Coach Alex Rivera', first: 'Alex' }, maria: { call: 'Coach Maria', full: 'Coach Maria Lopez', first: 'Maria' }, sam: { call: 'Sam', full: 'Sam Okafor (hitting partner)', first: 'Sam' } };
const FTC = 'Fremont Tennis Center', CPC = 'Central Park Courts', MHP = 'Mission Hills Park';
const H_ = (h, m = 0) => h * 60 + m;

const SER = [
  { key: 'jd', coach: 'alex', what: 'Junior Development (10–14)', short: 'Junior Dev', where: FTC, days: [2, 4], start: H_(16), end: H_(17, 30), cap: 8, price: 35, group: true, kind: 'group', roster: ['noah', 'ava', 'ethan', 'lily', 'ryan', 'zoe'] },
  { key: 'clinic', coach: 'alex', what: '3.5 Doubles Clinic', short: 'Doubles Clinic', where: FTC, days: [3], start: H_(18), end: H_(19, 30), cap: 8, price: 40, group: true, kind: 'group', roster: ['maya', 'sarah', 'ken', 'tina', 'omar', 'grace'] },
  { key: 'aces', coach: 'alex', what: 'Little Aces (6–9)', short: 'Little Aces', where: CPC, days: [0], start: H_(9), end: H_(10), cap: 6, price: 30, group: true, kind: 'group', roster: ['leo', 'mia', 'ben', 'chloe', 'max'] },
  { key: 'adv', coach: 'alex', what: 'Adult Advanced Group (UTR 6–8)', short: 'Advanced Group', where: FTC, days: [1], start: H_(19), end: H_(20, 30), cap: 8, price: 45, group: true, kind: 'group', roster: ['jon', 'ana', 'raj', 'li', 'eve', 'tim', 'sue'] },
  { key: 'match', coach: 'alex', what: 'Saturday Match Play', short: 'Match Play', where: FTC, days: [6], start: H_(11), end: H_(12, 30), cap: 8, price: 40, group: true, kind: 'group', roster: ['jon', 'ana', 'raj', 'li', 'eve', 'tim', 'sue', 'grace'], wait: ['kate', 'maya'] },
  { key: 'cardio', coach: 'alex', what: 'Cardio Tennis', short: 'Cardio', where: FTC, days: [5], start: H_(18), end: H_(19), cap: 10, price: 25, group: true, kind: 'group', roster: ['tina', 'omar', 'grace', 'eve', 'tim', 'sue', 'kate'] },
  { key: 'pmaya', coach: 'alex', what: 'Private lesson', short: 'Maya · private', where: FTC, days: [1], start: H_(17), end: H_(18), cap: 1, price: 90, kind: 'private', roster: ['maya'] },
  { key: 'psam', coach: 'alex', what: 'Private lesson', short: 'Sam · private', where: FTC, days: [5], start: H_(7), end: H_(8), cap: 1, price: 90, kind: 'private', roster: ['sam'] },
  { key: 'inv', coach: 'alex', what: 'Private lesson', short: 'Maya · invite', where: FTC, dates: ['2026-12-03'], start: H_(19), end: H_(20), cap: 1, price: 90, kind: 'private', roster: ['maya'], state: 'invite' },
  { key: 'camp', coach: 'alex', what: 'Winter Junior Camp', short: 'Winter Camp', where: FTC, dates: ['2026-12-21', '2026-12-22', '2026-12-23'], start: H_(9), end: H_(15), cap: 20, price: 85, group: true, kind: 'camp', roster: ['noah', 'leo', 'ava', 'ethan', 'lily', 'ryan', 'zoe', 'mia', 'ben', 'chloe', 'max'] },
  { key: 'malex', coach: 'maria', what: 'Private lesson', short: 'My lesson', where: MHP, days: [6], start: H_(13), end: H_(14), cap: 1, price: 100, kind: 'private', roster: ['alexp'] },
  { key: 'mleo', coach: 'maria', what: 'Private lesson', short: 'Leo · private', where: MHP, dates: ['2026-12-03'], start: H_(16, 30), end: H_(17, 30), cap: 1, price: 70, kind: 'private', roster: ['leo'], payAtCourt: true },
  { key: 'sken', coach: 'sam', what: 'Hitting', short: 'Ken · hitting', where: FTC, days: [2], start: H_(19), end: H_(20, 30), cap: 1, price: 60, kind: 'hitting', roster: ['kenh'] },
  { key: 'smaya', coach: 'sam', what: 'Hitting', short: 'Maya · hitting', where: FTC, days: [6], start: H_(9), end: H_(10, 30), cap: 1, price: 60, kind: 'hitting', roster: ['mayah'] },
];
const SERKEY = Object.fromEntries(SER.map((s) => [s.key, s]));
const MOVED = { 'jd@2026-12-01': { start: H_(16, 30), end: H_(18), was: '4 PM' } };
const HELD = { 'cardio@2026-12-04': 'maya' };
const HOLD_LINE = 'Finish paying to confirm · Your spot is held until 4:35 PM';
const firstName = (n) => n.split(' ')[0];

function datesOf(s) {
  if (s.dates) return s.dates;
  const out = [];
  for (let d = '2026-11-01'; d <= '2026-12-31'; d = addD(d, 1)) if (s.days.includes(dow(d)) && !(d >= '2026-12-24' && d <= '2027-01-01')) out.push(d);
  return out;
}

function whoSide(pid, s) {
  if (pid === 'a') { if (s.coach === 'alex') return { side: 'teach', f: 'teach' }; if (s.key === 'malex') return { side: 'mine', f: 'play' }; }
  if (pid === 's') { if (s.coach === 'sam') return { side: 'teach', f: 'teach' }; if (s.key === 'psam') return { side: 'mine', f: 'play' }; }
  if (pid === 'm' && (s.roster.includes('maya') || s.roster.includes('mayah') || (s.wait || []).includes('maya'))) return { side: 'mine', f: 'all' };
  if (pid === 'd') { if (s.roster.includes('noah') && s.roster.includes('leo')) return { side: 'kid', f: 'both', kid: 'Noah and Leo' }; if (s.roster.includes('noah')) return { side: 'kid', f: 'noah', kid: 'Noah' }; if (s.roster.includes('leo')) return { side: 'kid', f: 'leo', kid: 'Leo' }; }
  return null;
}

const ITEMS = {};
for (const pid of PIDS) {
  ITEMS[pid] = [];
  if (PEOPLE[pid].empty) continue;
  for (const s of SER) {
    if (pid === 'm' && s.key === 'cardio') { ITEMS[pid].push(mkItem(pid, s, { side: 'mine', f: 'all' }, '2026-12-04')); continue; }
    const ws = whoSide(pid, s);
    if (!ws) continue;
    for (const d of datesOf(s)) ITEMS[pid].push(mkItem(pid, s, ws, d));
  }
  ITEMS[pid].sort((x, y) => x.date < y.date ? -1 : x.date > y.date ? 1 : x.start - y.start);
}

function mkItem(pid, s, ws, date) {
  const id = `${s.key}@${date}`, mv = MOVED[id];
  const it = { id, s, pid, date, start: mv ? mv.start : s.start, end: mv ? mv.end : s.end, side: ws.side, f: ws.f, kid: ws.kid, moved: mv };
  if (s.kind === 'camp') it.day = s.dates.indexOf(date) + 1;
  if (s.state === 'invite') it.state = 'invite';
  if (pid === 'm' && (s.wait || []).includes('maya')) { it.state = 'wait'; it.pos = s.wait.indexOf('maya') + 1; }
  if (HELD[id] && pid === 'm') it.state = 'held';
  if (mv && pid === 'd') it.state = 'moved';
  it.ended = date < TODAY || (date === TODAY && it.end <= NOWMIN);
  return it;
}

function findItem(pid, id) { const it = ITEMS[pid].find((x) => x.id === id); if (!it) throw new Error('No item ' + pid + ' ' + id); return it; }
function shown(pid, filter) {
  return ITEMS[pid].filter((x) => !filter || filter === 'all' || x.f === filter || (x.f === 'both' && (filter === 'noah' || filter === 'leo')));
}
function overlaps(a, b) { return a.date === b.date && a.start < b.end && b.start < a.end; }
function clashOf(pid, it) {
  if (it.state === 'wait' || it.state === 'invite') return null;
  const o = ITEMS[pid].find((x) => x !== it && x.state !== 'wait' && x.state !== 'invite' && overlaps(x, it));
  if (!o) return null;
  const whose = o.side === 'kid' ? `${o.kid}’s ${o.s.kind === 'private' ? 'lesson' : 'group'}` : o.side === 'teach' ? `your ${o.s.short}` : `your ${o.s.what.toLowerCase()}`;
  return `Clashes with ${whose} at ${tm(o.start)}`;
}
const DAY_NOTE = 'This mock draws single days for Nov 29 – Dec 5 only. The real calendar goes 12 months back and 12 months ahead.';
const WEEK_NOTE = 'This mock draws two weeks, Nov 29 – Dec 12. The real calendar goes 12 months back and 12 months ahead.';
const MONTH_NOTE = 'This mock draws November and December 2026. The real calendar goes 12 months back (to November 2025) and 12 months ahead (to November 2027).';
const VIEWS = [['list', 'List'], ['day', 'Day'], ['week', 'Week'], ['month', 'Month']];
const defArg = (v) => v === 'day' ? TODAY : v === 'week' ? 0 : v === 'month' ? '2026-11' : 0;

function studentName(r) { return STU[r].name; }
function unpaidFor(pid, it) { return (pid === 'm' && it.s.key === 'pmaya' && it.date === TODAY) || (pid === 'd' && it.s.key === 'camp'); }
function payTag(pid, it) {
  const s = it.s;
  if (it.side === 'teach') {
    if (s.kind === 'camp' || it.state === 'invite') return null;
    const n = s.roster.filter((r) => STU[r].unpaid).length;
    if (s.cap === 1) return n ? 'Not paid' : 'Paid';
    return n ? `${n} not paid` : null;
  }
  if (it.state) return it.state === 'moved' ? (unpaidFor(pid, it) ? 'Not paid' : 'Paid') : null;
  if (s.payAtCourt) return 'Pay at court';
  return unpaidFor(pid, it) ? 'Not paid' : 'Paid';
}
function stateLine(pid, it) {
  if (it.state === 'invite') return it.side === 'teach' ? 'Invite sent · waiting for Maya' : 'Invite · waiting for you';
  if (it.state === 'wait') return `Waitlist · you’re #${it.pos}`;
  if (it.state === 'held') return HOLD_LINE;
  if (it.moved) return it.side === 'teach' ? `Moved from ${it.moved.was}` : `Moved from ${it.moved.was} · OK?`;
  return null;
}
function entryTitle(it) {
  const s = it.s;
  const what = s.kind === 'camp' ? `${s.what} day ${it.day}` : s.what;
  if (it.side === 'kid') return `${it.kid} · ${what}`;
  if (it.side === 'teach') {
    if (s.cap === 1) return `${what} · ${studentName(s.roster[0])}`;
    return `${what} ${s.roster.length}/${s.cap}`;
  }
  return what;
}
function entryWho(it) { return it.side === 'teach' ? null : COACHES[it.s.coach].call; }
function entrySub(it) { return [it.s.where, entryWho(it)].filter(Boolean).join(' · '); }
function entryShort(it) { return it.side === 'kid' ? `${it.kid === 'Noah and Leo' ? 'Kids' : it.kid} · ${it.s.short}` : it.s.short; }
function kindStyle(it) {
  let fill = C.mine, ink = C.mineInk;
  if (it.side === 'teach') { fill = C.teach; ink = C.teachInk; }
  if (it.side === 'kid') { if (it.f === 'leo') { fill = C.leo; ink = C.leoInk; } else { fill = C.kid; ink = C.kidInk; } }
  if (it.state === 'wait' || it.state === 'invite' || it.state === 'held') return { fill: C.white, ink, stroke: ink, dash: true };
  return { fill, ink };
}
function tagPill(p, text) {
  const warn = /not paid/i.test(text);
  const t = A(p, B('h', { pad: [2, 7], r: 8, fill: warn ? '#fde8e8' : C.white, name: 'Pay tag' }));
  A(t, T(text, { size: 11, w: 's', color: warn ? C.red : C.sub }));
  return t;
}

function entryCard(p, pid, it, plat) {
  const k = kindStyle(it);
  const c = A(p, B('h', { gap: 10, pad: [10, 12], fill: k.fill, stroke: k.stroke, dash: k.dash, r: 12, name: 'Tap · ' + entryTitle(it), cross: 'MIN' }), { fill: true });
  const tc = A(c, B('v', { gap: 1 }));
  fixW(tc, 64);
  A(tc, T(tm(it.start), { size: 13, w: 's', color: k.ink }));
  A(tc, T(tm(it.end), { size: 12, color: k.ink }));
  const v = A(c, B('v', { gap: 3 }), { fill: true });
  const top = A(v, B('h', { gap: 6, cross: 'MIN' }), { fill: true });
  A(top, T(entryTitle(it), { size: 14, w: 's', color: k.ink, lh: 19 }), { fill: true });
  const tag = payTag(pid, it);
  if (tag) tagPill(top, tag);
  A(v, T(entrySub(it), { size: 12, color: C.sub, lh: 16 }), { fill: true });
  const st = stateLine(pid, it);
  if (st) A(v, T(st, { size: 12, w: 'm', color: k.ink, lh: 16 }), { fill: true });
  const cl = clashOf(pid, it);
  if (cl) A(v, T(cl, { size: 12, w: 's', color: C.red, lh: 16 }), { fill: true });
  L(c, item(pid, it.id, plat));
  return c;
}

function needsOf(pid) {
  const N = {
    a: [
      { id: 'venmo', text: 'Sarah Patel says she paid $35 by Venmo for Ava’s Junior Development. Did you get it?', item: 'jd@2026-12-01', btns: [['Yes, got it', 'done'], ['Not yet', 'Sarah is told you haven’t got it yet.']], done: 'Done. Ava’s spot shows as paid.' },
      { id: 'join', text: 'Ken Ito (UTR 5.2) asked to join Adult Advanced Group (UTR 6–8)', item: 'adv@2026-11-30', btns: [['Let him in', 'done'], ['No', 'Ken is told there’s no spot for him.']], done: 'Done. Ken is in, and he’s told.' },
      { id: 'came', text: 'Who came to Sunday’s Little Aces?', item: 'aces@2026-11-29', btns: [['Everyone came', 'done'], ['Mark who didn’t', 'whocame']], done: 'Done. Everyone marked as came.' },
    ],
    d: [
      { id: 'move', text: 'Alex moved Noah’s Tuesday group to 4:30. OK?', item: 'jd@2026-12-01', btns: [['OK', 'done'], ['Can’t make it', 'cant']], done: 'Done. Alex is told it works for Noah.' },
      { id: 'pay', text: 'Pay $450 for Winter Junior Camp (Noah, Leo)', item: 'camp@2026-12-21', btns: [['Pay', 'Opens payment for both kids.']] },
    ],
    m: [
      { id: 'held', text: 'Finish paying for Fri’s Cardio Tennis. Your spot is held until 4:35 PM.', item: 'cardio@2026-12-04', btns: [['Finish paying', 'Opens payment. Once paid, the spot is yours.']] },
      { id: 'inv', text: 'Alex invited you to Thu 7:00 PM private lesson', item: 'inv@2026-12-03', btns: [['Accept', 'done'], ['No thanks', 'Alex is told you said no thanks.']], done: 'Done. It’s on your calendar. Alex is told.' },
    ],
    s: [
      { id: 'venmo', text: 'Ken says he paid $60 by Venmo for Tue’s hitting. Did you get it?', item: 'sken@2026-12-01', btns: [['Yes, got it', 'done'], ['Not yet', 'Ken is told you haven’t got it yet.']], done: 'Done. Tue’s hitting shows as paid.' },
    ],
  };
  return N[pid] || [];
}

function needAction(pid, n, label, act, ctx) {
  if (act === 'done') return ctx.canDone ? ctx.doneTo(n.id) : toast(n.done);
  if (act === 'whocame') return whoCame(pid, n.item, ctx.plat);
  if (act === 'cant') return cantSheet(pid, findItem(pid, n.item), ctx.plat);
  return toast(act);
}

function needsStrip(p, pid, ctx) {
  const all = needsOf(pid), gone = all.find((n) => n.id === ctx.gone);
  const needs = all.filter((n) => n.id !== ctx.gone);
  if (gone) banner(p, gone.done, '#e7f5ec');
  if (!needs.length) return;
  A(p, T(`Needs you (${needs.length})`, { size: 13, w: 's', color: C.sub }), { fill: true });
  const strip = A(p, B('h', { gap: 10, name: 'Needs you strip', cross: 'MIN' }), { fill: true });
  strip.clipsContent = true;
  strip.overflowDirection = 'HORIZONTAL';
  for (const n of needs) {
    const c = A(strip, B('v', { gap: 10, pad: [12, 14], fill: C.accSoft, r: 12, name: 'Tap · need ' + n.id }));
    fixW(c, ctx.plat === 'web' ? 300 : 280);
    const r = A(c, B('h', { gap: 8, cross: 'MIN' }), { fill: true });
    A(r, T(n.text, { size: 14, w: 'm', lh: 20 }), { fill: true });
    A(r, T('›', { size: 20, color: C.faint }));
    const b = A(c, B('h', { gap: 8 }));
    n.btns.forEach(([label, act], i) => mini(b, label, needAction(pid, n, label, act, ctx), i > 0));
    L(c, item(pid, n.item, ctx.plat));
  }
}

function tabBadge(pid, t) { return t === 'cal' ? needsOf(pid).length : 0; }
const LEGEND = 'Colors: green = things I teach, blue = my own lessons, each kid has a color. Dashed = not confirmed yet (invite, waitlist, unpaid hold). Red line = clash.';
function viewNote(pid, view, plat) {
  const P = PEOPLE[pid];
  const start = plat === 'web' ? P.webDef : P.def;
  const base = {
    list: 'List: upcoming things grouped by day, from today on.',
    day: plat === 'web' ? 'Day: one day as a timeline.' : 'Day with a week strip on top. Tap a day in the strip to jump to it.',
    week: plat === 'web' ? 'Week: 7 columns.' : 'Week: 7 narrow columns. Readable, but tight on a phone, which is why coaches start on Day here.',
    month: 'Month: dots show busy days. Tap a day to open it.',
  }[view];
  const st = view === start ? ` ${P.role}s start here on ${plat === 'web' ? 'the website' : 'iPhone'}; after that the app remembers the last view.` : '';
  const ch = P.chips ? ` Chips (${P.chips.map((c) => c[1]).join(' · ')}) show only for people with more than one kind of thing.` : '';
  return `${base}${st}${ch} Needs you sits on top in every view; the Calendar badge counts only things waiting on you. ${LEGEND}`;
}

function dayGrid(p, pid, its, GW, HH, plat) {
  const G = 44, H0 = 7, H1 = 21;
  const g = figma.createFrame();
  g.name = 'Day grid'; g.fills = []; g.clipsContent = true;
  g.resize(GW, (H1 - H0) * HH + 8);
  p.appendChild(g);
  for (let h = H0; h <= H1; h++) {
    const y = 4 + (h - H0) * HH;
    const ln = figma.createRectangle(); ln.resize(GW - G, 1); ln.x = G; ln.y = y; ln.fills = [solid(C.line)]; g.appendChild(ln);
    if (h < H1) { const lb = T(tm(h * 60), { size: 10, color: C.faint }); g.appendChild(lb); lb.x = 0; lb.y = y + 2; }
  }
  if (its.length && its[0].date === TODAY) { const nl = figma.createRectangle(); nl.resize(GW - G, 2); nl.x = G; nl.y = 4 + (NOWMIN - H0 * 60) / 60 * HH; nl.fills = [solid(C.red)]; nl.name = 'Now'; g.appendChild(nl); }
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
    const blk = B('v', { gap: 2, pad: [6, 8], r: 8, fill: k.fill, stroke: k.stroke, dash: k.dash, name: 'Tap · ' + entryTitle(it) });
    fix(blk, LW - 4, Math.max(28, (it.end - it.start) / 60 * HH - 3));
    blk.clipsContent = true;
    g.appendChild(blk); blk.x = G + 2 + lane * LW; blk.y = 5 + (it.start - H0 * 60) / 60 * HH;
    const top = A(blk, B('h', { gap: 6, cross: 'MIN' }), { fill: true });
    A(top, T(entryTitle(it), { size: 13, w: 's', color: k.ink, lh: 17 }), { fill: true });
    const tag = payTag(pid, it);
    if (tag) tagPill(top, tag);
    A(blk, T(`${tmr(it.start, it.end)} · ${entrySub(it)}`, { size: 11, color: C.sub, lh: 15 }), { fill: true });
    const st = stateLine(pid, it), cl = clashOf(pid, it);
    if (st) A(blk, T(st, { size: 11, w: 'm', color: k.ink, lh: 15 }), { fill: true });
    if (cl) A(blk, T(cl, { size: 11, w: 's', color: C.red, lh: 15 }), { fill: true });
    L(blk, item(pid, it.id, plat));
  }
}

function weekGrid(p, pid, ws, its, GW, HH, plat, dayTo) {
  const TOP = 46, G = 32, CW = (GW - G) / 7, H0 = 7, H1 = 21, wide = CW > 100;
  const g = figma.createFrame();
  g.name = 'Week grid'; g.fills = []; g.clipsContent = true;
  g.resize(GW, TOP + (H1 - H0) * HH + 4);
  p.appendChild(g);
  for (let h = H0; h <= H1; h++) {
    const y = TOP + (h - H0) * HH;
    const ln = figma.createRectangle(); ln.resize(GW - G, 1); ln.x = G; ln.y = y; ln.fills = [solid(C.line)]; g.appendChild(ln);
    if (h < H1) { const lb = T(h === 12 ? '12p' : h > 12 ? `${h - 12}p` : `${h}a`, { size: 10, color: C.faint }); g.appendChild(lb); lb.x = 2; lb.y = y + 2; }
  }
  for (let i = 0; i < 7; i++) {
    const d = addD(ws, i);
    const hd = B(wide ? 'h' : 'v', { cross: 'CENTER', gap: wide ? 6 : 2, name: 'Tap · ' + dShort(d), r: 8, fill: d === TODAY ? C.accSoft : null });
    fix(hd, CW - 2, TOP - 6);
    hd.primaryAxisAlignItems = 'CENTER';
    g.appendChild(hd); hd.x = G + i * CW + 1; hd.y = 0;
    A(hd, T(WD[dow(d)], { size: wide ? 13 : 10, color: C.sub }));
    A(hd, T(String(dd(d)), { size: wide ? 16 : 14, w: 's', color: d === TODAY ? C.acc : C.ink }));
    L(hd, dayTo(d));
    for (const it of its.filter((x) => x.date === d)) {
      const k = kindStyle(it), cl = clashOf(pid, it);
      const blk = figma.createFrame();
      blk.name = 'Tap · ' + entryTitle(it);
      blk.resize(CW - 3, Math.max(18, (it.end - it.start) / 60 * HH - 2));
      blk.x = G + i * CW + 1; blk.y = TOP + (it.start - H0 * 60) / 60 * HH + 1;
      blk.cornerRadius = 5; blk.fills = [solid(k.fill)]; blk.clipsContent = true;
      if (k.stroke || cl) { blk.strokes = [solid(cl ? C.red : k.stroke)]; blk.strokeWeight = cl ? 2 : 1; if (k.dash) blk.dashPattern = [3, 2]; }
      g.appendChild(blk);
      const txt = wide ? `${tm(it.start)} ${entryShort(it)}${payTag(pid, it) ? ' · ' + payTag(pid, it) : ''}` : entryShort(it);
      const t = T(txt, { size: wide ? 11 : 9, w: 's', color: k.ink });
      blk.appendChild(t); t.x = 4; t.y = 2; t.resize(CW - 10, Math.max(10, blk.height - 4)); t.textAutoResize = 'NONE';
      L(blk, item(pid, it.id, plat));
    }
  }
}

function monthGrid(p, pid, ym, its, plat, cellMin, dayTo) {
  const [y, m] = ym.split('-').map(Number), web = plat === 'web';
  const hdr = A(p, B('h', { name: 'Weekdays' }), { fill: true });
  for (const w of WD) A(hdr, T(w, { size: 11, color: C.sub, align: 'CENTER' }), { fill: true });
  const first = `${y}-${pad2(m)}-01`;
  let d = addD(first, -dow(first));
  for (let wk = 0; wk < 6; wk++) {
    if (wk > 0 && mon(d) !== m - 1) break;
    const r = A(p, B('h', { gap: 2, name: 'Week' }), { fill: true });
    for (let k = 0; k < 7; k++) {
      const inMonth = mon(d) === m - 1;
      const day = inMonth ? its.filter((x) => x.date === d) : [];
      const cell = A(r, B('v', { gap: 3, pad: [4, 4], cross: web ? 'MIN' : 'CENTER', r: 8, fill: d === TODAY ? C.accSoft : null, stroke: web ? C.line : null, name: inMonth ? 'Tap · ' + dShort(d) : 'blank' }), { fill: true });
      cell.minHeight = cellMin;
      if (inMonth) {
        A(cell, T(String(dd(d)), { size: 13, w: d === TODAY ? 's' : 'r', color: d === TODAY ? C.acc : C.ink }));
        if (web) {
          for (const it of day.slice(0, 3)) { const k = kindStyle(it); const t = A(cell, B('h', { pad: [1, 4], r: 4, fill: k.fill, stroke: k.stroke, dash: k.dash }), { fill: true }); A(t, T(`${tm(it.start)} ${entryShort(it)}`, { size: 10, w: 'm', color: k.ink }), { fill: true }); }
          if (day.length > 3) A(cell, T(`+${day.length - 3} more`, { size: 10, color: C.sub }));
        } else {
          const dots = A(cell, B('h', { gap: 2 }));
          for (const it of day.slice(0, 3)) { const dot = figma.createEllipse(); dot.resize(6, 6); dot.fills = [solid(kindStyle(it).ink)]; dots.appendChild(dot); }
          if (day.length > 3) A(dots, T('+', { size: 9, color: C.sub }));
        }
        L(cell, dayTo(d, day.length));
      }
      d = addD(d, 1);
    }
  }
}

function navRow(p, label, prevTo, nextTo) {
  const r = A(p, B('h', { gap: 4, name: 'Range' }), { fill: true });
  const pv = A(r, B('h', { pad: 6, name: 'Tap · previous' })); A(pv, icon('left', C.ink)); L(pv, prevTo);
  A(r, T(label, { size: 15, w: 's', align: 'CENTER' }), { fill: true });
  const nx = A(r, B('h', { pad: 6, name: 'Tap · next' })); A(nx, icon('right', C.ink)); L(nx, nextTo);
  return r;
}

function emptyState(p, pid, plat) {
  if (PEOPLE[pid].plus) {
    const c = card(p, { gap: 8, fill: C.soft, stroke: false, name: 'Setup checklist' });
    A(c, T('Get set up', { size: 15, w: 's' }), { fill: true });
    row(c, '1. How you get paid', 'Card, Venmo, Zelle, cash', toast('Opens Getting paid in Me.'));
    row(c, '2. Add your first lesson time', null, lessonForm(pid, plat));
    row(c, '3. Share your link', null, toast(plat === 'web' ? 'Link copied. Paste it anywhere.' : 'Opens your phone’s share menu with your page link.'));
    para(p, 'Nothing on your calendar yet.', { color: C.ink, w: 'm' });
    textBtn(p, 'Add your first lesson time →', lessonForm(pid, plat));
  } else {
    para(p, 'Nothing booked yet.', { color: C.ink, w: 'm' });
    textBtn(p, 'Find a coach →', tabRoot(pid, 'find', plat));
  }
}

function cal(pid, view, arg, filter = 'all', gone = '') {
  const id = `${pid}:p:${view}:${arg}:${filter}:${gone}`;
  return ref(id, () => {
    const P = PEOPLE[pid], isDef = view === P.def && arg === defArg(view) && filter === 'all' && !gone;
    const lbl = view === 'list' ? 'List' : view === 'day' ? `Day ${dShort(arg)}` : view === 'week' ? `Week ${arg ? 'Dec 6' : 'Nov 29'}` : MOL[mon(arg + '-01')];
    const right = arg !== defArg(view) ? [{ text: 'Today', to: cal(pid, view, defArg(view), filter) }] : [];
    const { f, body } = screen(id, { name: `${P.who} · iPhone · Calendar · ${lbl}${filter !== 'all' ? ' · ' + filter : ''}${gone ? ' · after ' + gone : ''}`, title: 'Calendar', big: true, right, tabs: pid, active: 'cal', group: `${P.who} · iPhone`, note: gone ? 'After tapping the button on a Needs you card: the card is gone and the badge drops by one.' : viewNote(pid, view, 'phone') });
    needsStrip(body, pid, { plat: 'phone', gone, canDone: isDef, doneTo: (nid) => cal(pid, view, arg, filter, nid) });
    seg(body, VIEWS.map(([v, l]) => [l, v === view ? toast(`You’re on ${l}.`) : cal(pid, v, defArg(v), filter), v === view]));
    if (P.chips) chips(body, P.chips.map(([k, l]) => [l, k === filter ? toast(`Showing ${l}.`) : cal(pid, view, arg, k), k === filter]));
    const its = shown(pid, filter);
    const dayTo = (d, n) => d >= D0 && d <= DAYS_END ? cal(pid, 'day', d, filter) : toast(n === 0 ? 'Nothing on this day.' : DAY_NOTE);
    if (view === 'list') {
      if (P.empty) emptyState(body, pid, 'phone');
      else {
        for (let i = 0; i < 14; i++) {
          const d = addD(TODAY, i), day = its.filter((x) => x.date === d);
          if (!day.length && i > 0) continue;
          sec(body, dTitle(d));
          if (!day.length) para(body, 'Nothing today.');
          for (const it of day) entryCard(body, pid, it, 'phone');
        }
        const later = its.filter((x) => x.date > addD(TODAY, 13));
        for (const it of later.slice(0, 4)) { sec(body, dTitle(it.date)); entryCard(body, pid, it, 'phone'); }
        para(body, 'The list goes on, up to 12 months ahead.');
      }
    } else if (view === 'day') {
      const strip = A(body, B('h', { gap: 0, name: 'Week strip' }), { fill: true });
      const pv = A(strip, B('h', { pad: 4, name: 'Tap · previous week' })); A(pv, icon('left', C.ink, 18)); L(pv, toast(DAY_NOTE));
      for (let i = 0; i < 7; i++) {
        const d = addD(D0, i), on = d === arg, n = its.filter((x) => x.date === d).length;
        const c = A(strip, B('v', { gap: 2, pad: [6, 0], r: 10, cross: 'CENTER', fill: on ? C.dark : d === TODAY ? C.accSoft : null, name: 'Tap · ' + dShort(d) }), { fill: true });
        A(c, T(WD[dow(d)][0], { size: 11, color: on ? C.white : C.sub }));
        A(c, T(String(dd(d)), { size: 15, w: 's', color: on ? C.white : d === TODAY ? C.acc : C.ink }));
        A(c, T(n ? '•' : ' ', { size: 12, w: 'b', color: on ? C.white : C.acc }));
        L(c, on ? toast(`You’re on ${dShort(d)}.`) : cal(pid, 'day', d, filter));
      }
      const nx = A(strip, B('h', { pad: 4, name: 'Tap · next week' })); A(nx, icon('right', C.ink, 18)); L(nx, toast(DAY_NOTE));
      navRow(body, dTitle(arg), arg > D0 ? cal(pid, 'day', addD(arg, -1), filter) : toast(DAY_NOTE), arg < DAYS_END ? cal(pid, 'day', addD(arg, 1), filter) : toast(DAY_NOTE));
      const day = its.filter((x) => x.date === arg);
      if (P.empty) emptyState(body, pid, 'phone');
      else if (!day.length) para(body, 'Nothing on this day.');
      else dayGrid(body, pid, day, 358, 52, 'phone');
    } else if (view === 'week') {
      const ws = addD(D0, 7 * arg), we = addD(ws, 6);
      navRow(body, `${MO[mon(ws)]} ${dd(ws)} – ${MO[mon(we)]} ${dd(we)}, ${yr(we)}`, arg === 0 ? toast(WEEK_NOTE) : cal(pid, 'week', 0, filter), arg === 1 ? toast(WEEK_NOTE) : cal(pid, 'week', 1, filter));
      if (P.empty) emptyState(body, pid, 'phone');
      weekGrid(body, pid, ws, its, 358, 34, 'phone', dayTo);
    } else {
      navRow(body, `${MOL[mon(arg + '-01')]} ${yr(arg + '-01')}`, arg === '2026-11' ? toast(MONTH_NOTE) : cal(pid, 'month', '2026-11', filter), arg === '2026-12' ? toast(MONTH_NOTE) : cal(pid, 'month', '2026-12', filter));
      if (P.empty) emptyState(body, pid, 'phone');
      monthGrid(body, pid, arg, its, 'phone', 54, dayTo);
    }
    if (P.plus) {
      const fab = B('h', { main: 'CENTER', cross: 'CENTER', fill: C.dark, r: 28, name: 'Tap · +' });
      fix(fab, 56, 56);
      f.appendChild(fab);
      fab.layoutPositioning = 'ABSOLUTE';
      fab.x = W - 72; fab.y = H - 84 - 72;
      A(fab, icon('plus', C.white, 26));
      L(fab, plusSheet(pid, 'phone'));
    }
  });
}
const WSIDE = 232, WGW = WW - WSIDE - 64;

function webScreen(id, o) {
  const P = PEOPLE[o.pid];
  const f = figma.createFrame();
  f.name = o.name;
  f.resize(WW, WH);
  f.layoutMode = 'HORIZONTAL';
  f.primaryAxisSizingMode = 'FIXED';
  f.counterAxisSizingMode = 'FIXED';
  f.fills = [solid(C.white)];
  f.clipsContent = true;
  const side = A(f, B('v', { gap: 4, pad: [24, 16, 24, 16], fill: C.soft, name: 'Sidebar' }));
  side.counterAxisSizingMode = 'FIXED'; side.resize(WSIDE, WH);
  side.layoutSizingVertical = 'FILL';
  A(side, T('Vamoverse', { size: 20, w: 'b' }));
  A(side, B('v', { pad: [8, 0] }));
  for (const t of P.tabs) {
    const on = t === o.active;
    const it = A(side, B('h', { gap: 10, pad: [9, 12], r: 10, fill: on ? C.white : null, name: 'Tap · tab ' + TABS[t][0] }), { fill: true });
    A(it, icon(TABS[t][1], on ? C.acc : C.sub, 20));
    A(it, T(TABS[t][0], { size: 15, w: on ? 's' : 'm', color: on ? C.acc : C.ink }), { fill: true });
    const b = tabBadge(o.pid, t);
    if (b) A(it, pill(String(b)));
    L(it, tabRoot(o.pid, t, 'web'));
  }
  const sp = A(side, B('v', { name: 'space' }), { fill: true }); sp.layoutGrow = 1;
  const me = A(side, B('h', { gap: 10 }), { fill: true });
  A(me, avatar(P.name, 32));
  const mv = A(me, B('v', { gap: 0 }), { fill: true });
  A(mv, T(P.name, { size: 13, w: 's' }), { fill: true });
  A(mv, T(P.role, { size: 12, color: C.sub }), { fill: true });
  const main = A(f, B('v', { gap: 14, pad: [24, 32, 40, 32], name: 'Main' }));
  main.layoutSizingHorizontal = 'FILL';
  main.layoutSizingVertical = 'FILL';
  main.clipsContent = true;
  main.overflowDirection = 'VERTICAL';
  const head = A(main, B('h', { gap: 12, name: 'Header' }), { fill: true });
  if (o.back) { const bk = A(head, B('h', { gap: 2, pad: [6, 4], name: 'Tap · back' })); A(bk, icon('back', C.ink, 20)); A(bk, T(o.backLabel || 'Back', { size: 15, w: 'm' })); L(bk, 'BACK'); }
  const tt = A(head, B('v', { gap: 2 }), { fill: true });
  A(tt, T(o.title, { size: o.back ? 22 : 28, w: 'b' }), { fill: true });
  if (o.sub) A(tt, T(o.sub, { size: 14, color: C.sub }), { fill: true });
  if (o.head) o.head(head);
  place(id, f, o.group, o.note);
  return { f, body: main, head };
}

function webSheet(id, o, build) {
  ref(id, () => {
    const f = overlayBase(id, 'Pop-up · ' + o.title, true);
    const top = A(f, B('v', { name: 'Tap · close' }), { fill: true }); top.layoutGrow = 1; L(top, 'CLOSE');
    const c = A(f, B('v', { gap: 10, pad: 22, fill: C.white, r: 16, name: 'Pop-up' }));
    c.counterAxisSizingMode = 'FIXED'; c.resize(480, 100); c.primaryAxisSizingMode = 'AUTO';
    A(c, T(o.title, { size: 18, w: 's' }), { fill: true });
    if (o.text) A(c, T(o.text, { size: 14, color: C.sub, lh: 20 }), { fill: true });
    build(c);
    const bot = A(f, B('v', { name: 'Tap · close' }), { fill: true }); bot.layoutGrow = 1; L(bot, 'CLOSE');
    place(id, f, o.group, o.note);
    return f;
  });
  return { ov: id };
}

function webCal(pid, view, arg, filter = 'all', gone = '') {
  const id = `${pid}:w:${view}:${arg}:${filter}:${gone}`;
  return ref(id, () => {
    const P = PEOPLE[pid], isDef = view === P.webDef && arg === defArg(view) && filter === 'all' && !gone;
    const ws = view === 'week' ? addD(D0, 7 * arg) : null;
    const range = view === 'list' ? 'From today' : view === 'day' ? dTitle(arg) : view === 'week' ? `${MO[mon(ws)]} ${dd(ws)} – ${MO[mon(addD(ws, 6))]} ${dd(addD(ws, 6))}, 2026` : `${MOL[mon(arg + '-01')]} ${yr(arg + '-01')}`;
    let prev = null, next = null;
    if (view === 'day') { prev = arg > D0 ? webCal(pid, 'day', addD(arg, -1), filter) : toast(DAY_NOTE); next = arg < DAYS_END ? webCal(pid, 'day', addD(arg, 1), filter) : toast(DAY_NOTE); }
    if (view === 'week') { prev = arg === 0 ? toast(WEEK_NOTE) : webCal(pid, 'week', 0, filter); next = arg === 1 ? toast(WEEK_NOTE) : webCal(pid, 'week', 1, filter); }
    if (view === 'month') { prev = arg === '2026-11' ? toast(MONTH_NOTE) : webCal(pid, 'month', '2026-11', filter); next = arg === '2026-12' ? toast(MONTH_NOTE) : webCal(pid, 'month', '2026-12', filter); }
    const { body } = webScreen(id, {
      pid, active: 'cal', title: 'Calendar', sub: range, group: `${P.who} · Website`,
      name: `${P.who} · Website · Calendar · ${view} ${arg}${filter !== 'all' ? ' · ' + filter : ''}${gone ? ' · after ' + gone : ''}`,
      note: gone ? 'After tapping the button on a Needs you card: the card is gone and the badge drops by one.' : viewNote(pid, view, 'web'),
      head: (h) => {
        if (arg !== defArg(view)) mini(h, 'Today', webCal(pid, view, defArg(view), filter), true);
        if (prev) { const pv = A(h, B('h', { pad: 6, stroke: C.line, r: 8, name: 'Tap · previous' })); A(pv, icon('left', C.ink, 18)); L(pv, prev); }
        if (next) { const nx = A(h, B('h', { pad: 6, stroke: C.line, r: 8, name: 'Tap · next' })); A(nx, icon('right', C.ink, 18)); L(nx, next); }
        const sg = A(h, B('h', { gap: 0, name: 'Views wrap' }));
        sg.counterAxisSizingMode = 'AUTO'; sg.primaryAxisSizingMode = 'FIXED'; sg.resize(300, 36);
        seg(sg, VIEWS.map(([v, l]) => [l, v === view ? toast(`You’re on ${l}.`) : webCal(pid, v, defArg(v), filter), v === view]));
        if (P.plus) mini(h, '+ New', plusSheet(pid, 'web'));
      },
    });
    needsStrip(body, pid, { plat: 'web', gone, canDone: isDef, doneTo: (nid) => webCal(pid, view, arg, filter, nid) });
    if (P.chips) chips(body, P.chips.map(([k, l]) => [l, k === filter ? toast(`Showing ${l}.`) : webCal(pid, view, arg, k), k === filter]));
    const its = shown(pid, filter);
    const dayTo = (d, n) => d >= D0 && d <= DAYS_END ? webCal(pid, 'day', d, filter) : toast(n === 0 ? 'Nothing on this day.' : DAY_NOTE);
    if (P.empty) emptyState(body, pid, 'web');
    if (view === 'list' && !P.empty) {
      const col = A(body, B('v', { gap: 10, name: 'List' }));
      fixW(col, 720);
      for (let i = 0; i < 14; i++) {
        const d = addD(TODAY, i), day = its.filter((x) => x.date === d);
        if (!day.length && i > 0) continue;
        sec(col, dTitle(d));
        if (!day.length) para(col, 'Nothing today.');
        for (const it of day) entryCard(col, pid, it, 'web');
      }
      const later = its.filter((x) => x.date > addD(TODAY, 13));
      for (const it of later.slice(0, 4)) { sec(col, dTitle(it.date)); entryCard(col, pid, it, 'web'); }
      para(col, 'The list goes on, up to 12 months ahead.');
    } else if (view === 'day' && !P.empty) {
      const day = its.filter((x) => x.date === arg);
      if (!day.length) para(body, 'Nothing on this day.');
      else dayGrid(body, pid, day, WGW, 44, 'web');
    } else if (view === 'week') {
      weekGrid(body, pid, ws, its, WGW, 40, 'web', dayTo);
    } else if (view === 'month') {
      monthGrid(body, pid, arg, its, 'web', 96, dayTo);
    }
  });
}
const PL = (plat) => plat === 'web' ? 'Website' : 'iPhone';
const popGrp = (pid, plat) => `${PEOPLE[pid].who} · ${PL(plat)} · Pop-ups`;

function page(id, pid, plat, o, build) {
  const P = PEOPLE[pid], name = `${P.who} · ${PL(plat)} · ${o.name}`, group = o.group || `${P.who} · ${PL(plat)}`;
  if (plat === 'web') {
    const { body } = webScreen(id, { pid, active: o.active, title: o.title, sub: o.sub, back: o.back, backLabel: o.backLabel, name, group, note: o.note });
    const col = A(body, B('v', { gap: 12, name: 'Column' }));
    fixW(col, 640);
    build(col);
    if (o.footer) o.footer(col);
  } else {
    const { body } = screen(id, { name, title: o.title, sub: o.sub, big: o.big, back: o.back, tabs: pid, active: o.active, group, note: o.note, footer: o.footer });
    build(body);
  }
}

const coachFirst = (it) => COACHES[it.s.coach].first;
const minsUntil = (it) => (s2d(it.date) - s2d(TODAY)) / 60000 + it.start - NOWMIN;
const isLate = (it) => minsUntil(it) < 24 * 60;
const deadline = (it) => `${addD(it.date, -1) === TODAY ? 'today' : WD[dow(addD(it.date, -1))]} ${tm(it.start)}`;
const lessonWord = (it) => it.s.kind === 'camp' ? 'camp day' : 'lesson';

function item(pid, iid, plat) {
  const id = `${pid}:${plat}:item:${iid}`;
  return ref(id, () => {
    const it = findItem(pid, iid), teach = it.side === 'teach';
    page(id, pid, plat, { name: `Entry · ${entryTitle(it)} · ${dShort(it.date)}`, title: entryTitle(it), sub: `${dLong(it.date)} · ${tmr(it.start, it.end)}`, back: true, backLabel: 'Calendar', active: 'cal', note: teach ? 'Coach side of an entry: who’s booked and paid, then one-tap actions. Move and Cancel this day show who is affected before anything changes.' : 'Player and parent side of an entry: when, where, coach, price and pay, then the actions. Can’t make it offers Pick another time only before the free-cancel time ends.' }, (b) => teach ? teachBody(b, pid, it, plat) : playBody(b, pid, it, plat));
  });
}

function playBody(b, pid, it, plat) {
  const first = coachFirst(it), tag = payTag(pid, it), cl = clashOf(pid, it);
  if (it.state === 'held') { banner(b, HOLD_LINE); btn(b, 'Finish paying', toast('Opens payment. Once paid, the spot is yours.')); }
  if (it.state === 'invite') { banner(b, `${first} invited you to this private lesson · ${money(it.s.price)}`); const r = A(b, B('h', { gap: 8 }), { fill: true }); btn(r, 'Accept', toast(`Accepted. It’s on your calendar. ${first} is told.`)); btn(r, 'No thanks', toast(`${first} is told you said no thanks.`), 'secondary'); }
  if (it.state === 'wait') { banner(b, `You’re #${it.pos} on the waitlist. If a spot opens, you get a text.`); }
  if (it.state === 'moved') { banner(b, `${first} moved this to ${tmr(it.start, it.end)} (it was ${it.moved.was}). OK?`); const r = A(b, B('h', { gap: 8 }), { fill: true }); btn(r, 'OK', toast(`Thanks. ${first} is told it works for ${it.kid}.`)); btn(r, 'Can’t make it', cantSheet(pid, it, plat), 'secondary'); }
  if (cl) A(b, T(cl, { size: 14, w: 's', color: C.red }), { fill: true });
  const info = card(b, { gap: 8 });
  if (it.kid) kv(info, 'For', it.kid);
  kv(info, 'Coach', COACHES[it.s.coach].full);
  kv(info, 'Price', it.s.kind === 'camp' ? '$85 a day, or $225 for all 3 days' : money(it.s.price));
  if (tag) { const r = A(info, B('h', { gap: 12 }), { fill: true }); A(r, T('Pay', { size: 14, color: C.sub }), { fill: true }); tagPill(r, tag); }
  row(b, it.s.where, 'Tap for directions', toast('Opens Maps with directions.'));
  if (tag === 'Not paid') btn(b, it.s.kind === 'camp' ? 'Pay $450 for Noah and Leo' : `Pay ${money(it.s.price)}`, toast('Opens payment.'));
  const r = A(b, B('h', { gap: 8 }), { fill: true });
  btn(r, 'Add to my phone calendar', toast(plat === 'web' ? 'Downloads a calendar file for your phone or computer.' : 'Added to your phone’s calendar.'), 'secondary');
  btn(r, `Message ${first}`, toast(`Opens your chat with ${first} in Chat.`), 'secondary');
  if (it.s.group) btn(b, 'Group chat', toast('Opens the group chat in Chat.'), 'secondary');
  if (it.state === 'wait') btn(b, 'Leave the waitlist', toast('You left the waitlist.'), 'danger');
  else if (it.ended) para(b, 'This one is over.');
  else if (!it.state || it.state === 'moved') btn(b, 'Can’t make it', cantSheet(pid, it, plat), 'danger');
}

function cantSheet(pid, it, plat) {
  const first = coachFirst(it), late = isLate(it);
  return sheet(`${pid}:${plat}:cant:${it.id}`, { web: plat === 'web', title: 'Can’t make it?', text: late ? 'It’s less than 24 hours away, so picking another time is closed.' : `Free to cancel until ${deadline(it)}.`, group: popGrp(pid, plat), note: 'Pick another time only before the free-cancel time ends. After that: ask the coach, or cancel and see the fee first.' }, (sh) => {
    if (!late && it.s.kind !== 'camp') row(sh, 'Pick another time', `${first}’s other open times for this kind of ${lessonWord(it)}`, swap(pickTime(pid, it, plat)));
    row(sh, `Ask ${first} for a time`, 'Opens your chat with the date filled in', swapToast(`Opens your chat with ${first}: “Can we find another time instead of ${dShort(it.date)} at ${tm(it.start)}?”`));
    row(sh, it.s.kind === 'camp' ? 'Cancel this camp day' : 'Cancel', late ? `${first} charges ${money(it.s.price)} for late cancels` : 'Free right now', swap(cancelDlg(pid, it, plat)), { color: C.red });
  });
}

function pickTime(pid, it, plat) {
  const first = coachFirst(it);
  const opts = it.s.cap === 1 ? [['Tue, Dec 1', H_(18)], ['Thu, Dec 3', H_(17)], ['Sat, Dec 5', H_(15)]].map(([d, st]) => `${d} · ${tmr(st, st + it.end - it.start)}`)
    : datesOf(it.s).filter((d) => d > TODAY).slice(1, 4).map((d) => `${dShort(d)} · ${tmr(it.s.start, it.s.end)} · 2 spots left`);
  return sheet(`${pid}:${plat}:pick:${it.s.key}`, { web: plat === 'web', title: 'Pick another time', text: `${first}’s open times for this kind of ${lessonWord(it)}.`, group: popGrp(pid, plat) }, (sh) => {
    opts.forEach((o, i) => row(sh, o, null, swap(dialog(`${pid}:${plat}:move:${it.s.key}:${i}`, { web: plat === 'web', title: `Move to ${o.split(' · ').slice(0, 2).join(' · ')}?`, text: `Your current spot is freed in the same step.${payTag(pid, it) === 'Paid' ? ' What you paid moves over.' : ''} ${first} is told.`, group: popGrp(pid, plat), buttons: [['Move it', swapToast(`Moved. ${first} is told.`)], ['Back', 'CLOSE', 'secondary']] }))));
  });
}

function cancelDlg(pid, it, plat) {
  const first = coachFirst(it), late = isLate(it);
  return dialog(`${pid}:${plat}:cancel:${it.id}`, { web: plat === 'web', title: it.s.kind === 'camp' ? 'Cancel this camp day?' : 'Cancel this lesson?', text: late ? `It’s less than 24 hours away. ${first} charges ${money(it.s.price)} for that.` : `Free to cancel until ${deadline(it)}.`, group: popGrp(pid, plat), buttons: [[it.s.kind === 'camp' ? 'Cancel camp day' : 'Cancel lesson', swapToast(`Cancelled. ${first} is told.`), 'danger'], ['Keep it', 'CLOSE', 'secondary']] });
}

function teachBody(b, pid, it, plat) {
  const s = it.s, kids = !!STU[s.roster[0]].parent, solo = s.cap === 1, who = solo ? firstName(studentName(s.roster[0])) : null;
  if (it.state === 'invite') banner(b, 'Invite sent to Maya. Waiting for her to accept.');
  if (it.moved) banner(b, `You moved this from ${it.moved.was} to ${tm(it.start)}. Everyone was told. Dave Kim hasn’t answered yet; he gets one reminder.`);
  row(b, s.where, 'Tap for directions', toast('Opens Maps with directions.'));
  if (it.ended) btn(b, 'Who came?', whoCame(pid, it.id, plat));
  sec(b, solo ? 'Booked' : `Booked (${s.roster.length} of ${s.cap})`);
  const list = card(b, { gap: 10 });
  for (const r of s.roster) {
    const st = STU[r], line = A(list, B('h', { gap: 8 }), { fill: true });
    const v = A(line, B('v', { gap: 0 }), { fill: true });
    A(v, T(st.name, { size: 15, w: 'm' }), { fill: true });
    if (st.parent) A(v, T('Parent ' + st.parent, { size: 12, color: C.sub }), { fill: true });
    if (s.kind !== 'camp' && it.state !== 'invite') tagPill(line, st.unpaid ? 'Not paid' : 'Paid');
    if (st.unpaid) mini(line, 'Mark paid', toast(`Marked paid. ${st.parent || st.name} sees it as paid.`), true);
  }
  if (s.wait) { sec(b, 'Waitlist'); para(b, s.wait.map((w, i) => `${i + 1}. ${studentName(w)}`).join('   '), { color: C.ink }); }
  const r = A(b, B('h', { gap: 8 }), { fill: true });
  btn(r, solo ? `Message ${who}` : 'Message everyone', toast(solo ? `Opens your chat with ${who} in Chat.` : 'Opens the group chat in Chat.'), 'secondary');
  if (!solo && s.roster.length < s.cap) btn(r, 'Add someone', addSomeone(pid, it, plat), 'secondary');
  btn(b, 'Edit this lesson time', lessonForm(pid, plat, s.key), 'secondary');
  if (!it.ended) {
    btn(b, 'Move this lesson', moveSheet(pid, it, plat), 'secondary');
    btn(b, 'Cancel this day', cancelDay(pid, it.date, plat), 'danger');
  }
}

function whoCame(pid, iid, plat) {
  const it = findItem(pid, iid);
  return sheet(`${pid}:${plat}:came:${iid}`, { web: plat === 'web', title: `Who came to ${it.s.short}?`, text: dShort(it.date), group: popGrp(pid, plat) }, (sh) => {
    btn(sh, 'Everyone came', swapToast('Saved. Everyone came.'));
    para(sh, 'Or tap the ones who didn’t come:');
    for (const r of it.s.roster) opt(sh, studentName(r), 'check', false);
    btn(sh, 'Save', swapToast('Saved.'), 'secondary');
  });
}

function moveSheet(pid, it, plat) {
  const s = it.s, many = s.roster.length, kids = !!STU[s.roster[0]].parent;
  const names = s.roster.map((r) => STU[r].parent || STU[r].name);
  const preview = dialog(`${pid}:${plat}:movepv:${it.id}`, { web: plat === 'web', title: 'Before you move it', text: `${many} ${kids ? (many === 1 ? 'family' : 'families') : (many === 1 ? 'person' : 'people')} will be told: ${names.join(', ')}. Silence counts as OK; anyone who doesn’t answer gets one reminder. Anyone who can’t make it can cancel for free until it starts.`, group: popGrp(pid, plat), buttons: [['Move and tell everyone', swapToast('Moved. Everyone is told.')], ['Back', 'CLOSE', 'secondary']] });
  return sheet(`${pid}:${plat}:movesh:${it.id}`, { web: plat === 'web', title: 'Move this lesson', text: 'Pick the new time or place. You’ll see who’s affected before anything changes.', group: popGrp(pid, plat) }, (sh) => {
    opt(sh, `Just ${dShort(it.date)}`, 'radio', true);
    if (!s.dates) opt(sh, `${dShort(it.date)} and every one after`, 'radio', false);
    field(sh, 'New day', WDL[(dow(it.date) + 1) % 7]);
    field(sh, 'New time', tmr(it.start, it.end));
    field(sh, 'Where', s.where);
    btn(sh, 'See who’s affected', swap(preview));
  });
}

function cancelDay(pid, date, plat) {
  const its = ITEMS[pid].filter((x) => x.date === date && x.side === 'teach' && x.state !== 'invite');
  const ppl = its.flatMap((x) => x.s.roster), card_ = ppl.filter((r) => STU[r].pay === 'card' && !STU[r].unpaid).length, self = ppl.filter((r) => STU[r].pay !== 'card' && !STU[r].unpaid).length;
  const kids = ppl.some((r) => STU[r].parent), what = its.map((x) => `${x.s.kind === 'camp' ? x.s.what + ' day ' + x.day : x.s.what} at ${tm(x.start)}`).join(' and '), unpaid = ppl.filter((r) => STU[r].unpaid).length;
  const text = `${what}. ${ppl.length} ${kids ? 'families' : 'players'} will be told. ${card_} paid by card get a full refund.${self ? ` ${self} paid by Venmo or Zelle: you’ll refund them yourself.` : ''}${unpaid ? ` ${unpaid} hadn’t paid yet.` : ''}`;
  return dialog(`${pid}:${plat}:cday:${date}`, { web: plat === 'web', title: `Cancel everything on ${dShort(date)}?`, text, group: popGrp(pid, plat), note: 'Rain: one step for the whole day, lessons and camp days together.', buttons: [['Cancel and tell everyone', swapToast('Cancelled. Everyone is told.'), 'danger'], ['Keep', 'CLOSE', 'secondary']] });
}

function addSomeone(pid, it, plat) {
  const kids = !!STU[it.s.roster[0]].parent;
  const cands = Object.keys(STU).filter((k) => !it.s.roster.includes(k) && !!STU[k].parent === kids && !['alexp', 'sam', 'kenh', 'mayah'].includes(k)).slice(0, 3);
  return sheet(`${pid}:${plat}:add:${it.s.key}`, { web: plat === 'web', title: 'Add someone', text: 'Pick a student. They get an invite to accept and pay.', group: popGrp(pid, plat) }, (sh) => {
    for (const k of cands) row(sh, STU[k].name, STU[k].parent ? 'Parent ' + STU[k].parent : null, swapToast(`Invite sent to ${STU[k].parent || STU[k].name}.`), { avatar: STU[k].name });
  });
}
function tabRoot(pid, t, plat) {
  const P = PEOPLE[pid];
  if (t === 'cal') return plat === 'web' ? webCal(pid, P.webDef, defArg(P.webDef)) : cal(pid, P.def, defArg(P.def));
  return tabPage(pid, t, plat);
}

const LATER = {
  students: ['Students', 'Students gets its own mock in step 3: chips for groups, families shown together, invite a group to a lesson or camp, private notes.'],
  chat: ['Chat', 'Chat gets its own mock in step 4: questions from people who haven’t booked yet, group chats, announcements.'],
  find: ['Find', 'Find gets its own mock in step 6: your coaches, search and filters, coach pages, booking.'],
};

function tabPage(pid, t, plat) {
  const id = `${pid}:${plat}:tab:${t}`;
  return ref(id, () => {
    const P = PEOPLE[pid];
    if (t === 'me') return page(id, pid, plat, { name: 'Me', title: 'Me', big: true, active: 'me', note: 'Me, in the plan’s order: you, family, Money (one row), the coach rows, the switches, then settings. What I offer lives only here.' }, (b) => meBody(b, pid, plat));
    const [title, text] = LATER[t];
    page(id, pid, plat, { name: title, title, big: true, active: t, note: 'Placeholder. This step only decides that the tab is here and in this order.' }, (b) => {
      para(b, text, { color: C.ink, size: 15, lh: 22 });
      textBtn(b, 'Back to Calendar', tabRoot(pid, 'cal', plat));
    });
  });
}

function switchRow(p, label, sub, on, to) {
  const r = A(p, B('h', { gap: 12, pad: [12, 14], stroke: C.line, r: 12, name: 'Tap · ' + label }), { fill: true });
  const v = A(r, B('v', { gap: 2 }), { fill: true });
  A(v, T(label, { size: 15, w: 'm' }), { fill: true });
  if (sub) A(v, T(sub, { size: 13, color: C.sub, lh: 18 }), { fill: true });
  const sw = A(r, B('h', { pad: 3, r: 13, fill: on ? C.green : C.line, main: on ? 'MAX' : 'MIN' }));
  fix(sw, 46, 26);
  const k = A(sw, B('h', { r: 10, fill: C.white })); fix(k, 20, 20);
  L(r, to);
}

function meBody(b, pid, plat) {
  const P = PEOPLE[pid], pro = !!P.plus;
  const hd = A(b, B('h', { gap: 14, name: 'You' }), { fill: true });
  A(hd, avatar(P.name, 56));
  const v = A(hd, B('v', { gap: 2 }), { fill: true });
  A(v, T(P.name, { size: 18, w: 's' }), { fill: true });
  if (P.rating) textBtn(v, `${P.rating} · tap to update`, toast('Opens your rating. UTR, NTRP or WTN, or pick a level if you’re not rated.'), C.sub, { size: 13, pad: [0, 0] });
  if (pro) {
    const r = A(b, B('h', { gap: 8 }), { fill: true });
    btn(r, 'See my public page', toast('Opens your page as people see it from your link.'), 'secondary');
    btn(r, 'Share my link', toast(plat === 'web' ? 'Link copied. Paste it anywhere.' : 'Opens your phone’s share menu with your page link.'), 'secondary');
  }
  if (P.kids) {
    sec(b, 'My family');
    for (const [n, s] of P.kids) row(b, n, s, toast(`Opens ${firstName(n)}’s details: name, birth year, rating.`), { avatar: n });
    textBtn(b, '+ Add a child', toast('Opens Add a child: name, birth year, rating or level.'));
  }
  row(b, 'Money', pro ? 'You pay · You get paid' : 'You pay', toast('Money gets its own mock in step 8.'));
  if (pro) {
    sec(b, P.plus === 'hitter' ? 'Your hitting' : 'Your coaching');
    row(b, 'What I offer', pid === 'a' ? 'Private 60 min $90 · Junior Development · Winter Junior Camp · and more' : pid === 's' ? 'Hitting 90 min $60' : 'Nothing yet', toast('Opens What I offer: tap one to edit, pause or end it.'));
    row(b, 'Business', 'Prices, cancel rule, late-cancel and no-show fees, bio, where I teach, certifications', toast('Opens Business.'));
    row(b, 'Getting paid', 'Card, Venmo, Zelle, cash', toast('Opens Getting paid: card, Venmo name, Zelle email or phone, cash.'));
    row(b, 'Plan', null, toast('Opens your plan.'));
    if (P.plus === 'hitter') row(b, 'Students', 'People who booked you', toast('Opens the list of people who booked you.'));
  }
  sec(b, 'More');
  if (P.plus !== 'coach') switchRow(b, 'I also coach', 'Turning it on starts a short setup and adds the coach tabs.', false, toast('Starts a short coach setup, then adds Students to your tabs.'));
  if (P.plus !== 'hitter') switchRow(b, 'I also offer paid hitting', 'Turning it on starts a short setup.', false, toast('Starts a short hitting setup. What I offer shows up here in Me.'));
  for (const [t, s] of [['Notifications', 'Push and text, per type'], ['Calendar sync', 'Show your Vamoverse calendar in your phone’s calendar'], ['Account', 'Phone, password, email (optional)'], ['Help', null]]) row(b, t, s, toast(`Opens ${t}.`));
  row(b, 'Sign out', null, toast('Signs you out.'));
  row(b, 'Delete account', null, toast('Asks you to confirm before anything is deleted.'), { color: C.red });
}

function lessonForm(pid, plat, key) {
  const id = `${pid}:${plat}:form:${key || 'new'}`;
  return ref(id, () => {
    const P = PEOPLE[pid], s = key ? SERKEY[key] : null, hitter = P.plus === 'hitter';
    const title = key ? 'Edit this lesson time' : hitter ? 'New hitting time' : 'New lesson time';
    const kidsOnly = s ? !!STU[s.roster[0]].parent : false;
    page(id, pid, plat, { name: title + (s ? ' · ' + s.short : ''), title, back: true, active: 'cal', note: key ? 'Edit from the lesson itself. Saving tells everyone booked what changed.' : 'One short form for every kind of lesson time. Camps and tournaments have their own form (step 5).', footer: (ft) => btn(ft, 'Save', toast(key ? 'Saved. Everyone booked is told what changed.' : 'Saved. It’s on your calendar and your page.')) }, (b) => {
      sec(b, 'Kind');
      const kinds = hitter ? ['Hitting'] : ['Private', 'Semi-private', 'Group', 'Hitting'];
      const cur = s ? { private: 'Private', group: 'Group', hitting: 'Hitting' }[s.kind] : kinds[0];
      for (const k of kinds) opt(b, k, 'radio', k === cur);
      field(b, 'Name', s ? s.what : '', { placeholder: hitter ? 'Hitting' : 'For example, Tue/Thu Advanced Group' });
      field(b, 'Day', s ? (s.days ? s.days.map((d) => WDL[d]).join(' and ') : s.dates.map(dShort).join(', ')) : '', { placeholder: 'Pick a day' });
      field(b, 'Time', s ? tmr(s.start, s.end) : '', { placeholder: 'Pick a time' });
      opt(b, 'Repeat weekly', 'check', s ? !s.dates : true);
      field(b, 'Price', s ? money(s.price) : '', { placeholder: '$ per person' });
      field(b, 'Level', s ? (s.key === 'adv' ? 'UTR 6–8' : 'Any level') : '', { placeholder: 'Any level' });
      sec(b, 'Who it’s for');
      opt(b, 'Adults', 'radio', !kidsOnly);
      opt(b, 'Kids only', 'radio', kidsOnly);
      field(b, 'Spots', s ? String(s.cap) : '', { placeholder: 'How many people' });
      field(b, 'Where', s ? s.where : '', { placeholder: 'Pick a court' });
    });
  });
}

function plusSheet(pid, plat) {
  const P = PEOPLE[pid], hitter = P.plus === 'hitter';
  return sheet(`${pid}:${plat}:plus`, { web: plat === 'web', title: 'Add', group: popGrp(pid, plat), note: 'The + button: coaches and hitting partners only.' }, (sh) => {
    row(sh, hitter ? 'New hitting time' : 'New lesson time', hitter ? null : 'Private, semi-private, group or hitting', lessonForm(pid, plat));
    if (!hitter) row(sh, 'New camp or tournament', null, swapToast('The camp form gets its own mock in step 5.'));
    row(sh, hitter ? 'Book someone in' : 'Book a student in', 'Pick who, pick a time. They get an invite to accept and pay.', swap(bookIn(pid, plat)));
  });
}

function bookIn(pid, plat) {
  const names = pid === 'a' ? ['Maya Chen', 'Ken Ito', 'Sarah Patel'] : pid === 's' ? ['Ken Ito', 'Maya Chen'] : [];
  return sheet(`${pid}:${plat}:bookin`, { web: plat === 'web', title: 'Pick who', group: popGrp(pid, plat) }, (sh) => {
    if (!names.length) { para(sh, 'No students yet. Share your link to get your first booking.'); btn(sh, 'Share my link', swapToast(plat === 'web' ? 'Link copied. Paste it anywhere.' : 'Opens your phone’s share menu with your page link.')); return; }
    for (const n of names) row(sh, n, null, swap(sheet(`${pid}:${plat}:booktime:${n}`, { web: plat === 'web', title: `${firstName(n)}: pick a time`, group: popGrp(pid, plat) }, (s2) => {
      opt(s2, 'Tue, Dec 1 · 6–7 PM', 'radio', true);
      opt(s2, 'Thu, Dec 3 · 5–6 PM', 'radio', false);
      opt(s2, 'Sat, Dec 5 · 3–4 PM', 'radio', false);
      btn(s2, 'Send invite', swapToast(`Invite sent. ${firstName(n)} accepts and pays.`));
    })), { avatar: n });
  });
}

function startPageFull() {
  const id = 'start';
  return ref(id, () => {
    const f = B('v', { gap: 16, pad: [48, 64], fill: C.white, name: 'Start here · who sees which tabs' });
    fix(f, WW, WH);
    A(f, T('Step 2: tabs and calendar', { size: 32, w: 'b' }), { fill: true });
    A(f, T('Today in the mock is Monday, Nov 30, 2026, 4:25 PM. Each line says exactly which tabs that person sees. Tap iPhone or Website to open their calendar.', { size: 16, color: C.sub, lh: 24 }), { fill: true });
    for (const pid of PIDS) {
      const r = A(f, B('h', { gap: 12, pad: [12, 16], stroke: C.line, r: 12, name: 'Person ' + pid }), { fill: true });
      A(r, T(TAB_LINE[pid], { size: 16, w: 'm', lh: 22 }), { fill: true });
      mini(r, 'iPhone', tabRoot(pid, 'cal', 'phone'));
      mini(r, 'Website', tabRoot(pid, 'cal', 'web'), true);
    }
    A(f, T('Kids have no login. Everything about a kid goes to the parent’s account.', { size: 15, color: C.ink, lh: 22 }), { fill: true });
    A(f, T('Not in this step: Students (step 3), Chat (step 4), Find (step 6) and Money (step 8) are placeholders. Me is drawn in the plan’s order.', { size: 15, color: C.sub, lh: 22 }), { fill: true });
    place(id, f, 'Start here', null);
    return f;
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

function groupOrder() {
  const o = ['Start here'];
  for (const pid of PIDS) for (const g of ['iPhone', 'iPhone · Pop-ups', 'Website', 'Website · Pop-ups']) o.push(`${PEOPLE[pid].who} · ${g}`);
  o.push('Pop-up messages');
  return o;
}

function layout() {
  const groups = new Map(), order = groupOrder();
  for (const p of PLACED) { if (!groups.has(p.group)) groups.set(p.group, []); groups.get(p.group).push(p); }
  const keys = [...groups.keys()].sort((a, b) => (order.indexOf(a) + 1 || 999) - (order.indexOf(b) + 1 || 999));
  let y = 400;
  for (const g of keys) {
    const head = T(g, { size: 48, w: 'b' }); head.x = 0; head.y = y; y += 110;
    let x = 0, rowH = 0;
    for (const it of groups.get(g)) {
      const fw = it.frame.width;
      if (x > 0 && x + fw > 9200) { x = 0; y += rowH + 160; rowH = 0; }
      it.frame.x = x; it.frame.y = y;
      let h = it.frame.height;
      if (it.note) { const n = T(it.note, { size: 18, color: C.sub, lh: 26 }); n.resize(Math.max(W, Math.min(fw, 900)), 20); n.textAutoResize = 'HEIGHT'; n.x = x; n.y = y + it.frame.height + 24; h += 24 + n.height; }
      rowH = Math.max(rowH, h);
      x += fw + 90;
    }
    y += rowH + 320;
  }
  const t = T('Vamoverse · step 2: tabs and calendar (iPhone and website)', { size: 72, w: 'b' }); t.x = 0; t.y = 0;
  const s = T('Press Present (top right) and pick a flow on the left. “Start here” lists every person with their exact tabs. Tick and radio choices toggle when tapped; text fields can’t be typed in a Figma prototype.', { size: 26, color: C.sub, lh: 38 });
  s.resize(2400, 40); s.textAutoResize = 'HEIGHT'; s.x = 0; s.y = 120;
}

async function mainFull() {
  await Promise.all(Object.values(F).map((f) => figma.loadFontAsync(f)));
  PAGE = figma.createPage(); PAGE.name = 'Step 2 · tabs and calendar';
  PARTS = figma.createPage(); PARTS.name = 'Parts';
  await figma.setCurrentPageAsync(PAGE);
  for (const k of Object.keys(BTN_STYLE)) makeBtn(k);
  await makeOpt('radio'); await makeOpt('check');
  const starts = [['Start here', startPage()]];
  for (const pid of PIDS) { starts.push([`${PEOPLE[pid].who} · iPhone`, tabRoot(pid, 'cal', 'phone')]); starts.push([`${PEOPLE[pid].who} · Website`, tabRoot(pid, 'cal', 'web')]); }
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
  PAGE.flowStartingPoints = starts.map(([name, id]) => ({ nodeId: REG.get(id).node.id, name }));
  figma.viewport.scrollAndZoomIntoView([REG.get('start').node]);
  figma.closePlugin(`Done: ${n} screens and pop-ups, ${LINKS.length} links. Press Present and pick a flow.`);
}

const TOUR = new Set([
  'start',
  'a:p:day:2026-11-30:all:', 'a:p:day:2026-11-30:all:venmo', 'a:p:week:0:all:', 'a:p:list:0:all:',
  'a:phone:item:jd@2026-12-01', 'a:phone:form:new', 'a:phone:tab:students', 'a:phone:tab:chat', 'a:phone:tab:find', 'a:phone:tab:me',
  'a:phone:plus', 'a:phone:movesh:jd@2026-12-01', 'a:phone:movepv:jd@2026-12-01', 'a:phone:cday:2026-12-01', 'a:phone:add:jd', 'a:phone:came:aces@2026-11-29',
  'd:p:list:0:all:', 'd:p:list:0:all:move', 'd:p:list:0:noah:', 'd:p:list:0:leo:', 'd:phone:item:jd@2026-12-01', 'd:phone:tab:me',
  'd:phone:cant:jd@2026-12-01', 'd:phone:pick:jd', 'd:phone:move:jd:0', 'd:phone:move:jd:1', 'd:phone:move:jd:2', 'd:phone:cancel:jd@2026-12-01',
  'm:p:list:0:all:', 'm:phone:item:pmaya@2026-11-30', 'm:phone:cant:pmaya@2026-11-30', 'm:phone:cancel:pmaya@2026-11-30',
  's:p:day:2026-11-30:all:',
  'nc:p:day:2026-11-30:all:',
  'a:w:week:0:all:',
]);
const SKIP = new Set();
const NOT_IN_TOUR = 'This short tour doesn’t include that screen.';
const HERE = 'You’re on this screen.';

function ref(id, build) {
  if (!id.startsWith('toast:') && !TOUR.has(id)) { SKIP.add(id); return id; }
  if (!REG.has(id)) { REG.set(id, { build, node: null }); QUEUE.push(id); }
  return id;
}

function startPage() {
  const id = 'start';
  return ref(id, () => {
    const f = B('v', { gap: 16, pad: [48, 64], fill: C.white, name: 'Start here · who sees which tabs' });
    fix(f, WW, WH);
    A(f, T('Step 2: tabs and calendar (short tour)', { size: 32, w: 'b' }), { fill: true });
    A(f, T('Today in the mock is Monday, Nov 30, 2026, 4:25 PM. Each line says exactly which tabs that person sees. Tap iPhone to open their calendar. The website is shown once, for Alex, because it only differs in layout.', { size: 16, color: C.sub, lh: 24 }), { fill: true });
    for (const pid of PIDS) {
      const r = A(f, B('h', { gap: 12, pad: [12, 16], stroke: C.line, r: 12, name: 'Person ' + pid }), { fill: true });
      A(r, T(TAB_LINE[pid], { size: 16, w: 'm', lh: 22 }), { fill: true });
      if (pid === 'np') { A(r, T('Same screens as Maya', { size: 13, color: C.sub })); continue; }
      mini(r, 'iPhone', tabRoot(pid, 'cal', 'phone'));
      if (pid === 'a') mini(r, 'Website', tabRoot(pid, 'cal', 'web'), true);
    }
    A(f, T('Kids have no login. Everything about a kid goes to the parent’s account.', { size: 15, color: C.ink, lh: 22 }), { fill: true });
    A(f, T('Not in this step: Students (step 3), Chat (step 4), Find (step 6) and Money (step 8) are placeholders. Taps that lead outside this tour show a short message.', { size: 15, color: C.sub, lh: 22 }), { fill: true });
    place(id, f, 'Start here', null);
    return f;
  });
}

function topOf(n) { let x = n; while (x.parent && x.parent.type !== 'PAGE') x = x.parent; return x; }

function resolveLink(node, to) {
  if (to === 'BACK' || to === 'CLOSE') return to;
  const key = typeof to === 'string' ? to : to.ov || to.swap;
  if (SKIP.has(key)) return to.swap ? swapToast(NOT_IN_TOUR) : toast(NOT_IN_TOUR);
  if (typeof to === 'string') { const r = REG.get(to); if (r && r.node && r.node === topOf(node)) return toast(HERE); }
  return to;
}

function ready(to) {
  if (to === 'BACK' || to === 'CLOSE') return true;
  const key = typeof to === 'string' ? to : to.ov || to.swap;
  const r = REG.get(key);
  return !!(r && r.node);
}

async function main() {
  const fails = [];
  await Promise.all(Object.values(F).map((f) => figma.loadFontAsync(f)));
  PAGE = figma.createPage(); PAGE.name = 'Step 2 · short tour';
  PARTS = figma.createPage(); PARTS.name = 'Parts';
  await figma.setCurrentPageAsync(PAGE);
  for (const k of Object.keys(BTN_STYLE)) makeBtn(k);
  await makeOpt('radio'); await makeOpt('check');
  toast(NOT_IN_TOUR); toast(HERE);
  const starts = [['Start here', startPage()], ['Coach Alex · iPhone', tabRoot('a', 'cal', 'phone')], ['Dave (parent) · iPhone', tabRoot('d', 'cal', 'phone')], ['Maya (player) · iPhone', tabRoot('m', 'cal', 'phone')], ['Sam (hitting partner) · iPhone', tabRoot('s', 'cal', 'phone')], ['New coach · iPhone', tabRoot('nc', 'cal', 'phone')], ['Coach Alex · Website', tabRoot('a', 'cal', 'web')]];
  let pending = [], built = 0, linked = 0;
  const connect = async () => {
    const keep = [];
    for (const [node, raw] of pending) {
      const to = resolveLink(node, raw);
      if (!ready(to)) { keep.push([node, raw]); continue; }
      try { await node.setReactionsAsync([reaction(to)]); linked++; } catch (e) { fails.push(`${node.name}: ${e && e.message ? e.message : e}`); }
    }
    pending = keep;
  };
  while (QUEUE.length) {
    const id = QUEUE.shift();
    const before = LINKS.length;
    try { REG.get(id).build(id); built++; } catch (e) { fails.push(`build ${id}: ${e && e.message ? e.message : e}`); continue; }
    pending = pending.concat(LINKS.slice(before));
    await connect();
    if (built % 5 === 0) { figma.notify(`Building… ${built} frames, ${linked} taps connected`, { timeout: 1200 }); await new Promise((r) => setTimeout(r, 0)); }
  }
  await connect();
  for (const [node] of pending) fails.push(`never connected: ${node.name}`);
  layout();
  PAGE.flowStartingPoints = starts.filter(([, id]) => REG.get(id) && REG.get(id).node).map(([name, id]) => ({ nodeId: REG.get(id).node.id, name }));
  figma.viewport.scrollAndZoomIntoView([REG.get('start').node]);
  const screens = PLACED.filter((p) => p.group !== 'Pop-up messages' && !/Pop-ups$/.test(p.group)).length;
  const pops = PLACED.length - screens;
  figma.closePlugin(fails.length ? `Done with ${fails.length} problem(s): ${screens} screens, ${pops} pop-ups and messages, ${linked} taps. First problem: ${fails[0]}` : `Done: ${screens} screens, ${pops} pop-ups and messages, ${linked} taps connected. Press Present.`);
}

main().catch((e) => { console.error(e); figma.closePlugin('Something went wrong: ' + (e && e.message ? e.message : String(e))); });
