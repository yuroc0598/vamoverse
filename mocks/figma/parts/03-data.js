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
