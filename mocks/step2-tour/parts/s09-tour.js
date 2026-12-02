const TOUR = new Set([
  'start',
  'a:p:day:2026-11-30:all:', 'a:p:day:2026-11-30:all:venmo', 'a:p:week:0:all:', 'a:p:list:0:all:',
  'a:phone:item:jd@2026-12-01', 'a:phone:form:new', 'a:phone:tab:students', 'a:phone:tab:chat', 'a:phone:tab:find', 'a:phone:tab:me',
  'a:phone:plus', 'a:phone:movesh:jd@2026-12-01', 'a:phone:movepv:jd@2026-12-01', 'a:phone:cday:2026-12-01', 'a:phone:add:jd', 'a:phone:came:aces@2026-11-29',
  'd:p:list:0:all:', 'd:p:list:0:all:move', 'd:p:list:0:noah:', 'd:p:list:0:leo:', 'd:phone:item:jd@2026-12-01', 'd:phone:tab:me',
  'd:phone:cant:jd@2026-12-01', 'd:phone:pick:jd', 'd:phone:move:jd:0', 'd:phone:move:jd:1', 'd:phone:move:jd:2', 'd:phone:cancel:jd@2026-12-01',
  'm:p:list:0:all:', 'm:phone:item:pmaya@2026-11-30', 'm:phone:cant:pmaya@2026-11-30', 'm:phone:cancel:pmaya@2026-11-30',
  's:p:day:2026-11-30:all:',
  'nc:p:day:2026-11-30:all:',
  'a:w:week:0:all:',
]);
const SKIP = new Set();
const NOT_IN_TOUR = 'This short tour doesn’t include that screen.';
const HERE = 'You’re on this screen.';

function ref(id, build) {
  if (!id.startsWith('toast:') && !TOUR.has(id)) { SKIP.add(id); return id; }
  if (!REG.has(id)) { REG.set(id, { build, node: null }); QUEUE.push(id); }
  return id;
}

function startPage() {
  const id = 'start';
  return ref(id, () => {
    const f = B('v', { gap: 16, pad: [48, 64], fill: C.white, name: 'Start here · who sees which tabs' });
    fix(f, WW, WH);
    A(f, T('Step 2: tabs and calendar (short tour)', { size: 32, w: 'b' }), { fill: true });
    A(f, T('Today in the mock is Monday, Nov 30, 2026, 4:25 PM. Each line says exactly which tabs that person sees. Tap iPhone to open their calendar. The website is shown once, for Alex, because it only differs in layout.', { size: 16, color: C.sub, lh: 24 }), { fill: true });
    for (const pid of PIDS) {
      const r = A(f, B('h', { gap: 12, pad: [12, 16], stroke: C.line, r: 12, name: 'Person ' + pid }), { fill: true });
      A(r, T(TAB_LINE[pid], { size: 16, w: 'm', lh: 22 }), { fill: true });
      if (pid === 'np') { A(r, T('Same screens as Maya', { size: 13, color: C.sub })); continue; }
      mini(r, 'iPhone', tabRoot(pid, 'cal', 'phone'));
      if (pid === 'a') mini(r, 'Website', tabRoot(pid, 'cal', 'web'), true);
    }
    A(f, T('Kids have no login. Everything about a kid goes to the parent’s account.', { size: 15, color: C.ink, lh: 22 }), { fill: true });
    A(f, T('Not in this step: Students (step 3), Chat (step 4), Find (step 6) and Money (step 8) are placeholders. Taps that lead outside this tour show a short message.', { size: 15, color: C.sub, lh: 22 }), { fill: true });
    place(id, f, 'Start here', null);
    return f;
  });
}

function topOf(n) { let x = n; while (x.parent && x.parent.type !== 'PAGE') x = x.parent; return x; }

function resolveLink(node, to) {
  if (to === 'BACK' || to === 'CLOSE') return to;
  const key = typeof to === 'string' ? to : to.ov || to.swap;
  if (SKIP.has(key)) return to.swap ? swapToast(NOT_IN_TOUR) : toast(NOT_IN_TOUR);
  if (typeof to === 'string') { const r = REG.get(to); if (r && r.node && r.node === topOf(node)) return toast(HERE); }
  return to;
}

function ready(to) {
  if (to === 'BACK' || to === 'CLOSE') return true;
  const key = typeof to === 'string' ? to : to.ov || to.swap;
  const r = REG.get(key);
  return !!(r && r.node);
}

async function main() {
  const fails = [];
  await Promise.all(Object.values(F).map((f) => figma.loadFontAsync(f)));
  PAGE = figma.createPage(); PAGE.name = 'Step 2 · short tour';
  PARTS = figma.createPage(); PARTS.name = 'Parts';
  await figma.setCurrentPageAsync(PAGE);
  for (const k of Object.keys(BTN_STYLE)) makeBtn(k);
  await makeOpt('radio'); await makeOpt('check');
  toast(NOT_IN_TOUR); toast(HERE);
  const starts = [['Start here', startPage()], ['Coach Alex · iPhone', tabRoot('a', 'cal', 'phone')], ['Dave (parent) · iPhone', tabRoot('d', 'cal', 'phone')], ['Maya (player) · iPhone', tabRoot('m', 'cal', 'phone')], ['Sam (hitting partner) · iPhone', tabRoot('s', 'cal', 'phone')], ['New coach · iPhone', tabRoot('nc', 'cal', 'phone')], ['Coach Alex · Website', tabRoot('a', 'cal', 'web')]];
  let pending = [], built = 0, linked = 0;
  const connect = async () => {
    const keep = [];
    for (const [node, raw] of pending) {
      const to = resolveLink(node, raw);
      if (!ready(to)) { keep.push([node, raw]); continue; }
      try { await node.setReactionsAsync([reaction(to)]); linked++; } catch (e) { fails.push(`${node.name}: ${e && e.message ? e.message : e}`); }
    }
    pending = keep;
  };
  while (QUEUE.length) {
    const id = QUEUE.shift();
    const before = LINKS.length;
    try { REG.get(id).build(id); built++; } catch (e) { fails.push(`build ${id}: ${e && e.message ? e.message : e}`); continue; }
    pending = pending.concat(LINKS.slice(before));
    await connect();
    if (built % 5 === 0) { figma.notify(`Building… ${built} frames, ${linked} taps connected`, { timeout: 1200 }); await new Promise((r) => setTimeout(r, 0)); }
  }
  await connect();
  for (const [node] of pending) fails.push(`never connected: ${node.name}`);
  layout();
  PAGE.flowStartingPoints = starts.filter(([, id]) => REG.get(id) && REG.get(id).node).map(([name, id]) => ({ nodeId: REG.get(id).node.id, name }));
  figma.viewport.scrollAndZoomIntoView([REG.get('start').node]);
  const screens = PLACED.filter((p) => p.group !== 'Pop-up messages' && !/Pop-ups$/.test(p.group)).length;
  const pops = PLACED.length - screens;
  figma.closePlugin(fails.length ? `Done with ${fails.length} problem(s): ${screens} screens, ${pops} pop-ups and messages, ${linked} taps. First problem: ${fails[0]}` : `Done: ${screens} screens, ${pops} pop-ups and messages, ${linked} taps connected. Press Present.`);
}

main().catch((e) => { console.error(e); figma.closePlugin('Something went wrong: ' + (e && e.message ? e.message : String(e))); });
