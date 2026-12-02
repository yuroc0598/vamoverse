const W = 390, H = 844, WW = 1280, WH = 800, TODAY = '2026-11-30', D0 = '2026-11-29', D1 = '2026-12-12', NOWMIN = 985;
const HOL0 = '2026-12-24', HOL1 = '2027-01-01';
const WINTER = ['2026-12-21', '2026-12-22', '2026-12-23'];
const MONTHS = ['2026-09', '2026-10', '2026-11', '2026-12', '2027-01', '2027-02', '2027-03', '2027-04', '2027-05'];
const C = {
  ink: '#1f2328', sub: '#6b7280', faint: '#9ca3af', line: '#e5e7eb', soft: '#f3f4f6', white: '#ffffff', dark: '#111827',
  acc: '#c2410c', accSoft: '#fff1e8', red: '#b91c1c', green: '#15803d',
  teach: '#dcefe3', teachInk: '#14532d', mine: '#dbe8fb', mineInk: '#1e3a8a', kid: '#efe1fb', kidInk: '#581c87', leo: '#fdecc8', leoInk: '#7c2d12',
};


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
