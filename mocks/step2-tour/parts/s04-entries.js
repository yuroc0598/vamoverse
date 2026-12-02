const DAY_NOTE = 'This mock draws single days for Nov 29 – Dec 5 only. The real calendar goes 12 months back and 12 months ahead.';
const WEEK_NOTE = 'This mock draws two weeks, Nov 29 – Dec 12. The real calendar goes 12 months back and 12 months ahead.';
const MONTH_NOTE = 'This mock draws November and December 2026. The real calendar goes 12 months back (to November 2025) and 12 months ahead (to November 2027).';
const VIEWS = [['list', 'List'], ['day', 'Day'], ['week', 'Week'], ['month', 'Month']];
const defArg = (v) => v === 'day' ? TODAY : v === 'week' ? 0 : v === 'month' ? '2026-11' : 0;

function studentName(r) { return STU[r].name; }
function unpaidFor(pid, it) { return (pid === 'm' && it.s.key === 'pmaya' && it.date === TODAY) || (pid === 'd' && it.s.key === 'camp'); }
function payTag(pid, it) {
  const s = it.s;
  if (it.side === 'teach') {
    if (s.kind === 'camp' || it.state === 'invite') return null;
    const n = s.roster.filter((r) => STU[r].unpaid).length;
    if (s.cap === 1) return n ? 'Not paid' : 'Paid';
    return n ? `${n} not paid` : null;
  }
  if (it.state) return it.state === 'moved' ? (unpaidFor(pid, it) ? 'Not paid' : 'Paid') : null;
  if (s.payAtCourt) return 'Pay at court';
  return unpaidFor(pid, it) ? 'Not paid' : 'Paid';
}
function stateLine(pid, it) {
  if (it.state === 'invite') return it.side === 'teach' ? 'Invite sent · waiting for Maya' : 'Invite · waiting for you';
  if (it.state === 'wait') return `Waitlist · you’re #${it.pos}`;
  if (it.state === 'held') return HOLD_LINE;
  if (it.moved) return it.side === 'teach' ? `Moved from ${it.moved.was}` : `Moved from ${it.moved.was} · OK?`;
  return null;
}
function entryTitle(it) {
  const s = it.s;
  const what = s.kind === 'camp' ? `${s.what} day ${it.day}` : s.what;
  if (it.side === 'kid') return `${it.kid} · ${what}`;
  if (it.side === 'teach') {
    if (s.cap === 1) return `${what} · ${studentName(s.roster[0])}`;
    return `${what} ${s.roster.length}/${s.cap}`;
  }
  return what;
}
function entryWho(it) { return it.side === 'teach' ? null : COACHES[it.s.coach].call; }
function entrySub(it) { return [it.s.where, entryWho(it)].filter(Boolean).join(' · '); }
function entryShort(it) { return it.side === 'kid' ? `${it.kid === 'Noah and Leo' ? 'Kids' : it.kid} · ${it.s.short}` : it.s.short; }
function kindStyle(it) {
  let fill = C.mine, ink = C.mineInk;
  if (it.side === 'teach') { fill = C.teach; ink = C.teachInk; }
  if (it.side === 'kid') { if (it.f === 'leo') { fill = C.leo; ink = C.leoInk; } else { fill = C.kid; ink = C.kidInk; } }
  if (it.state === 'wait' || it.state === 'invite' || it.state === 'held') return { fill: C.white, ink, stroke: ink, dash: true };
  return { fill, ink };
}
function tagPill(p, text) {
  const warn = /not paid/i.test(text);
  const t = A(p, B('h', { pad: [2, 7], r: 8, fill: warn ? '#fde8e8' : C.white, name: 'Pay tag' }));
  A(t, T(text, { size: 11, w: 's', color: warn ? C.red : C.sub }));
  return t;
}

function entryCard(p, pid, it, plat) {
  const k = kindStyle(it);
  const c = A(p, B('h', { gap: 10, pad: [10, 12], fill: k.fill, stroke: k.stroke, dash: k.dash, r: 12, name: 'Tap · ' + entryTitle(it), cross: 'MIN' }), { fill: true });
  const tc = A(c, B('v', { gap: 1 }));
  fixW(tc, 64);
  A(tc, T(tm(it.start), { size: 13, w: 's', color: k.ink }));
  A(tc, T(tm(it.end), { size: 12, color: k.ink }));
  const v = A(c, B('v', { gap: 3 }), { fill: true });
  const top = A(v, B('h', { gap: 6, cross: 'MIN' }), { fill: true });
  A(top, T(entryTitle(it), { size: 14, w: 's', color: k.ink, lh: 19 }), { fill: true });
  const tag = payTag(pid, it);
  if (tag) tagPill(top, tag);
  A(v, T(entrySub(it), { size: 12, color: C.sub, lh: 16 }), { fill: true });
  const st = stateLine(pid, it);
  if (st) A(v, T(st, { size: 12, w: 'm', color: k.ink, lh: 16 }), { fill: true });
  const cl = clashOf(pid, it);
  if (cl) A(v, T(cl, { size: 12, w: 's', color: C.red, lh: 16 }), { fill: true });
  L(c, item(pid, it.id, plat));
  return c;
}

function needsOf(pid) {
  const N = {
    a: [
      { id: 'venmo', text: 'Sarah Patel says she paid $35 by Venmo for Ava’s Junior Development. Did you get it?', item: 'jd@2026-12-01', btns: [['Yes, got it', 'done'], ['Not yet', 'Sarah is told you haven’t got it yet.']], done: 'Done. Ava’s spot shows as paid.' },
      { id: 'join', text: 'Ken Ito (UTR 5.2) asked to join Adult Advanced Group (UTR 6–8)', item: 'adv@2026-11-30', btns: [['Let him in', 'done'], ['No', 'Ken is told there’s no spot for him.']], done: 'Done. Ken is in, and he’s told.' },
      { id: 'came', text: 'Who came to Sunday’s Little Aces?', item: 'aces@2026-11-29', btns: [['Everyone came', 'done'], ['Mark who didn’t', 'whocame']], done: 'Done. Everyone marked as came.' },
    ],
    d: [
      { id: 'move', text: 'Alex moved Noah’s Tuesday group to 4:30. OK?', item: 'jd@2026-12-01', btns: [['OK', 'done'], ['Can’t make it', 'cant']], done: 'Done. Alex is told it works for Noah.' },
      { id: 'pay', text: 'Pay $450 for Winter Junior Camp (Noah, Leo)', item: 'camp@2026-12-21', btns: [['Pay', 'Opens payment for both kids.']] },
    ],
    m: [
      { id: 'held', text: 'Finish paying for Fri’s Cardio Tennis. Your spot is held until 4:35 PM.', item: 'cardio@2026-12-04', btns: [['Finish paying', 'Opens payment. Once paid, the spot is yours.']] },
      { id: 'inv', text: 'Alex invited you to Thu 7:00 PM private lesson', item: 'inv@2026-12-03', btns: [['Accept', 'done'], ['No thanks', 'Alex is told you said no thanks.']], done: 'Done. It’s on your calendar. Alex is told.' },
    ],
    s: [
      { id: 'venmo', text: 'Ken says he paid $60 by Venmo for Tue’s hitting. Did you get it?', item: 'sken@2026-12-01', btns: [['Yes, got it', 'done'], ['Not yet', 'Ken is told you haven’t got it yet.']], done: 'Done. Tue’s hitting shows as paid.' },
    ],
  };
  return N[pid] || [];
}

function needAction(pid, n, label, act, ctx) {
  if (act === 'done') return ctx.canDone ? ctx.doneTo(n.id) : toast(n.done);
  if (act === 'whocame') return whoCame(pid, n.item, ctx.plat);
  if (act === 'cant') return cantSheet(pid, findItem(pid, n.item), ctx.plat);
  return toast(act);
}

function needsStrip(p, pid, ctx) {
  const all = needsOf(pid), gone = all.find((n) => n.id === ctx.gone);
  const needs = all.filter((n) => n.id !== ctx.gone);
  if (gone) banner(p, gone.done, '#e7f5ec');
  if (!needs.length) return;
  A(p, T(`Needs you (${needs.length})`, { size: 13, w: 's', color: C.sub }), { fill: true });
  const strip = A(p, B('h', { gap: 10, name: 'Needs you strip', cross: 'MIN' }), { fill: true });
  strip.clipsContent = true;
  strip.overflowDirection = 'HORIZONTAL';
  for (const n of needs) {
    const c = A(strip, B('v', { gap: 10, pad: [12, 14], fill: C.accSoft, r: 12, name: 'Tap · need ' + n.id }));
    fixW(c, ctx.plat === 'web' ? 300 : 280);
    const r = A(c, B('h', { gap: 8, cross: 'MIN' }), { fill: true });
    A(r, T(n.text, { size: 14, w: 'm', lh: 20 }), { fill: true });
    A(r, T('›', { size: 20, color: C.faint }));
    const b = A(c, B('h', { gap: 8 }));
    n.btns.forEach(([label, act], i) => mini(b, label, needAction(pid, n, label, act, ctx), i > 0));
    L(c, item(pid, n.item, ctx.plat));
  }
}

function tabBadge(pid, t) { return t === 'cal' ? needsOf(pid).length : 0; }
