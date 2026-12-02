// ===== Progress tour: "Worked on" tags, coach levels, radar, camp/clinic day plans =====
document.head.insertAdjacentHTML('beforeend', `<style>
.tg{display:flex;flex-wrap:wrap;gap:8px}
.tg .chip{white-space:nowrap}
.tg.sm{gap:6px}.tg.sm .chip{padding:5px 10px;font-size:12.5px}
span.chip{display:inline-block}
.rate{display:flex;gap:8px;flex:none}
.rate button{flex:none;padding:0;text-align:center;width:34px;height:34px;border-radius:17px;border:1px solid #e5e7eb;font-weight:600;font-size:14px;background:#fff;color:#1f2328}
.rate button.on{background:#c2410c;border-color:#c2410c;color:#fff}
.rrow{display:flex;align-items:center;gap:10px;padding:4px 0}
.rrow>b{flex:1;font-weight:500}
.bars{display:flex;flex-direction:column}
.bars button{display:flex;align-items:center;gap:10px;padding:7px 0;width:100%;text-align:left}
.bars .l{width:74px;flex:none;font-size:14px}
.bars .b{flex:1;height:10px;background:#f3f4f6;border-radius:5px;overflow:hidden}
.bars .b i{display:block;height:100%;background:#c2410c;border-radius:5px}
.bars .n{width:22px;text-align:right;font-size:13px;color:#6b7280;flex:none}
.leg{display:flex;gap:16px;justify-content:center;font-size:12.5px;color:#374151}
.leg span{display:flex;align-items:center;gap:6px}
.leg i{width:14px;height:10px;border-radius:3px;display:inline-block}
.plan .kv b{text-align:right}
span.chip.ro{background:#f3f4f6;border-color:#f3f4f6;color:#1f2328}
</style>`);

const SKILLS = ['Forehand', 'Backhand', 'Serve', 'Return', 'Volley', 'Footwork', 'Strategy', 'Mental'];
const LV = ['', 'New', 'Learning', 'Solid', 'Strong', 'Excellent'];
const ALL10 = ['Forehand', 'Backhand', 'Serve', 'Return', 'Volley', 'Overhead', 'Footwork', 'Strategy', 'Mental', 'Fitness'];
// data arrays below are written in the old 10-skill order; keep only the 8 skills
const vec = (a) => a.length === SKILLS.length ? Object.fromEntries(SKILLS.map((s, i) => [s, a[i]])) : Object.fromEntries(ALL10.map((s, i) => [s, a[i]]).filter(([s]) => SKILLS.includes(s)));

// Coach levels (1–5); "then" is unused (owner: current shape only). "base" = times worked on in Sep–Oct (before the tagged lessons below).
const PROG_BY = { maya: 'Alex', noah: 'Alex', leo: 'Alex' };
const PROG = {
  maya: { then: vec([3, 2, 2, 2, 2, 1, 2, 2, 2, 3]), now: vec([3, 3, 3, 3, 3, 2, 3, 3, 2, 3]), base: vec([5, 3, 4, 2, 2, 1, 2, 2, 1, 1]), lessons: 9 },
  noah: { then: vec([3, 3, 2, 2, 2, 2, 3, 2, 2, 3]), now: vec([4, 3, 3, 3, 3, 2, 4, 3, 3, 4]), base: vec([4, 3, 5, 2, 2, 1, 4, 2, 1, 2]), lessons: 12 },
  leo: { then: vec([1, 1, 1, 1, 1, 1, 1, 1, 1, 2]), now: vec([2, 2, 1, 1, 2, 1, 2, 1, 2, 3]), base: vec([4, 3, 1, 0, 2, 1, 4, 1, 1, 3]), lessons: 7 },
};
function progOf(k) {
  if (PROG[k]) return PROG[k];
  const r = seeded('prog:' + k), then = SKILLS.map(() => 2 + Math.floor(r() * 2));
  PROG[k] = { then: vec(then), now: vec(then.map((v) => Math.min(5, v + (r() < 0.6 ? 1 : 0)))), base: vec(SKILLS.map(() => 1 + Math.floor(r() * 4))), lessons: 6 + Math.floor(r() * 6) };
  return PROG[k];
}
const ALIAS = { maya: ['maya'], sam: ['sam'] };
const inRoster = (s, k) => (ALIAS[k] || [k]).some((x) => s.roster.includes(x));
const PID_STU = { m: 'maya', s: 'sam' }; // no entry for coach Alex: his teaching is never his own progress

// Tags per lesson (id = series@date, the same id on every side). t = skills, r = coach ratings (private lessons), note, plan = came from the day's plan.
const TAGS = {
  'pmaya@2026-11-02': { t: ['Serve', 'Return'], r: { Serve: 3 }, note: 'Toss a little more in front. Short backswing on returns.' },
  'pmaya@2026-11-09': { t: ['Backhand', 'Footwork'], r: { Backhand: 3 } },
  'pmaya@2026-11-16': { t: ['Forehand', 'Volley'], r: { Forehand: 4, Volley: 3 }, note: 'Load the back leg on the forehand.' },
  'pmaya@2026-11-23': { t: ['Forehand', 'Footwork'], r: { Forehand: 4, Footwork: 3 }, note: 'Split step before every ball. Next week: second serve.' },
  'clinic@2026-11-04': { t: ['Volley', 'Strategy'], plan: true }, 'clinic@2026-11-11': { t: ['Return', 'Volley'], plan: true },
  'clinic@2026-11-18': { t: ['Overhead', 'Volley'], plan: true }, 'clinic@2026-11-25': { t: ['Strategy', 'Return'], plan: true },
  'semi@2026-11-05': { t: ['Volley'] }, 'semi@2026-11-12': { t: ['Serve', 'Strategy'] }, 'semi@2026-11-19': { t: ['Forehand'] }, 'semi@2026-11-26': { t: ['Volley', 'Footwork'] },
  'psam@2026-11-06': { t: ['Serve'], r: { Serve: 4 } }, 'psam@2026-11-13': { t: ['Backhand', 'Strategy'], r: { Backhand: 4 } }, 'psam@2026-11-20': { t: ['Return'], r: { Return: 4 } },
  'jd@2026-11-03': { t: ['Serve'] }, 'jd@2026-11-05': { t: ['Forehand', 'Footwork'] }, 'jd@2026-11-10': { t: ['Backhand'] }, 'jd@2026-11-12': { t: ['Serve', 'Return'] },
  'jd@2026-11-17': { t: ['Volley'] }, 'jd@2026-11-19': { t: ['Footwork', 'Fitness'] }, 'jd@2026-11-24': { t: ['Serve', 'Strategy'] }, 'jd@2026-11-26': { t: ['Forehand', 'Footwork'] },
  'kimsemi@2026-11-21': { t: ['Serve', 'Return'] },
  'mleo@2026-11-19': { t: ['Forehand', 'Serve'], r: { Forehand: 2, Serve: 2 }, note: 'Ready position between shots. Bring the racquet back early.' },
  'aces@2026-11-08': { t: ['Forehand', 'Footwork'] }, 'aces@2026-11-15': { t: ['Backhand'] }, 'aces@2026-11-22': { t: ['Volley', 'Fitness'] }, 'aces@2026-11-29': { t: ['Forehand', 'Mental'] },
};
Object.keys(TAGS).forEach((id) => { const t = TAGS[id]; t.t = t.t.filter((x) => SKILLS.includes(x)); Object.keys(t.r || {}).forEach((x) => { if (!SKILLS.includes(x)) delete t.r[x]; }); if (!t.t.length) delete TAGS[id]; });
addItem('d', mkItem('d', SERKEY.mleo, { side: 'kid', f: 'leo', kid: 'Leo' }, '2026-11-19'));
// Day plans for camps and clinics (upcoming).
const PLAN = {
  'camp@2026-12-21': ['Forehand', 'Backhand', 'Footwork'], 'camp@2026-12-22': ['Serve', 'Return'], 'camp@2026-12-23': ['Volley', 'Strategy'],
  'jd@2026-12-01': ['Serve', 'Footwork'], 'jd@2026-12-03': ['Return', 'Strategy'], 'jd@2026-12-08': ['Volley', 'Footwork'],
  'clinic@2026-12-02': ['Volley', 'Footwork'], 'clinic@2026-12-09': ['Return', 'Strategy'], 'clinic@2026-12-16': ['Serve', 'Volley'],
};
const PLANNED = ['camp', 'clinic', 'jd'];
const idParts = (id) => { const [k, d] = id.split('@'); return { s: SERKEY[k], d: d.slice(0, 10) }; };

function tagsFor(k) {
  return Object.keys(TAGS).map((id) => Object.assign({ id }, idParts(id), TAGS[id])).filter((x) => x.s && x.s.kind !== 'hitting' && x.t.length && inRoster(x.s, k) && x.d < TODAY && !(S.form.absentFor === x.id && (ALIAS[k] || [k]).some((r) => (S.form.absent || {})[r]))).sort((a, b) => a.d < b.d ? 1 : -1);
}
// latest level any coach set, and who set it
function levelsOf(k) {
  const p = progOf(k), lv = Object.assign({}, p.now), by = Object.fromEntries(SKILLS.map((s) => [s, PROG_BY[k] || 'Alex'])), on = Object.fromEntries(SKILLS.map((s) => [s, '2026-10-26']));
  tagsFor(k).slice().reverse().forEach((x) => Object.entries(x.r || {}).forEach(([s, v]) => { lv[s] = v; by[s] = COACHES[x.s.coach].first; on[s] = x.d; }));
  Object.entries(p.upd || {}).forEach(([s, v]) => { lv[s] = v; by[s] = p.updBy || 'Alex'; on[s] = TODAY; });
  return { lv, by, on };
}
const nowOf = (k) => levelsOf(k).lv;
function countsOf(k) {
  const c = Object.assign({}, progOf(k).base);
  tagsFor(k).forEach((x) => x.t.forEach((s) => { c[s] = (c[s] || 0) + 1; }));
  return c;
}
const lessonsOf = (k) => progOf(k).lessons + tagsFor(k).length;

// ---- radar: current shape only; each axis shows the coach's level and the lessons spent on it ----
function radar(k, size, full) {
  const now = nowOf(k), cnt = countsOf(k), n = SKILLS.length, W = size, Hh = full ? size * 0.86 : size, cx = W / 2, cy = Hh / 2 + (full ? 2 : 0), R = full ? size * 0.27 : size * 0.44;
  const pt = (i, v) => { const a = -Math.PI / 2 + (i * 2 * Math.PI) / n; return [cx + Math.cos(a) * R * v / 5, cy + Math.sin(a) * R * v / 5]; };
  const poly = (vals) => SKILLS.map((s, i) => pt(i, vals[s] || 0).map((x) => x.toFixed(1)).join(',')).join(' ');
  let g = '';
  for (let ring = 1; ring <= 5; ring++) if (full || ring === 5) g += `<polygon points="${poly(vec(SKILLS.map(() => ring)))}" fill="none" stroke="#e5e7eb" stroke-width="1"/>`;
  if (full) SKILLS.forEach((s, i) => { const [x, y] = pt(i, 5); g += `<line x1="${cx}" y1="${cy}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" stroke="#eef0f2"/>`; });
  g += `<polygon points="${poly(now)}" fill="rgba(194,65,12,.20)" stroke="#c2410c" stroke-width="${full ? 2 : 1.5}" stroke-linejoin="round"/>`;
  if (full) {
    [1, 2, 3, 4, 5].forEach((v) => { const a = -Math.PI / 2 + Math.PI / n, x = cx + Math.cos(a) * R * v / 5, y = cy + Math.sin(a) * R * v / 5; g += `<text x="${x.toFixed(1)}" y="${(y + 4).toFixed(1)}" text-anchor="middle" font-size="11" font-weight="600" fill="#6b7280">${v}</text>`; });
    SKILLS.forEach((s, i) => { const [x, y] = pt(i, now[s] || 0); g += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3" fill="#c2410c"/>`; });
    SKILLS.forEach((s, i) => {
      const a = -Math.PI / 2 + (i * 2 * Math.PI) / n, c = Math.cos(a), sn = Math.sin(a), x = cx + c * (R + 12), y = cy + sn * (R + 12) + (sn < -0.5 ? -12 : sn > 0.5 ? 12 : 0), anc = Math.abs(c) < 0.2 ? 'middle' : c > 0 ? 'start' : 'end';
      g += `<g ${on(() => skillSheet(k, s))} style="cursor:pointer"><text x="${x.toFixed(1)}" y="${(y - 2).toFixed(1)}" text-anchor="${anc}" font-size="12.5" font-weight="600" fill="#1f2328">${s} <tspan fill="#c2410c">${now[s] || '–'}</tspan></text><text x="${x.toFixed(1)}" y="${(y + 12).toFixed(1)}" text-anchor="${anc}" font-size="11.5" fill="#6b7280">${plural(cnt[s] || 0, 'lesson', 'lessons')}</text></g>`;
    });
  }
  const label = `Levels: ${SKILLS.map((s) => `${s} ${now[s] || 0}, ${plural(cnt[s] || 0, 'lesson', 'lessons')}`).join('; ')}`;
  return `<svg viewBox="0 0 ${W} ${Hh.toFixed(0)}" width="${full ? '100%' : W}" style="${full ? 'max-width:380px;display:block;margin:0 auto' : 'flex:none'}" role="img" aria-label="${esc(label)}">${g}</svg>`;
}
const radarCard = (k) => `<div class="card" style="padding:10px 2px">${radar(k, 360, true)}</div>`;

function lessonName(x) {
  const s = x.s, by = COACHES[s.coach].first;
  if (s.kind === 'hitting') return `Paid hitting with ${by}`;
  if (s.kind === 'private') return `Private lesson with ${by}`;
  return s.what.replace(/ \(.*/, '');
}
function openLesson(id) { if (ITEMS[S.pid].some((x) => x.id === id)) push({ s: 'entry', id }); else toast('Opens that lesson.'); }
function skillSheet(k, sk) {
  const xs = tagsFor(k).filter((x) => x.t.includes(sk)), L = levelsOf(k), now = L.lv[sk];
  sheet(() => `<h3>${esc(sk)}</h3>${para(now ? `${now} of 5 · ${LV[now]} · by ${L.by[sk]}, ${MO[mon(L.on[sk])]} ${dd(L.on[sk])}` : 'No level yet', true)}${para(`${plural(countsOf(k)[sk] || 0, 'lesson', 'lessons')} since Sep 1`)}${xs.length ? sec('Recent') + listOf(xs.map((x) => row(lessonName(x), [dShort(x.d)].concat(x.note ? [x.note] : []), () => openLesson(x.id)))) : ''}`);
}
function progressBody(k, coach) {
  let b = radarCard(k);
  if (coach) b += btn('Set levels', () => rateSheet(k), 's');
  const rec = tagsFor(k).slice(0, 6);
  if (rec.length) b += sec(`Recent · ${lessonsOf(k)} lessons since Sep 1`) + listOf(rec.map((x) => row(lessonName(x), `${dShort(x.d)} · ${x.t.join(', ')}`, () => openLesson(x.id))));
  return b;
}
function rateSheet(k) {
  const p = progOf(k); p.upd = p.upd || {}; p.updBy = firstName(P().name);
  const first = firstName(STU[k].name);
  sheet(() => `<h3>Levels · ${esc(first)}</h3>${SKILLS.map((s) => { const v = nowOf(k)[s]; return `<div class="rrow"><b>${s}<small style="display:block;font-weight:400;font-size:12.5px;color:#6b7280">${v ? LV[v] : '–'}</small></b><div class="rate">${[1, 2, 3, 4, 5].map((n) => `<button class="${v === n ? 'on' : ''}" ${on(() => { p.upd[s] = n; if (!S.form['setlv:' + k]) { S.form['setlv:' + k] = true; toast(`Saved. ${STU[k].parent ? firstName(STU[k].parent) : first} sees it.`); } })}>${n}</button>`).join('')}</div></div>`; }).join('')}`);
}

SCR.progress = (c) => {
  const k = c.k, coach = !!P().plus && !!STU[k] && STU[k].name !== P().name && k !== PID_STU[S.pid];
  return { title: 'Progress', sub: k === PID_STU[S.pid] ? null : STU[k].name, body: progressBody(k, coach), note: 'Progress: one radar per player, even with two coaches. Each axis shows the latest level any coach set (1–5: New, Learning, Solid, Strong, Excellent; tap for the name and who set it) and how many lessons went into it. Lessons count coaching only: private and semi-private lessons, groups, clinics and camp days. Paid hitting has no tags and never shows here. Tap a skill to see each lesson with it. Only the coach sets levels. The student (or parent) and the coach see the same page; other families never do.' };
};

SCR.lessons = (c) => {
  const xs = tagsFor(c.k);
  return { title: 'Lessons', sub: STU[c.k].name, body: sec(`${lessonsOf(c.k)} lessons since Sep 1`) + (xs.length ? listOf(xs.map((x) => row(lessonName(x), [`${dShort(x.d)} · ${x.t.join(', ')}`].concat(x.note ? [x.note] : []), () => openLesson(x.id)))) : para('None yet.')), note: 'Every tagged lesson for this player, newest first, with what was worked on and the note.' };
};
SCR.kid = (c) => {
  const k = c.k, st = STU[k];
  let b = `<div style="display:flex;gap:14px;align-items:center">${photoBtn(st.name, true)}<div><b style="font-size:18px">${esc(st.name)}</b><div class="p">${esc(PEOPLE.d.kids.find(([n]) => n === st.name)[1])}</div></div></div>`;
  b += progressBody(k, false);
  b += btn('Edit', () => toast(`Edit ${firstName(st.name)}: name, birth year, rating.`), 's');
  return { title: '', body: b, note: 'A kid’s page in Me → Family: the same radar and counts the coach sees on the kid’s page. Only Dave sees it, plus the kid’s coaches.' };
};

// ---- Me: Progress row (players), Family rows open the kid page; wraps the earlier Me so Chat's Settings rows stay ----
const _meP = SCR.me;
SCR.me = () => {
  const sp = _meP(), p = P(), me = PID_STU[S.pid];
  const moneyAt = sp.body.lastIndexOf('<div class="list">', sp.body.indexOf('">Money</b>'));
  let head = sp.body.slice(0, moneyAt), tail = sp.body.slice(moneyAt);
  const famAt = head.indexOf('<div class="sec">Family</div>');
  if (famAt >= 0) head = head.slice(0, famAt);
  let add = '';
  if (me && lessonsOf(me)) add += listOf([row('Progress', `${lessonsOf(me)} lessons since Sep 1`, () => push({ s: 'progress', k: me })).replace('<div class="m">', radar(me, 40, false) + '<div class="m">')]);
  if (p.kids) add += sec('Family') + listOf(p.kids.map(([n, st]) => { const k = Object.keys(STU).find((x) => STU[x].name === n && STU[x].parent === p.name); return row(n, st, () => push({ s: 'kid', k }), { avatar: n }).replace('<span class="arr">›</span>', radar(k, 40, false)); }).concat([row('Add child', null, () => toast('Add a child: name, birth year, rating or level.'))]));
  sp.body = head + add + tail;
  sp.note = 'Me: Progress sits right under your name (the small shape is your radar). Parents see each kid’s shape in Family; tap a kid for the full page.';
  return sp;
};

// ---- coach: the person's page gets a Progress block ----
const _studentP = SCR.student;
SCR.student = (c) => {
  const sp = _studentP(c), k = c.k, first = firstName(STU[k].name);
  if (!PROG[k] && !SER.some((s) => s.roster.includes(k))) return sp; // no lessons yet: no Progress block
  const blk = sec('Progress') + radarCard(k) + btns(btn('Set levels', () => rateSheet(k), 's'), btn('All lessons', () => push({ s: 'lessons', k }), 's'));
  const i = sp.body.indexOf('<div class="sec">Coming up');
  sp.body = i >= 0 ? sp.body.slice(0, i) + blk + sp.body.slice(i) : sp.body + blk;
  sp.note = `The coach’s page for ${first}: the same radar ${STU[k].parent ? firstName(STU[k].parent) : first} sees, then coming up, history and payments. Set levels changes any of the eight; levels can also be set when tagging a private lesson. All lessons opens the full list.`;
  return sp;
};

// ---- lesson page: "Worked on" after it ends, "Plan" before (camps and clinics) ----
const otherSide = (it) => {
  if (it.side !== 'teach') return COACHES[it.s.coach].first;
  const ros = it.s.roster;
  if (ros.length === 1) return firstName(STU[ros[0]].parent || STU[ros[0]].name);
  return 'Everyone who came';
};
function tagToggle(it, s) {
  const t = TAGS[it.id] = TAGS[it.id] || { t: [], r: {} };
  t.r = t.r || {};
  t.edited = true;
  if (t.t.includes(s)) { t.t = t.t.filter((x) => x !== s); delete t.r[s]; } else t.t.push(s);
  if (!S.form['told:' + it.id]) { S.form['told:' + it.id] = true; const o = otherSide(it); toast(`Saved. ${o} sees it too.`); }
}
window.NOTESAVED = () => { toast('Note saved.'); render(); };
window.TAGNOTE = (id, v) => { const t = (TAGS[id] = TAGS[id] || { t: [], r: {} }); t.note = v; t.noteBy = firstName(P().name); };
function workedOn(it) {
  const t = TAGS[it.id] || { t: [], r: {} }, teach = it.side === 'teach', rateable = teach && it.s.kind === 'private';
  // Coach records group lessons; on a private lesson the student (or parent) can tap too.
  const canTag = teach || it.s.kind === 'private';
  if (!canTag && !t.t.length) return '';
  let b = sec('Worked on') + (canTag ? `<div class="tg">${SKILLS.map((s) => `<button class="chip ${t.t.includes(s) ? 'on' : ''}" ${on(() => tagToggle(it, s))}>${s}</button>`).join('')}</div>` : `<div class="tg">${t.t.map((s) => `<span class="chip ro">${s}</span>`).join('')}</div>`);
  if (t.plan && !t.edited) b += para('From the plan');
  const rated = t.t.filter((s) => t.r && t.r[s]);
  if (rateable && t.t.length) b += sec('Level') + `<div>${t.t.map((s) => `<div class="rrow"><b>${s}<small style="display:block;font-weight:400;font-size:12.5px;color:#6b7280">${t.r[s] ? LV[t.r[s]] : '–'}</small></b><div class="rate">${[1, 2, 3, 4, 5].map((n) => `<button class="${t.r[s] === n ? 'on' : ''}" ${on(() => { t.r = t.r || {}; t.r[s] = t.r[s] === n ? undefined : n; if (!t.r[s]) delete t.r[s]; if (!S.form['lvl:' + it.id]) { S.form['lvl:' + it.id] = true; toast(`Saved. ${otherSide(it)} sees the level.`); } })}>${n}</button>`).join('')}</div></div>`).join('')}</div>`;
  else if (!teach && rated.length) b += para(`Level from ${COACHES[it.s.coach].first}: ${rated.map((s) => `${s} ${t.r[s]} of 5 (${LV[t.r[s]]})`).join(' · ')}`, true);
  const nb = t.note ? (t.noteBy || COACHES[it.s.coach].first) : null;
  if (!canTag) return b + (t.note ? sec(`Note · ${nb}`) + para(t.note, true) : '');
  b += `<div class="fld"><label>Note${nb ? ' · ' + esc(nb === firstName(P().name) ? 'you' : nb) : ''}</label><textarea rows="2" oninput="TAGNOTE('${it.id}',this.value)" onchange="NOTESAVED()">${esc(t.note || '')}</textarea></div>`;
  return b;
}
function planOf(id) { return PLAN[id] || null; }
function planBlock(it) {
  const pl = PLAN[it.id] || [];
  if (it.side === 'teach') return sec('Plan') + `<div class="tg">${SKILLS.map((s) => `<button class="chip ${pl.includes(s) ? 'on' : ''}" ${on(() => { PLAN[it.id] = pl.includes(s) ? pl.filter((x) => x !== s) : pl.concat([s]); if (!S.form['told:' + it.id]) { S.form['told:' + it.id] = true; toast('Saved. Families see it on this day.'); } })}>${s}</button>`).join('')}</div>`;
  return pl.length ? sec('Plan') + `<div class="tg">${pl.map((s) => `<span class="chip ro">${s}</span>`).join('')}</div>` : '';
}
const _entryP = SCR.entry;
SCR.entry = (c) => {
  const sp = _entryP(c), it = findItem(S.pid, c.id);
  if (it.cancelled || it.state === 'invite' || it.state === 'wait' || (S.pid === 'a' && it.side !== 'teach')) return sp;
  const add = it.ended && it.s.kind !== 'hitting' ? workedOn(it) : (PLAN[it.id] || (it.side === 'teach' && PLANNED.includes(it.s.key))) ? planBlock(it) : '';
  if (!add) return sp;
  let b = sp.body.replace('<div class="p ">This one is over.</div>', '');
  const mark = it.side === 'teach' ? '<div class="sec">' : '<div class="btns">', i = b.indexOf(mark);
  sp.body = i >= 0 ? b.slice(0, i) + add + b.slice(i) : b + add;
  sp.note = it.ended
    ? (it.side === 'teach' ? (it.s.kind === 'private' ? 'After a private lesson: tap what you worked on, set a level 1–5 if you want, add a note. The student sees the same list, and the levels move their radar.' : 'After a group, camp day or clinic: the day’s plan is already ticked. Change it if the day went differently. It counts for everyone marked as came.') : 'After a lesson: the student (or parent) sees the same chips the coach ticked, and can tap more. They can’t set levels; the coach’s levels show under the chips.')
    : (it.side === 'teach' ? 'Before a camp day or clinic: tap what you’ll teach that day. Families see it on this day in their Calendar and on the camp page in Find.' : 'Before a camp day or clinic: the coach’s plan for this day.');
  return sp;
};

// ---- coach To do: tag a fresh private lesson ----
const _todosP = todosOf;
todosOf = function (pid) {
  const out = _todosP(pid);
  if (pid === 'a' && !(TAGS['psam@2026-11-27'] && TAGS['psam@2026-11-27'].t.length) && !isDone('tagq')) out.push({ id: 'tagq', text: 'What did you work on with Sam on Friday?', item: 'psam@2026-11-27', btns: [['Add', 'open'], ['Skip', 'skip']] });
  return out;
};
const _todoActP = todoAct;
todoAct = function (n, act) {
  if (act === 'open') return push({ s: 'entry', id: n.item });
  if (act === 'skip') { markDone(n.id); return toast('Skipped. You can still add it on the lesson.'); }
  return _todoActP(n, act);
};

// ---- coach: Edit a camp or clinic → a plan for each day ----
const _formP = SCR.form;
SCR.form = (c) => {
  const sp = _formP(c);
  if (!c.key || !PLANNED.includes(c.key)) return sp;
  const s = SERKEY[c.key], days = datesOf(s).filter((d) => d > TODAY).slice(0, s.dates ? 9 : 4);
  const blk = sec('Plan') + days.map((d) => { const id = `${s.key}@${d}`, pl = PLAN[id] || []; return `<div style="display:flex;flex-direction:column;gap:6px;margin-bottom:6px"><b style="font-size:14px;font-weight:600">${esc(dShort(d))}</b><div class="tg">${SKILLS.map((k) => `<button class="chip ${pl.includes(k) ? 'on' : ''}" ${on(() => { PLAN[id] = pl.includes(k) ? pl.filter((x) => x !== k) : pl.concat([k]); })}>${k}</button>`).join('')}</div></div>`; }).join('');
  const i = sp.body.lastIndexOf('<button class="btn ');
  sp.body = sp.body.slice(0, i) + blk + sp.body.slice(i);
  sp.note = 'Edit a camp or clinic: under Plan, tap what each day covers. Families see it on that day; after the day it counts toward each camper’s “Worked on”.';
  return sp;
};

// ---- Find: the camp/clinic page shows each day's plan ----
const _bookP = bookSheet;
bookSheet = function (pkey, what, when, sess, slot) {
  _bookP(pkey, what, when, sess, slot);
  if (!sess || !PLANNED.includes(sess.key) || !S.ov) return;
  const s = SERKEY[sess.key], days = datesOf(s).filter((d) => d > TODAY && PLAN[`${s.key}@${d}`]).slice(0, 3), b0 = S.ov.build;
  if (!days.length) return;
  S.ov.build = () => { const h = b0(), card = sec('Plan') + `<div class="card plan">${days.map((d) => kv(dShort(d), PLAN[`${s.key}@${d}`].join(', '))).join('')}</div>`, i = h.indexOf('<div class="sec">'); return i >= 0 ? h.slice(0, i) + card + h.slice(i) : h + card; };
};

// ---- attendance: people marked as not came don't get the day's tags ----
const _attP = attendanceSheet;
attendanceSheet = function (it) { S.form.absentFor = it.id; _attP(it); };


const PROGRESS_STEPS = [
  ['Alex: To do asks what you worked on with Sam → tap skills, set levels', () => { setPerson('a'); goTab('cal'); Object.assign(S.stack[0], { view: 'list', arg: defArg('list') }); }],
  ['Sam: Me → Progress (the levels Alex set move the shape)', () => { setPerson('s'); goTab('me'); }],
  ['Maya: last Monday’s lesson (Alex’s chips and note; add your own)', () => { setPerson('m'); goTab('cal'); push({ s: 'entry', id: 'pmaya@2026-11-23' }); }],
  ['Maya: Me → Progress → tap a skill', () => { setPerson('m'); goTab('me'); }],
  ['Dave: Me → Family → Noah', () => { setPerson('d'); goTab('me'); }],
  ['Dave: Me → Family → Leo (two coaches, one radar) → tap Forehand', () => { setPerson('d'); goTab('me'); push({ s: 'kid', k: 'leo' }); }],
  ['Dave: Noah and Leo’s Saturday semi-private (add what they worked on)', () => { setPerson('d'); goTab('cal'); push({ s: 'entry', id: 'kimsemi@2026-11-28' }); }],
  ['Alex: Maya’s page → Progress → Set levels', () => { setPerson('a'); goTab('chat'); push({ s: 'student', k: 'maya' }); }],
  ['Alex: last Wednesday’s clinic (the plan is already ticked)', () => { setPerson('a'); goTab('cal'); push({ s: 'entry', id: 'clinic@2026-11-25' }); }],
  ['Alex: Winter Junior Camp → Edit → a plan for each day', () => { setPerson('a'); goTab('cal'); push({ s: 'entry', id: 'camp@2026-12-21' }); }],
  ['Dave: Noah and Leo’s first camp day shows the plan', () => { setPerson('d'); goTab('cal'); push({ s: 'entry', id: 'camp@2026-12-21' }); }],
  ['Dave: Find → Alex → Winter Junior Camp shows each day’s plan', () => { setPerson('d'); goTab('find'); push({ s: 'pro', key: 'alex' }); }],
  ['Dave: Noah’s Thursday Junior Development shows the plan (weekly groups too)', () => { setPerson('d'); goTab('cal'); push({ s: 'entry', id: 'jd@2026-12-03' }); }],
  ['Maya: this Wednesday’s clinic shows the plan', () => { setPerson('m'); goTab('cal'); push({ s: 'entry', id: 'clinic@2026-12-02' }); }],
];
