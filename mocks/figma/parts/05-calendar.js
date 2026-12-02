const DRAWN_NOTE = 'This mock draws single days for Nov 29 – Dec 5. The real calendar runs from September 2026 to May 2027.';
const MONTH_NOTE = 'This mock draws November and December here. Coach Alex has every month, September 2026 to May 2027.';
const monthsFor = (pid) => pid === 'a' ? MONTHS : ['2026-11', '2026-12'];

function line(it) {
  const p = it.prov && PROV[it.prov];
  if (it.kind === 'teach') return it.priv ? `You’re teaching · ${it.title}` : `You’re teaching · ${it.title} · ${it.roster.length} of ${it.cap}`;
  if (it.kind === 'hit') return it.title;
  if (it.kind === 'mine') return it.title === 'Paid hit' ? `Your paid hit with ${p.call}` : it.title === 'Private lesson' ? `Your lesson with ${p.call}` : `Your ${it.title} with ${p.call}`;
  if (it.kind === 'kid') return it.title === 'Private lesson' ? `${it.who}’s lesson with ${p.call}` : `${it.who}’s ${it.title} with ${p.call}`;
  return `Waitlist · ${it.who ? it.who + '’s' : 'Your'} ${it.title} with ${p.call}`;
}
function kindStyle(it) {
  if (it.cancelled) return { fill: C.soft, ink: C.sub, stroke: C.line };
  if (it.kind === 'teach' || it.kind === 'hit') return { fill: C.teach, ink: C.teachInk };
  if (it.kind === 'mine') return { fill: C.mine, ink: C.mineInk };
  if (it.kind === 'kid') return { fill: C.kid, ink: C.kidInk };
  return { fill: C.white, ink: C.faint, stroke: C.faint, dash: true };
}
function cardSub(it) {
  if (it.cancelled) return 'Cancelled · ' + it.cancelled;
  if (it.kind === 'wait') return it.spot ? 'A spot opened · confirm by 6 PM today' : `You’re #${it.pos || 1} on the waitlist`;
  return it.place;
}
function itemsFor(pid, filter, extraKey) {
  let its = ITEMS[pid].slice();
  if (extraKey) its = its.concat(EXTRA_SETS[extraKey] || []);
  if (filter && filter !== 'all') its = its.filter((x) => x.f === filter);
  return its.sort((x, y) => x.date < y.date ? -1 : x.date > y.date ? 1 : x.start - y.start);
}
const EXTRA_SETS = {};

function calDefault(pid) { return PEOPLE[pid].defView === 'list' ? calList(pid, 'all') : calWeek(pid, 0, 'all'); }
const vid = (pid, view, arg, filter, extra) => `${pid}:cal:${view}:${arg}:${filter || 'all'}${extra ? ':+' + extra : ''}`;

function calRight(pid) {
  const P = PEOPLE[pid];
  const r = [{ icon: 'bell', to: bell(pid), badge: bellOf(pid).length }];
  if (P.prov) { r.push({ icon: 'list', to: offers(pid) }); r.push({ icon: 'plus', to: addSheet(pid) }); }
  return r;
}

function calNote(pid, view) {
  const P = PEOPLE[pid];
  const base = {
    list: 'Coming up: the next 4 weeks as a simple list. People who don’t offer anything start here.',
    week: 'Week view. Coaches and hitting partners start here. The arrows move a week at a time and stop at September 2026 and May 2027. There’s no endless list of weeks.',
    day: 'Day view: one day as a timeline. Tap any session to open it.',
    month: 'Month view. The range is fixed, September 2026 to May 2027, so the arrows stop at both ends.',
  }[view];
  const who = P.filters ? ` The person filters (${P.filters.map((f) => f[1]).join(' · ')}) only show for people they apply to.` : ' No filters here because Emma only books for herself.';
  return `${base}${view === 'list' || view === 'week' ? who : ''} Every item says whose it is and which side. “Needs you” mixes both sides, and its count is the Calendar badge.`;
}

function calTop(body, pid, view, filter, arg) {
  const needs = needsOf(pid);
  if (needs.length) {
    if (view === 'list') {
      sec(body, `Needs you (${needs.length})`);
      needRows(body, needs);
    } else {
      row(body, `${needs.length} ${needs.length === 1 ? 'thing needs' : 'things need'} you`, null, needsSheet(pid), { fill: C.accSoft });
    }
  }
  const f = view === 'list' || view === 'week' ? filter : 'all';
  seg(body, [
    ['Coming up', calList(pid, f), view === 'list'],
    ['Day', calDay(pid, TODAY), view === 'day'],
    ['Week', calWeek(pid, 0, f), view === 'week'],
    ['Month', calMonth(pid, '2026-11'), view === 'month'],
  ]);
  const P = PEOPLE[pid];
  if (P.filters && (view === 'list' || view === 'week')) {
    chips(body, P.filters.map(([k, label]) => [label, view === 'list' ? calList(pid, k) : calWeek(pid, arg, k), k === filter]));
  }
}

function needRows(p, needs) {
  for (const n of needs) {
    const c = A(p, B('v', { gap: 8, pad: [12, 14], fill: C.accSoft, r: 12, name: 'Tap · need' }), { fill: true });
    const r = A(c, B('h', { gap: 8 }), { fill: true });
    A(r, T(n.text, { size: 14, w: 'm', lh: 20 }), { fill: true });
    A(r, T('›', { size: 20, color: C.faint }));
    if (n.btns) { const b = A(c, B('h', { gap: 8 })); for (const [label, to] of n.btns) mini(b, label, to, label === 'No'); }
    L(c, n.to);
  }
}

function needsSheet(pid) {
  return sheet(`${pid}:needs`, { title: 'Needs you', text: 'Things waiting on you, from both sides.', group: grp(pid, 'Pop-ups'), note: 'The same “Needs you” list, opened from Week, Day or Month.' }, (sh) => needRows(sh, needsOf(pid)));
}

function calCard(p, pid, it) {
  const k = kindStyle(it);
  const c = A(p, B('h', { gap: 10, pad: [10, 12], fill: k.fill, stroke: k.stroke, dash: k.dash, r: 12, name: 'Tap · ' + line(it), cross: 'MIN' }), { fill: true });
  const tc = A(c, B('v', { gap: 1 }));
  fixW(tc, 64);
  A(tc, T(tm(it.start), { size: 13, w: 's', color: k.ink }));
  A(tc, T(tm(it.end), { size: 12, color: k.ink }));
  const v = A(c, B('v', { gap: 2 }), { fill: true });
  A(v, T(line(it), { size: 14, w: 'm', color: k.ink, strike: !!it.cancelled, lh: 19 }), { fill: true });
  A(v, T(cardSub(it), { size: 12, color: C.sub }), { fill: true });
  L(c, item(pid, it.id));
}

function calList(pid, filter, extra) {
  const id = vid(pid, 'list', 0, filter, extra);
  return ref(id, () => {
    const { body } = screen(id, { name: `${WHO[pid]} · Calendar · Coming up${filter !== 'all' ? ' · ' + filter : ''}${extra ? ' · after booking' : ''}`, title: 'Calendar', big: true, right: calRight(pid), tabs: pid, active: 'cal', group: grp(pid, 'Calendar'), note: calNote(pid, 'list') });
    if (extra) banner(body, 'Done. It’s on your calendar below.');
    calTop(body, pid, 'list', filter, 0);
    const its = itemsFor(pid, filter, extra);
    for (let i = 0; i < 14; i++) {
      const d = addD(TODAY, i);
      const day = its.filter((x) => x.date === d);
      if (!day.length && i > 1) continue;
      sec(body, dTitle(d));
      if (!day.length) para(body, `Nothing on ${i ? 'tomorrow' : 'today'}.`);
      for (const it of day) calCard(body, pid, it);
    }
    const later = its.filter((x) => x.camp && x.date > addD(TODAY, 13) && x.date <= addD(TODAY, 27));
    if (later.length) { sec(body, 'Later this month'); for (const it of later) calCard(body, pid, it); }
    btn(body, 'See later months in Month', calMonth(pid, '2026-12'), 'secondary');
  });
}

function navRow(p, label, prev, next, todayTo) {
  const r = A(p, B('h', { gap: 4, name: 'Range' }), { fill: true });
  const pv = A(r, B('h', { pad: 6, name: 'Tap · previous' })); A(pv, icon('left', prev.dim ? C.faint : C.ink)); L(pv, prev.to);
  A(r, T(label, { size: 15, w: 's', align: 'CENTER' }), { fill: true });
  const nx = A(r, B('h', { pad: 6, name: 'Tap · next' })); A(nx, icon('right', next.dim ? C.faint : C.ink)); L(nx, next.to);
  if (todayTo) textBtn(r, 'Today', todayTo, C.acc, { size: 14 });
}

function calWeek(pid, w, filter, extra) {
  const id = vid(pid, 'week', w, filter, extra);
  return ref(id, () => {
    const ws = addD(D0, 7 * w), we = addD(ws, 6);
    const { body } = screen(id, { name: `${WHO[pid]} · Calendar · Week of ${dShort(ws)}${filter !== 'all' ? ' · ' + filter : ''}${extra ? ' · after adding' : ''}`, title: 'Calendar', big: true, right: calRight(pid), tabs: pid, active: 'cal', group: grp(pid, 'Calendar'), note: calNote(pid, 'week') });
    if (extra) banner(body, 'Added. It’s on your calendar.');
    calTop(body, pid, 'week', filter, w);
    navRow(body, `${MO[mon(ws)]} ${dd(ws)} – ${MO[mon(we)]} ${dd(we)}, ${yr(we)}`,
      w === 0 ? { to: toast(DRAWN_NOTE), dim: false } : { to: calWeek(pid, w - 1, filter) },
      w === 1 ? { to: toast(DRAWN_NOTE), dim: false } : { to: calWeek(pid, w + 1, filter) },
      w === 0 ? null : calWeek(pid, 0, filter));
    weekGrid(body, pid, ws, itemsFor(pid, filter, extra));
  });
}

function weekGrid(p, pid, ws, its) {
  const HH = 34, TOP = 46, G = 30, GW = 358, CW = (GW - G) / 7, H0 = 7, H1 = 21;
  const g = figma.createFrame();
  g.name = 'Week grid'; g.fills = []; g.clipsContent = true;
  g.resize(GW, TOP + (H1 - H0) * HH + 4);
  p.appendChild(g);
  for (let h = H0; h <= H1; h++) {
    const y = TOP + (h - H0) * HH;
    const ln = figma.createRectangle(); ln.resize(GW - G, 1); ln.x = G; ln.y = y; ln.fills = [solid(C.line)]; g.appendChild(ln);
    if (h < H1) { const lb = T(h === 12 ? '12p' : h > 12 ? `${h - 12}p` : `${h}a`, { size: 9, color: C.faint }); g.appendChild(lb); lb.x = 2; lb.y = y + 2; }
  }
  for (let i = 0; i < 7; i++) {
    const d = addD(ws, i);
    const hd = B('v', { cross: 'CENTER', gap: 2, name: 'Tap · ' + dShort(d), r: 8, fill: d === TODAY ? C.accSoft : null });
    fix(hd, CW - 2, TOP - 6);
    hd.primaryAxisAlignItems = 'CENTER';
    g.appendChild(hd); hd.x = G + i * CW + 1; hd.y = 0;
    A(hd, T(WD[dow(d)], { size: 10, color: C.sub }));
    A(hd, T(String(dd(d)), { size: 14, w: 's', color: d === TODAY ? C.acc : C.ink }));
    L(hd, inDays(d) ? calDay(pid, d) : toast(DRAWN_NOTE));
    const day = its.filter((x) => x.date === d);
    for (const it of day) {
      const k = kindStyle(it);
      const blk = figma.createFrame();
      blk.name = 'Tap · ' + line(it);
      blk.resize(CW - 2, Math.max(16, (it.end - it.start) / 60 * HH - 2));
      blk.x = G + i * CW + 1; blk.y = TOP + (it.start - H0 * 60) / 60 * HH + 1;
      blk.cornerRadius = 5; blk.fills = [solid(k.fill)]; blk.clipsContent = true;
      if (k.stroke) { blk.strokes = [solid(k.stroke)]; blk.strokeWeight = 1; if (k.dash) blk.dashPattern = [3, 2]; }
      g.appendChild(blk);
      const t = T(it.short, { size: 9, w: 's', color: k.ink, strike: !!it.cancelled });
      blk.appendChild(t); t.x = 3; t.y = 2; t.resize(CW - 8, Math.max(10, blk.height - 4)); t.textAutoResize = 'NONE';
      L(blk, item(pid, it.id));
    }
  }
}

function calDay(pid, date, extra) {
  const id = vid(pid, 'day', date, 'all', extra);
  return ref(id, () => {
    const { body } = screen(id, { name: `${WHO[pid]} · Calendar · Day ${dShort(date)}${extra ? ' · after booking' : ''}`, title: 'Calendar', big: true, right: calRight(pid), tabs: pid, active: 'cal', group: grp(pid, 'Days & months'), note: extra ? 'After booking, the new session shows on the calendar right away, on the right day.' : calNote(pid, 'day') });
    if (extra) banner(body, 'You’re booked. Here it is.');
    calTop(body, pid, 'day', 'all', 0);
    navRow(body, dTitle(date),
      { to: date > D0 ? calDay(pid, addD(date, -1)) : toast(DRAWN_NOTE) },
      { to: date < DAYS_END ? calDay(pid, addD(date, 1)) : toast(DRAWN_NOTE) },
      date === TODAY ? null : calDay(pid, TODAY));
    const its = itemsFor(pid, 'all', extra).filter((x) => x.date === date);
    if (!its.length) para(body, 'Nothing on this day.');
    dayGrid(body, pid, its);
  });
}

function dayGrid(p, pid, its) {
  const HH = 48, G = 40, GW = 358, H0 = 7, H1 = 21;
  const g = figma.createFrame();
  g.name = 'Day grid'; g.fills = []; g.clipsContent = true;
  g.resize(GW, (H1 - H0) * HH + 8);
  p.appendChild(g);
  for (let h = H0; h <= H1; h++) {
    const y = 4 + (h - H0) * HH;
    const ln = figma.createRectangle(); ln.resize(GW - G, 1); ln.x = G; ln.y = y; ln.fills = [solid(C.line)]; g.appendChild(ln);
    if (h < H1) { const lb = T(tm(h * 60), { size: 10, color: C.faint }); g.appendChild(lb); lb.x = 0; lb.y = y + 2; }
  }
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
    const blk = B('v', { gap: 2, pad: [6, 8], r: 8, fill: k.fill, stroke: k.stroke, dash: k.dash, name: 'Tap · ' + line(it) });
    fix(blk, LW - 4, Math.max(26, (it.end - it.start) / 60 * HH - 3));
    blk.clipsContent = true;
    g.appendChild(blk); blk.x = G + 2 + lane * LW; blk.y = 5 + (it.start - H0 * 60) / 60 * HH;
    A(blk, T(line(it), { size: 13, w: 's', color: k.ink, strike: !!it.cancelled, lh: 17 }), { fill: true });
    A(blk, T(`${tmr(it.start, it.end)} · ${cardSub(it)}`, { size: 11, color: C.sub }), { fill: true });
    L(blk, item(pid, it.id));
  }
}

function calMonth(pid, ym, extra) {
  const id = vid(pid, 'month', ym, 'all', extra);
  return ref(id, () => {
    const [y, m] = ym.split('-').map(Number);
    const { body } = screen(id, { name: `${WHO[pid]} · Calendar · ${MOL[m - 1]} ${y}${extra ? ' · after adding' : ''}`, title: 'Calendar', big: true, right: calRight(pid), tabs: pid, active: 'cal', group: grp(pid, 'Days & months'), note: calNote(pid, 'month') });
    if (extra) banner(body, 'Added. It’s on your calendar.');
    calTop(body, pid, 'month', 'all', 0);
    const ML = monthsFor(pid), i = ML.indexOf(ym), full = ML === MONTHS;
    navRow(body, `${MOL[m - 1]} ${y}`,
      i === 0 ? { to: toast(full ? 'The calendar starts in September 2026.' : MONTH_NOTE), dim: full } : { to: calMonth(pid, ML[i - 1]) },
      i === ML.length - 1 ? { to: toast(full ? 'The calendar ends in May 2027.' : MONTH_NOTE), dim: full } : { to: calMonth(pid, ML[i + 1]) },
      ym === '2026-11' ? null : calMonth(pid, '2026-11'));
    const hdr = A(body, B('h', { name: 'Weekdays' }), { fill: true });
    for (const w of WD) A(hdr, T(w, { size: 11, color: C.sub, align: 'CENTER' }), { fill: true });
    const first = `${y}-${pad2(m)}-01`;
    let d = addD(first, -dow(first));
    const its = itemsFor(pid, 'all', extra);
    for (let wk = 0; wk < 6; wk++) {
      if (wk > 0 && mon(d) !== m - 1) break;
      const r = A(body, B('h', { gap: 2, name: 'Week' }), { fill: true });
      for (let k = 0; k < 7; k++) {
        const inMonth = mon(d) === m - 1;
        const cell = A(r, B('v', { gap: 4, pad: [4, 2], cross: 'CENTER', r: 8, fill: d === TODAY ? C.accSoft : null, name: inMonth ? 'Tap · ' + dShort(d) : 'blank' }), { fill: true });
        cell.minHeight = 54;
        if (inMonth) {
          A(cell, T(String(dd(d)), { size: 13, w: d === TODAY ? 's' : 'r', color: d === TODAY ? C.acc : C.ink }));
          const day = its.filter((x) => x.date === d);
          const dots = A(cell, B('h', { gap: 2 }));
          for (const it of day.slice(0, 3)) { const dot = figma.createEllipse(); dot.resize(6, 6); dot.fills = [solid(kindStyle(it).ink)]; dots.appendChild(dot); }
          if (day.length > 3) A(dots, T('+', { size: 9, color: C.sub }));
          L(cell, inDays(d) ? calDay(pid, d) : day.length ? toast(DRAWN_NOTE) : toast('Nothing on this day.'));
        }
        d = addD(d, 1);
      }
    }
  });
}
