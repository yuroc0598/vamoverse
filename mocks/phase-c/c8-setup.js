// ---- Coach / hitter setup (owner, Dec 2): after sign-up with "I coach" / "I offer paid hitting", or Me → Start coaching. ----
// 1 What you offer · 2 Bookable hours + Courts · 3 How you get paid (required) · 4 Cancel rule · 5 Your page (optional, Skip). Everything editable later in Me → Lessons.
// Open times on every coach / hitter page = bookable hours minus anything on their calendar, plus one-off open times from + → Lesson with no For.
PEOPLE.nc.name = 'Nina Alvarez';
NO_PHOTO.push('Nina Alvarez');
TAB_LINE.nc = TAB_LINE.nc.replace('Ben Torres', 'Nina Alvarez');
const PKEY = { a: 'alex', s: 'sam', nc: 'nina' };
const PID_OF = { alex: 'a', sam: 's', nina: 'nc' };
const COURTS_ALL = ['Fremont Tennis Center', 'Central Park Courts', 'Mission Hills Park'];
const H_ROWS = [6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21]; // 6 AM – 10 PM
const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];
const rng = (a, b) => Array.from({ length: b - a }, (_, i) => a + i);
const wk = (hrs) => ({ 1: hrs.slice(), 2: hrs.slice(), 3: hrs.slice(), 4: hrs.slice(), 5: hrs.slice() });
// bookable hours: { dow: [hour, …] } where hour h means h:00–(h+1):00
const HOURS = {
  alex: Object.assign(wk(rng(15, 20)), { 5: rng(7, 9).concat(rng(15, 20)), 6: rng(8, 15), 0: rng(9, 12) }),
  maria: { 3: rng(15, 19), 4: rng(15, 19), 6: rng(9, 15) },
  sam: { 2: rng(18, 21), 4: rng(18, 21), 6: rng(8, 12), 0: rng(8, 12) },
  lee: { 6: rng(7, 11), 0: rng(7, 11) },
  nina: {},
};
const COURTS = { alex: ['Fremont Tennis Center', 'Central Park Courts'], maria: ['Mission Hills Park'], sam: ['Fremont Tennis Center'], lee: ['Central Park Courts'], nina: [] };
const LEN = { alex: 60, maria: 60, sam: 90, lee: 60, nina: 60 };
const GAP = { alex: 0, maria: 0, sam: 15, lee: 0, nina: 0 }; // time between lessons
const SETUP = {};
function suOf(pid) {
  if (!SETUP[pid]) {
    const k = PKEY[pid], hit = P().plus === 'hitter' || pid === 's';
    SETUP[pid] = { kind: hit ? 'hitter' : 'coach', len: LEN[k] || (hit ? 90 : 60), price: pid === 'a' ? '90' : pid === 's' ? '60' : '', semi: pid === 'a', semiPrice: '55', pay: pid === 'nc' ? { Venmo: null, Zelle: null, Card: false, Cash: false } : { Venmo: pid === 's' ? '@sam-okafor' : '@alex-rivera-tennis', Zelle: pid === 's' ? 'sam.okafor@gmail.com' : 'alex@riveratennis.com', Card: true, Cash: true }, cancel: 24, late: 'Full price', bio: '', certs: '', done: pid !== 'nc' };
  }
  return SETUP[pid];
}
const hm = (h) => tm(h * 60);
function rangesOf(hrs) { const s = [...new Set(hrs)].sort((a, b) => a - b), out = []; for (const h of s) { const r = out[out.length - 1]; if (r && r[1] === h) r[1] = h + 1; else out.push([h, h + 1]); } return out; }
function hoursLine(H) {
  const per = DAY_ORDER.map((d) => [d, rangesOf(H[d] || []).map(([a, b]) => tmr(a * 60, b * 60)).join(', ')]).filter(([, t]) => t);
  if (!per.length) return 'Not set';
  const out = [];
  for (const [d, t] of per) { const last = out[out.length - 1]; if (last && last.t === t && DAY_ORDER.indexOf(d) === DAY_ORDER.indexOf(last.d1) + 1) last.d1 = d; else out.push({ d0: d, d1: d, t }); }
  return out.map((g) => `${g.d0 === g.d1 ? WD[g.d0] : `${WD[g.d0]}–${WD[g.d1]}`} ${g.t}`).join(' · ');
}

// ---- open times derived from bookable hours ----
// sessions on a coach's page that aren't in the calendar data (Alex's Friday 5 PM semi-private, semi2)
const EXTRA_BUSY = { alex: [[5, H_(17), H_(18)]] };
const isOneOff = (x) => x.added && x.side === 'teach' && !x.s.roster.length && !x.cancelled && x.state !== 'invite';
function busyOn(key, d) {
  const pid = PID_OF[key], out = [];
  if (pid) (ITEMS[pid] || []).forEach((x) => { if (x.date === d && !x.cancelled && !isOneOff(x)) out.push([x.start, x.end]); });
  else SER.filter((s) => s.coach === key).forEach((s) => { if (datesOf(s).includes(d)) out.push([s.start, s.end]); });
  (ITEMS[S.pid] || []).forEach((x) => { if (x.date === d && x.s.coach === key && x.booked && !x.cancelled) out.push([x.start, x.end]); });
  (EXTRA_BUSY[key] || []).forEach(([w, a0, b0]) => { if (dow(d) === w) out.push([a0, b0]); });
  return out;
}
function openSlots(key, d) {
  const H = HOURS[key] || {}, hrs = new Set(H[dow(d)] || []), len = LEN[key] || 60, g = GAP[key] || 0, busy = busyOn(key, d).map(([a, b]) => [a - g, b + g]), out = [];
  for (const h of [...hrs].sort((a, b) => a - b)) {
    const st = h * 60, en = st + len;
    if (!rng(h, Math.ceil(en / 60)).every((x) => hrs.has(x))) continue;
    if (d === TODAY && st <= NOWMIN) continue;
    if (busy.some(([a, b]) => a < en && st < b)) continue;
    out.push({ d, st, en });
  }
  const pid = PID_OF[key];
  if (pid) (ITEMS[pid] || []).filter((x) => isOneOff(x) && x.date === d).forEach((x) => { if (!out.some((o) => o.st === x.start)) out.push({ d, st: x.start, en: x.end, one: true }); });
  return out.sort((a, b) => a.st - b.st);
}
nextOpen = function (key) { for (let i = 1; i <= 14; i++) { const d = addD(TODAY, i), s = openSlots(key, d)[0]; if (s) return `${WD[dow(d)]} ${tm(s.st)}`; } return 'none soon'; };
const _pro8 = SCR.pro;
SCR.pro = (c) => {
  const sp = _pro8(c), p = PROS.find((x) => x.key === c.key), hit = p.role === 'Paid hitting partner';
  const a = sp.body.indexOf('<div class="sec">Open times</div>');
  if (a < 0) return sp;
  const z0 = sp.body.indexOf('<div class="sec">', a + 10), z = z0 < 0 ? sp.body.length : z0;
  const days = rng(1, 15).map((i) => addD(TODAY, i)), has = days.filter((d) => openSlots(p.key, d).length);
  S.form.proDay = S.form.proDay && has.includes(S.form.proDay) ? S.form.proDay : has[0];
  let h = '<div class="sec">Open times</div>';
  if (!has.length) h += para('No open times in the next 2 weeks.');
  else {
    h += `<div class="strip">${days.map((d) => { const n = openSlots(p.key, d).length; return n ? `<button class="chip ${d === S.form.proDay ? 'on' : ''}" ${on(() => { S.form.proDay = d; })}>${WD[dow(d)]} ${dd(d)}</button>` : `<span class="chip" aria-disabled="true" style="opacity:.35;display:inline-flex;align-items:center">${WD[dow(d)]} ${dd(d)}</span>`; }).join('')}</div>`;
    h += `<div class="chips">${openSlots(p.key, S.form.proDay).map((o) => `<button class="chip" ${on(() => bookSheet(p.key, hit ? 'Paid hitting' : 'Private lesson', dShort(o.d), null, o))}>${tm(o.st)}</button>`).join('')}</div>`;
  }
  sp.body = sp.body.slice(0, a) + h + sp.body.slice(z);
  sp.note = (sp.note || '') + ' Open times come from the coach’s bookable hours minus anything on their calendar; a one-off open time from + → Lesson (no For) shows too.';
  return sp;
};

// ---- blocks: tap an empty time on your Day or Week calendar → Block this time (a grey Busy block; open times skip it) ----
let busyN = 0;
const _style8 = style;
style = function (it) { return it && it.busy ? { fill: '#eef0f3', ink: '#4b5563', dash: false } : _style8(it); };
const _title8 = entryTitle;
entryTitle = function (it) { return it && it.busy ? 'Busy' : _title8(it); };
const tIn = (v) => { const [h, m] = String(v).split(':').map(Number); return h * 60 + (m || 0); };
const tOut = (m) => `${pad2(Math.floor(m / 60))}:${pad2(m % 60)}`;
function blockSheet(d, st) {
  S.form.bkA = tOut(st); S.form.bkB = tOut(Math.min(st + 60, 23 * 60)); S.form.bkRep = 'once'; S.form.bkNote = ''; S.form.bkUntil = '';
  sheet(() => `<h3>Block this time</h3>${para(`${dShort(d)}. People can’t book you then.`)}${fld('Start', S.form.bkA, '', 'bkA', 'time')}${fld('End', S.form.bkB, '', 'bkB', 'time')}${segRow([['Once', () => { S.form.bkRep = 'once'; }, S.form.bkRep === 'once'], ['Weekly', () => { S.form.bkRep = 'weekly'; }, S.form.bkRep === 'weekly']])}${S.form.bkRep === 'weekly' ? para(`Every ${WDL[dow(d)]}${S.form.bkUntil ? ` until ${dShort(S.form.bkUntil)}` : ''}.`) + `<div class="fld"><label>Until (optional)</label><input type="date" min="${addD(d, 7)}" max="2027-11-30" value="${esc(S.form.bkUntil || '')}" onchange="S.form.bkUntil=this.value;render()"></div>` : para('Just this day.')}<div class="fld"><textarea rows="2" maxlength="200" placeholder="Note (only you see it)" oninput="S.form.bkNote=this.value">${esc(S.form.bkNote || '')}</textarea></div>${btn('Block', () => {
    const a = tIn(S.form.bkA), z = tIn(S.form.bkB);
    if (!(z > a)) return toast('Pick an end time after the start.');
    const key = 'busy' + (++busyN), dates = [d];
    // weekly with no Until has no end; the tour draws it a year ahead (the calendar's range)
    const until = S.form.bkRep === 'weekly' ? (S.form.bkUntil || '2027-11-30') : d;
    if (S.form.bkRep === 'weekly') for (let x = addD(d, 7); x <= until; x = addD(x, 7)) dates.push(x);
    const s = { key, coach: PKEY[S.pid] || 'alex', what: 'Busy', short: 'Busy', where: '', kind: 'busy', roster: [], cap: 0, price: 0, dates, start: a, end: z, note: (S.form.bkNote || '').trim(), weekly: S.form.bkRep === 'weekly', until: S.form.bkRep === 'weekly' ? S.form.bkUntil || null : null };
    dates.forEach((x) => addItem(S.pid, { id: `${key}@${x}`, s, pid: S.pid, date: x, start: a, end: z, side: 'teach', f: 'teach', ended: false, busy: true }));
    S.ov = null; toast(s.weekly ? `Blocked every ${WDL[dow(d)]}${s.until ? ` until ${dShort(s.until)}` : ''}. Your page skips it.` : 'Blocked. Your page skips it.');
  })}`);
}
const _entry8 = SCR.entry;
SCR.entry = (c) => {
  const it = (ITEMS[S.pid] || []).find((x) => x.id === c.id);
  if (it && it.busy) {
    const all = ITEMS[S.pid].filter((x) => x.s === it.s && !x.cancelled && x.date >= TODAY);
    const body = it.cancelled ? ban('Removed. Those times are open again.') : (it.s.note ? `<div class="card">${kv('Note', it.s.note)}</div>` : '') + para(it.s.weekly ? `Every ${WDL[dow(it.date)]}${it.s.until ? ` until ${dShort(it.s.until)}` : ''}. People can’t book you then.` : 'People can’t book you then.') + btn(it.s.weekly ? 'Remove this one' : 'Remove', () => { it.cancelled = true; toast('Removed. Those times are open again.'); }, 'd') + (it.s.weekly ? btn('Remove every week', () => { all.forEach((x) => { x.cancelled = true; }); toast('Removed every week.'); }, 's') : '');
    return { title: 'Busy', sub: `${dShort(it.date)} · ${tmr(it.start, it.end)}`, body, note: 'A block: your open times skip it. Nobody else sees it or the note.' };
  }
  return _entry8(c);
};
// the Day and Week grids learn their hours so an empty tap can open Block this time
function gridH0(its) { let H0 = Math.max(6, Math.floor(Math.min(...its.map((x) => x.start)) / 60) - 1); if (its[0].date === TODAY) H0 = Math.min(H0, Math.floor(NOWMIN / 60)); return H0; }
const _dayGrid8 = dayGrid;
dayGrid = function (its, HH, width) { return _dayGrid8(its, HH, width).replace('<div class="grid" ', `<div class="grid" data-blk="day" data-d="${its[0].date}" data-h0="${gridH0(its)}" data-hh="${HH}" data-top="4" data-left="46" `); };
const _weekGrid8 = weekGrid;
weekGrid = function (ws, its, HH, dayFn, wide) {
  const wk = its.filter((x) => x.date >= ws && x.date <= addD(ws, 6)), H0 = wk.length ? Math.max(6, Math.floor(Math.min(...wk.map((x) => x.start)) / 60) - 1) : 7;
  return _weekGrid8(ws, its, HH, dayFn, wide).replace('<div class="grid" ', `<div class="grid" data-blk="week" data-ws="${ws}" data-h0="${H0}" data-hh="${HH}" data-top="44" data-left="30" `);
};
function emptyDayGrid(d) {
  const HH = 66, H0 = 7, H1 = 21;
  let h = `<div class="grid" data-blk="day" data-d="${d}" data-h0="${H0}" data-hh="${HH}" data-top="4" data-left="46" style="height:${(H1 - H0) * HH + 8}px">`;
  for (let x = H0; x <= H1; x++) { const y = 4 + (x - H0) * HH; h += `<div class="hl" style="top:${y}px"></div>${x < H1 ? `<div class="hr" style="top:${y + 2}px">${tm(x * 60)}</div>` : ''}`; }
  return h + '</div>';
}
document.addEventListener('click', (e) => {
  const g = e.target.closest && e.target.closest('.grid[data-blk]');
  if (!g || e.target.closest('button') || !PKEY[S.pid] || !P().plus || S.mode === 'web') return;
  const r = g.getBoundingClientRect(), sc = r.width / g.offsetWidth || 1, y = (e.clientY - r.top) / sc - +g.dataset.top, x = (e.clientX - r.left) / sc - +g.dataset.left;
  if (y < 0 || x < 0) return;
  const st = Math.max(6 * 60, Math.min(22 * 60, (+g.dataset.h0) * 60 + Math.floor(y / +g.dataset.hh * 2) * 30));
  const d = g.dataset.blk === 'day' ? g.dataset.d : addD(g.dataset.ws, Math.min(6, Math.floor(x / ((g.offsetWidth - +g.dataset.left) / 7))));
  if (d < TODAY) return;
  blockSheet(d, st); render();
});

// ---- the setup flow ----
function startCoachingSheet() { sheet(() => `<h3>Start coaching</h3>${row('I coach', 'Private lessons, groups, camps', () => { delete SETUP[S.pid]; suOf(S.pid).kind = 'coach'; S.ov = null; push({ s: 'setup', step: 1 }); })}${row('I offer paid hitting', 'Hitting sessions with players', () => { delete SETUP[S.pid]; const u = suOf(S.pid); u.kind = 'hitter'; u.len = 90; S.ov = null; push({ s: 'setup', step: 1 }); })}`); }
function suLoad(u) { if (S.form.suFor === S.pid) return; Object.assign(S.form, { suFor: S.pid, suPrice: u.price, suSemiPrice: u.semiPrice, suVenmo: u.pay.Venmo || '', suZelle: u.pay.Zelle || '', suBio: u.bio, suCerts: u.certs, suCourt: '' }); }
function suSave(u) { u.price = S.form.suPrice; u.semiPrice = S.form.suSemiPrice; if (u.pay.Venmo !== null) u.pay.Venmo = S.form.suVenmo; if (u.pay.Zelle !== null) u.pay.Zelle = S.form.suZelle; u.bio = S.form.suBio; u.certs = S.form.suCerts; }
const suKey = () => PKEY[S.pid] || ('u' + S.pid);
function suHours() { const k = suKey(); HOURS[k] = HOURS[k] || {}; COURTS[k] = COURTS[k] || []; return HOURS[k]; }
function hourGrid(H) {
  const head = `<div></div>${DAY_ORDER.map((d) => `<div style="text-align:center;font-size:12px;color:#6b7280;font-weight:600">${WD[d]}</div>`).join('')}`;
  const cells = H_ROWS.map((h) => `<div style="font-size:11px;color:#9ca3af;text-align:right;padding-right:4px;line-height:30px">${h % 3 === 0 ? hm(h) : ''}</div>${DAY_ORDER.map((d) => `<div class="hc ${(H[d] || []).includes(h) ? 'on' : ''}" data-d="${d}" data-h="${h}"></div>`).join('')}`).join('');
  return `<div class="hg" style="display:grid;grid-template-columns:44px repeat(7,1fr);gap:2px;touch-action:none;user-select:none">${head}${cells}</div>`;
}
SCR.setup = (c) => {
  const u = suOf(S.pid), step = c.step, edit = !!c.edit, hit = u.kind === 'hitter';
  suLoad(u);
  const nextTo = (n) => () => { suSave(u); if (edit) { back(); toast('Saved. Your page uses this now.'); return; } push({ s: 'setup', step: n }); };
  let b = edit ? '' : `<div class="p" style="font-weight:600">Step ${step} of 5</div><div style="height:4px;background:#e5e7eb;border-radius:2px;margin:-4px 0 4px"><div style="width:${step * 20}%;height:4px;background:#c2410c;border-radius:2px"></div></div>`;
  let title = '', go = null, skip = false, label = edit ? 'Save' : 'Next';
  if (step === 1) {
    title = 'What you offer';
    b += sec(hit ? 'Paid hitting' : 'Private lesson') + `<div class="chips">${(hit ? [60, 90, 120] : [30, 45, 60, 90]).map((m) => `<button class="chip ${u.len === m ? 'on' : ''}" ${on(() => { u.len = m; })}>${m} min</button>`).join('')}</div>` + fld('Price', S.form.suPrice, hit ? '$60' : '$90', 'suPrice', 'num');
    if (!hit) b += listOf([sw('Semi-private', u.semi, () => { u.semi = !u.semi; }, 'Two players, each pays')]) + (u.semi ? fld('Price each', S.form.suSemiPrice, '$55', 'suSemiPrice', 'num') : '');
    go = () => { if (!(parseInt(S.form.suPrice, 10) > 0)) return toast('Add a price.'); nextTo(2)(); };
  } else if (step === 2) {
    const H = suHours(), k = suKey();
    title = 'Bookable hours';
    b += para('Tap or drag to mark when people can book you.') + `<div class="chips">${[['Weekdays 3–8 PM', () => { [1, 2, 3, 4, 5].forEach((d) => { H[d] = [...new Set((H[d] || []).concat(rng(15, 20)))]; }); }], ['Sat 8 AM–12 PM', () => { H[6] = [...new Set((H[6] || []).concat(rng(8, 12)))]; }], ['Clear', () => { Object.keys(H).forEach((d) => { delete H[d]; }); }]].map(([l, f]) => `<button class="chip" ${on(f)}>${l}</button>`).join('')}</div>` + hourGrid(H) + para(hoursLine(H), true);
    b += sec('Courts') + `<div class="chips">${[...new Set(COURTS_ALL.concat(COURTS[k]))].map((n) => `<button class="chip ${COURTS[k].includes(n) ? 'on' : ''}" ${on(() => { COURTS[k] = COURTS[k].includes(n) ? COURTS[k].filter((x) => x !== n) : COURTS[k].concat([n]); })}>${esc(n)}</button>`).join('')}</div>` + `<div style="display:flex;gap:8px;align-items:flex-end"><div style="flex:1">${fld('', S.form.suCourt, 'Add a court', 'suCourt')}</div>${mini('Add', () => { const n = (S.form.suCourt || '').trim(); if (n && !COURTS[k].includes(n)) COURTS[k].push(n); S.form.suCourt = ''; }, 's')}</div>`;
    b += sec('Time between lessons') + `<div class="chips">${[0, 15, 30].map((m) => `<button class="chip ${(GAP[k] || 0) === m ? 'on' : ''}" ${on(() => { GAP[k] = m; })}>${m} min</button>`).join('')}</div>`;
    go = () => { if (!Object.values(H).some((x) => x && x.length)) return toast('Mark at least one hour.'); if (!COURTS[k].length) return toast('Pick a court.'); nextTo(3)(); };
  } else if (step === 3) {
    const pay = u.pay;
    title = 'How you get paid';
    b += para('Players see these when they pay you. Pick at least one.');
    b += listOf([sw('Venmo', pay.Venmo !== null, () => { pay.Venmo = pay.Venmo === null ? '' : null; })]) + (pay.Venmo !== null ? fld('Venmo', S.form.suVenmo, '@your-name', 'suVenmo') : '');
    b += listOf([sw('Zelle', pay.Zelle !== null, () => { pay.Zelle = pay.Zelle === null ? '' : null; })]) + (pay.Zelle !== null ? fld('Zelle', S.form.suZelle, 'Email or phone', 'suZelle') : '');
    b += listOf([sw('Card', pay.Card, () => { pay.Card = !pay.Card; }, pay.Card ? 'You add your bank after setup. It takes about 5 minutes.' : null), sw('Cash at court', pay.Cash, () => { pay.Cash = !pay.Cash; })]);
    go = () => { suSave(u); const ok = (pay.Venmo && pay.Venmo.trim()) || (pay.Zelle && pay.Zelle.trim()) || pay.Card || pay.Cash; if (!ok) return toast(pay.Venmo !== null || pay.Zelle !== null ? 'Add your Venmo or Zelle.' : 'Pick at least one way to get paid.'); nextTo(4)(); };
  } else if (step === 4) {
    title = 'Cancel rule'; skip = !edit;
    b += sec('Free to cancel until') + `<div class="chips">${[12, 24, 48].map((h) => `<button class="chip ${u.cancel === h ? 'on' : ''}" ${on(() => { u.cancel = h; })}>${h} hours before</button>`).join('')}</div>`;
    b += sec('After that, or a no-show') + `<div class="chips">${['Full price', 'Half', 'Nothing'].map((x) => `<button class="chip ${u.late === x ? 'on' : ''}" ${on(() => { u.late = x; })}>${x}</button>`).join('')}</div>`;
    b += para(`Free to cancel until ${u.cancel} hours before. After that, ${u.late === 'Nothing' ? 'it’s still free' : u.late === 'Half' ? 'they pay half' : 'they pay the full price'}.`, true);
    go = nextTo(5);
  } else {
    title = 'Your page'; skip = !edit; label = edit ? 'Save' : 'Share your page';
    b += `<div style="display:flex;gap:14px;align-items:center">${photoBtn(P().name, true)}<div class="p">Add a photo so people know who they’re meeting.</div></div>`;
    b += `<div class="fld"><label>Bio</label><textarea rows="3" placeholder="What you teach and who you like to work with" oninput="S.form.suBio=this.value">${esc(S.form.suBio || '')}</textarea></div>` + fld('Certifications', S.form.suCerts, 'USPTA, PTR…', 'suCerts');
    go = () => { suSave(u); if (edit) { back(); toast('Saved.'); return; } suFinish(true); };
  }
  b += btn(label, go || (() => {})) + (skip ? btn('Skip', () => { suSave(u); if (step === 4) push({ s: 'setup', step: 5 }); else suFinish(false); }, 's') : '');
  return { title, body: b, note: `Coach and hitter setup${edit ? ' (editing from Me → Lessons)' : ''}: steps 1–3 are required (what you offer, bookable hours and courts, how you get paid); 4 (cancel rule) and 5 (your page) can be skipped. Everything stays editable in Me → Lessons.${S.pid !== 'nc' ? ' In the tour, this person stays as they are after setup.' : ''}` };
};
function suFinish(share) {
  const u = suOf(S.pid), k = suKey(), hit = u.kind === 'hitter', price = parseInt(u.price, 10) || (hit ? 60 : 90);
  u.done = true; LEN[k] = u.len;
  if (S.pid === 'nc') {
    COACHES.nina = { call: hit ? 'Nina' : 'Coach Nina', full: hit ? 'Nina Alvarez (hitting partner)' : 'Coach Nina Alvarez', first: 'Nina' };
    PAY_TO.nina = { Venmo: u.pay.Venmo || undefined, Zelle: u.pay.Zelle || undefined };
    const p = { key: 'nina', name: 'Nina Alvarez', role: hit ? 'Paid hitting partner' : 'Coach', rating: PEOPLE.nc.rating, area: 'Fremont', from: price, next: '', kinds: hit ? ['Paid hitting'] : ['Private'].concat(u.semi ? ['Semi-private'] : []), kids: !hit, adults: true, bio: u.bio || 'New on Vamo.', certs: u.certs, where: COURTS.nina.join(', '), prices: [[`${hit ? 'Paid hitting' : 'Private'} ${u.len} min`, money(price)]].concat(!hit && u.semi ? [[`Semi-private ${u.len} min`, `${money(parseInt(u.semiPrice, 10) || 55)} each`]] : []) };
    const i = PROS.findIndex((x) => x.key === 'nina'); if (i >= 0) PROS[i] = p; else PROS.push(p);
  }
  S.stack = [rootOf('cal')];
  toast(share ? 'Opens the share menu with your page link. You’re set up: people can book your open times now.' : 'You’re set up. People can book your open times now.');
}
// Nina's Calendar: finish setting up
const _cal8 = SCR.cal;
SCR.cal = (c) => {
  const sp = _cal8(c);
  if (S.pid === 'nc' && !suOf('nc').done) sp.body = ban('Finish setting up so people can book you.') + btn('Set up', () => push({ s: 'setup', step: 1 })) + sp.body;
  if (c.view === 'day' && P().plus && PKEY[S.pid] && sp.body.includes('Nothing on this day.')) sp.body = sp.body.replace(para('Nothing on this day.'), emptyDayGrid(c.arg));
  return sp;
};
// + → Lesson: a coach needs a way to get paid first (an invite works before bookable hours are set)
const hasPay = (u) => !!((u.pay.Venmo && u.pay.Venmo.trim()) || (u.pay.Zelle && u.pay.Zelle.trim()) || u.pay.Card || u.pay.Cash);
const _plus8 = plusSheet;
plusSheet = function () {
  if (PKEY[S.pid] && !hasPay(suOf(S.pid))) return sheet(() => `<h3>New</h3>${para('First, add how you get paid. Then you can invite people to lessons.')}${btn('How you get paid', () => { S.ov = null; push({ s: 'setup', step: 3, edit: true }); })}`);
  return _plus8();
};
// a new coach's empty Calendar: setup first, then Add a lesson / Share your page
const _emptyCal8 = emptyCal;
emptyCal = function () {
  if (!P().plus || !PKEY[S.pid]) return _emptyCal8();
  return suOf(S.pid).done ? `${para('Nothing on your calendar yet. People can book your open times now.', true)}${btns(btn('Add a lesson', () => plusSheet()), btn('Share your page', () => toast('Opens the share menu with your page link.'), 's'))}` : para('Nothing on your calendar yet.', true);
};
// Me: Start coaching opens the setup
const _me8 = SCR.me;
SCR.me = () => {
  const sp = _me8();
  sp.body = sp.body.replace(/<button class="row" onclick="R\(\d+,event\)"(><div class="m"><b[^>]*>Start coaching<\/b>)/, (_, rest) => `<button class="row" ${on(() => startCoachingSheet())}${rest}`);
  if (S.pid === 'nc' && suOf('nc').done) sp.body = sp.body.replace('Set up how you get paid', 'You get paid $0 this month');
  return sp;
};
// Me → Lessons: Bookable hours and Courts rows
const _lessons8 = SCR.lessons;
SCR.lessons = () => {
  const sp = _lessons8(), k = PKEY[S.pid];
  if (!k) return sp;
  suOf(S.pid);
  const blk = sec('When and where') + listOf([row('Bookable hours', hoursLine(HOURS[k] || {}) + (GAP[k] ? ` · ${GAP[k]} min between lessons` : ''), () => push({ s: 'setup', step: 2, edit: true })), row('Courts', (COURTS[k] || []).join(', ') || 'Not set', () => push({ s: 'setup', step: 2, edit: true }))]);
  const i = sp.body.indexOf('<div class="sec">');
  sp.body = i >= 0 ? sp.body.slice(0, i) + blk + sp.body.slice(i) : blk + sp.body;
  return sp;
};
SCR.coaching = SCR.lessons;
// Money for Nina after setup: her ways to get paid
const _money8 = SCR.money;
SCR.money = () => {
  const sp = _money8();
  if (S.pid === 'nc' && suOf('nc').done) { const p = suOf('nc').pay; sp.body = sp.body.replace(/(<b[^>]*>Venmo<\/b><small>)Add/, `$1${esc(p.Venmo || 'Add')}`).replace(/(<b[^>]*>Zelle<\/b><small>)Add/, `$1${esc(p.Zelle || 'Add')}`).replace(/(<b[^>]*>Card<\/b><small>)Set up/, `$1${p.Card ? 'Finish bank setup' : 'Off'}`).replace(/(<b[^>]*>Cash at court<\/b><small>)Off/, `$1${p.Cash ? 'On' : 'Off'}`); }
  return sp;
};
// the hour grid: tap or drag
(function () {
  const st = document.createElement('style');
  st.textContent = '.hc{height:30px;border-radius:4px;background:#f3f4f6}.hc.on{background:#c2410c}';
  document.head.appendChild(st);
  let paint = null;
  const cellAt = (e) => { const el = document.elementFromPoint(e.clientX, e.clientY); return el && el.classList && el.classList.contains('hc') ? el : null; };
  document.addEventListener('pointerdown', (e) => { const c = e.target.closest && e.target.closest('.hc'); if (!c) return; paint = !c.classList.contains('on'); c.classList.toggle('on', paint); e.preventDefault(); }, true);
  document.addEventListener('pointermove', (e) => { if (paint === null) return; const c = cellAt(e); if (c) c.classList.toggle('on', paint); }, true);
  const end = () => {
    if (paint === null) return; paint = null;
    const H = suHours(); Object.keys(H).forEach((d) => { delete H[d]; });
    document.querySelectorAll('.hc.on').forEach((c) => { const d = +c.dataset.d; (H[d] = H[d] || []).push(+c.dataset.h); });
    render();
  };
  document.addEventListener('pointerup', end, true);
  document.addEventListener('pointercancel', end, true);
})();

TOUR_STEPS.push(
  ['Nina (new coach): signed up with “I coach” → setup, step 1 of 5', () => { setPerson('nc'); push({ s: 'setup', step: 1 }); }],
  ['Nina: step 2 → drag to mark bookable hours, pick courts', () => { setPerson('nc'); const u = suOf('nc'); if (!(parseInt(u.price, 10) > 0)) u.price = '80'; S.form.suFor = null; push({ s: 'setup', step: 2 }); }],
  ['Nina: after setup → her page in Find shows open times from her hours', () => { setPerson('nc'); if (!suOf('nc').done) { const u = suOf('nc'); u.price = u.price || '80'; Object.assign(HOURS.nina, wk(rng(15, 20)), { 6: rng(8, 12) }); if (!COURTS.nina.length) COURTS.nina.push('Fremont Tennis Center'); u.pay.Venmo = '@nina-tennis'; suFinish(false); S.toast = null; } setPerson('m'); goTab('find'); push({ s: 'pro', key: 'nina' }); }],
  ['Alex: Me → Lessons → Bookable hours (the open times on his page come from these)', () => { setPerson('a'); goTab('me'); push({ s: 'lessons' }); }],
  ['Alex: Calendar → Day → tap an empty time → Block this time (Fri 3 PM leaves his page)', () => { setPerson('a'); goTab('cal'); Object.assign(S.stack[0], { view: 'day', arg: '2026-12-04' }); }],
);
