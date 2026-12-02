// ---- Packs (cto + owner, Dec 2): 1:1 private lessons of one length, no expiry unless the coach turns it on. Coach page "Packs" with Buy (the one Pay sheet), Money "Prepaid with Alex", "Prepaid lesson" when booking a private, coach sees "Prepaid: 6 of 10 private lessons left". ----
// owner, Dec 2: packs are for 1:1 private lessons of one length only, and there's no word "credit" on screen ("prepaid lesson" instead)
const PACKS = { alex: { n: 10, unit: 'private lessons', one: 'lesson', price: 800, mins: 60, months: 6, expires: false }, sam: { n: 5, unit: 'hitting sessions', one: 'session', price: 275, mins: 90, months: 3, expires: false } };
const CREDITS = { m: { alex: { left: 6, of: 10 } } }; // bought Oct 12; today's 5 PM lesson used one
const PACK_CLAIMS = []; // packs bought by Venmo, Zelle or cash: { pid, key, n, price, way, state: 'open' | 'got' | 'no', held }
// Not yet puts the unused credits on hold (they stay, frozen); Got it releases them
function holdLine(pid, key) {
  const c = (CREDITS[pid] || {})[key]; if (!c || !c.hold) return null;
  const due = PACK_CLAIMS.filter((x) => x.pid === pid && x.key === key && x.held).reduce((t, x) => t + x.price, 0), f = firstName(PROS.find((p) => p.key === key).name);
  return `${c.hold} on hold until ${f} confirms your ${money(due)}`;
}
function packRelease(x) { const c = (CREDITS[x.pid] || {})[x.key]; if (c && x.held) { c.left += x.held; c.hold -= x.held; } x.held = 0; x.state = 'got'; }
const reEsc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// packs live in PACKS now, not in the price list
PROS.forEach((p) => { p.prices = p.prices.filter(([k]) => !/^\d+ (lessons|sessions)$/.test(k)); });
const packLine = (k) => `${k.n} ${k.unit}`;
const packSub = (k) => `${money(k.price)} · ${k.mins} min each${k.expires ? ` · use within ${k.months} months` : ''}`;
const packFee = (p) => Math.round((Math.ceil((p + 0.3) / 0.971 * 100) / 100 - p) * 100) / 100;
function byDate(months) { const d = s2d(TODAY); d.setUTCMonth(d.getUTCMonth() + months); return `${MO[d.getUTCMonth()]} ${d.getUTCDate()}`; }
function creditsOf(pid) { return Object.entries(CREDITS[pid] || {}).filter(([, c]) => c.left > 0 || c.hold > 0); }
function packOf(name, ck) { const pid = Object.keys(CREDITS).find((x) => PEOPLE[x] && PEOPLE[x].name === name && CREDITS[x][ck]); return pid ? CREDITS[pid][ck] : null; }
const coachKey = () => (S.pid === 's' ? 'sam' : S.pid === 'a' ? 'alex' : null);

// buying: the one Pay sheet. Credits work right away; Venmo / Zelle / cash leave a "Got it / Not yet" on the coach's Money.
function packSheet(key) {
  const p = PROS.find((x) => x.key === key), k = PACKS[key], first = firstName(p.name), hit = p.role === 'Paid hitting partner';
  paySheet({
    what: `${packLine(k)} with ${first}`, amount: k.price, coach: key,
    note: (m) => `For ${hit ? `${k.mins}-min paid hitting` : `1:1 private lessons (${k.mins} min)`} with ${first}.${P().kids ? ' Anyone in your family can use them.' : ''}${k.expires ? ` Use by ${byDate(k.months)}.` : ''}${m === 'Cash at court' ? ` Pay ${first} at your next lesson.` : ''}`,
    done: (m) => {
      const c = (CREDITS[S.pid] = CREDITS[S.pid] || {})[key], by = k.expires ? byDate(k.months) : null;
      CREDITS[S.pid][key] = c && c.left > 0 ? { left: c.left + k.n, of: c.of + k.n, by: by || c.by } : { left: k.n, of: k.n, by };
      PACK_CLAIMS.forEach((x) => { if (x.pid === S.pid && x.key === key && x.state === 'no') x.state = 'redo'; });
      if (m !== 'Card') PACK_CLAIMS.push({ pid: S.pid, key, n: k.n, price: k.price, way: m, state: 'open' });
      S.ov = null;
      toast(m === 'Card' ? `Bought. ${packLine(k)} with ${first}.` : m === 'Cash at court' ? `Done. Your ${packLine(k)} are ready. Pay ${first} at your next lesson.` : `Done. Your ${packLine(k)} are ready. ${first} is told you sent ${money(k.price)}.`);
    },
  });
}

// coach / hitter page: Packs under groups and camps
const _proK = SCR.pro;
SCR.pro = (c) => {
  const sp = _proK(c), p = PROS.find((x) => x.key === c.key), k = PACKS[c.key];
  if (!k) return sp;
  const mine = P().name === p.name;
  sp.body += sec('Packs') + listOf([`<div class="row"><div class="m"><b>${esc(packLine(k))}</b><small>${esc(packSub(k))}</small></div>${mine ? '' : mini('Buy', () => packSheet(c.key))}</div>`]);
  return sp;
};

// booking a private of the pack length with that coach: "Prepaid lesson (N left)" comes first on the Pay sheet (c7)
const _socK = showOnCalendar;
showOnCalendar = function (pid, it, msg) {
  const used = (ITEMS[pid] || []).filter((x) => x.payWay === 'Credit' && !x.crUsed && x.side !== 'teach');
  if (used.length) { used.forEach((x) => { x.crUsed = true; }); const c = (CREDITS[pid] || {})[S.crKey]; if (c) c.left = Math.max(0, c.left - used.length); }
  return _socK(pid, it, msg);
};
// Maya's lesson today (pmaya) is paid with a credit: not in To pay, not in To do
const isTodayCredit = (it) => !!(it && it.s && it.s.key === 'pmaya' && it.date === TODAY);
const _payTagK = payTag;
payTag = function (pid, it) { return it && (it.payWay === 'Credit' || isTodayCredit(it)) ? 'Prepaid' : _payTagK(pid, it); };
const _ruleK = ruleLine;
ruleLine = function (it) { return it && it.side !== 'teach' && (it.payWay === 'Credit' || isTodayCredit(it)) && isLate(it) && !it.moved ? 'It’s less than 24 hours away, so cancelling now uses up this prepaid lesson.' : _ruleK(it); };
const _unpaidK = unpaidFor;
unpaidFor = function (pid, it) { return isTodayCredit(it) ? false : _unpaidK(pid, it); };
const _todosK = todosOf;
todosOf = function (pid) { return _todosK(pid).filter((n) => !(pid === 'm' && n.id === 'today')); };
const _meK = SCR.me;
SCR.me = () => { const sp = _meK(); if (S.pid === 'm') sp.body = sp.body.replace('To pay $115', 'To pay $25'); return sp; };

// Money: Credits under You pay
const _moneyK = SCR.money;
SCR.money = () => {
  const sp = _moneyK(), cs = creditsOf(S.pid), ck = coachKey();
  // the buyer: a pack the coach hasn't got yet stays in You pay
  const no = PACK_CLAIMS.filter((x) => x.pid === S.pid && x.state === 'no');
  if (no.length) {
    const i = sp.body.indexOf('<div class="sec">You pay</div>') + 30, tail = sp.body.slice(i);
    const rows = no.map((x) => { const f = firstName(PROS.find((p) => p.key === x.key).name); return `<div class="row"><div class="m"><b>${esc(`${x.n} ${PACKS[x.key].unit} with ${f}`)}</b><small style="color:#b45309;font-weight:600">${esc(`${f} hasn’t seen your ${money(x.price)} ${x.way === 'Cash at court' ? 'cash' : x.way} yet`)}</small></div>${mini('Pay again', () => packRepay(x), 's')}${mini('Message', () => openChatWith(x.key))}</div>`; }).join('');
    sp.body = sp.body.slice(0, i) + (tail.startsWith('<div class="list">') ? '<div class="list">' + rows + tail.slice(18) : listOf([rows]) + tail.replace(/^<div class="p ">Nothing to pay\.<\/div>/, ''));
  }
  // the coach: packs paid by Venmo, Zelle or cash wait for Got it / Not yet
  const open = ck ? PACK_CLAIMS.filter((x) => x.key === ck && (x.state === 'open' || x.state === 'no')) : [];
  if (open.length) {
    const rows = (open.map((x) => { const n = PEOPLE[x.pid].name; return `<div class="row"><div class="m"><b>${esc(n)}</b><small>${esc(`${x.n} ${PACKS[x.key].unit} · ${money(x.price)} · ${x.state === 'no' ? 'you said not yet' : x.way === 'Cash at court' ? 'cash at the next lesson' : 'sent by ' + x.way}`)}</small></div>${x.state === 'no' ? '' : mini('Not yet', () => packNotYet(x), 's')}${mini('Got it', () => { packRelease(x); toast('Marked as paid.'); })}</div>`; }));
    const hy = sp.body.indexOf('<div class="sec">How you get paid</div>'), has = sp.body.indexOf('>Not paid yet<') >= 0;
    const r = rows.join('');
    sp.body = has && sp.body.slice(hy - 6, hy) === '</div>' ? sp.body.slice(0, hy - 6) + r + sp.body.slice(hy - 6) : sp.body.slice(0, hy) + para('Not paid yet') + listOf([r]) + sp.body.slice(hy);
  }
  if (S.pid === 'm') sp.body = sp.body.replace(/<div class="row"><div class="m"><b>Private lesson with Alex<\/b><small>Today · \$90<\/small><\/div><button[^>]*>Pay \$90<\/button><\/div>/, '');
  if (!cs.length) return sp;
  const rows = listOf(cs.map(([key, c]) => { const hl = holdLine(S.pid, key), f = firstName(PROS.find((x) => x.key === key).name), by = c.by ? ` · use by ${c.by}` : ''; return `<div class="row"><div class="m"><b>${esc(`Prepaid with ${f}`)}</b><small>${esc(`${c.left} ${PACKS[key].unit} left${by}`)}</small>${hl ? `<small style="color:#b45309">${esc(hl)}</small>` : ''}</div></div>`; }));
  const r = sp.body.indexOf('>Receipts<'), at = r >= 0 ? sp.body.lastIndexOf('<div class="list">', r) : sp.body.indexOf('<div class="sec">', 10);
  sp.body = at >= 0 ? sp.body.slice(0, at) + rows + sp.body.slice(at) : sp.body + rows;
  return sp;
};

function packNotYet(x) {
  const c = (CREDITS[x.pid] || {})[x.key], f = firstName(PEOPLE[x.pid].name);
  if (c && !x.held) { x.held = Math.min(c.left, x.n); c.left -= x.held; c.hold = (c.hold || 0) + x.held; }
  x.state = 'no'; toast(`${f} is told. Those ${PACKS[x.key].unit} are on hold until you get it.`);
}
// the buyer pays again for a pack on hold
function packRepay(x) {
  const f = firstName(PROS.find((p) => p.key === x.key).name);
  paySheet({
    what: `${x.n} ${PACKS[x.key].unit} with ${f}`, amount: x.price, coach: x.key,
    note: (m) => m === 'Card' ? 'Your prepaid lessons come back as soon as you pay.' : m === 'Cash at court' ? `Pay ${f} at your next lesson. Your prepaid lessons come back once ${f} has it.` : `Your prepaid lessons come back once ${f} has it.`,
    done: (m) => { x.way = m; if (m === 'Card') { packRelease(x); toast(`Paid. Your ${PACKS[x.key].unit} with ${f} are back.`); } else { x.state = 'open'; toast(`Thanks. ${f} is told.`); } },
  });
}

// coach Lessons: Packs section, tap to edit
function packEditSheet(ck) {
  const k = PACKS[ck];
  S.form.pkN = String(k.n); S.form.pkPrice = String(k.price); S.form.pkMo = `${k.months} months`; S.form.pkExp = !!k.expires; S.form.pkMin = `${k.mins} min`;
  sheet(() => `<h3>Pack</h3>${fld(k.unit === 'sessions' ? 'Sessions' : 'Lessons', S.form.pkN, '10', 'pkN', 'num')}${fld('Price', S.form.pkPrice, '$', 'pkPrice', 'num')}${fld('Length', S.form.pkMin, '60 min', 'pkMin')}${listOf([sw('Expires', S.form.pkExp, () => { S.form.pkExp = !S.form.pkExp; })])}${S.form.pkExp ? fld('Use within', S.form.pkMo, '6 months', 'pkMo') : ''}${btn('Save', () => { const n = parseInt(S.form.pkN, 10), pr = parseInt(S.form.pkPrice, 10), mo = parseInt(S.form.pkMo, 10); if (n > 0) k.n = n; if (pr > 0) k.price = pr; const mi = parseInt(S.form.pkMin, 10); if (mi > 0) k.mins = mi; k.expires = S.form.pkExp; if (k.expires && mo > 0) k.months = mo; S.ov = null; toast('Saved. New buyers get this.'); })}`);
}
const _lessonsK = SCR.lessons;
SCR.lessons = () => {
  const sp = _lessonsK(), ck = coachKey(), k = ck && PACKS[ck];
  if (!k) return sp;
  const block = sec('Packs') + listOf([row(packLine(k), packSub(k), () => packEditSheet(ck))]);
  const past = sp.body.indexOf('<div class="sec">Past</div>'), add = sp.body.lastIndexOf('<button class="btn s"'), at = past >= 0 ? past : add;
  sp.body = at >= 0 ? sp.body.slice(0, at) + block + sp.body.slice(at) : sp.body + block;
  return sp;
};
SCR.coaching = SCR.lessons;

// coach: Students list and the person page show the pack
const _peopleK = SCR.people;
SCR.people = () => {
  const sp = _peopleK(), ck = coachKey();
  if (!ck) return sp;
  Object.keys(CREDITS).forEach((pid) => {
    const c = CREDITS[pid][ck], n = PEOPLE[pid] && PEOPLE[pid].name;
    if (!c || !n) return;
    sp.body = sp.body.replace(new RegExp(`(<b style="[^"]*">${reEsc(esc(n))}</b>(?:<small[^>]*>[^<]*</small>)*)`), `$1<small>Prepaid: ${c.left} of ${c.of} ${PACKS[ck].unit} left</small>`);
  });
  return sp;
};
function withPack(sp, name) {
  const c = packOf(name, coachKey());
  if (!c) return sp;
  const card = `<div class="card">${kv('Prepaid', `${c.left} of ${c.of} ${PACKS[coachKey()].unit} left`)}</div>`, i = sp.body.indexOf('<div class="sec">');
  sp.body = i >= 0 ? sp.body.slice(0, i) + card + sp.body.slice(i) : sp.body + card;
  return sp;
}
const _stuK = SCR.student;
SCR.student = (c) => { const sp = _stuK(c), st = STU[c.k]; return st ? withPack(sp, st.name) : sp; };
const _plK = SCR.player;
SCR.player = (c) => (coachKey() ? withPack(_plK(c), c.n) : _plK(c));

function demoPackClaim() {
  if (PACK_CLAIMS.some((x) => x.state === 'open')) return;
  const c = CREDITS.m.alex; c.left += 10; c.of += 10;
  PACK_CLAIMS.push({ pid: 'm', key: 'alex', n: 10, price: 800, way: 'Venmo', state: 'open' });
}
TOUR_STEPS.push(
  ['Maya: Alex’s page → Packs → Buy (pick Venmo, then I’ve sent it)', () => { setPerson('m'); goTab('find'); push({ s: 'pro', key: 'alex' }); }],
  ['Maya: Money → Prepaid with Alex (6 private lessons left)', () => { setPerson('m'); goTab('me'); push({ s: 'money' }); }],
  ['Maya: book an open time on Alex’s page → Next → Prepaid lesson', () => { setPerson('m'); goTab('find'); push({ s: 'pro', key: 'alex' }); }],
  ['Alex: Money → Maya’s pack by Venmo (Got it / Not yet)', () => { demoPackClaim(); setPerson('a'); goTab('me'); push({ s: 'money' }); }],
  ['Alex: Students → Maya (Prepaid: 6 of 10 private lessons left)', () => { setPerson('a'); goTab('me'); push({ s: 'people' }); }],
  ['Alex: Lessons → Packs → Expires is off unless you turn it on', () => { setPerson('a'); goTab('me'); push({ s: 'lessons' }); }],
);
