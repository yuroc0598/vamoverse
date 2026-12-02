
TOUR_TITLE = 'Chat (Phase C)';
const NICK_ADJ = ['Sunny', 'Golden', 'Brave', 'Calm', 'Bright', 'Swift', 'Lucky', 'Merry', 'Steady', 'Clever', 'Gentle', 'Bold', 'Breezy', 'Cheerful', 'Kind', 'Nimble'];
const NICK_NOUN = [['Otter', '#b7791f', 50], ['Pine', '#2f855a', 0], ['Comet', '#5a67d8', 8], ['Falcon', '#975a16', 50], ['Harbor', '#2b6cb0', 0], ['Pebble', '#718096', 50], ['Meadow', '#68d391', 8], ['Lantern', '#dd6b20', 0], ['Heron', '#4a5568', 50], ['Acorn', '#9c4221', 8], ['Dolphin', '#3182ce', 50], ['Fern', '#38a169', 0], ['Puffin', '#2d3748', 8], ['Kite', '#e53e3e', 0], ['Compass', '#805ad5', 50], ['Glacier', '#63b3ed', 8], ['Sparrow', '#a0522d', 50], ['Tulip', '#d53f8c', 0], ['Cactus', '#276749', 8], ['Koala', '#a0aec0', 50]];
function seeded(str) { let h = 2166136261; for (const ch of str) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); } return () => { h ^= h << 13; h ^= h >>> 17; h ^= h << 5; return (h >>> 0) / 4294967296; }; }
const NICKS = {}, NICK_USED = new Set();
function nicksFor(g) {
  if (NICKS[g.id]) {
    const out = NICKS[g.id], usedN = new Set(Object.values(out).map((x) => x.name.split(' ')[1])), usedA = new Set(Object.values(out).map((x) => x.name.split(' ')[0]));
    grpMembers(g).forEach((m) => { if (out[m]) return; const n = NICK_NOUN.find((x) => !usedN.has(x[0])), a = NICK_ADJ.find((x) => !usedA.has(x) && !NICK_USED.has(`${x} ${n[0]}`)); const name = `${a} ${n[0]}`; NICK_USED.add(name); usedN.add(n[0]); usedA.add(a); out[m] = { name, color: n[1], radius: 50 }; });
    return out;
  }
  GRP.filter((x) => x !== g && !NICKS[x.id] && GRP.indexOf(x) < GRP.indexOf(g)).forEach(nicksFor);
  const rnd = seeded('grp:' + g.id), nouns = NICK_NOUN.slice(), out = {};
  for (let i = nouns.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [nouns[i], nouns[j]] = [nouns[j], nouns[i]]; }
  const adjs = NICK_ADJ.slice();
  for (let i = adjs.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [adjs[i], adjs[j]] = [adjs[j], adjs[i]]; }
  grpMembers(g).forEach((m, i) => { const n = nouns[i % nouns.length]; const usedA = new Set(Object.values(out).map((x) => x.name.split(' ')[0])); let name = null; for (let k = 0; k < adjs.length * 2 && !name; k++) { const a = adjs[(i + k) % adjs.length], cand = `${a} ${n[0]}`; if (!NICK_USED.has(cand) && (k >= adjs.length || !usedA.has(a))) name = cand; } NICK_USED.add(name); out[m] = { name, color: n[1], radius: 50 }; });
  return (NICKS[g.id] = out);
}
const nickAv = (nk) => `<div class="av" style="background:${nk.color};color:transparent">·</div>`;
S.showIn = {};
const ROSTER_NAME = (r) => STU[r].parent || STU[r].name;
const uniq = (a) => [...new Set(a)];
const GRP = [
  { id: 'jd', title: 'Junior Development (10–14)', series: 'jd', ann: true, msgs: [['coach', 'Tuesday moves to 4:30 this week only. The court is booked at 4.', 'Sat 10:12 AM']] },
  { id: 'aces', title: 'Little Aces (6–9)', series: 'aces', ann: true, msgs: [['coach', 'Please bring a water bottle with your kid’s name on it.', 'Fri 5:40 PM']] },
  { id: 'camp', title: 'Winter Junior Camp', series: 'camp', ann: true, msgs: [['coach', 'Camp is Dec 21–23, 9 to 3. Bring water and a snack.', 'Nov 20']] },
  { id: 'clinic', title: '3.5 Doubles Clinic', series: 'clinic', ann: false, unread: 3, msgs: [['Tina Ruiz', 'Anyone need a ride Wednesday?', '11:40 AM'], ['Omar Haddad', 'Me please!', '11:52 AM'], ['Grace Ho', 'I can take one more from Mission.', '12:05 PM']] },
  { id: 'semi', title: 'Semi-private · Thursdays', series: 'semi', ann: false, msgs: [['Grace Ho', 'Want to work on poaching this week?', 'Wed 7:15 PM'], ['coach', 'Yes, poaching and serve return. See you both Thursday.', 'Wed 8:02 PM']] },
  { id: 'adv', title: 'Adult Advanced Group (UTR 6–8)', series: 'adv', ann: false, msgs: [['Raj Mehta', 'Anyone free to sub Monday?', 'Sun 6:30 PM']] },
  { id: 'match', title: 'Saturday Match Play', series: 'match', ann: false, msgs: [['coach', 'Courts 3 and 4 this Saturday.', 'Thu 8:05 PM']] },
  { id: 'cardio', title: 'Cardio Tennis', series: 'cardio', ann: false, msgs: [['coach', 'Music theme this Friday: 80s.', 'Wed 7:15 PM']] },
  { id: 'drill', title: 'Saturday drill crew', made: ['jon', 'ana', 'raj', 'kate'], ann: false, msgs: [['coach', 'Drill crew: Saturday 8 AM, court 3.', 'Thu 8:05 PM']] },
  { id: 'open', title: 'Holiday Junior Open', made: ['noah', 'ethan', 'lily', 'zoe', 'ryan'], fact: 'Sat Dec 12 · tournament', ann: true, msgs: [['coach', 'Draws go out Thursday night. Check-in is 8:30 AM.', 'Wed 7:15 PM']] },
  { id: 'summer', title: 'Summer Camp 2026', made: SUMMER, past: 'Ended Aug 14', ann: true, msgs: [['coach', 'Thanks for a great week, everyone!', 'Aug 14']] },
];
// Semi-private: a group chat from the first booking, even with one family; booking it creates no 1:1 (owner, Dec 1).
SERKEY.kimsemi.group = true;
STU.priya = { name: 'Priya Shah', pay: 'card' };
const SEMI2 = { key: 'semi2', coach: 'alex', what: 'Semi-private lesson', short: 'Semi-private', where: FTC, days: [5], start: H_(17), end: H_(18), cap: 2, price: 55, group: true, kind: 'semi', roster: ['tina'] };
SER.push(SEMI2); SERKEY.semi2 = SEMI2;
SESS.push({ key: 'semi2', pro: 'alex', title: 'Semi-private lesson', when: 'Fridays 5–6 PM', level: 'NTRP 3.0–4.0', kind: 'Semi-private', adults: true, left: '1 spot left', price: 55, day: 'Fri', time: 'Evening' });
const _addItemC = addItem;
addItem = function (pid, it) {
  if (PEOPLE[pid].empty) PEOPLE[pid].empty = false;
  if (pid === 'np' && it.s && it.s.key === 'semi2' && !SEMI2.roster.includes('priya')) {
    SEMI2.roster.push('priya'); if (!MY_COACHES.np.includes('alex')) MY_COACHES.np.push('alex');
    // Her questions to Alex become her normal chat with him, with one grey line for the booking.
    const a = (ASK.np || []).find((x) => x.coach === 'alex');
    // Booking connects her with Alex (connect flow): the one 1:1 with one first line; a pending request to Alex is closed.
    if (typeof REQ !== 'undefined' && REQ.a) REQ.a = REQ.a.filter((r) => r.from !== 'Priya Shah');
    if (!a && !(DM.np || []).some((t) => t.coach === 'alex')) (DM.np = DM.np || []).push({ id: 'dm:alex', title: 'Alex Rivera', coach: 'alex', msgs: [['sys', `You booked a semi-private lesson with Alex · ${dShort(it.date)}, ${tm(it.start)}`, 'Now']] });
    if (a) { ASK.np.splice(ASK.np.indexOf(a), 1); const ex = (S.chats.np || {})[a.id] || []; a.msgs = a.msgs.concat(ex, [['sys', `You booked a semi-private lesson with Alex · ${dShort(it.date)}, ${tm(it.start)}`, 'Now']]); if (S.chats.np) S.chats.np[a.id] = []; (DM.np = DM.np || []).push(a); }
  }
  return _addItemC(pid, it);
};
GRP.splice(GRP.findIndex((g) => g.id === 'semi') + 1, 0,
  { id: 'kimsemi', title: 'Semi-private · Saturdays', series: 'kimsemi', ann: false, msgs: [['coach', 'Saturday we start with serves. Bring water.', 'Thu 6:10 PM']] },
  { id: 'semi2', title: 'Semi-private · Fridays', series: 'semi2', ann: false, msgs: [['coach', 'Friday is doubles positioning.', 'Mon 9:30 AM']] });
const grpRoster = (g) => g.series ? SERKEY[g.series].roster : g.made;
const grpMembers = (g) => uniq(grpRoster(g).map(ROSTER_NAME));
function grpFact(g) {
  const ros = grpRoster(g), kids = ros.some((r) => STU[r].parent), n = kids ? plural(ros.length, 'kid', 'kids') : plural(ros.length, 'player', 'players');
  if (g.past) return `${g.past} · ${n}`;
  if (g.fact) return `${g.fact} · ${n}`;
  if (!g.series) return n;
  const s = SERKEY[g.series];
  if (s.dates) return `${s.dates.length > 1 ? `${MO[mon(s.dates[0])]} ${dd(s.dates[0])}–${dd(s.dates[s.dates.length - 1])}` : dShort(s.dates[0])} · ${n}`;
  return `${s.days.map((d) => WD[d]).join('/')} ${tm(s.start)} · ${n}`;
}
const iCoach = () => S.pid === 'a';
const visibleGroups = () => GRP.filter((g) => iCoach() || grpMembers(g).includes(P().name));

const DM = {
  a: [
    { id: 'dave', title: 'Dave Kim', sub: 'Noah 13 · Leo 9', who: ['noah', 'leo'], msgs: [['Dave Kim', 'Does 4:30 on Tuesday work for the whole group?', 'Sat 10:12 AM'], ['me', 'Yes, this week only.', 'Sat 10:12 AM']] },
    { id: 'maya', title: 'Maya Chen', who: ['maya'], unread: 1, msgs: [['sys', 'Maya booked a private lesson with Alex · Mon, Oct 5, 5 PM', 'Oct 5'], ['Maya Chen', 'Hi Alex! Could we add a lesson this week?', 'Sun 6:30 PM'], ['me', 'Sure, Thursday 7 PM works. Sending it now.', 'Sun 6:30 PM'], ['Maya Chen', 'Thanks! Will check tonight.', '9:02 AM']] },
    { id: 'ken', title: 'Ken Ito', who: ['ken'], unread: 1, msgs: [['Ken Ito', 'Could I get a private lesson Thursday evening, around 7?', '10:02 AM']] },
    { id: 'sarah', title: 'Sarah Patel', sub: 'Ava 11', who: ['sarah', 'ava'], unread: 1, msgs: [['Sarah Patel', 'Sent the $35 by Venmo for Tuesday!', '11:15 AM']] },
    { id: 'sam', title: 'Sam Okafor', who: ['sam'], msgs: [['sys', 'Sam booked a private lesson with Alex · Fri, Sep 10, 7 AM', 'Sep 10'], ['Sam Okafor', 'Friday 7 AM as usual?', 'Thu 8:05 PM'], ['me', 'Yes, see you then.', 'Thu 8:05 PM']] },
    { id: 'olivia', title: 'Olivia Grant', who: ['olivia'], msgs: [['sys', 'Olivia joined through your link · Nov 28', 'Nov 28']] },
  ],
  d: [
    { id: 'alex', title: 'Alex Rivera', sub: 'Coach · Noah and Leo', coach: 'alex', unread: 1, msgs: [['me', 'Does 4:30 on Tuesday work for the whole group?', 'Sat 10:12 AM'], ['Alex Rivera', 'Yes, this week only.', 'Sat 10:12 AM']] },
    { id: 'maria', title: 'Maria Lopez', sub: 'Coach · Leo', coach: 'maria', msgs: [['sys', 'Leo booked a private lesson with Maria · Thu, Dec 3, 4:30 PM', 'Nov 25'], ['Maria Lopez', 'See Leo Thursday at 4:30!', 'Fri 5:40 PM']] },
  ],
  m: [
    { id: 'alex', title: 'Alex Rivera', coach: 'alex', unread: 1, msgs: [['sys', 'You booked a private lesson with Alex · Mon, Oct 5, 5 PM', 'Oct 5'], ['me', 'Hi Alex! Could we add a lesson this week?', 'Sun 6:30 PM'], ['Alex Rivera', 'Sure, Thursday 7 PM works. Sending it now.', 'Sun 6:30 PM']] },
    { id: 'sam', title: 'Sam Okafor', coach: 'sam', msgs: [['sys', 'You booked paid hitting with Sam · Sat, Oct 12, 9 AM', 'Oct 12'], ['Sam Okafor', 'Same time Saturday?', 'Fri 5:40 PM'], ['me', 'Yes, see you at 9!', 'Fri 5:40 PM']] },
  ],
  s: [
    { id: 'ken', title: 'Ken Ito', who: ['kenh'], unread: 1, msgs: [['sys', 'Ken booked paid hitting with you · Tue, Oct 20, 7 PM', 'Oct 20'], ['Ken Ito', 'Sent $60 on Venmo for Tuesday.', '8:30 AM']] },
    { id: 'maya', title: 'Maya Chen', who: ['mayah'], msgs: [['sys', 'Maya booked paid hitting with you · Sat, Oct 12, 9 AM', 'Oct 12'], ['me', 'Same time Saturday?', 'Fri 5:40 PM'], ['Maya Chen', 'Yes, see you at 9!', 'Fri 5:40 PM']] },
    { id: 'alex', title: 'Alex Rivera', coach: 'alex', msgs: [['sys', 'You booked a private lesson with Alex · Fri, Sep 10, 7 AM', 'Sep 10'], ['Alex Rivera', 'Friday 7 AM as usual?', 'Thu 8:05 PM']] },
  ],
  np: [], nc: [],
};
const QS = { a: [{ id: 'jordan', title: 'Jordan Park', msgs: [['Jordan Park', 'Hi, do you have adult groups on Saturdays?', '10:15 AM'], ['Jordan Park', 'I’m about 3.5.', '10:16 AM']] }], m: [{ id: 'lena', title: 'Lena Fischer', msgs: [['Lena Fischer', 'Hi Maya! Found you in Find. Want to hit Saturday morning at Central Park?', '11:30 AM']] }], s: [{ id: 'lee', title: 'Lee Park', unread: 1, msgs: [['Lee Park', 'Are you free to hit Sunday morning?', '7:55 AM']] }] };
const ASK = {};

// newest first, from the last message's time ("Now", "9:02 AM" today, "Sat 10:12 AM", "Nov 20")
function recency(t) {
  const m = allMsgs(t), w = (m[m.length - 1] || [])[2] || '';
  const mins = (s) => { const r = /(\d{1,2}):(\d\d) (AM|PM)/.exec(s); return r ? (Number(r[1]) % 12 + (r[3] === 'PM' ? 12 : 0)) * 60 + Number(r[2]) : 0; };
  if (/^now$/i.test(w)) return 1e9;
  if (/^\d/.test(w)) return 9e8 + mins(w);
  const wd = ['Mon', 'Sun', 'Sat', 'Fri', 'Thu', 'Wed', 'Tue'].indexOf(w.slice(0, 3));
  if (wd >= 0) return 9e8 - (wd || 7) * 1e6 + mins(w);
  const mo = MO.indexOf(w.slice(0, 3));
  if (mo < 0) return 0;
  const d = `2026-${pad2(mo + 1)}-${pad2(parseInt(w.slice(4), 10) || 1)}`, ago = Math.round((s2d(TODAY) - s2d(d)) / 864e5);
  return 9e8 - ago * 1e6;
}
function threadList(all) {
  const dms = (DM[S.pid] || []).filter((t) => all || (t.lazy ? allMsgs(t).some((m) => m[0] !== 'sys') : allMsgs(t).length)).map((t) => Object.assign(t, { kind: 'dm' }));
  const gs = visibleGroups().map((g) => Object.assign(g, { kind: 'group' }));
  const qs = (QS[S.pid] || []).filter((q) => !isDone('blocked:' + q.id)).map((q) => Object.assign(q, { kind: 'question' }));
  const asks = (ASK[S.pid] || []).map((t) => Object.assign(t, { kind: 'ask' }));
  return dms.concat(asks, gs, qs).sort((x, y) => recency(y) - recency(x));
}
const allMsgs = (t) => t.msgs.concat(extraMsgs(t.id));
const unreadOf2 = (t) => (S.mu || {})[S.pid + ':' + t.id] ? Math.max(1, t.unread || 0) : isDone('read:' + t.id) ? 0 : (t.unread || 0);
chatUnread = function () { return threadList().filter((t) => !t.past).reduce((n, t) => n + unreadOf2(t), 0); };
function openT(t) { markDone('read:' + t.id); S.ov = null; S.toast = null; if (curScr().tab === 'chat') S.stack = [rootOf('chat'), { s: 'thread2', id: t.id, tab: 'chat' }]; else push({ s: 'thread2', id: t.id }); }
const findT = (id) => threadList(true).find((t) => t.id === id);

openChatWith = function (key) {
  const dms = DM[S.pid] || [];
  const fam = STU[key] && STU[key].parent ? Object.keys(STU).filter((k) => STU[k].parent === STU[key].parent) : [key];
  let t = dms.find((x) => x.coach === key || (x.who || []).some((w) => fam.includes(w) || (key === 'maya' && w === 'mayah') || (key === 'ken' && w === 'kenh')));
  if (t) return openT(t);
  const pro = PROS.find((p) => p.key === key);
  if (pro && !(MY_COACHES[S.pid] || []).includes(key)) {
    ASK[S.pid] = ASK[S.pid] || [];
    t = ASK[S.pid].find((x) => x.id === 'ask:' + key) || (ASK[S.pid].push({ id: 'ask:' + key, title: pro.name, coach: key, msgs: [] }), ASK[S.pid][ASK[S.pid].length - 1]);
    return openT(Object.assign(t, { kind: 'ask' }));
  }
  const title = pro ? pro.name : STU[key] ? ROSTER_NAME(key) : key;
  const firstB = pro && ITEMS[S.pid].find((x) => x.s.coach === key && !x.cancelled);
  t = { id: 'dm:' + key, title, who: fam, coach: pro ? key : undefined, lazy: true, msgs: firstB && ['private', 'hitting'].includes(firstB.s.kind) ? [['sys', `You booked ${firstB.s.what.toLowerCase()} with ${pro.name.split(' ')[0]} · ${dShort(firstB.date)}, ${tm(firstB.start)}`, 'Now']] : [] };
  dms.push(t); DM[S.pid] = dms;
  openT(t);
};
// One-family semi-private: the group IS you and the coach, so no separate Message button.
const _entryC = SCR.entry;
SCR.entry = (c) => { const sp = _entryC(c), it = findItem(S.pid, c.id); if (it.side !== 'teach' && it.s.kind === 'semi' && it.s.group && new Set(it.s.roster.map((r) => STU[r].parent || r)).size === 1) sp.body = sp.body.replace(/<button class="btn s" [^>]*>Message [^<]*<\/button>/, ''); return sp; };
// Invite to: untick anyone, and only offer what fits everyone picked (kids by age, adults to adult groups).
const INV_FIT = { camp: [8, 14], aces: [6, 9], jd: [10, 14], match: 'adult', clinic: 'adult', cardio: 'adult', adv: 'adult' };
CAMPS.push(['3.5 Doubles Clinic', 'Wednesdays 6 PM · NTRP 3.5', 'clinic'], ['Cardio Tennis', 'Fridays 6 PM', 'cardio'], ['Adult Advanced Group', 'Mondays 7 PM · UTR 6–8', 'adv']);
inviteToSheet = function (ks, from) {
  if (S.form.invKey !== ks.join()) { S.form.invKey = ks.join(); S.form.inv = Object.fromEntries(ks.map((k) => [k, true])); }
  sheet(() => {
    const sel = ks.filter((k) => S.form.inv[k]);
    const fits = (key) => sel.length && sel.every((k) => { const f = INV_FIT[key], kid = !!STU[k].parent; return f === 'adult' ? !kid : kid && AGE[k] >= f[0] && AGE[k] <= f[1]; });
    const why = (key) => { if (!sel.length) return 'Pick someone'; if (sel.every((k) => SERKEY[key].roster.includes(k))) return 'Already in'; if (!fits(key)) { const f = INV_FIT[key]; return f === 'adult' ? 'Adults' : `Ages ${f[0]}–${f[1]}`; } return null; };
    return `<h3>Invite to</h3>${sec('To')}${CAMPS.map(([n, s, key]) => { const no = why(key); return no ? `<div class="row" style="opacity:.45"><div class="m"><b>${esc(n)}</b><small>${esc(no)}</small></div></div>` : row(n, s, () => invitePreview(sel, n, key)); }).join('')}${ks.length > 1 ? sec(`People (${sel.length})`) + ks.map((k) => opt(STU[k].name + (AGE[k] ? ` · ${AGE[k]}` : ''), S.form.inv[k], () => { S.form.inv[k] = !S.form.inv[k]; }, true)).join('') : ''}`;
  });
};
// Me → Blocked, to undo a block.
const _meC = SCR.me;
SCR.me = () => { const sp = _meC(), bl = (QS[S.pid] || []).filter((x) => isDone('blocked:' + x.id)); if (bl.length) sp.body = sp.body.replace('<div class="sec">Settings</div><div class="list">', `<div class="sec">Settings</div><div class="list">${row('Blocked', plural(bl.length, 'person', 'people'), () => sheet(() => `<h3>Blocked</h3>${bl.map((x) => `<div class="row"><div class="m"><b>${esc(x.title)}</b></div>${mini('Unblock', () => { S.done[S.pid].delete('blocked:' + x.id); toast(`${x.title} is unblocked.`); }, 's')}</div>`).join('')}`))}`); return sp; };
openGroupChat = function (series) { const g = visibleGroups().find((x) => x.series === series); if (g) openT(g); else toast('Opens the group chat.'); };
