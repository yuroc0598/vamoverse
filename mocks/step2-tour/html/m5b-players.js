// ---- Find: Sessions | Players. Players = coaches, paid hitting partners and other adult players (parents too, for coaches). Kids never. ----
const FIND_OFF = { 'Kevin Tran': true }; // people who turned "Show me in Find" off (only their coaches and people they already chat with find them)
const CITY_SET = {}; // persona name -> city typed in Me (optional)
const lvlNum = (r) => { if (!r) return null; const m = r.match(/(NTRP|UTR)\s*([\d.]+)/); if (!m) return null; const v = Number(m[2]); return m[1] === 'NTRP' ? v : v >= 7 ? 4.5 : v >= 5 ? 3.5 : 3.0; };
function playerPool() {
  const me = P().name, coach = P().plus === 'coach';
  const pros = PROS.map((p) => ({ n: p.name, c: p.area, r: p.rating, role: /hitting/i.test(p.role) ? 'Paid hitting' : 'Coach', key: p.key }));
  const adults = (typeof DIR !== 'undefined' ? DIR : []).map((d) => ({ n: d.n, c: d.c, r: d.r, role: 'Player', parent: typeof kidsOf === 'function' && kidsOf(d.n).length }));
  const myPeople = new Set(coach && typeof MY_FOR !== 'undefined' ? MY_FOR[S.pid] || [] : []);
  return pros.concat(adults.filter((d) => coach || (d.r && !d.parent)))
    .filter((d) => d.n !== me)
    .filter((d) => !(FIND_OFF[d.n] || (S.findOff || {})[d.n]) || myPeople.has(d.n))
    .map((d) => Object.assign(d, { c: CITY_SET[d.n] !== undefined ? CITY_SET[d.n] : d.c }));
}
const playerSub = (d) => [d.c, d.parent ? `Parent of ${andList(kidsOf(d.n).map(firstName))}` : d.r, d.role].filter(Boolean).join(' · ');
function messageStranger(name) {
  if (typeof ASK === 'undefined') return toast(`Opens a first message to ${firstName(name)}: up to 3 messages until they reply.`);
  ASK[S.pid] = ASK[S.pid] || [];
  const id = 'ask:p:' + name;
  let t = ASK[S.pid].find((x) => x.id === id);
  if (!t) { t = { id, title: name, msgs: [] }; ASK[S.pid].push(t); }
  openT(Object.assign(t, { kind: 'ask' }));
}
SCR.player = (c) => {
  const d = playerPool().find((x) => x.n === c.n) || { n: c.n, role: 'Player' }, coach = P().plus === 'coach';
  let b = `<div style="display:flex;gap:14px;align-items:center">${av(d.n, true)}<div><b style="font-size:18px">${esc(d.n)}</b><div class="p">${esc(playerSub(d))}</div></div></div>`;
  b += btn('Add', () => { S.ov = null; toast(`Request sent. You’re connected when ${firstName(d.n)} accepts.`); }, 's');
  return { title: '', body: b, note: 'A player’s page from Find → Players. Add sends a request with an optional note; once they accept, you’re connected and your chat opens.' };
};
const _findS = SCR.find;
SCR.find = () => {
  const side = S.findSide || 'sessions';
  const seg = segRow([['Sessions', () => { S.findSide = 'sessions'; }, side === 'sessions'], ['Players', () => { S.findSide = 'players'; }, side === 'players']]);
  if (side === 'sessions') { const sp = _findS(); sp.body = seg + sp.body; return sp; }
  const F_ = S.playerF = S.playerF || {}, q = (S.search || '').toLowerCase();
  let b = seg + `<div class="fld"><input type="search" placeholder="Name" value="${esc(S.search)}" oninput="S.search=this.value;rerenderSoon()"></div>`;
  const frow = (label, chips) => `<div style="display:flex;align-items:center;gap:10px"><div style="width:44px;flex:none;font-size:13px;font-weight:600;color:#6b7280">${label}</div><div style="flex:1;min-width:0">${chipRow(chips)}</div></div>`;
  let filt = `<div style="display:flex;flex-direction:column;gap:8px">`;
  filt += frow('Role', [['All', null], ['Coach', 'Coach'], ['Paid hitting', 'Paid hitting'], ['Player', 'Player']].map(([l, v]) => [l, () => { F_.role = v; }, (F_.role || null) === v]));
  filt += frow('Level', [['Any', null], ['Up to 3.5', 'low'], ['4.0+', 'high']].map(([l, v]) => [l, () => { F_.lvl = v; }, (F_.lvl || null) === v]));
  filt += frow('Area', [['Any', null], ['Fremont', 'Fremont'], ['San Jose', 'San Jose'], ['Oakland', 'Oakland']].map(([l, v]) => [l, () => { F_.area = v; }, (F_.area || null) === v]));
  filt += `</div>`;
  const xs = playerPool().filter((d) => (!q || d.n.toLowerCase().includes(q)) && (!F_.role || d.role === F_.role) && (!F_.area || d.c === F_.area)
    && (!F_.lvl || (lvlNum(d.r) !== null && (F_.lvl === 'low' ? lvlNum(d.r) <= 3.5 : lvlNum(d.r) >= 4))));
  const list = xs.length ? listOf(xs.map((d) => row(d.n, playerSub(d), () => d.key ? push({ s: 'pro', key: d.key }) : push({ s: 'player', n: d.n }), { avatar: d.n }))) : para('No one found.');
  b += q ? list + filt : filt + list;
  return { title: 'Find', big: true, body: b, note: 'Find → Players: coaches, paid hitting partners and other adult players, each with photo, city (if they added one), rating and role. Kids never show. People who turned off “Show me in Find” only show to their own coaches and people they already chat with.' };
};
// ---- Me: optional City on your profile; "Show me in Find" in Settings ----
const _meF = SCR.me;
SCR.me = () => {
  const sp = _meF(), p = P();
  sp.body = sp.body.replace(/<button class="p" style="display:block"[^>]*>/, (m) => m.replace(/ on[a-z]+="[^"]*"|onclick="[^"]*"/, '') .replace('<button class="p"', `<button class="p" ${on(() => profileSheet())}`));
  const dd0 = (typeof DIR !== 'undefined' ? DIR : []).find((x) => x.n === p.name) || {}, city = CITY_SET[p.name] !== undefined ? CITY_SET[p.name] : dd0.c;
  if (city) sp.body = sp.body.replace(/ ›<\/button><\/div><\/div>/, ` · ${esc(city)} ›</button></div></div>`);
  const off = !!(S.findOff || {})[p.name];
  sp.body = sp.body.replace('<div class="sec">Settings</div><div class="list">', `<div class="sec">Settings</div><div class="list">${sw('Show me in Find', !off, () => { S.findOff = S.findOff || {}; S.findOff[p.name] = !off; toast(off ? 'Anyone on Vamo can find you in Find.' : 'Only your coaches and people you chat with can find you now.'); })}`);
  return sp;
};
function profileSheet() {
  const p = P(), d = (typeof DIR !== 'undefined' ? DIR : []).find((x) => x.n === p.name) || {};
  const cur = CITY_SET[p.name] !== undefined ? CITY_SET[p.name] : (d.c || '');
  sheet(() => `<h3>Profile</h3><div style="display:flex;justify-content:center;padding:4px 0 8px">${photoBtn(p.name, true)}</div>${fld('Rating', p.rating || '', 'UTR, NTRP or WTN', 'prRating')}<div class="fld"><label>City</label><input placeholder="Optional" value="${esc(S.form.prCity !== undefined ? S.form.prCity : cur)}" oninput="S.form.prCity=this.value"></div>${btn('Save', () => { if (S.form.prCity !== undefined) CITY_SET[p.name] = S.form.prCity.trim(); S.form.prCity = undefined; S.ov = null; toast('Saved.'); })}`);
}
