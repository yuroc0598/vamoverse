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
