
const unpaidR = (r) => !!(STU[r] && STU[r].unpaid) && !isDone('paid:' + r);
const VIEWS = [['list', 'List'], ['day', 'Day'], ['week', 'Week'], ['month', 'Month']];
const defArg = (v) => v === 'day' ? TODAY : v === 'week' ? 0 : v === 'month' ? '2026-11' : 0;
const RANGE_NOTE = 'This tour draws Nov 29 – Dec 12 in Day and Week, and November–December in Month. The real calendar goes 12 months back and 12 months ahead.';
const studentName = (r) => STU[r].name;

function unpaidFor(pid, it) { return (pid === 'm' && it.s.key === 'pmaya' && it.date === TODAY) || (pid === 'd' && it.s.key === 'camp'); }
function payTag(pid, it) {
  const s = it.s;
  if (it.side === 'teach') {
    if (s.kind === 'camp' || it.state === 'invite') return null;
    if (it.payWay) return it.payWay === 'Card' ? (isLate(it) ? 'Paid' : `Card, ${deadline(it)}`) : it.payWay === 'Cash at court' ? 'Pay at court' : 'Not paid';
    const n = s.roster.filter(unpaidR).length;
    if (s.cap === 1) return n ? 'Not paid' : 'Paid';
    return n ? `${n} not paid` : null;
  }
  if (it.state === 'invite' && it.side !== 'teach' && (isDone('inv') || isDone('inv:' + it.id))) return S.invPaid ? 'Paid' : 'Not paid';
  if (it.state && it.state !== 'moved') return null;
  if (it.payWay) return it.payWay === 'Card' ? (isLate(it) ? 'Paid' : `Card, ${deadline(it)}`) : it.payWay === 'Cash at court' ? 'Pay at court' : 'Not paid';
  if (s.payAtCourt) return 'Pay at court';
  return unpaidFor(pid, it) ? 'Not paid' : 'Paid';
}
function stateLine(pid, it) {
  if (it.cancelled) return it.cancelled === 'moved' ? 'You moved to another time' : 'Cancelled';
  if (it.state === 'invite') return it.side === 'teach' ? `Waiting for ${STU[it.s.roster[0]] && STU[it.s.roster[0]].parent ? firstName(STU[it.s.roster[0]].parent) : (/^\(/.test(studentName(it.s.roster[0])) ? studentName(it.s.roster[0]) + ' to join' : firstName(studentName(it.s.roster[0])))}` : (isDone('inv') || isDone('inv:' + it.id)) ? null : 'Invite · waiting for you';
  if (it.added && !it.s.roster.length) return 'Open · anyone can book';
  if (it.state === 'wait') return `Waitlist · you’re #${it.pos}`;
  if (it.state === 'held') return HOLD_LINE;
  if (it.moved) return it.side === 'teach' ? `Moved from ${it.moved.was}` : (isDone('move') ? `Moved from ${it.moved.was} · you said OK` : `Moved from ${it.moved.was} · OK?`);
  return null;
}
function entryTitle(it) {
  const s = it.s, what = s.kind === 'camp' ? `${s.what} day ${it.day}` : s.what;
  if (it.side === 'kid') return `${it.kid} · ${what}`;
  if (it.side === 'teach') return s.cap === 1 ? (s.roster[0] ? `${what} · ${studentName(s.roster[0])}` : what) : `${what} ${s.roster.length}/${s.cap}`;
  return what;
}
const entrySub = (it) => [it.s.where, it.side === 'teach' ? null : COACHES[it.s.coach].call].filter(Boolean).join(' · ');
function entryShort(it) {
  const s = it.s, solo = s.kind === 'private' || s.kind === 'hitting';
  if (it.side === 'kid') return `${it.kid === 'Noah and Leo' ? 'Noah, Leo' : it.kid} · ${solo ? 'Private' : s.short}`;
  if (it.side === 'mine' && solo) return `${s.kind === 'hitting' ? 'Paid hitting' : 'Private'} · ${COACHES[s.coach].first}`;
  return s.short;
}
const listTitle = (d) => d === TODAY ? `Today · ${dShort(d)}` : d === addD(TODAY, 1) ? `Tomorrow · ${dShort(d)}` : dShort(d);
const nb = (t) => esc(t).replace(/ \(/g, '&nbsp;(').replace(/–/g, '&#8288;–&#8288;');
function style(it) {
  let fill = C.mine, ink = C.mineInk;
  if (it.side === 'teach') { fill = C.teach; ink = C.teachInk; }
  if (it.side === 'kid') { if (it.f === 'leo') { fill = C.leo; ink = C.leoInk; } else { fill = C.kid; ink = C.kidInk; } }
  const dash = it.state === 'wait' || (it.state === 'invite' && !(S.pid === 'm' && (isDone('inv') || isDone('inv:' + it.id)))) || it.state === 'held';
  return { fill, ink, dash };
}
const sty = (k) => k.dash ? `border-color:${k.ink};color:${k.ink}` : `background:${k.fill};color:${k.ink}`;
const tagH = (t) => t ? `<span class="tag ${/not paid/i.test(t) ? 'no' : ''}">${esc(t)}</span>` : '';

function entry(it) {
  const k = style(it), st = stateLine(S.pid, it), cl = clashOf(S.pid, it);
  return `<button class="ent ${k.dash ? 'dash' : ''}" style="${sty(k)}${it.cancelled ? ';opacity:.5;text-decoration:line-through' : ''}" ${on(() => push({ s: 'entry', id: it.id }))}><div class="tc"><b>${tm(it.start)}</b>${tm(it.end)}</div><div class="m"><div style="display:flex;gap:6px;align-items:flex-start"><b style="flex:1">${nb(entryTitle(it))}</b>${tagH(payTag(S.pid, it))}</div><small>${esc(entrySub(it))}</small>${st ? `<div class="st">${esc(st)}</div>` : ''}${cl ? `<div class="clash">${esc(cl)}</div>` : ''}</div></button>`;
}

function todosOf(pid) {
  const N = {
    a: [
      { id: 'venmo', text: 'Sarah Patel says she paid $35 by Venmo for Ava’s Tuesday Junior Development. Did you get it?', item: 'jd@2026-12-01', btns: [['Got it', 'done'], ['Not yet', 'Sarah is told you haven’t got it yet.']], done: 'Done. Ava shows as paid.' },
      { id: 'join', text: 'Ken Ito (UTR 5.2) asked to join Adult Advanced Group (UTR 6–8)', item: 'adv@2026-11-30', btns: [['Accept', 'done'], ['Decline', 'Ken is told there’s no spot for him.']], done: 'Done. Ken is in, and he’s told.' },
      { id: 'came', text: 'Who came to Sunday’s Little Aces?', item: 'aces@2026-11-29', btns: [['Everyone came', 'done'], ['Attendance', 'attendance']], done: 'Done. Everyone marked as came.' },
    ],
    d: [
      { id: 'move', text: 'Alex moved Noah’s Tuesday group to 4:30. OK?', item: 'jd@2026-12-01', btns: [['OK', 'done'], ['Can’t go', 'cancel']], done: 'Done. Alex is told 4:30 works for Noah.' },
      { id: 'pay', text: 'Pay $450 for Winter Junior Camp (Noah, Leo)', item: 'camp@2026-12-21', btns: [['Pay $450', 'pay']] },
    ],
    m: [
      { id: 'held', text: 'Finish paying for Fri’s Cardio Tennis. Your spot is held until 4:35 PM.', item: 'cardio@2026-12-04', btns: [['Pay $25', 'pay']] },
      { id: 'today', text: 'Pay $90 for today’s 5 PM lesson with Alex. Free cancelling ended yesterday.', item: 'pmaya@2026-11-30', btns: [['Pay $90', 'pay']] },
      { id: 'inv', text: 'Alex invited you to a private lesson, Thu 7 PM', item: 'inv@2026-12-03', btns: [['Accept', 'done'], ['Decline', 'Alex is told you said no thanks.']], done: 'Done. It’s on your calendar. Alex is told.' },
    ],
    s: [
      { id: 'venmo', text: 'Ken says he paid $60 by Venmo for Tue’s paid hitting. Did you get it?', item: 'sken@2026-12-01', btns: [['Got it', 'done'], ['Not yet', 'Ken is told you haven’t got it yet.']], done: 'Done. Tue’s paid hitting shows as paid.' },
    ],
  };
  const dyn = ITEMS[pid].filter((x, i, a) => x.added && x.state === 'invite' && x.side !== 'teach' && !isDone('inv:' + x.id) && a.findIndex((y) => y.s === x.s) === i).map((x) => ({ id: 'inv:' + x.id, text: `${COACHES[x.s.coach].first} invited ${x.side === 'kid' && x.kid ? x.kid : 'you'}: ${x.s.what.toLowerCase()}, ${x.s.days ? `every ${WDL[dow(x.date)]} from ${MO[mon(x.date)]} ${dd(x.date)}` : dShort(x.date)} · ${tm(x.start)}`, item: x.id, btns: [['Accept', 'done'], ['Decline', `${COACHES[x.s.coach].first} is told you said no thanks.`]], done: 'Done. It’s on your calendar.' }));
  return dyn.slice().reverse().concat(N[pid] || []).filter((n) => !isDone(n.id));
}
const tabBadge = (t) => t === 'cal' ? todosOf(S.pid).length : t === 'chat' ? chatUnread() : 0;

function todoAct(n, act) {
  if (act === 'done') { markDone(n.id); if (n.id === 'venmo') markDone(S.pid === 's' ? 'paid:kenh' : 'paid:ava'); if (n.id === 'join' && !SERKEY.adv.roster.includes('ken')) SERKEY.adv.roster.push('ken'); toast(n.done); return; }
  if (act === 'attendance') return attendanceSheet(findItem(S.pid, n.item));
  if (act === 'cancel') return cancelDlg(findItem(S.pid, n.item));
  if (act === 'pay') return toast(n.id === 'held' ? 'Opens payment. Once paid, the spot is yours.' : n.id === 'today' ? 'Opens payment: $90.' : 'Opens payment for both kids.');
  toast(act);
}
function todoStrip() {
  const ts = todosOf(S.pid);
  if (!ts.length) return '';
  return `${sec(`To do (${ts.length})`)}<div style="display:flex;flex-direction:column;gap:8px">${ts.map((n) => `<div class="todo" style="width:auto" ${on(() => push({ s: 'entry', id: n.item }))}><div class="tx">${esc(n.text)} <span style="color:#9ca3af">›</span></div><div class="bb">${n.btns.map(([l, a], i) => mini(l, () => todoAct(n, a), i ? 's' : '')).join('')}</div></div>`).join('')}</div>`;
}

function dayGrid(its, HH, width) {
  let H0 = Math.max(6, Math.floor(Math.min(...its.map((x) => x.start)) / 60) - 1), H1 = Math.min(23, Math.ceil(Math.max(...its.map((x) => x.end)) / 60) + 1);
  if (its[0].date === TODAY) H0 = Math.min(H0, Math.floor(NOWMIN / 60));
  if (H1 - H0 < 6) H1 = Math.min(23, H0 + 6);
  let h = `<div class="grid" style="height:${(H1 - H0) * HH + 8}px;width:${width || '100%'}">`;
  for (let x = H0; x <= H1; x++) { const y = 4 + (x - H0) * HH; h += `<div class="hl" style="top:${y}px"></div>${x < H1 ? `<div class="hr" style="top:${y + 2}px">${tm(x * 60)}</div>` : ''}`; }
  if (its.length && its[0].date === TODAY) h += `<div class="now" style="top:${4 + (NOWMIN - H0 * 60) / 60 * HH}px"></div>`;
  const lanes = [], placed = its.map((it) => { let l = lanes.findIndex((e) => e <= it.start); if (l < 0) { l = lanes.length; lanes.push(0); } lanes[l] = it.end; return { it, l }; });
  const n = Math.max(1, lanes.length);
  for (const { it, l } of placed) {
    const k = style(it), cl = clashOf(S.pid, it), st = stateLine(S.pid, it);
    h += `<button class="blk ${k.dash ? 'dash' : ''}" style="${sty(k)};top:${5 + (it.start - H0 * 60) / 60 * HH}px;height:${Math.max(28, (it.end - it.start) / 60 * HH - 3)}px;left:calc(46px + (100% - 48px) * ${l / n});width:calc((100% - 48px) / ${n} - 4px)${cl ? ';box-shadow:inset 0 0 0 2px #dc2626' : ''}" ${on(() => push({ s: 'entry', id: it.id }))}><div style="display:flex;gap:6px;align-items:flex-start"><b style="flex:1">${nb(n > 1 ? entryShort(it) : entryTitle(it))}</b>${n > 1 ? '' : tagH(payTag(S.pid, it))}</div><span style="color:#6b7280">${tmr(it.start, it.end)}${(it.end - it.start) / 60 * HH > 100 ? ' · ' + esc(entrySub(it)) : ''}</span>${cl ? `<span class="clash">${(it.end - it.start) / 60 * HH > 130 ? esc(cl) : 'Clash · tap for details'}</span>` : st ? `<span>${esc(st)}</span>` : ''}</button>`;
  }
  return h + '</div>';
}

function weekGrid(ws, its, HH, dayFn, wide) {
  const wk = its.filter((x) => x.date >= ws && x.date <= addD(ws, 6)), TOP = 44;
  const H0 = wk.length ? Math.max(6, Math.floor(Math.min(...wk.map((x) => x.start)) / 60) - 1) : 7, H1 = wk.length ? Math.min(23, Math.max(H0 + 8, Math.ceil(Math.max(...wk.map((x) => x.end)) / 60) + 1)) : 21;
  let h = `<div class="grid" style="height:${TOP + (H1 - H0) * HH + 4}px">`;
  for (let x = H0; x <= H1; x++) { const y = TOP + (x - H0) * HH; h += `<div class="hl" style="top:${y}px;left:30px"></div>${x < H1 ? `<div class="hr" style="top:${y + 2}px">${x === 12 ? '12p' : x > 12 ? x - 12 + 'p' : x + 'a'}</div>` : ''}`; }
  for (let i = 0; i < 7; i++) {
    const d = addD(ws, i), L = `calc(30px + (100% - 30px) * ${i / 7})`, Wd = `calc((100% - 30px) / 7 - 2px)`;
    h += `<button style="position:absolute;top:0;left:${L};width:${Wd};height:${TOP - 6}px;border-radius:8px;text-align:center;${d === TODAY ? 'background:#fff1e8;color:#c2410c' : ''}" ${on(() => dayFn(d))}><small style="display:block;font-size:10px;color:#6b7280">${WD[dow(d)]}</small><b>${dd(d)}</b></button>`;
    const dayIts = its.filter((x) => x.date === d), lanes = [], laneOf = new Map();
    for (const it of dayIts) { let l = lanes.findIndex((e) => e <= it.start); if (l < 0) { l = lanes.length; lanes.push(0); } lanes[l] = it.end; laneOf.set(it, l); }
    const nl = Math.max(1, lanes.length);
    if (!wide && nl > 1) {
      const a = Math.min(...dayIts.map((x) => x.start)), z = Math.max(...dayIts.map((x) => x.end)), dd_ = d;
      const solo = dayIts.filter((x) => !dayIts.some((y) => y !== x && overlaps(x, y)));
      const clash = dayIts.filter((x) => !solo.includes(x)), ca = Math.min(...clash.map((x) => x.start)), cz = Math.max(...clash.map((x) => x.end));
      h += `<button class="blk" style="background:#fde8e8;color:#b91c1c;box-shadow:inset 0 0 0 2px #dc2626;top:${TOP + (ca - H0 * 60) / 60 * HH + 1}px;height:${Math.max(18, (cz - ca) / 60 * HH - 2)}px;left:${L};width:${Wd};padding:2px 4px;font-size:10px" ${on(() => dayFn(dd_))}><b style="font-size:10px">${clash.length} at once</b></button>`;
      for (const it of solo) { const k = style(it); h += `<button class="blk ${k.dash ? 'dash' : ''}" style="${sty(k)};top:${TOP + (it.start - H0 * 60) / 60 * HH + 1}px;height:${Math.max(18, (it.end - it.start) / 60 * HH - 2)}px;left:${L};width:${Wd};padding:2px 4px;font-size:10px" ${on(() => push({ s: 'entry', id: it.id }))}><b style="font-size:10px">${esc(entryShort(it))}</b></button>`; }
      continue;
    }
    for (const it of dayIts) {
      const k = style(it), cl = clashOf(S.pid, it), ln = laneOf.get(it);
      h += `<button class="blk ${k.dash ? 'dash' : ''}" style="${sty(k)};top:${TOP + (it.start - H0 * 60) / 60 * HH + 1}px;height:${Math.max(18, (it.end - it.start) / 60 * HH - 2)}px;left:calc(30px + (100% - 30px) * ${i / 7} + (100% - 30px) / 7 * ${wide ? ln / nl : ln * 0.25});width:calc((100% - 30px) / 7 ${wide ? '/ ' + nl : '* ' + (1 - (nl - 1) * 0.25)} - 2px);${ln ? 'z-index:2;' : ''}padding:2px 4px;font-size:10px${cl ? ';box-shadow:inset 0 0 0 2px #dc2626' : ''}" ${on(() => push({ s: 'entry', id: it.id }))}><b style="font-size:10px">${esc(entryShort(it))}</b></button>`;
    }
  }
  return h + '</div>';
}

function monthGrid(ym, its, dayFn) {
  const [y, m] = ym.split('-').map(Number), first = `${y}-${pad2(m)}-01`;
  let d = addD(first, -dow(first)), h = `<div class="mon">${WD.map((w) => `<div class="wd">${w}</div>`).join('')}`;
  for (let wk = 0; wk < 6; wk++) {
    if (wk > 0 && mon(d) !== m - 1) break;
    for (let k = 0; k < 7; k++) {
      const inM = mon(d) === m - 1, day = inM ? its.filter((x) => x.date === d) : [], dd_ = d;
      h += inM ? `<button class="c ${d === TODAY ? 'today' : ''}" ${on(() => dayFn(dd_, day.length))}>${dd(d)}<span class="dots">${day.slice(0, 3).map((it) => `<i style="background:${style(it).ink}"></i>`).join('')}</span></button>` : '<div></div>';
      d = addD(d, 1);
    }
  }
  return h + '</div>';
}

function emptyCal() {
  if (P().plus) return `<div class="card soft"><b>Get set up</b>${listOf([row('How you get paid', null, () => { goTab('me'); push({ s: 'money' }); }), row('Add a lesson', null, () => push({ s: 'form' })), row('Share your link', null, () => toast('Opens the share menu with your page link.'))])}</div>${para('Nothing on your calendar yet.', true)}${btn('Add a lesson', () => push({ s: 'form' }))}`;
  return `${para('Nothing booked yet.', true)}${btn('Find coaches', () => goTab('find'), 's')}`;
}

SCR.cal = (c) => {
  const p = P(), allIts = shown(S.pid, c.filter), its = allIts.filter((x) => !x.cancelled);
  const set = (o) => replace(Object.assign({}, c, o));
  const dayFn = (d, n) => d >= D0 && d <= DAYS_END ? set({ view: 'day', arg: d }) : toast(n === 0 ? 'Nothing on this day.' : RANGE_NOTE);
  let body = todoStrip();
  body += segRow(VIEWS.map(([v, l]) => [l, () => set({ view: v, arg: defArg(v) }), v === c.view]));
  if (p.chips) body += chipRow(p.chips.map(([k, l]) => [l, () => set({ filter: k }), k === c.filter]));
  if (c.view === 'list') {
    if (p.empty) body += emptyCal();
    else {
      for (let i = 0; i < 21; i++) {
        const d = addD(TODAY, i), day = allIts.filter((x) => x.date === d);
        if (!day.length && i > 0) continue;
        body += sec(listTitle(d)) + (day.length ? day.map(entry).join('') : para('Nothing today.'));
      }
      const later = its.filter((x) => x.date > addD(TODAY, 20)).slice(0, 4);
      later.forEach((it, i) => { body += (i === 0 || later[i - 1].date !== it.date ? sec(listTitle(it.date)) : '') + entry(it); });
    }
  } else if (c.view === 'day') {
    body += `<div class="wk"><button class="nav" style="padding:4px" ${on(() => toast(RANGE_NOTE))}>‹</button>${[0, 1, 2, 3, 4, 5, 6].map((i) => { const d = addD(D0, i), n = its.filter((x) => x.date === d).length; return `<button class="d ${d === c.arg ? 'on' : ''} ${d === TODAY ? 'today' : ''}" ${on(() => set({ arg: d }))}><small>${WD[dow(d)][0]}</small><b>${dd(d)}</b><i>${n ? '•' : ''}</i></button>`; }).join('')}<button class="nav" style="padding:4px" ${on(() => toast(RANGE_NOTE))}>›</button></div>`;
    body += `<div class="nav"><button ${on(() => c.arg > D0 ? set({ arg: addD(c.arg, -1) }) : toast(RANGE_NOTE))}>‹</button><b>${esc(listTitle(c.arg))}</b><button ${on(() => c.arg < DAYS_END ? set({ arg: addD(c.arg, 1) }) : toast(RANGE_NOTE))}>›</button></div>`;
    const day = its.filter((x) => x.date === c.arg);
    body += p.empty ? emptyCal() : day.length ? dayGrid(day, 66) : para('Nothing on this day.');
  } else if (c.view === 'week') {
    const ws = addD(D0, 7 * c.arg), we = addD(ws, 6);
    body += `<div class="nav"><button ${on(() => c.arg === 0 ? toast(RANGE_NOTE) : set({ arg: 0 }))}>‹</button><b>${MO[mon(ws)]} ${dd(ws)} – ${MO[mon(we)]} ${dd(we)}</b><button ${on(() => c.arg === 1 ? toast(RANGE_NOTE) : set({ arg: 1 }))}>›</button></div>`;
    if (p.empty) body += emptyCal();
    body += weekGrid(ws, its, 34, dayFn);
  } else {
    body += `<div class="nav"><button ${on(() => c.arg === '2026-11' ? toast(RANGE_NOTE) : set({ arg: '2026-11' }))}>‹</button><b>${MOL[mon(c.arg + '-01')]} ${yr(c.arg + '-01')}</b><button ${on(() => c.arg === '2026-12' ? toast(RANGE_NOTE) : set({ arg: '2026-12' }))}>›</button></div>`;
    if (p.empty) body += emptyCal();
    body += monthGrid(c.arg, its, dayFn);
  }
  const right = c.arg !== defArg(c.view) ? [['Today', () => set({ arg: defArg(c.view) })]] : [];
  const notes = {
    list: 'List: upcoming things grouped by day. Players and parents start here.',
    day: 'Day with a week strip on top. Coaches and hitting partners start here on iPhone; 7 columns are hard to read on a phone.',
    week: 'Week: 7 narrow columns. On the website, coaches start here.',
    month: 'Month: dots show busy days. Tap a day to open it.',
  };
  return { title: 'Calendar', big: true, body, right, fab: p.plus ? () => plusSheet() : null, note: `${notes[c.view]} To do sits on top in every view, and its count is the red badge on Calendar. ${p.chips ? 'Chips show only for people with more than one kind of thing. ' : ''}Colors: green = I teach, blue = my own, each kid has a color. Dashed = not confirmed yet. Red = clash.` };
};
