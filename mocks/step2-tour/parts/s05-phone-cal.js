const LEGEND = 'Colors: green = things I teach, blue = my own lessons, each kid has a color. Dashed = not confirmed yet (invite, waitlist, unpaid hold). Red line = clash.';
function viewNote(pid, view, plat) {
  const P = PEOPLE[pid];
  const start = plat === 'web' ? P.webDef : P.def;
  const base = {
    list: 'List: upcoming things grouped by day, from today on.',
    day: plat === 'web' ? 'Day: one day as a timeline.' : 'Day with a week strip on top. Tap a day in the strip to jump to it.',
    week: plat === 'web' ? 'Week: 7 columns.' : 'Week: 7 narrow columns. Readable, but tight on a phone, which is why coaches start on Day here.',
    month: 'Month: dots show busy days. Tap a day to open it.',
  }[view];
  const st = view === start ? ` ${P.role}s start here on ${plat === 'web' ? 'the website' : 'iPhone'}; after that the app remembers the last view.` : '';
  const ch = P.chips ? ` Chips (${P.chips.map((c) => c[1]).join(' · ')}) show only for people with more than one kind of thing.` : '';
  return `${base}${st}${ch} Needs you sits on top in every view; the Calendar badge counts only things waiting on you. ${LEGEND}`;
}

function dayGrid(p, pid, its, GW, HH, plat) {
  const G = 44, H0 = 7, H1 = 21;
  const g = figma.createFrame();
  g.name = 'Day grid'; g.fills = []; g.clipsContent = true;
  g.resize(GW, (H1 - H0) * HH + 8);
  p.appendChild(g);
  for (let h = H0; h <= H1; h++) {
    const y = 4 + (h - H0) * HH;
    const ln = figma.createRectangle(); ln.resize(GW - G, 1); ln.x = G; ln.y = y; ln.fills = [solid(C.line)]; g.appendChild(ln);
    if (h < H1) { const lb = T(tm(h * 60), { size: 10, color: C.faint }); g.appendChild(lb); lb.x = 0; lb.y = y + 2; }
  }
  if (its.length && its[0].date === TODAY) { const nl = figma.createRectangle(); nl.resize(GW - G, 2); nl.x = G; nl.y = 4 + (NOWMIN - H0 * 60) / 60 * HH; nl.fills = [solid(C.red)]; nl.name = 'Now'; g.appendChild(nl); }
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
    const blk = B('v', { gap: 2, pad: [6, 8], r: 8, fill: k.fill, stroke: k.stroke, dash: k.dash, name: 'Tap · ' + entryTitle(it) });
    fix(blk, LW - 4, Math.max(28, (it.end - it.start) / 60 * HH - 3));
    blk.clipsContent = true;
    g.appendChild(blk); blk.x = G + 2 + lane * LW; blk.y = 5 + (it.start - H0 * 60) / 60 * HH;
    const top = A(blk, B('h', { gap: 6, cross: 'MIN' }), { fill: true });
    A(top, T(entryTitle(it), { size: 13, w: 's', color: k.ink, lh: 17 }), { fill: true });
    const tag = payTag(pid, it);
    if (tag) tagPill(top, tag);
    A(blk, T(`${tmr(it.start, it.end)} · ${entrySub(it)}`, { size: 11, color: C.sub, lh: 15 }), { fill: true });
    const st = stateLine(pid, it), cl = clashOf(pid, it);
    if (st) A(blk, T(st, { size: 11, w: 'm', color: k.ink, lh: 15 }), { fill: true });
    if (cl) A(blk, T(cl, { size: 11, w: 's', color: C.red, lh: 15 }), { fill: true });
    L(blk, item(pid, it.id, plat));
  }
}

function weekGrid(p, pid, ws, its, GW, HH, plat, dayTo) {
  const TOP = 46, G = 32, CW = (GW - G) / 7, H0 = 7, H1 = 21, wide = CW > 100;
  const g = figma.createFrame();
  g.name = 'Week grid'; g.fills = []; g.clipsContent = true;
  g.resize(GW, TOP + (H1 - H0) * HH + 4);
  p.appendChild(g);
  for (let h = H0; h <= H1; h++) {
    const y = TOP + (h - H0) * HH;
    const ln = figma.createRectangle(); ln.resize(GW - G, 1); ln.x = G; ln.y = y; ln.fills = [solid(C.line)]; g.appendChild(ln);
    if (h < H1) { const lb = T(h === 12 ? '12p' : h > 12 ? `${h - 12}p` : `${h}a`, { size: 10, color: C.faint }); g.appendChild(lb); lb.x = 2; lb.y = y + 2; }
  }
  for (let i = 0; i < 7; i++) {
    const d = addD(ws, i);
    const hd = B(wide ? 'h' : 'v', { cross: 'CENTER', gap: wide ? 6 : 2, name: 'Tap · ' + dShort(d), r: 8, fill: d === TODAY ? C.accSoft : null });
    fix(hd, CW - 2, TOP - 6);
    hd.primaryAxisAlignItems = 'CENTER';
    g.appendChild(hd); hd.x = G + i * CW + 1; hd.y = 0;
    A(hd, T(WD[dow(d)], { size: wide ? 13 : 10, color: C.sub }));
    A(hd, T(String(dd(d)), { size: wide ? 16 : 14, w: 's', color: d === TODAY ? C.acc : C.ink }));
    L(hd, dayTo(d));
    for (const it of its.filter((x) => x.date === d)) {
      const k = kindStyle(it), cl = clashOf(pid, it);
      const blk = figma.createFrame();
      blk.name = 'Tap · ' + entryTitle(it);
      blk.resize(CW - 3, Math.max(18, (it.end - it.start) / 60 * HH - 2));
      blk.x = G + i * CW + 1; blk.y = TOP + (it.start - H0 * 60) / 60 * HH + 1;
      blk.cornerRadius = 5; blk.fills = [solid(k.fill)]; blk.clipsContent = true;
      if (k.stroke || cl) { blk.strokes = [solid(cl ? C.red : k.stroke)]; blk.strokeWeight = cl ? 2 : 1; if (k.dash) blk.dashPattern = [3, 2]; }
      g.appendChild(blk);
      const txt = wide ? `${tm(it.start)} ${entryShort(it)}${payTag(pid, it) ? ' · ' + payTag(pid, it) : ''}` : entryShort(it);
      const t = T(txt, { size: wide ? 11 : 9, w: 's', color: k.ink });
      blk.appendChild(t); t.x = 4; t.y = 2; t.resize(CW - 10, Math.max(10, blk.height - 4)); t.textAutoResize = 'NONE';
      L(blk, item(pid, it.id, plat));
    }
  }
}

function monthGrid(p, pid, ym, its, plat, cellMin, dayTo) {
  const [y, m] = ym.split('-').map(Number), web = plat === 'web';
  const hdr = A(p, B('h', { name: 'Weekdays' }), { fill: true });
  for (const w of WD) A(hdr, T(w, { size: 11, color: C.sub, align: 'CENTER' }), { fill: true });
  const first = `${y}-${pad2(m)}-01`;
  let d = addD(first, -dow(first));
  for (let wk = 0; wk < 6; wk++) {
    if (wk > 0 && mon(d) !== m - 1) break;
    const r = A(p, B('h', { gap: 2, name: 'Week' }), { fill: true });
    for (let k = 0; k < 7; k++) {
      const inMonth = mon(d) === m - 1;
      const day = inMonth ? its.filter((x) => x.date === d) : [];
      const cell = A(r, B('v', { gap: 3, pad: [4, 4], cross: web ? 'MIN' : 'CENTER', r: 8, fill: d === TODAY ? C.accSoft : null, stroke: web ? C.line : null, name: inMonth ? 'Tap · ' + dShort(d) : 'blank' }), { fill: true });
      cell.minHeight = cellMin;
      if (inMonth) {
        A(cell, T(String(dd(d)), { size: 13, w: d === TODAY ? 's' : 'r', color: d === TODAY ? C.acc : C.ink }));
        if (web) {
          for (const it of day.slice(0, 3)) { const k = kindStyle(it); const t = A(cell, B('h', { pad: [1, 4], r: 4, fill: k.fill, stroke: k.stroke, dash: k.dash }), { fill: true }); A(t, T(`${tm(it.start)} ${entryShort(it)}`, { size: 10, w: 'm', color: k.ink }), { fill: true }); }
          if (day.length > 3) A(cell, T(`+${day.length - 3} more`, { size: 10, color: C.sub }));
        } else {
          const dots = A(cell, B('h', { gap: 2 }));
          for (const it of day.slice(0, 3)) { const dot = figma.createEllipse(); dot.resize(6, 6); dot.fills = [solid(kindStyle(it).ink)]; dots.appendChild(dot); }
          if (day.length > 3) A(dots, T('+', { size: 9, color: C.sub }));
        }
        L(cell, dayTo(d, day.length));
      }
      d = addD(d, 1);
    }
  }
}

function navRow(p, label, prevTo, nextTo) {
  const r = A(p, B('h', { gap: 4, name: 'Range' }), { fill: true });
  const pv = A(r, B('h', { pad: 6, name: 'Tap · previous' })); A(pv, icon('left', C.ink)); L(pv, prevTo);
  A(r, T(label, { size: 15, w: 's', align: 'CENTER' }), { fill: true });
  const nx = A(r, B('h', { pad: 6, name: 'Tap · next' })); A(nx, icon('right', C.ink)); L(nx, nextTo);
  return r;
}

function emptyState(p, pid, plat) {
  if (PEOPLE[pid].plus) {
    const c = card(p, { gap: 8, fill: C.soft, stroke: false, name: 'Setup checklist' });
    A(c, T('Get set up', { size: 15, w: 's' }), { fill: true });
    row(c, '1. How you get paid', 'Card, Venmo, Zelle, cash', toast('Opens Getting paid in Me.'));
    row(c, '2. Add your first lesson time', null, lessonForm(pid, plat));
    row(c, '3. Share your link', null, toast(plat === 'web' ? 'Link copied. Paste it anywhere.' : 'Opens your phone’s share menu with your page link.'));
    para(p, 'Nothing on your calendar yet.', { color: C.ink, w: 'm' });
    textBtn(p, 'Add your first lesson time →', lessonForm(pid, plat));
  } else {
    para(p, 'Nothing booked yet.', { color: C.ink, w: 'm' });
    textBtn(p, 'Find a coach →', tabRoot(pid, 'find', plat));
  }
}

function cal(pid, view, arg, filter = 'all', gone = '') {
  const id = `${pid}:p:${view}:${arg}:${filter}:${gone}`;
  return ref(id, () => {
    const P = PEOPLE[pid], isDef = view === P.def && arg === defArg(view) && filter === 'all' && !gone;
    const lbl = view === 'list' ? 'List' : view === 'day' ? `Day ${dShort(arg)}` : view === 'week' ? `Week ${arg ? 'Dec 6' : 'Nov 29'}` : MOL[mon(arg + '-01')];
    const right = arg !== defArg(view) ? [{ text: 'Today', to: cal(pid, view, defArg(view), filter) }] : [];
    const { f, body } = screen(id, { name: `${P.who} · iPhone · Calendar · ${lbl}${filter !== 'all' ? ' · ' + filter : ''}${gone ? ' · after ' + gone : ''}`, title: 'Calendar', big: true, right, tabs: pid, active: 'cal', group: `${P.who} · iPhone`, note: gone ? 'After tapping the button on a Needs you card: the card is gone and the badge drops by one.' : viewNote(pid, view, 'phone') });
    needsStrip(body, pid, { plat: 'phone', gone, canDone: isDef, doneTo: (nid) => cal(pid, view, arg, filter, nid) });
    seg(body, VIEWS.map(([v, l]) => [l, v === view ? toast(`You’re on ${l}.`) : cal(pid, v, defArg(v), filter), v === view]));
    if (P.chips) chips(body, P.chips.map(([k, l]) => [l, k === filter ? toast(`Showing ${l}.`) : cal(pid, view, arg, k), k === filter]));
    const its = shown(pid, filter);
    const dayTo = (d, n) => d >= D0 && d <= DAYS_END ? cal(pid, 'day', d, filter) : toast(n === 0 ? 'Nothing on this day.' : DAY_NOTE);
    if (view === 'list') {
      if (P.empty) emptyState(body, pid, 'phone');
      else {
        for (let i = 0; i < 14; i++) {
          const d = addD(TODAY, i), day = its.filter((x) => x.date === d);
          if (!day.length && i > 0) continue;
          sec(body, dTitle(d));
          if (!day.length) para(body, 'Nothing today.');
          for (const it of day) entryCard(body, pid, it, 'phone');
        }
        const later = its.filter((x) => x.date > addD(TODAY, 13));
        for (const it of later.slice(0, 4)) { sec(body, dTitle(it.date)); entryCard(body, pid, it, 'phone'); }
        para(body, 'The list goes on, up to 12 months ahead.');
      }
    } else if (view === 'day') {
      const strip = A(body, B('h', { gap: 0, name: 'Week strip' }), { fill: true });
      const pv = A(strip, B('h', { pad: 4, name: 'Tap · previous week' })); A(pv, icon('left', C.ink, 18)); L(pv, toast(DAY_NOTE));
      for (let i = 0; i < 7; i++) {
        const d = addD(D0, i), on = d === arg, n = its.filter((x) => x.date === d).length;
        const c = A(strip, B('v', { gap: 2, pad: [6, 0], r: 10, cross: 'CENTER', fill: on ? C.dark : d === TODAY ? C.accSoft : null, name: 'Tap · ' + dShort(d) }), { fill: true });
        A(c, T(WD[dow(d)][0], { size: 11, color: on ? C.white : C.sub }));
        A(c, T(String(dd(d)), { size: 15, w: 's', color: on ? C.white : d === TODAY ? C.acc : C.ink }));
        A(c, T(n ? '•' : ' ', { size: 12, w: 'b', color: on ? C.white : C.acc }));
        L(c, on ? toast(`You’re on ${dShort(d)}.`) : cal(pid, 'day', d, filter));
      }
      const nx = A(strip, B('h', { pad: 4, name: 'Tap · next week' })); A(nx, icon('right', C.ink, 18)); L(nx, toast(DAY_NOTE));
      navRow(body, dTitle(arg), arg > D0 ? cal(pid, 'day', addD(arg, -1), filter) : toast(DAY_NOTE), arg < DAYS_END ? cal(pid, 'day', addD(arg, 1), filter) : toast(DAY_NOTE));
      const day = its.filter((x) => x.date === arg);
      if (P.empty) emptyState(body, pid, 'phone');
      else if (!day.length) para(body, 'Nothing on this day.');
      else dayGrid(body, pid, day, 358, 52, 'phone');
    } else if (view === 'week') {
      const ws = addD(D0, 7 * arg), we = addD(ws, 6);
      navRow(body, `${MO[mon(ws)]} ${dd(ws)} – ${MO[mon(we)]} ${dd(we)}, ${yr(we)}`, arg === 0 ? toast(WEEK_NOTE) : cal(pid, 'week', 0, filter), arg === 1 ? toast(WEEK_NOTE) : cal(pid, 'week', 1, filter));
      if (P.empty) emptyState(body, pid, 'phone');
      weekGrid(body, pid, ws, its, 358, 34, 'phone', dayTo);
    } else {
      navRow(body, `${MOL[mon(arg + '-01')]} ${yr(arg + '-01')}`, arg === '2026-11' ? toast(MONTH_NOTE) : cal(pid, 'month', '2026-11', filter), arg === '2026-12' ? toast(MONTH_NOTE) : cal(pid, 'month', '2026-12', filter));
      if (P.empty) emptyState(body, pid, 'phone');
      monthGrid(body, pid, arg, its, 'phone', 54, dayTo);
    }
    if (P.plus) {
      const fab = B('h', { main: 'CENTER', cross: 'CENTER', fill: C.dark, r: 28, name: 'Tap · +' });
      fix(fab, 56, 56);
      f.appendChild(fab);
      fab.layoutPositioning = 'ABSOLUTE';
      fab.x = W - 72; fab.y = H - 84 - 72;
      A(fab, icon('plus', C.white, 26));
      L(fab, plusSheet(pid, 'phone'));
    }
  });
}
