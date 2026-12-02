
COACHES.lee = { call: 'Lee', full: 'Lee Park (hitting partner)', first: 'Lee' };
const coachFirst = (it) => COACHES[it.s.coach].first;
const coachName = (it) => COACHES[it.s.coach].full.replace(/^Coach /, '').replace(/ \(.*/, '');
const minsUntil = (it) => (s2d(it.date) - s2d(TODAY)) / 60000 + it.start - NOWMIN;
const isLate = (it) => minsUntil(it) < 24 * 60;
const deadline = (it) => `${addD(it.date, -1) === TODAY ? 'today' : WD[dow(addD(it.date, -1))]} ${tm(it.start)}`;
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const andList = (a) => a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1];
const priceOf = (it) => it.s.price * (it.kid === 'Noah and Leo' ? 2 : 1);
function ruleLine(it) {
  if (it.moved && it.side !== 'teach') return `${coachFirst(it)} moved this, so cancelling is free until it starts.`;
  return isLate(it) ? `It’s less than 24 hours away. ${coachFirst(it)} charges ${money(it.s.price)} to cancel now.` : `Free to cancel until ${deadline(it)}.`;
}
function refundLine(it) {
  const tag = payTag(S.pid, it), free = !isLate(it) || it.moved;
  if (!free) return tag === 'Paid' ? `You don’t get the ${money(it.s.price)} back.` : `You’ll be charged ${money(it.s.price)}.`;
  if (tag === 'Paid') return `You get ${money(priceOf(it))} back on your card.`;
  if (tag === 'Pay at court') return 'Nothing to pay.';
  return 'You haven’t paid, so there’s nothing to refund.';
}
function notifyChat(it, text) {
  return;
  const t = (THREADS[S.pid] || []).find((x) => (it.s.group && x.series === it.s.key) || (!it.s.group && it.s.roster[0] && x.with === it.s.roster[0]));
  if (!t) return;
  ((S.chats[S.pid] = S.chats[S.pid] || {})[t.id] = extraMsgs(t.id)).push(['me', text, 'now']);
  t.bump = Date.now();
}
function addItem(pid, it) { ITEMS[pid].push(it); ITEMS[pid].sort((x, y) => x.date < y.date ? -1 : x.date > y.date ? 1 : x.start - y.start); return it; }
function showOnCalendar(pid, it, msg) { S.ov = null; S.stack = [rootOf('cal'), { s: 'entry', id: it.id, tab: 'cal' }]; toast(msg); }

SCR.entry = (c) => {
  const it = findItem(S.pid, c.id), teach = it.side === 'teach';
  const body = it.cancelled ? ban(it.cancelled === 'moved' ? 'You moved to another time.' : `Cancelled. Everyone involved was told.${it.cancelNote ? ' ' + it.cancelNote : ''}`) + row(it.s.where, null, () => toast('Opens Maps with directions.')) : teach ? teachBody(it) : playBody(it);
  return { title: entryTitle(it), sub: `${dShort(it.date)} · ${tmr(it.start, it.end)}`, body, note: teach ? 'Coach side of a lesson: who’s booked and paid, then one-tap actions. Move and Cancel show who’s affected before you confirm.' : 'Player and parent side: when, where, coach, price and pay, then actions. Reschedule shows only before the free-cancel time ends; after that, Cancel shows the fee first.' };
};

function playBody(it) {
  const first = coachFirst(it), tag = payTag(S.pid, it), cl = clashOf(S.pid, it), invDone = it.state === 'invite' && isDone('inv');
  let b = '';
  if (it.state === 'held') b += ban(HOLD_LINE) + btn(`Pay ${money(it.s.price)}`, () => toast('Opens payment. Once paid, the spot is yours.'));
  if (it.state === 'invite' && !invDone) b += ban(`${first} invited ${it.side === 'kid' && it.kid ? it.kid : 'you'} to this private lesson · ${money(it.s.price)}. Pay any time before ${deadline(it)}, when free cancelling ends.`) + btns(btn('Accept', () => { markDone('inv'); toast(`Accepted. ${first} is told.`); }), btn('Decline', () => toast(`${first} is told you said no thanks.`), 's'));
  if (it.state === 'wait') b += ban(`You’re #${it.pos} on the waitlist. If a spot opens, you get a text.`);
  if (it.state === 'moved' && !isDone('move')) b += ban(`${first} moved this to ${tmr(it.start, it.end)} (it was ${it.moved.was}). OK?`) + btns(btn('OK', () => { markDone('move'); toast(`Thanks. ${first} is told 4:30 works for ${it.kid}.`); }), btn('Can’t go', () => cancelDlg(it), 's'));
  if (it.rescheduled) b += ban(`Moved here from ${it.rescheduled}. ${first} was told.`, true);
  if (it.booked) b += ban(`You’re booked. ${first} was told.${it.s.group ? ' You’re in its group chat.' : ''}`, true);
  if (cl) b += `<div class="clash" style="font-size:14px">${esc(cl)}</div>`;
  const tagColor = tag === 'Not paid' ? '#b91c1c' : tag === 'Paid' ? '#15803d' : '#1f2328';
  b += `<div class="card">${it.kid ? kv('For', it.kid) : ''}${kv(it.s.kind === 'hitting' ? 'With' : 'Coach', coachName(it))}${kv('Price', it.s.kind === 'camp' ? '$85 a day, or $225 for all 3' : money(it.s.price) + (it.kid === 'Noah and Leo' ? ' each' : ''))}${tag ? `<div class="kv"><span>Pay</span><b style="color:${tagColor};font-weight:600">${esc(tag)}</b></div>` : it.payWay === 'Card' ? kv('Pay', `Card, charged ${deadline(it)}`) : ''}</div>`;
  b += row(it.s.where, null, () => toast('Opens Maps with directions.'));
  if (tag === 'Not paid') b += btn(`Pay ${money(it.s.kind === 'camp' ? 450 : it.s.price)}`, () => toast('Opens payment.'));
  b += btns(it.ended ? '' : btn('Add to calendar', () => toast('Added to your phone’s calendar.'), 's'), btn(`Message ${first}`, () => openChatWith(it.s.coach, it.side === 'kid' ? it.f : null), 's'));
  if (it.s.group) b += btn('Group chat', () => openGroupChat(it.s.key), 's');
  if (it.state === 'wait') b += btn('Leave waitlist', () => { it.cancelled = true; showOnCalendar(S.pid, it, 'You left the waitlist.'); }, 'd');
  else if (it.ended) b += para('This one is over.');
  else if (!it.state || it.state === 'moved' || invDone) {
    b += sec('Can’t make it?') + para(ruleLine(it), true);
    b += btns((!isLate(it) || it.moved) && it.s.kind !== 'camp' && !it.ended ? btn('Reschedule', () => rescheduleSheet(it), 's') : '', btn('Cancel', () => cancelDlg(it), 'd'));
  }
  return b;
}

const isKidSer = (s) => s.roster.some((r) => STU[r] && STU[r].parent);
function rescheduleOpts(it) {
  const mine = new Set(ITEMS[S.pid].filter((x) => !x.cancelled).map((x) => x.date + '|' + x.s.key));
  if (it.s.cap === 1) return [['2026-12-01', H_(18)], ['2026-12-03', H_(17)], ['2026-12-05', H_(15)]].filter(([d]) => d !== it.date).map(([d, st]) => ({ d, st, en: st + it.end - it.start, s: it.s }));
  const LVL = { clinic: 'mid', adv: 'high', match: 'high', cardio: 'any', jd: 'jr', jms: 'jr', aces: 'tot' };
  const same = SER.filter((s) => s.coach === it.s.coach && s.kind === 'group' && s.key !== it.s.key && isKidSer(s) === isKidSer(it.s) && s.roster.length < s.cap && (LVL[s.key] === 'any' || LVL[s.key] === LVL[it.s.key]));
  const out = [];
  for (const s of [it.s].concat(same)) for (const d of datesOf(s)) if (d > TODAY && !mine.has(d + '|' + s.key) && out.length < 3) out.push({ d, st: s.start, en: s.end, s });
  return out;
}
function rescheduleSheet(it) {
  const first = coachFirst(it), opts = rescheduleOpts(it);
  sheet(() => `<h3>Reschedule</h3>${para(opts.length ? `${first}’s open times ${it.kid && it.kid !== 'Noah and Leo' ? it.kid + ' isn’t' : 'you’re not'} already in.` : `${first} has no other open times for this. Message ${first} to find one.`)}${opts.map((o) => row(`${dShort(o.d)} · ${tmr(o.st, o.en)}`, it.s.cap === 1 ? null : `${o.s.what} · ${o.s.cap - o.s.roster.length} spots left`, () => dialog(() => `<h3>Move to ${esc(dShort(o.d))}, ${esc(tmr(o.st, o.en))}?</h3>${para(`Your ${dShort(it.date)} spot opens up for others.${payTag(S.pid, it) === 'Paid' ? ' What you paid moves over.' : ''} ${first} is told.`, true)}${btn('Move', () => { const n = addItem(S.pid, Object.assign({}, it, { id: `${o.s.key}@${o.d}r`, s: o.s, date: o.d, start: o.st, end: o.en, moved: null, state: null, ended: false, cancelled: false, rescheduled: dShort(it.date) })); it.cancelled = 'moved'; showOnCalendar(S.pid, n, `Moved to ${dShort(o.d)}. ${first} is told.`); })}${btn('Back', () => { S.ov = null; }, 's')}`))).join('')}${opts.length ? '' : btn(`Message ${first}`, () => openChatWith(it.s.coach, it.side === 'kid' ? it.f : null))}`);
}

function cancelDlg(it) {
  const first = coachFirst(it), what = it.s.kind === 'camp' ? 'camp day' : it.s.kind === 'hitting' ? 'paid hitting session' : 'lesson';
  dialog(() => `<h3>Cancel this ${what}?</h3>${para(ruleLine(it) + ' ' + refundLine(it), true)}${btn(`Cancel ${it.s.kind === 'camp' ? 'day' : it.s.kind === 'hitting' ? 'session' : 'lesson'}`, () => { it.cancelNote = refundLine(it); it.cancelled = true; markDone('move'); showOnCalendar(S.pid, it, `Cancelled. ${first} is told.`); }, 'd')}${btn('Back', () => { S.ov = null; }, 's')}`);
}

function teachBody(it) {
  const s = it.s, solo = s.cap === 1, r0 = s.roster[0], who = r0 ? firstName(studentName(r0)) : null, hit = s.kind === 'hitting';
  const sameDay = ITEMS[S.pid].filter((x) => x.date === it.date && x.side === 'teach' && !x.cancelled && x.state !== 'invite').length;
  let b = '';
  if (it.state === 'invite') b += ban(/^\(/.test(who) ? `Invite texted to ${who}. Waiting for them to join.` : `Invite sent to ${STU[r0] && STU[r0].parent ? `${firstName(STU[r0].parent)} for ${who}` : who}. Waiting for an answer.`);
  if (it.booked) b += ban('New booking. You were told.', true);
  if (it.moved) b += ban(it.moved.was && /,/.test(it.moved.was) ? `Moved from ${it.moved.was}. Everyone was told; silence counts as OK.` : `You moved this from ${it.moved.was} to ${tm(it.start)}. Everyone was told. Dave Kim hasn’t answered yet; he gets one reminder.`);
  if (it.added && !r0) b += ban('Saved. It’s on your page; anyone can book it.', true);
  b += row(s.where, null, () => toast('Opens Maps with directions.'));
  if (it.ended && r0) b += btn('Attendance', () => attendanceSheet(it), 's');
  b += sec(it.state === 'invite' ? 'Invited' : solo ? 'Booked' : `Booked (${s.roster.length} of ${s.cap})`);
  b += r0 ? `<div class="card" style="gap:10px">${s.roster.map((r) => { const st = STU[r], paid = !unpaidR(r); return `<div style="display:flex;gap:8px;align-items:center"><div style="flex:1"><button style="font-weight:500;padding:0" ${on(() => push({ s: 'student', k: r }))}><b style="font-weight:500">${esc(st.name)}</b> <span style="color:#9ca3af">›</span></button>${st.parent ? `<small style="display:block;color:#6b7280;font-size:12px">Parent ${esc(st.parent)}</small>` : ''}</div>${s.kind !== 'camp' && it.state !== 'invite' ? tagH(paid ? 'Paid' : 'Not paid') : ''}${paid || it.state === 'invite' ? '' : mini('Mark paid', () => { markDone('paid:' + r); toast(`${st.parent || st.name} sees it as paid.`); }, 's')}</div>`; }).join('')}</div>` : para('No one yet.');
  if (s.wait) b += sec('Waitlist') + para(s.wait.map((w, i) => `${i + 1}. ${studentName(w)}`).join('   '), true);
  if (r0 && !(solo && /^\(/.test(studentName(r0)))) b += btns(btn(solo ? `Message ${STU[r0] && STU[r0].parent ? firstName(STU[r0].parent) : who}` : 'Message group', () => solo ? openChatWith(r0) : openGroupChat(s.key), 's'), !solo && s.roster.length < s.cap ? btn(hit ? 'Add person' : 'Add student', () => addStudentSheet(it), 's') : '');
  b += btns(btn('Edit', () => push({ s: 'form', key: s.key }), 's'), it.ended ? '' : btn('Move', () => moveSheet(it), 's'));
  if (!it.ended) b += sameDay > 1 ? btns(btn('Cancel', () => cancelDayDlg(it.date, it), 'd'), btn('Cancel day', () => cancelDayDlg(it.date), 'd')) : btn('Cancel', () => cancelDayDlg(it.date, it), 'd');
  return b;
}

function attendanceSheet(it) {
  S.form.absent = S.form.absent || {};
  sheet(() => `<h3>Attendance · ${esc(it.s.short)}</h3>${para(dShort(it.date))}${btn('Everyone came', () => { markDone('came'); toast('Saved. Everyone came.'); })}${para('Or tap the ones who didn’t come:')}${it.s.roster.map((r) => opt(studentName(r), S.form.absent[r], () => { S.form.absent[r] = !S.form.absent[r]; }, true)).join('')}${btn('Save', () => { markDone('came'); toast('Saved.'); }, 's')}`);
}

function moveSheet(it) {
  const s = it.s, kids = s.roster.some((r) => STU[r].parent), names = s.roster.map((r) => STU[r].parent || STU[r].name);
  S.form.moveAll = S.form.moveAll || false;
  S.form.mvday = S.form.mvday || addD(it.date, 1);
  S.form.mvtime = S.form.mvtime || `${pad2(Math.floor(it.start / 60))}:${pad2(it.start % 60)}`;
  sheet(() => `<h3>Move</h3>${s.dates ? '' : segRow([[`Just ${MO[mon(it.date)]} ${dd(it.date)}`, () => { S.form.moveAll = false; }, !S.form.moveAll], ['All from then on', () => { S.form.moveAll = true; }, S.form.moveAll]])}${fld('New day', S.form.mvday, '', 'mvday', 'date')}${fld('New time', S.form.mvtime, '', 'mvtime', 'time')}${fld('Where', s.where, '', 'mvwhere')}${names.length ? `<div class="card soft"><b style="font-size:14px">${plural(names.length, kids ? 'family' : 'person', kids ? 'families' : 'people')} will be told</b><div class="p">${esc(names.join(', '))}</div><div class="p">Silence counts as OK; anyone who doesn’t answer gets one reminder. Anyone who can’t make it can cancel for free until it starts.</div></div>` : ''}${btn('Move', () => {
    const [hh, mm] = (S.form.mvtime || '').split(':').map(Number), st = isNaN(hh) ? it.start : hh * 60 + (mm || 0), len = it.end - it.start, nd = S.form.mvday || it.date, delta = Math.round((s2d(nd) - s2d(it.date)) / 86400000);
    const busy = ITEMS[S.pid].find((x) => x !== it && x.date === nd && !x.cancelled && x.start < st + len && st < x.end);
    if (busy && !S.form.mvOk) { S.form.mvOk = true; return dialog(() => `<h3>You’re busy then</h3>${para(`${entryTitle(busy)}, ${tmr(busy.start, busy.end)}, is at the same time.`, true)}${btn('Move anyway', () => { S.ov = null; moveSheet(it); })}${btn('Back', () => { S.form.mvOk = false; moveSheet(it); }, 's')}`); }
    S.form.mvOk = false;
    const targets = S.form.moveAll ? ITEMS[S.pid].filter((x) => x.s === s && x.date >= it.date && !x.cancelled) : [it];
    for (const x of targets) { x.moved = { was: `${dShort(x.date)}, ${tm(x.start)}` }; x.date = addD(x.date, delta); x.start = st; x.end = st + len; }
    ITEMS[S.pid].sort((x, y) => x.date < y.date ? -1 : x.date > y.date ? 1 : x.start - y.start);
    S.form.mvday = null; S.form.mvtime = null;
    notifyChat(it, `Heads up: ${it.s.what} on ${it.moved.was} moves to ${dShort(it.date)}, ${tm(it.start)}.`);
    showOnCalendar(S.pid, it, names.length ? `Moved. ${plural(names.length, kids ? 'family is' : 'person is', kids ? 'families are' : 'people are')} told.` : 'Moved.');
  })}`);
}

function cancelDayDlg(date, only) {
  const its = only ? [only] : ITEMS[S.pid].filter((x) => x.date === date && x.side === 'teach' && x.state !== 'invite' && !x.cancelled);
  const ppl = its.flatMap((x) => x.s.roster), card = ppl.filter((r) => STU[r].pay === 'card' && !unpaidR(r)).length, self = ppl.filter((r) => STU[r].pay !== 'card' && !unpaidR(r)).length, unpaid = ppl.filter(unpaidR);
  const kids = ppl.some((r) => STU[r].parent), what = its.map((x) => `${x.s.kind === 'camp' ? x.s.what + ' day ' + x.day : x.s.what} at ${tm(x.start)}`).join(' and ');
  if (only && only.state === 'invite') { const nm = firstName(studentName(only.s.roster[0])); return dialog(() => `<h3>Cancel the invite to ${esc(nm)}?</h3>${para(`${only.s.what}, ${dShort(date)} ${tm(only.start)}. ${nm} hasn’t accepted, so nothing was paid. ${nm} is told.`, true)}${btn('Cancel invite', () => { only.cancelled = true; S.ov = null; S.stack = [rootOf('cal')]; toast('Invite cancelled.'); }, 'd')}${btn('Back', () => { S.ov = null; }, 's')}`); }
  const names = andList(ppl.map((r) => firstName(STU[r].parent || STU[r].name)));
  const lines = [`${what}.`, ppl.length ? `${plural(ppl.length, kids ? 'family' : 'player', kids ? 'families' : 'players')} will be told${ppl.length <= 3 ? ': ' + names : ''}.` : 'No one is booked yet.'];
  if (card) lines.push(`${card} paid by card ${card === 1 ? 'gets' : 'get'} a full refund.`);
  if (self) lines.push(`${self} paid by Venmo or Zelle: you refund them yourself.`);
  if (unpaid.length) lines.push(`${andList(unpaid.map((r) => firstName(STU[r].name)))} hadn’t paid yet, so there’s nothing to refund.`);
  dialog(() => `<h3>${only ? `Cancel ${esc(only.s.what)} on ${dShort(date)}?` : `Cancel everything on ${dShort(date)}?`}</h3>${para(lines.join(' '), true)}${btn(only ? 'Cancel' : 'Cancel day', () => { its.forEach((x) => { x.cancelled = true; notifyChat(x, `Cancelled: ${x.s.what} on ${dShort(x.date)}, ${tm(x.start)}. Refunds go out as shown.`); }); S.ov = null; S.stack = [Object.assign(rootOf('cal'), { view: 'day', arg: date >= D0 && date <= DAYS_END ? date : TODAY })]; toast('Cancelled. Everyone is told.'); }, 'd')}${btn('Back', () => { S.ov = null; }, 's')}`);
}

function addStudentSheet(it) {
  const kids = isKidSer(it.s);
  const c = Object.keys(STU).filter((k) => !it.s.roster.includes(k) && !!STU[k].parent === kids && !['alexp', 'sam', 'kenh', 'mayah'].includes(k)).slice(0, 3);
  sheet(() => `<h3>${it.s.kind === 'hitting' ? 'Add person' : 'Add student'}</h3>${para('They get an invite to accept and pay.')}${c.map((k) => row(STU[k].name, STU[k].parent ? 'Parent ' + STU[k].parent : null, () => toast(`Invite sent to ${STU[k].parent || STU[k].name}.`), { avatar: STU[k].name })).join('')}`);
}

function plusSheet() {
  const hit = P().plus === 'hitter';
  sheet(() => `<h3>New</h3>${row(hit ? 'Paid hitting' : 'Lesson', null, () => { const cs = curScr(); S.form = {}; push(Object.assign({ s: 'form' }, cs && cs.s === 'cal' && cs.view === 'day' && cs.arg > TODAY ? { day: cs.arg } : {})); })}${hit ? '' : row('Camp', null, () => toast('The camp form comes with the camp step (step 5).'))}`);
}

const MY_STUDENTS = { a: ['Maya Chen', 'Ken Ito', 'Sarah Patel', 'Noah Kim (parent Dave)', 'Leo Kim (parent Dave)', 'Ava Patel (parent Sarah)'], s: ['Ken Ito', 'Maya Chen', 'Sarah Patel'], nc: [] };
const NAME2ID = { 'Maya Chen': 'maya', 'Ken Ito': 'ken', 'Sarah Patel': 'sarah', 'Noah Kim': 'noah', 'Leo Kim': 'leo', 'Ava Patel': 'ava' };
let addN = 0;
SCR.form = (c) => {
  const ctx = (c.key || '') + '|' + (c.forName || '');
  if (S.form._ctx !== ctx) S.form = { _ctx: ctx };
  const s = c.key ? SERKEY[c.key] : null, hit = P().plus === 'hitter', f = S.form;
  if (f._for === undefined) { f._for = c.forName || ''; f._type = s ? { private: 'Private', group: 'Group', hitting: 'Paid hitting', camp: 'Group' }[s.kind] : (hit ? 'Paid hitting' : 'Private'); f._repeat = s ? !s.dates : !c.forName; f._kids = s ? isKidSer(s) : false; f._len = s ? s.end - s.start : (hit ? 90 : 60); f.day = s ? (s.dates ? s.dates[0] : datesOf(s).find((d) => d > TODAY)) : (c.day || '2026-12-03'); f.time = s ? `${pad2(Math.floor(s.start / 60))}:${pad2(s.start % 60)}` : (c.time || '19:00'); f.price = s ? String(s.price) : (hit ? '60' : '90'); f.where = s ? s.where : FTC; }
  if (!s && !c.time && f._fresh === undefined) { f._fresh = true; const busy = (t) => { const [h, m] = t.split(':').map(Number), a = h * 60 + m; return ITEMS[S.pid].some((x) => x.date === f.day && !x.cancelled && x.start < a + f._len && a < x.end); }; f.time = ['17:00', '18:00', '19:00', '16:00', '20:00', '10:00', '09:00', '12:00'].find((t) => !busy(t)) || f.time; }
  const types = hit ? [] : ['Private', 'Semi-private', 'Group', 'Paid hitting'];
  let b = types.length ? sec('Type') + chipRow(types.map((t) => [t, () => { f._type = t; }, f._type === t])) : '';
  b += `<div class="fld"><label>For</label><div style="display:flex;gap:8px;align-items:center"><button class="fake" style="flex:1;text-align:left;color:${f._for ? '#1f2328' : '#9ca3af'}" ${on(() => forSheet())}>${esc(f._for || 'Search a player')}</button>${f._for && !c.forName ? mini('Clear', () => { f._for = ''; f._phone = null; f._repeat = true; }, 's') : ''}</div></div>`;
  b += fld('Day', f.day, '', 'day', 'date') + fld('Starts', f.time, '', 'time', 'time');
  b += sec('Length') + segRow([60, 90, 120].map((m) => [`${m} min`, () => { f._len = m; }, f._len === m]));
  b += opt('Repeat weekly', f._repeat, () => { f._repeat = !f._repeat; }, true);
  b += fld('Price', f.price, '', 'price', 'num');
  if (!f._for) {
    b += fld('Level', s ? (s.key === 'adv' ? 'UTR 6–8' : 'Any level') : '', 'Any level', 'level');
    b += sec('Ages') + segRow([['Adults', () => { f._kids = false; }, !f._kids], ['Kids only', () => { f._kids = true; }, f._kids]]);
    if (f._type === 'Group' || f._type === 'Semi-private') b += fld('Spots', s ? String(s.cap) : '', 'How many people', 'spots', 'num');
  }
  b += fld('Where', f.where, 'Pick a court', 'where');
  b += btn(c.key ? 'Save' : f._for ? 'Send invite' : 'Publish', () => {
    if (c.key) { back(); return toast('Saved. Everyone booked is told what changed.'); }
    const [hh, mm] = (f.time || '19:00').split(':').map(Number), st = hh * 60 + (mm || 0), sid = f._for ? NAME2ID[f._for] : null, kind = hit || f._type === 'Paid hitting' ? 'hitting' : f._type === 'Group' ? 'group' : 'private';
    const ns = { key: 'new' + (++addN), coach: S.pid === 's' ? 'sam' : 'alex', what: kind === 'hitting' ? 'Paid hitting' : f._type === 'Group' ? 'Group lesson' : `${f._type} lesson`, short: f._for ? `${firstName(f._for)} · ${kind === 'hitting' ? 'hitting' : 'private'}` : 'Open time', where: f.where || FTC, dates: [f.day], start: st, end: st + f._len, cap: kind === 'group' ? Number(f.spots) || 6 : 1, price: Number(f.price) || 90, kind, roster: sid ? [sid] : [], group: kind === 'group' };
    const days = f._repeat ? (ns.days = [dow(f.day)], delete ns.dates, datesOf(ns).filter((d) => d >= f.day)) : [f.day];
    const clashW = ITEMS[S.pid].find((x) => x.date === f.day && !x.cancelled && x.start < st + f._len && st < x.end);
    if (clashW && !f._ok) { f._ok = true; return dialog(() => `<h3>You’re busy then</h3>${para(`${entryTitle(clashW)}, ${tmr(clashW.start, clashW.end)}, is at the same time.`, true)}${btn('Add anyway', () => { S.ov = null; document.querySelectorAll('.body .btn').forEach((b) => { if (/^(Save|Send invite|Publish)$/.test(b.textContent)) b.click(); }); })}${btn('Back', () => { f._ok = false; S.ov = null; }, 's')}`); }
    const it = days.map((d) => addItem(S.pid, { id: `${ns.key}@${d}`, s: ns, pid: S.pid, date: d, start: st, end: st + f._len, side: 'teach', f: 'teach', state: sid ? 'invite' : null, ended: false, added: true }))[0];
    const tgt = sid && { maya: 'm', mayah: 'm', noah: 'd', leo: 'd' }[sid === 'ken' ? '' : sid], kidT = sid && STU[sid] && STU[sid].parent, payer = kidT ? firstName(STU[sid].parent) : firstName(f._for || '');
    if (tgt) days.forEach((d) => addItem(tgt, Object.assign({ id: `${ns.key}@${d}`, s: ns, pid: tgt, date: d, start: st, end: st + f._len, state: 'invite', ended: false, added: true }, kidT ? { side: 'kid', f: sid, kid: firstName(f._for) } : { side: 'mine', f: 'all' })));
    if (f._phone) { S.invited = S.invited || []; S.invited.unshift([f._phone, `Invited today · ${dShort(f.day)} lesson waiting in their To do`]); }
    const msg = f._phone ? `Invite sent by text. When they join, the lesson is in their To do.` : sid ? `Invite sent. ${payer} accepts and pays.` : 'Published. It’s on your calendar and your page.';
    if (c.fromThread) { back(); return toast(sid ? `Invite sent. ${payer} sees it in To do.` : msg); }
    showOnCalendar(S.pid, it, msg);
  });
  return { title: c.key ? 'Edit' : hit ? 'New paid hitting' : 'New lesson', body: b, note: 'One form for every lesson. For lists only the people you’re connected with (search inside them; pick a kid under the parent). Someone new: find them in Find → Players and Add them, or invite by phone; the lesson waits in their To do once they join.' };
};

// Everyone on Vamo who can be searched: adults and parents only (kids are picked under their parent). City and rating tell same names apart.
const DIR = [
  { n: 'Maya Chen', c: 'Fremont', r: 'NTRP 3.5' }, { n: 'Ken Ito', c: 'San Jose', r: 'UTR 5.2' }, { n: 'Sarah Patel', c: 'Fremont', r: 'NTRP 3.5' },
  { n: 'Dave Kim', c: 'Fremont', r: null }, { n: 'Tina Ruiz', c: 'Newark', r: 'NTRP 3.5' }, { n: 'Omar Haddad', c: 'Fremont', r: 'NTRP 3.0' },
  { n: 'Grace Ho', c: 'Union City', r: 'NTRP 3.5' }, { n: 'Nina Shah', c: 'Fremont', r: null }, { n: 'Dana Cole', c: 'Milpitas', r: null },
  { n: 'Jin Park', c: 'Fremont', r: null }, { n: 'Rosa Lopez', c: 'Hayward', r: null }, { n: 'Amy Wu', c: 'Fremont', r: null },
  { n: 'Priya Shah', c: 'Fremont', r: 'NTRP 3.0' }, { n: 'Sam Lee', c: 'Oakland', r: 'NTRP 3.5' }, { n: 'Sam Lee', c: 'Fremont', r: 'UTR 7.2' },
  { n: 'Jordan Blake', c: null, r: 'NTRP 4.0' }, { n: 'Kevin Tran', c: 'San Jose', r: 'UTR 8.4' }, { n: 'Lena Fischer', c: 'Palo Alto', r: 'NTRP 4.5' },
];
const MY_FOR = { a: ['Maya Chen', 'Ken Ito', 'Sarah Patel', 'Dave Kim'], s: ['Ken Ito', 'Maya Chen', 'Sarah Patel'], nc: [] };
const kidsOf = (n) => Object.keys(STU).filter((k) => STU[k].parent === n).map((k) => STU[k].name).filter((x, i, a) => a.indexOf(x) === i);
const dirSub = (d) => [typeof CITY_SET !== 'undefined' && CITY_SET[d.n] !== undefined ? CITY_SET[d.n] : d.c].concat(kidsOf(d.n).length ? [`Parent of ${andList(kidsOf(d.n).map(firstName))}`] : d.r ? [d.r] : []).filter(Boolean).join(' · ');
const niceTel = (v) => { const dg = (v || '').replace(/\D/g, ''); return dg.length === 10 ? `(${dg.slice(0, 3)}) ${dg.slice(3, 6)}-${dg.slice(6)}` : null; };
function pickFor(name) {
  const f = S.form;
  if (!NAME2ID[name]) { const k = 'p' + Object.keys(STU).length; STU[k] = { name, pay: 'card' }; NAME2ID[name] = k; }
  f._for = name; f._repeat = false; S.ov = null;
}
function forRerender() { clearTimeout(rerenderTimer); rerenderTimer = setTimeout(() => { const el = document.activeElement, pos = el && el.selectionStart; render(); const inp = document.querySelector('input[data-q]'); if (inp) { inp.focus(); try { inp.setSelectionRange(pos, pos); } catch (e) {} } }, 200); }
function myConnections() {
  // phase-c: everyone you have a 1:1 with (booking, invite join, accepted request); step 2 tour: your students
  if (typeof DM !== 'undefined') return (DM[S.pid] || []).filter((t) => (t.who || []).some((k) => STU[k])).map((t) => ({ n: t.title, people: t.who.filter((k) => STU[k]).map((k) => STU[k].name) }));
  return (MY_FOR[S.pid] || []).map((n) => ({ n, people: kidsOf(n).length ? kidsOf(n).concat(Object.values(STU).some((x) => x.name === n && !x.parent) ? [n] : []) : [n] }));
}
function forSheet() {
  S.form._q = '';
  sheet(() => {
    const q = (S.form._q || '').trim().toLowerCase(), cs = myConnections();
    const subOf = (c) => { const d = DIR.find((x) => x.n === c.n) || {}; const kids = c.people.filter((n) => n !== c.n), at = typeof atOf === 'function' ? atOf(c.n) : null; return [at].concat(kids.length ? kids.map(firstName).join(' · ') : (d.r || [])).filter(Boolean).join(' · ') || null; };
    const rowC = (c) => row(c.n, subOf(c), () => c.people.length > 1 ? sheet(() => `<h3>${esc(c.n)}</h3>${c.people.map((n) => row(n, null, () => pickFor(n), { avatar: n })).join('')}`) : pickFor(c.people[0] || c.n), { avatar: c.n });
    let b = `<h3>For</h3><div class="fld"><input type="search" data-q placeholder="Name or @username" value="${esc(S.form._q || '')}" oninput="S.form._q=this.value;forRerender()"></div>`;
    const hits = cs.filter((c) => !q || (c.n + ' ' + c.people.join(' ') + ' ' + (typeof handleOf === 'function' ? handleOf(c.n) || '' : '')).toLowerCase().includes(q.replace(/^@/, ''))), tel = niceTel(q);
    b += hits.length ? hits.map(rowC).join('') : tel ? row(`Invite ${tel}`, null, () => { S.form._phone = tel; pickFor(tel); }) : para(q ? 'No one by that name.' : 'No one yet.');
    b += sec('Someone new') + row('Find a player', null, () => { S.ov = null; S.findSide = 'players'; S.search = ''; goTab('find'); }) + row('Invite by phone', null, () => sheet(() => `<h3>Invite by phone</h3><div class="fld"><input type="tel" inputmode="tel" placeholder="Phone number" oninput="S.form._tel=this.value"></div>${btn('Use this number', () => { const t2 = niceTel(S.form._tel || ''); if (!t2) return toast('Type a 10-digit phone number.'); S.form._phone = t2; pickFor(t2); })}`));
    return b;
  });
}
