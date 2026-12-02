const COACH_TABS = ['cal', 'chat', 'find', 'me'], PLAYER_TABS = ['cal', 'chat', 'find', 'me'];
const PEOPLE = {
  a: { name: 'Alex Rivera', who: 'Coach Alex', role: 'Coach', tabs: COACH_TABS, def: 'day', webDef: 'week', plus: 'coach', chips: [['all', 'All'], ['teach', 'I teach'], ['play', 'I play']], rating: 'UTR 11.2' },
  d: { name: 'Dave Kim', who: 'Dave (parent)', role: 'Parent', tabs: PLAYER_TABS, def: 'list', webDef: 'list', chips: [['all', 'All'], ['noah', 'Noah'], ['leo', 'Leo']], kids: [['Noah Kim', '13 · UTR 4.5'], ['Leo Kim', '9 · Beginner']] },
  m: { name: 'Maya Chen', who: 'Maya (player)', role: 'Player', tabs: PLAYER_TABS, def: 'list', webDef: 'list', rating: 'NTRP 3.5' },
  s: { name: 'Sam Okafor', who: 'Sam (hitting partner)', role: 'Paid hitting partner', tabs: PLAYER_TABS, def: 'day', webDef: 'week', plus: 'hitter', chips: [['all', 'All'], ['teach', 'Paid hitting'], ['play', 'I play']], rating: 'UTR 10.5' },
  np: { name: 'Priya Shah', who: 'New player', role: 'New player', tabs: PLAYER_TABS, def: 'list', webDef: 'list', empty: true, rating: 'NTRP 3.0' },
  nc: { name: 'Ben Torres', who: 'New coach', role: 'New coach', tabs: COACH_TABS, def: 'day', webDef: 'week', plus: 'coach', empty: true, rating: 'UTR 9.0' },
};
const PIDS = Object.keys(PEOPLE);
const TAB_LINE = {
  a: 'Coach (Alex Rivera): Calendar · Chat · Find · Me',
  d: 'Parent (Dave Kim; Noah 13 and Leo 9 have no login): Calendar · Chat · Find · Me',
  m: 'Player (Maya Chen): Calendar · Chat · Find · Me',
  s: 'Paid hitting partner who doesn’t coach (Sam Okafor): Calendar · Chat · Find · Me',
  np: 'New player, nothing booked yet (Priya Shah): Calendar · Chat · Find · Me',
  nc: 'New coach, nothing set up yet (Ben Torres): Calendar · Chat · Find · Me',
};

const STU = {
  noah: { name: 'Noah Kim', parent: 'Dave Kim', pay: 'card' }, ava: { name: 'Ava Patel', parent: 'Sarah Patel', pay: 'venmo', unpaid: true }, ethan: { name: 'Ethan Ito', parent: 'Ken Ito', pay: 'card' },
  lily: { name: 'Lily Shah', parent: 'Nina Shah', pay: 'card' }, ryan: { name: 'Ryan Cole', parent: 'Dana Cole', pay: 'venmo' }, zoe: { name: 'Zoe Park', parent: 'Jin Park', pay: 'card' },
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
  { key: 'semi', coach: 'alex', what: 'Semi-private lesson', short: 'Semi-private', where: FTC, days: [4], start: H_(18), end: H_(19), cap: 2, price: 55, group: true, kind: 'semi', roster: ['maya', 'grace'] },
  { key: 'kimsemi', coach: 'alex', what: 'Semi-private lesson', short: 'Semi-private', where: FTC, days: [6], start: H_(14), end: H_(15), cap: 2, price: 55, kind: 'semi', roster: ['noah', 'leo'] },
  { key: 'pmaya', coach: 'alex', what: 'Private lesson', short: 'Maya · private', where: FTC, days: [1], start: H_(17), end: H_(18), cap: 1, price: 90, kind: 'private', roster: ['maya'] },
  { key: 'psam', coach: 'alex', what: 'Private lesson', short: 'Sam · private', where: FTC, days: [5], start: H_(7), end: H_(8), cap: 1, price: 90, kind: 'private', roster: ['sam'] },
  { key: 'inv', coach: 'alex', what: 'Private lesson', short: 'Maya · invite', where: FTC, dates: ['2026-12-03'], start: H_(19), end: H_(20), cap: 1, price: 90, kind: 'private', roster: ['maya'], state: 'invite' },
  { key: 'jms', coach: 'alex', what: 'Junior Match Play (10–14)', short: 'Junior Match', where: FTC, dates: ['2026-12-05', '2026-12-12'], start: H_(9), end: H_(10, 30), cap: 8, price: 35, group: true, kind: 'group', roster: ['ava', 'ethan', 'zoe', 'lily', 'ryan'] },
  { key: 'camp', coach: 'alex', what: 'Winter Junior Camp', short: 'Winter Camp', where: FTC, dates: ['2026-12-21', '2026-12-22', '2026-12-23'], start: H_(9), end: H_(15), cap: 20, price: 85, group: true, kind: 'camp', roster: ['noah', 'leo', 'ava', 'ethan', 'lily', 'ryan', 'zoe', 'mia', 'ben', 'chloe', 'max'] },
  { key: 'malex', coach: 'maria', what: 'Private lesson', short: 'My lesson', where: MHP, days: [6], start: H_(13), end: H_(14), cap: 1, price: 100, kind: 'private', roster: ['alexp'] },
  { key: 'mleo', coach: 'maria', what: 'Private lesson', short: 'Leo · private', where: MHP, dates: ['2026-12-03'], start: H_(16, 30), end: H_(17, 30), cap: 1, price: 70, kind: 'private', roster: ['leo'], payAtCourt: true },
  { key: 'sken', coach: 'sam', what: 'Paid hitting', short: 'Ken · paid hitting', where: FTC, days: [2], start: H_(19), end: H_(20, 30), cap: 1, price: 60, kind: 'hitting', roster: ['kenh'] },
  { key: 'smaya', coach: 'sam', what: 'Paid hitting', short: 'Maya · paid hitting', where: FTC, days: [6], start: H_(9), end: H_(10, 30), cap: 1, price: 60, kind: 'hitting', roster: ['mayah'] },
];
const SERKEY = Object.fromEntries(SER.map((s) => [s.key, s]));
const MOVED = { 'jd@2026-12-01': { start: H_(16, 30), end: H_(18), was: '4 PM' } };
const HELD = { 'cardio@2026-12-04': 'maya' };
const HOLD_LINE = 'Finish paying to confirm · Your spot is held until 4:35 PM';
const firstName = (n) => /^\(/.test(n) ? n : n.split(' ')[0]; // a phone invite keeps the whole number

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
  if (it.side === 'kid' && o.side === 'kid' && it.kid !== o.kid) return `${o.kid} is at ${o.s.where} at the same time (${tmr(o.start, o.end)}).`;
  const whose = o.side === 'kid' ? `${o.kid}’s ${o.s.kind === 'private' ? 'lesson' : 'group'}` : o.side === 'teach' ? `your ${o.s.what}` : `your ${o.s.what.toLowerCase()}`;
  return `Clashes with ${whose}, ${tmr(o.start, o.end)}`;
}
