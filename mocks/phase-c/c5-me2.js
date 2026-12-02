// ---- Owner review (Dec 1): @usernames, Me → Lessons / Students (Paid hitting / Players for a hitter), Public page → Edit, Find → Players near you, remove a kid ----

// @username: every adult has one, unique. Kids never. Phone-only invites have none until they join.
const UNAME = {};
const unameTaken = (h) => Object.values(UNAME).includes(h);
function unameBase(n) { return n.toLowerCase().replace(/[^a-z0-9]/g, '') || 'player'; }
function unameMake(key, n) { let h = unameBase(n), i = 2; while (unameTaken(h)) h = unameBase(n) + (i++); UNAME[key] = h; return h; }
function handleOf(n, c) {
  if (!n || /^\(/.test(n) || kidParentOf(n)) return null;
  return UNAME[n + '|' + c] || UNAME[n] || unameMake(n, n);
}
const atOf = (n, c) => { const h = handleOf(n, c); return h ? '@' + h : null; };
(function seedNames() {
  Object.values(PEOPLE).forEach((p) => handleOf(p.name));
  PROS.forEach((p) => handleOf(p.name));
  const seen = {};
  DIR.forEach((d) => { if (seen[d.n]) unameMake(d.n + '|' + d.c, d.n); else { seen[d.n] = true; handleOf(d.n); UNAME[d.n + '|' + d.c] = UNAME[d.n]; } });
  Object.values(STU).forEach((s) => { if (!s.parent) handleOf(s.name); else handleOf(s.parent); });
  UNAME['Alex Rivera'] = 'alexrivera.tennis';
})();
const matchQ = (q, ...xs) => { const s = q.replace(/^@/, ''); return xs.filter(Boolean).some((x) => x.toLowerCase().includes(s)); };
const handleLine = (n) => { const a = atOf(n); return a ? `<div class="p" style="color:#6b7280;font-size:14px">${esc(a)}</div>` : ''; };
const withHandle = (body, n) => body.replace(`<b style="font-size:18px">${esc(n)}</b>`, (m) => m + handleLine(n));

// person pages and chat headers show the @username
['player', 'req'].forEach((s) => { const f = SCR[s]; SCR[s] = (c) => { const sp = f(c), n = c.n || ((REQ[S.pid] || []).find((x) => x.id === c.id) || {}).from; if (n) sp.body = withHandle(sp.body, n); return sp; }; });
const _proU = SCR.pro;
SCR.pro = (c) => { const sp = _proU(c), p = PROS.find((x) => x.key === c.key); sp.body = withHandle(sp.body, p.name); return sp; };
const _stuU = SCR.student;
SCR.student = (c) => { const sp = _stuU(c), st = STU[c.k]; if (st && !st.parent) sp.body = withHandle(sp.body, st.name); return sp; };
const _thrU = SCR.thread2;
SCR.thread2 = (c) => { const sp = _thrU(c), t = findT(c.id); if (t && t.kind === 'dm' && !sp.sub) sp.sub = atOf(t.title) || ''; return sp; };

// ---- Find → Players: people near you first, closest first; search and filters cover everyone ----
const GEO = { Fremont: [37.548, -121.988], 'Mission Hills': [37.531, -121.935], 'Central Park': [37.549, -121.965], Newark: [37.530, -122.040], 'Union City': [37.596, -122.082], Milpitas: [37.432, -121.899], Hayward: [37.669, -122.081], 'San Jose': [37.338, -121.886], 'Palo Alto': [37.442, -122.143], Oakland: [37.804, -122.271] };
function myCity() { const p = P(), d = DIR.find((x) => x.n === p.name) || {}, pro = PROS.find((x) => x.name === p.name); return CITY_SET[p.name] !== undefined && CITY_SET[p.name] ? CITY_SET[p.name] : d.c || (pro && pro.area) || 'Fremont'; }
function milesBetween(a, b) {
  const A = GEO[a], B = GEO[b]; if (!A || !B) return null;
  const k = Math.PI / 180, dLat = (B[0] - A[0]) * k, dLon = (B[1] - A[1]) * k;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(A[0] * k) * Math.cos(B[0] * k) * Math.sin(dLon / 2) ** 2;
  return 3959 * 2 * Math.asin(Math.sqrt(h));
}
const NEAR_MI = 20;
(function () { const st = document.createElement('style'); st.textContent = '.plist .row .m{min-width:0}.plist .row .m small{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}'; document.head.appendChild(st); })();
const _findU = SCR.find;
SCR.find = () => {
  const side = S.findSide || 'sessions';
  if (side === 'sessions') return _findU();
  const F_ = S.playerF = S.playerF || {}, q = (S.search || '').trim().toLowerCase(), city = myCity();
  const seg = segRow([['Sessions', () => { S.findSide = 'sessions'; }, false], ['Players', () => { S.findSide = 'players'; }, true]]);
  let b = seg + `<div class="fld"><input type="search" placeholder="Name or @username" value="${esc(S.search)}" oninput="S.search=this.value;rerenderSoon()"></div>`;
  const frow = (label, chips) => `<div style="display:flex;align-items:center;gap:10px"><div style="width:44px;flex:none;font-size:13px;font-weight:600;color:#6b7280">${label}</div><div style="flex:1;min-width:0">${chipRow(chips)}</div></div>`;
  let filt = `<div style="display:flex;flex-direction:column;gap:8px">`;
  filt += frow('Role', [['All', null], ['Coach', 'Coach'], ['Paid hitting', 'Paid hitting'], ['Player', 'Player']].map(([l, v]) => [l, () => { F_.role = v; }, (F_.role || null) === v]));
  filt += frow('Level', [['Any', null], ['Up to 3.5', 'low'], ['4.0+', 'high']].map(([l, v]) => [l, () => { F_.lvl = v; }, (F_.lvl || null) === v]));
  filt += frow('Area', [['Any', null], ['Fremont', 'Fremont'], ['San Jose', 'San Jose'], ['Oakland', 'Oakland']].map(([l, v]) => [l, () => { F_.area = v; }, (F_.area || null) === v]));
  filt += `</div>`;
  const filtering = !!(q || F_.role || F_.lvl || F_.area);
  const dist = (d) => { const m = milesBetween(city, d.c); return m === null ? 9999 : m; };
  let xs = playerPool().filter((d) => (!q || matchQ(q, d.n, handleOf(d.n, d.c))) && (!F_.role || d.role === F_.role) && (!F_.area || d.c === F_.area)
    && (!F_.lvl || (lvlNum(d.r) !== null && (F_.lvl === 'low' ? lvlNum(d.r) <= 3.5 : lvlNum(d.r) >= 4))));
  if (!filtering) xs = xs.filter((d) => dist(d) <= NEAR_MI);
  xs.sort((a, z) => dist(a) - dist(z));
  const rowP = (d) => row(d.n, [d.role, d.parent ? `Parent of ${andList(kidsOf(d.n).map(firstName))}` : d.r, d.c, atOf(d.n, d.c)].filter(Boolean).join(' · '), () => d.key ? push({ s: 'pro', key: d.key }) : push({ s: 'player', n: d.n }), { avatar: d.n });
  const list = xs.length ? listOf(xs.map(rowP)).replace('<div class="list">', '<div class="list plist">') : para('No one found.');
  b += q ? list + filt : filt + (filtering ? '' : sec(`Near ${city}`)) + list;
  return { title: 'Find', big: true, body: b, note: `Find → Players starts with people near you (your city in Me), closest first. Searching a name or @username, or picking a filter, covers everyone. Kids never show.` };
};

// ---- Me: tap your name to edit name and @username ----
S.myName = S.myName || {};
function nameSheet() {
  const p = P(), cur = handleOf(p.name);
  if (S.form.nmFor !== S.pid) { S.form.nmFor = S.pid; S.form.nm = S.myName[S.pid] || p.name; S.form.un = cur; }
  sheet(() => `<h3>Edit</h3><div class="fld"><label>Name</label><input value="${esc(S.form.nm)}" oninput="S.form.nm=this.value"></div><div class="fld"><label>Username</label><div style="display:flex;align-items:center;gap:6px"><span style="color:#6b7280;font-size:17px">@</span><input style="flex:1" autocapitalize="none" autocorrect="off" spellcheck="false" placeholder="${esc(unameBase(S.form.nm || p.name))}" value="${esc(S.form.un)}" oninput="S.form.un=this.value"></div></div>${btn('Save', () => {
    const nm = (S.form.nm || '').trim(), un = (S.form.un || '').trim().replace(/^@/, '').toLowerCase();
    if (!nm) return toast('Type your name.');
    if (!/^[a-z0-9._]{3,20}$/.test(un)) return toast('Use 3 to 20 letters, numbers, dots or underscores.');
    if (un !== cur && unameTaken(un)) return toast(`@${un} is taken. Try another.`);
    S.myName[S.pid] = nm; UNAME[p.name] = un; S.form.nmFor = null; S.ov = null; toast('Saved.');
  })}`);
}

// ---- Public page: your page as others see it, with Edit for bio, where you teach, certifications ----
SCR.public = () => {
  const p = PROS.find((x) => x.name === P().name), hit = P().plus === 'hitter';
  if (!p) return { title: '', body: para('Your page shows here once you set up coaching.') };
  const sp = _proU({ key: p.key });
  sp.body = withHandle(sp.body, p.name).replace(/<button class="btn s"[^>]*>(Message [^<]*|Add|Requested)<\/button>/, '');
  return { title: '', body: sp.body, right: [['Edit', () => publicEdit()]], note: 'Your public page, as people see it from your link or Find. Edit holds your bio, where you teach and certifications.' };
};
function publicEdit() {
  const p = PROS.find((x) => x.name === P().name), hit = P().plus === 'hitter';
  if (S.form.pubFor !== S.pid) { S.form.pubFor = S.pid; S.form.pBio = p.bio; S.form.pWhere = p.where; S.form.pCerts = p.certs || ''; }
  sheet(() => `<h3>Edit page</h3><div class="fld"><label>Bio</label><textarea rows="4" oninput="S.form.pBio=this.value">${esc(S.form.pBio)}</textarea></div>${fld(hit ? 'Courts' : 'Where you teach', S.form.pWhere, 'Courts or parks', 'pWhere')}${hit ? '' : fld('Certifications', S.form.pCerts, 'Optional', 'pCerts')}${btn('Save', () => { p.bio = S.form.pBio; p.where = S.form.pWhere; if (!hit) p.certs = S.form.pCerts; S.form.pubFor = null; S.ov = null; toast('Saved. Your page is updated.'); })}`);
}

// ---- Lessons (coach) / Paid hitting (hitter): everything people can book, with price and cancel rule ----
const CANCEL = 'Free to cancel until 24 hours before';
const PAST_OFFERS = { alex: [['Summer Camp 2026', 'Jun 15–Aug 14 · 9 AM–3 PM · $85 a day'], ['Fall Junior Clinic', 'Sep 8–Oct 27 · Tue 4 PM · $30']], sam: [] };
function whenOf(s) { return s.days ? s.days.map((d) => WD[d]).join('/') + ' ' + tmr(s.start, s.end) : (s.dates.length > 2 ? `${MO[mon(s.dates[0])]} ${dd(s.dates[0])}–${dd(s.dates[s.dates.length - 1])}` : s.dates.map((d) => `${MO[mon(d)]} ${dd(d)}`).join(', ')) + ' · ' + tmr(s.start, s.end); }
function offerSheet(title, price, len) {
  S.form.ofPrice = price.replace('$', ''); S.form.ofCancel = '24 hours before';
  sheet(() => `<h3>${esc(title)}</h3>${fld('Price', S.form.ofPrice, '$', 'ofPrice', 'num')}${len ? fld('Length', len, '', null) : ''}${fld('Free to cancel until', S.form.ofCancel, '24 hours before', 'ofCancel')}${btn('Save', () => { S.ov = null; toast('Saved. New bookings use this.'); })}`);
}
SCR.lessons = () => {
  const hit = P().plus === 'hitter', ck = S.pid === 's' ? 'sam' : S.pid === 'a' ? 'alex' : 'none', pro = PROS.find((x) => x.key === ck);
  const cur = [];
  if (pro) pro.prices.forEach(([k, v]) => { const m = k.match(/^(.*?)\s*(\d+ min)$/); cur.push(row(m ? m[1] : k, [m ? `${m[2]} · ${v}` : v, CANCEL], () => offerSheet(m ? m[1] : k, v.replace(/ each/, ''), m && m[2]))); });
  SER.filter((s) => s.coach === ck && (s.kind === 'group' || s.kind === 'camp') && datesOf(s).some((d) => d >= TODAY)).forEach((s) => {
    cur.push(row(s.what, [`${whenOf(s)} · ${money(s.price)}${s.kind === 'camp' ? ' a day' : ''}`, s.kind === 'camp' ? 'Free to cancel until Dec 14' : CANCEL], () => push({ s: 'form', key: s.key })));
  });
  let b = sec('Current') + (cur.length ? listOf(cur) : para('Nothing yet.'));
  const past = PAST_OFFERS[ck] || [];
  if (past.length) b += sec('Past') + listOf(past.map(([t, sub]) => row(t, sub, () => toast(`Ended. Copy it to run ${t.replace(/ \d{4}$/, '')} again.`))));
  b += btn(hit ? 'Add paid hitting' : 'Add a lesson', () => { S.form = {}; push({ s: 'form' }); }, 's');
  return { title: hit ? 'Paid hitting' : 'Lessons', body: b, note: hit ? 'Everything people can book with you, with price and cancel rule.' : 'Everything people can book: private and semi-private, groups and camps, each with price and cancel rule. Past ones stay here to copy.' };
};
SCR.coaching = SCR.lessons;

// ---- Students (coach) / Players (hitter): everyone who has booked, current and past ----
function myPeople() {
  if (S.pid === 'a') return ALEX_STU.filter((k) => STU[k] && !/^\(/.test(STU[k].name));
  if (S.pid === 's') return [...new Set(SER.filter((s) => s.coach === 'sam').flatMap((s) => s.roster))];
  return [];
}
function isCurrent(k) {
  const ck = S.pid === 's' ? 'sam' : 'alex';
  return !NOT_BACK[k] && (ITEMS[S.pid].some((x) => x.side === 'teach' && !x.ended && !x.cancelled && x.state !== 'invite' && x.s.roster.includes(k)) || SER.some((s) => s.coach === ck && s.roster.includes(k) && datesOf(s).some((d) => d >= TODAY)));
}
SCR.people = () => {
  const hit = S.pid === 's', ks = myPeople(), q = (S.search || '').trim().toLowerCase();
  const hits = ks.filter((k) => !q || matchQ(q, STU[k].name, STU[k].parent, handleOf(STU[k].name), STU[k].parent && handleOf(STU[k].parent)));
  const sub = (k) => STU[k].parent ? `${AGE[k] || ''} · ${RATING[k] || ''} · parent ${STU[k].parent}`.replace(/^ · /, '') : [atOf(STU[k].name), RATING[k]].filter(Boolean).join(' · ');
  const open = (k) => hit ? push({ s: 'player', n: STU[k].name }) : push({ s: 'student', k });
  const rowS = (k) => row(STU[k].name, sub(k), () => open(k), { avatar: STU[k].name });
  const cur = hits.filter(isCurrent), past = hits.filter((k) => !isCurrent(k));
  let b = `<div class="fld"><input type="search" placeholder="Name or @username" value="${esc(S.search)}" oninput="S.search=this.value;rerenderSoon()"></div>`;
  if (!hits.length) b += para('No one by that name.');
  if (cur.length) b += sec('Current') + listOf(cur.map(rowS));
  if (past.length) b += sec('Past') + listOf(past.map(rowS));
  return { title: hit ? 'Players' : 'Students', body: b, note: hit ? 'Everyone who has booked paid hitting with you.' : 'Everyone who has booked with you: current (booked or in a group now) and past. Search by name, parent or @username. Tap someone for their page.' };
};

// ---- Me: name tap, @username, Lessons + Students rows; Public page opens your page ----
const _meU = SCR.me;
SCR.me = () => {
  const sp = _meU(), p = P(), shown = S.myName[S.pid] || p.name, at = atOf(p.name);
  sp.body = sp.body.replace(`<b style="font-size:18px">${esc(p.name)}</b>`, `<button style="display:block;border:0;background:none;padding:0;font:inherit;color:inherit;text-align:left" aria-label="Edit name and username" ${on(() => nameSheet())}><b style="font-size:18px">${esc(shown)}</b>${at ? `<small style="display:block;color:#6b7280;font-size:14px">${esc(at)}</small>` : ''}</button>`);
  sp.body = sp.body.replace(/<button class="btn s"[^>]*>Public page<\/button>/, btn('Public page', () => push({ s: 'public' }), 's'));
  const n = myPeople().length, hit = p.plus === 'hitter';
  const rows = p.plus ? listOf([row(hit ? 'Paid hitting' : 'Lessons', null, () => push({ s: 'lessons' })), row(`${hit ? 'Players' : 'Students'} · ${n}`, null, () => { S.search = ''; push({ s: 'people' }); })]) : listOf([row('Start coaching', null, () => toast('Starts a short setup.'))]);
  const before = sp.body; sp.body = sp.body.replace(/<div class="list"><button class="row"[^>]*><div class="m"><b[^>]*>(Coaching|Start coaching)<\/b><\/div><span class="arr">›<\/span><\/button><\/div>/, rows); if (before === sp.body) console.error('Me: Coaching row not found');
  sp.note = (sp.note || '') + ' Tap your name to change it or your @username.';
  return sp;
};

// ---- Family → kid page: Remove, blocked while the kid has bookings coming up ----
function kidUpcoming(k) { return ITEMS.d.filter((x) => !x.ended && !x.cancelled && x.date >= TODAY && x.side === 'kid' && (x.f === k || x.f === 'both')).length; }
function kidRemove(k) {
  const first = firstName(STU[k].name), n = kidUpcoming(k);
  if (n) return dialog(() => `<h3>Can’t remove ${esc(first)} yet</h3>${para(`${first} has ${plural(n, 'booking', 'bookings')} coming up. Cancel them first.`, true)}${btn('OK', () => { S.ov = null; })}`);
  dialog(() => `<h3>Remove ${esc(first)}?</h3>${para(`Past lessons stay with ${first}’s coaches.`, true)}${btn('Remove', () => { PEOPLE.d.kids = PEOPLE.d.kids.filter(([nm]) => nm !== STU[k].name); S.ov = null; back(); toast(`${first} removed.`); }, 'd')}${btn('Back', () => { S.ov = null; }, 's')}`);
}
const _kidU = SCR.kid;
SCR.kid = (c) => { const sp = _kidU(c); sp.body += btn('Remove', () => kidRemove(c.k), 'd'); return sp; };

// ---- Who can find me: Everyone · Connections · No one (replaces "Show me in Find") ----
// Owner, Dec 1: every adult defaults to Everyone; only their own setting limits them. Kids never show at any level.
const FIND_LVL = { 'Kevin Tran': 'none' };
const LVL_LABEL = { everyone: 'Everyone', connections: 'Connections', none: 'No one' };
function findLvl(n) { return FIND_LVL[n] || 'everyone'; }
playerPool = function () {
  const me = P().name, coach = P().plus === 'coach';
  const pros = PROS.map((p) => ({ n: p.name, c: p.area, r: p.rating, role: /hitting/i.test(p.role) ? 'Paid hitting' : 'Coach', key: p.key }));
  const adults = DIR.map((d) => ({ n: d.n, c: d.c, r: d.r, role: 'Player', parent: kidsOf(d.n).length }));
  const seen = (d) => { const l = findLvl(d.n); return l === 'everyone' || (l === 'connections' && isConn(d.n)); };
  return pros.concat(adults.filter((d) => coach || (d.r && !d.parent)))
    .filter((d) => d.n !== me && seen(d))
    .map((d) => Object.assign(d, { c: CITY_SET[d.n] !== undefined ? CITY_SET[d.n] : d.c }));
};
function findLvlSheet() {
  const n = P().name;
  sheet(() => `<h3>Who can find me</h3>${['everyone', 'connections', 'none'].map((l) => opt(LVL_LABEL[l], findLvl(n) === l, () => { FIND_LVL[n] = l; S.ov = null; toast({ everyone: 'Anyone on Vamo can find you.', connections: 'Only people you’re connected with can find you.', none: 'No one can find you. Your chats and bookings keep working.' }[l]); })).join('')}`);
}
const _meL = SCR.me;
SCR.me = () => {
  const sp = _meL(), before = sp.body;
  sp.body = sp.body.replace(/<button class="row"[^>]*><div class="m"><b>Show me in Find<\/b><\/div>[\s\S]*?<\/span><\/span><\/button>/, row('Who can find me', LVL_LABEL[findLvl(P().name)], () => findLvlSheet()));
  if (before === sp.body) console.error('Me: Show me in Find not found');
  return sp;
};
