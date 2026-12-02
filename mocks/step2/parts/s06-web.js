const WSIDE = 232, WGW = WW - WSIDE - 64;

function webScreen(id, o) {
  const P = PEOPLE[o.pid];
  const f = figma.createFrame();
  f.name = o.name;
  f.resize(WW, WH);
  f.layoutMode = 'HORIZONTAL';
  f.primaryAxisSizingMode = 'FIXED';
  f.counterAxisSizingMode = 'FIXED';
  f.fills = [solid(C.white)];
  f.clipsContent = true;
  const side = A(f, B('v', { gap: 4, pad: [24, 16, 24, 16], fill: C.soft, name: 'Sidebar' }));
  side.counterAxisSizingMode = 'FIXED'; side.resize(WSIDE, WH);
  side.layoutSizingVertical = 'FILL';
  A(side, T('Vamoverse', { size: 20, w: 'b' }));
  A(side, B('v', { pad: [8, 0] }));
  for (const t of P.tabs) {
    const on = t === o.active;
    const it = A(side, B('h', { gap: 10, pad: [9, 12], r: 10, fill: on ? C.white : null, name: 'Tap · tab ' + TABS[t][0] }), { fill: true });
    A(it, icon(TABS[t][1], on ? C.acc : C.sub, 20));
    A(it, T(TABS[t][0], { size: 15, w: on ? 's' : 'm', color: on ? C.acc : C.ink }), { fill: true });
    const b = tabBadge(o.pid, t);
    if (b) A(it, pill(String(b)));
    L(it, tabRoot(o.pid, t, 'web'));
  }
  const sp = A(side, B('v', { name: 'space' }), { fill: true }); sp.layoutGrow = 1;
  const me = A(side, B('h', { gap: 10 }), { fill: true });
  A(me, avatar(P.name, 32));
  const mv = A(me, B('v', { gap: 0 }), { fill: true });
  A(mv, T(P.name, { size: 13, w: 's' }), { fill: true });
  A(mv, T(P.role, { size: 12, color: C.sub }), { fill: true });
  const main = A(f, B('v', { gap: 14, pad: [24, 32, 40, 32], name: 'Main' }));
  main.layoutSizingHorizontal = 'FILL';
  main.layoutSizingVertical = 'FILL';
  main.clipsContent = true;
  main.overflowDirection = 'VERTICAL';
  const head = A(main, B('h', { gap: 12, name: 'Header' }), { fill: true });
  if (o.back) { const bk = A(head, B('h', { gap: 2, pad: [6, 4], name: 'Tap · back' })); A(bk, icon('back', C.ink, 20)); A(bk, T(o.backLabel || 'Back', { size: 15, w: 'm' })); L(bk, 'BACK'); }
  const tt = A(head, B('v', { gap: 2 }), { fill: true });
  A(tt, T(o.title, { size: o.back ? 22 : 28, w: 'b' }), { fill: true });
  if (o.sub) A(tt, T(o.sub, { size: 14, color: C.sub }), { fill: true });
  if (o.head) o.head(head);
  place(id, f, o.group, o.note);
  return { f, body: main, head };
}

function webSheet(id, o, build) {
  ref(id, () => {
    const f = overlayBase(id, 'Pop-up · ' + o.title, true);
    const top = A(f, B('v', { name: 'Tap · close' }), { fill: true }); top.layoutGrow = 1; L(top, 'CLOSE');
    const c = A(f, B('v', { gap: 10, pad: 22, fill: C.white, r: 16, name: 'Pop-up' }));
    c.counterAxisSizingMode = 'FIXED'; c.resize(480, 100); c.primaryAxisSizingMode = 'AUTO';
    A(c, T(o.title, { size: 18, w: 's' }), { fill: true });
    if (o.text) A(c, T(o.text, { size: 14, color: C.sub, lh: 20 }), { fill: true });
    build(c);
    const bot = A(f, B('v', { name: 'Tap · close' }), { fill: true }); bot.layoutGrow = 1; L(bot, 'CLOSE');
    place(id, f, o.group, o.note);
    return f;
  });
  return { ov: id };
}

function webCal(pid, view, arg, filter = 'all', gone = '') {
  const id = `${pid}:w:${view}:${arg}:${filter}:${gone}`;
  return ref(id, () => {
    const P = PEOPLE[pid], isDef = view === P.webDef && arg === defArg(view) && filter === 'all' && !gone;
    const ws = view === 'week' ? addD(D0, 7 * arg) : null;
    const range = view === 'list' ? 'From today' : view === 'day' ? dTitle(arg) : view === 'week' ? `${MO[mon(ws)]} ${dd(ws)} – ${MO[mon(addD(ws, 6))]} ${dd(addD(ws, 6))}, 2026` : `${MOL[mon(arg + '-01')]} ${yr(arg + '-01')}`;
    let prev = null, next = null;
    if (view === 'day') { prev = arg > D0 ? webCal(pid, 'day', addD(arg, -1), filter) : toast(DAY_NOTE); next = arg < DAYS_END ? webCal(pid, 'day', addD(arg, 1), filter) : toast(DAY_NOTE); }
    if (view === 'week') { prev = arg === 0 ? toast(WEEK_NOTE) : webCal(pid, 'week', 0, filter); next = arg === 1 ? toast(WEEK_NOTE) : webCal(pid, 'week', 1, filter); }
    if (view === 'month') { prev = arg === '2026-11' ? toast(MONTH_NOTE) : webCal(pid, 'month', '2026-11', filter); next = arg === '2026-12' ? toast(MONTH_NOTE) : webCal(pid, 'month', '2026-12', filter); }
    const { body } = webScreen(id, {
      pid, active: 'cal', title: 'Calendar', sub: range, group: `${P.who} · Website`,
      name: `${P.who} · Website · Calendar · ${view} ${arg}${filter !== 'all' ? ' · ' + filter : ''}${gone ? ' · after ' + gone : ''}`,
      note: gone ? 'After tapping the button on a Needs you card: the card is gone and the badge drops by one.' : viewNote(pid, view, 'web'),
      head: (h) => {
        if (arg !== defArg(view)) mini(h, 'Today', webCal(pid, view, defArg(view), filter), true);
        if (prev) { const pv = A(h, B('h', { pad: 6, stroke: C.line, r: 8, name: 'Tap · previous' })); A(pv, icon('left', C.ink, 18)); L(pv, prev); }
        if (next) { const nx = A(h, B('h', { pad: 6, stroke: C.line, r: 8, name: 'Tap · next' })); A(nx, icon('right', C.ink, 18)); L(nx, next); }
        const sg = A(h, B('h', { gap: 0, name: 'Views wrap' }));
        sg.counterAxisSizingMode = 'AUTO'; sg.primaryAxisSizingMode = 'FIXED'; sg.resize(300, 36);
        seg(sg, VIEWS.map(([v, l]) => [l, v === view ? toast(`You’re on ${l}.`) : webCal(pid, v, defArg(v), filter), v === view]));
        if (P.plus) mini(h, '+ New', plusSheet(pid, 'web'));
      },
    });
    needsStrip(body, pid, { plat: 'web', gone, canDone: isDef, doneTo: (nid) => webCal(pid, view, arg, filter, nid) });
    if (P.chips) chips(body, P.chips.map(([k, l]) => [l, k === filter ? toast(`Showing ${l}.`) : webCal(pid, view, arg, k), k === filter]));
    const its = shown(pid, filter);
    const dayTo = (d, n) => d >= D0 && d <= DAYS_END ? webCal(pid, 'day', d, filter) : toast(n === 0 ? 'Nothing on this day.' : DAY_NOTE);
    if (P.empty) emptyState(body, pid, 'web');
    if (view === 'list' && !P.empty) {
      const col = A(body, B('v', { gap: 10, name: 'List' }));
      fixW(col, 720);
      for (let i = 0; i < 14; i++) {
        const d = addD(TODAY, i), day = its.filter((x) => x.date === d);
        if (!day.length && i > 0) continue;
        sec(col, dTitle(d));
        if (!day.length) para(col, 'Nothing today.');
        for (const it of day) entryCard(col, pid, it, 'web');
      }
      const later = its.filter((x) => x.date > addD(TODAY, 13));
      for (const it of later.slice(0, 4)) { sec(col, dTitle(it.date)); entryCard(col, pid, it, 'web'); }
      para(col, 'The list goes on, up to 12 months ahead.');
    } else if (view === 'day' && !P.empty) {
      const day = its.filter((x) => x.date === arg);
      if (!day.length) para(body, 'Nothing on this day.');
      else dayGrid(body, pid, day, WGW, 44, 'web');
    } else if (view === 'week') {
      weekGrid(body, pid, ws, its, WGW, 40, 'web', dayTo);
    } else if (view === 'month') {
      monthGrid(body, pid, arg, its, 'web', 96, dayTo);
    }
  });
}
