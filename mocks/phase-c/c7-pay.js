// ---- One Pay sheet (owner, Dec 2) for every Pay / Buy / Book / Sign up: what · amount · every method the coach takes (last used picked) · card fee only for Card · total · one button. ----
const PAY_METHODS = ['Card', 'Venmo', 'Zelle', 'Cash at court'];
const PAY_TO = { alex: { Venmo: '@alex-rivera-tennis', Zelle: 'alex@riveratennis.com' }, maria: { Venmo: '@maria-lopez-tennis', Zelle: 'maria@lopeztennis.com' }, sam: { Venmo: '@sam-okafor', Zelle: 'sam.okafor@gmail.com' } };
S.lastPay = S.lastPay || {};
const r2 = (n) => Math.round(n * 100) / 100;
function keepToast(msg) { const ov = S.ov; toast(msg); S.ov = ov; }
// o: { what, sub, amount, coach, credit: {left, n}, hold, chargeAt (card charged later: the button says Book), note(m), back, done(m, total) }
const chargeWhen = (date, start) => `${dShort(addD(date, -1))} at ${tm(start)}`;
function paySheet(o) {
  const first = COACHES[o.coach] ? COACHES[o.coach].first : 'the coach', to = PAY_TO[o.coach] || {};
  S.form.payM = o.credit ? 'Credit' : (S.lastPay[S.pid] || 'Card');
  // o.hold: prepaid lessons on hold, shown under the options
  sheet(() => {
    const m = S.form.payM, cr = m === 'Credit', fee = m === 'Card' ? packFee(o.amount) : 0, total = r2(o.amount + fee), cn = o.credit ? `${o.credit.n} prepaid ${o.credit.one}${o.credit.n > 1 ? 's' : ''}` : '';
    let h = o.back ? `<button style="border:0;background:none;color:#2563eb;font:inherit;font-size:15px;padding:0 12px 0 0;min-height:44px;align-self:flex-start" ${on(o.back)}>‹ Back</button>` : '';
    h += `<h3>${esc(o.what)}</h3>${o.sub ? para(o.sub) : ''}<div style="font-size:28px;font-weight:700;margin:2px 0 6px">${esc(money(o.amount))}</div>`;
    h += sec('How to pay') + (o.credit ? opt(`Prepaid ${o.credit.one} (${o.credit.left} left)`, cr, () => { S.form.payM = 'Credit'; }) : '') + (o.hold ? `<div class="p" style="color:#b45309">${esc(o.hold)}</div>` : '') + PAY_METHODS.map((x) => opt(x, m === x, () => { S.form.payM = x; })).join('');
    if (m === 'Venmo' && to.Venmo) h += `<div class="card soft"><div class="p ink">Opens Venmo with ${esc(money(o.amount))} to ${esc(first)} filled in. Come back and tap I’ve sent it.</div>${btns(mini('Open Venmo', () => keepToast(`Opens Venmo: ${to.Venmo}, ${money(o.amount)}, note “Vamo · ${o.what}”.`), 's'))}</div>`;
    if (m === 'Zelle' && to.Zelle) h += `<div class="card soft"><div class="p ink">Send ${esc(money(o.amount))} by Zelle in your bank app to ${esc(to.Zelle)}. Then tap I’ve sent it.</div>${btns(mini(/@/.test(to.Zelle) ? 'Copy email' : 'Copy phone', () => keepToast(`Copied ${to.Zelle}.`), 's'))}</div>`;
    const note = o.note ? o.note(m) : '';
    h += `<div class="card soft">${m === 'Card' ? kv('Card fee', money(fee)) : ''}${kv('Total', cr ? cn : money(total))}${note ? `<div class="p">${esc(note)}</div>` : ''}</div>`;
    h += btn(cr ? 'Book' : m === 'Card' ? (o.chargeAt ? `Book · ${money(total)}` : `Pay ${money(total)}`) : m === 'Cash at court' ? 'Pay at the court' : 'I’ve sent it', () => { if (!cr) S.lastPay[S.pid] = m; o.done(m, total); });
    return h;
  });
}
const paidToast = (m, first, amt) => m === 'Card' ? `Paid. ${first} is told.` : m === 'Cash at court' ? `Done. Pay ${first} ${money(amt)} at the court.` : `Thanks. ${first} is told you sent ${money(amt)}.`;

// Booking: steps 1–2 (time, who's playing), then Next opens the Pay sheet.
// A second declaration replaces m5's base before any wrapper runs, so s1-progress's Plan card still wraps this one.
function bookSheet(pkey, what, when, sess, slot) {
  const p = PROS.find((x) => x.key === pkey), parent = !!P().kids, full = sess && /Full/.test(sess.left), hit = p.role === 'Paid hitting partner';
  const forKid = parent && (S.findF.for === 'noah' || S.findF.for === 'leo') ? firstName(STU[S.findF.for].name) : null;
  S.form.who = S.form.bookKey === what + when ? S.form.who : (parent ? { [forKid || 'Noah']: true } : { Me: true });
  S.form.bookKey = what + when;
  S.form.rep = S.form.rep || 'one';
  const weekly = sess && sess.kind === 'Group';
  const jr = p.prices.find(([k]) => /Junior/.test(k)), price = sess ? sess.price : hit ? 60 : parent && jr ? Number(jr[1].replace(/\D/g, '')) : Number(((p.prices[0] || [])[1] || '$90').replace(/\D/g, '')) || 90;
  const who = parent ? ['Noah', 'Leo', 'Me'] : ['Me'];
  const why = (w) => { if (!sess || !sess.kids) return w === 'Me' && sess && sess.kids ? 'This one is kids only.' : null; if (w === 'Me') return 'This one is kids only.'; const k = w.toLowerCase(); if (!fitsKid(sess, k)) return `${w} is ${KID_AGE[k]}; this one is for ages ${sess.ages[0]}–${sess.ages[1]}.`; if (kidIn(sess, k)) return `${w} is already in this.`; return null; };
  const adultOnly = (w) => sess && sess.adults && !sess.kids && w !== 'Me' ? 'This one is for adults.' : null;
  const anyOk = who.some((w) => !why(w) && !adultOnly(w));
  const late = !!(slot && ((s2d(slot.d) - s2d(TODAY)) / 60000 + slot.st - NOWMIN) < 1440);
  const dateLine = `${when}${slot ? ' · ' + tmr(slot.st, slot.en) : ''}${sess && SERKEY[sess.key] && !weekly && !sess.unit ? ` · next ${dShort(datesOf(SERKEY[sess.key]).find((d) => d > TODAY))}` : ''}`;
  const picked = () => who.filter((w) => S.form.who[w] && !why(w) && !adultOnly(w));
  const totalOf = () => picked().length * price * (sess && sess.unit ? 3 : 1);
  const reopen = () => bookSheet(pkey, what, when, sess, slot);
  const d0 = slot ? slot.d : sess && SERKEY[sess.key] ? datesOf(SERKEY[sess.key]).find((d) => d > TODAY) : addD(TODAY, 2), st0 = slot ? slot.st : sess && SERKEY[sess.key] ? SERKEY[sess.key].start : H_(18);
  const chargeAt = late || !d0 ? null : chargeWhen(d0, st0);
  const book = (m) => {
    const pk = picked(), s = sess && SERKEY[sess.key] ? SERKEY[sess.key] : { key: 'bk' + (++addN), coach: COACHES[pkey] ? pkey : 'alex', what: hit ? 'Paid hitting' : 'Private lesson', short: hit ? 'Paid hitting' : 'Private', where: p.where.split(',')[0], dates: [], start: slot ? slot.st : H_(18), end: slot ? slot.en : H_(19), cap: 1, price, kind: hit ? 'hitting' : 'private', roster: [] };
    const dates = sess && SERKEY[sess.key] ? datesOf(s).filter((d) => d > TODAY).slice(0, S.form.rep === 'all' || sess.unit ? 99 : 1) : [slot ? slot.d : addD(TODAY, 2)];
    const sent = m === 'Venmo' || m === 'Zelle';
    S.form.pay = m; S.crKey = pkey;
    let first = null;
    const other = { alex: 'a', sam: 's' }[pkey], rid = (x) => x === 'Noah' ? 'noah' : x === 'Leo' ? 'leo' : S.pid === 'm' ? (pkey === 'sam' ? 'mayah' : 'maya') : null;
    for (const x of pk) for (const d of dates) if (other && rid(x) && !(sess && SERKEY[sess.key])) addItem(other, { id: `${s.key}@${d}${x}t`, s: Object.assign({}, s, { roster: [rid(x)] }), pid: other, date: d, start: s.start, end: s.end, side: 'teach', f: 'teach', ended: false, booked: true, payWay: m, sent });
    for (const x of pk) for (const d of dates) { const kidKey = x === 'Me' ? null : x.toLowerCase(); const it = addItem(S.pid, { id: `${s.key}@${d}${kidKey || 'me'}b`, s, pid: S.pid, date: d, start: s.start, end: s.end, side: kidKey ? 'kid' : 'mine', f: kidKey || 'all', kid: kidKey ? x : undefined, ended: false, booked: true, payWay: m, sent, day: s.dates ? s.dates.indexOf(d) + 1 : undefined }); first = first || it; }
    if (sess && SERKEY[sess.key]) pk.forEach((x) => { const r = rid(x); if (r && !SERKEY[sess.key].roster.includes(r)) SERKEY[sess.key].roster.push(r); });
    showOnCalendar(S.pid, first, null);
  };
  sheet(() => {
    const pk = picked(), total = totalOf();
    return `<h3>${esc(what)}</h3>${para(`${p.name} · ${dateLine}`)}${weekly ? segRow([['Once', () => { S.form.rep = 'one'; }, S.form.rep === 'one'], ['Weekly', () => { S.form.rep = 'all'; }, S.form.rep === 'all']]) + para(S.form.rep === 'all' ? `Every ${sess.day} until Mar 1.` : 'Just the next one.') : ''}${sec('Who’s playing')}${who.map((w) => { const no = why(w) || adultOnly(w); return no ? `<div class="opt ck" style="opacity:.5"><i></i><span>${esc(w)}<small style="display:block;font-size:12px;color:#6b7280">${esc(no)}</small></span></div>` : opt(w, S.form.who[w], () => { S.form.who[w] = !S.form.who[w]; }, true); }).join('')}${sess && sess.key === 'adv' && !parent ? para(`This group is UTR 6–8. You’re ${P().rating || 'NTRP 3.5'}, so Alex will need to OK it.`, true) : ''}${full ? para('It’s full. You’re told as soon as a spot opens.') : anyOk ? `<div class="card soft">${kv('Price', `${money(price)}${sess && sess.unit ? ' a day × 3' : ''}${pk.length > 1 ? ' × ' + pk.length : ''}`)}${kv('Total', money(total))}</div>` : ''}${full ? btn('Join waitlist', () => toast('You’re on the waitlist. You’ll get a text if a spot opens.')) : anyOk ? btn('Next', () => {
      if (!pk.length) return toast('Pick who’s playing.');
      // prepaid lessons: only a 1:1 private (or paid hitting) of the pack's length, never semi-private, groups or camps
      const cr = !sess && typeof CREDITS !== 'undefined' ? (CREDITS[S.pid] || {})[pkey] : null, n = pk.length, pk_ok = !!(cr && PACKS[pkey] && (!slot || slot.en - slot.st === PACKS[pkey].mins));
      const pf = firstName(p.name);
      paySheet({
        what, sub: `${p.name} · ${dateLine}${pk.length > 1 || parent ? ' · ' + andList(pk) : ''}`, amount: total, coach: COACHES[pkey] ? pkey : 'alex', back: reopen,
        credit: cr && cr.left >= n && pk_ok ? { left: cr.left, n, one: PACKS[pkey].one } : null, chargeAt, hold: cr && cr.hold && pk_ok ? holdLine(S.pid, pkey) : null,
        note: (m) => late ? `It’s less than 24 hours away, so it can’t be cancelled for free.${m === 'Card' ? ' Your card is charged now.' : m === 'Credit' ? ' It uses one prepaid lesson now.' : ''}`
          : `Free to cancel until 24 hours before.${m === 'Card' ? ` Your card is charged ${chargeAt}, when free cancelling ends.` : m === 'Credit' ? ' Cancel by then and you get the prepaid lesson back.' : m === 'Cash at court' ? '' : ` Cancel by then and ${pf} pays you back.`}`,
        done: (m) => book(m),
      });
    }) : ''}`;
  });
}

// Pay for something already on your calendar (a held spot, the camp, an unpaid lesson)
function payItem(it) {
  const camp = it.s.kind === 'camp', its = camp ? ITEMS[S.pid].filter((x) => x.s.key === it.s.key && !x.cancelled) : [it];
  const amount = camp ? 450 : it.s.price, first = COACHES[it.s.coach].first;
  const what = camp ? `${it.s.what} · ${it.kid || 'Noah and Leo'}` : `${it.s.what} with ${first}`;
  const todos = todosOf(S.pid).filter((n) => (n.btns || []).some(([, a]) => a === 'pay') && its.some((x) => x.id === n.item));
  paySheet({
    what, sub: camp ? `${dShort(it.s.dates[0])} – ${dShort(it.s.dates[it.s.dates.length - 1])}` : `${dShort(it.date)} · ${tmr(it.start, it.end)}`, amount, coach: it.s.coach,
    note: (m) => it.state === 'held' ? 'Once you pay, the spot is yours.' : '',
    done: (m) => { its.forEach((x) => { x.payWay = m; x.paidNow = true; if (x.state === 'held') { x.state = undefined; x.booked = true; } }); todos.forEach((n) => markDone(n.id)); toast(paidToast(m, first, amount)); },
  });
}
const _payTag7 = payTag;
payTag = function (pid, it) {
  if (it && it.payWay && it.payWay !== 'Credit' && (it.paidNow || it.sent)) return it.payWay === 'Card' ? 'Paid' : it.payWay === 'Cash at court' ? 'Pay at court' : `Sent by ${it.payWay}`;
  if (it && it.state === 'invite' && it.side !== 'teach' && (isDone('inv') || isDone('inv:' + it.id)) && S.invWay && S.invWay !== 'Card') return S.invWay === 'Cash at court' ? 'Pay at court' : `Sent by ${S.invWay}`;
  return _payTag7(pid, it);
};
const _todoAct7 = todoAct;
todoAct = function (n, act) {
  if (act === 'pay') { const it = (ITEMS[S.pid] || []).find((x) => x.id === n.item); if (it) return payItem(it); }
  return _todoAct7(n, act);
};
// the lesson page's Pay button
const _entry7 = SCR.entry;
SCR.entry = (c) => {
  const sp = _entry7(c), it = findItem(S.pid, c.id);
  if (it.side === 'teach') return sp;
  sp.body = sp.body.replace(/<button class="btn "[^>]*>(Pay \$[\d.,]+)<\/button>/g, (_, l) => btn(l, () => (it.state === 'invite' ? payInviteSheet() : payItem(it))));
  return sp;
};
// Alex's invite in chat: Accept opens the same sheet
payInviteSheet = function () {
  paySheet({
    what: 'Private lesson with Alex', sub: 'Thu, Dec 3 · 7–8 PM', amount: 90, coach: 'alex', chargeAt: chargeWhen('2026-12-03', H_(19)),
    note: (m) => `Free to cancel until Wed 7 PM.${m === 'Card' ? ` Your card is charged ${chargeWhen('2026-12-03', H_(19))}, when free cancelling ends.` : ''}`,
    done: (m) => { markDone('inv'); S.invPaid = m === 'Card'; S.invWay = m; S.form.invPay = m; toast(m === 'Card' ? 'Paid. It’s on your calendar. Alex is told.' : m === 'Cash at court' ? 'Booked. Pay Alex $90 at the court.' : `Booked. Alex is told you sent $90.`); },
  });
};
// Money: You pay rows open the sheet; paid rows say how
const MONEY_PAY = { m: [['Cardio Tennis · spot held until 4:35 PM', 'cardio@2026-12-04']], d: [['Winter Junior Camp · Noah and Leo', 'camp@2026-12-21']] };
const paidLine = (it) => it.payWay === 'Card' ? 'Paid by card' : it.payWay === 'Cash at court' ? 'Pay at court' : `Sent by ${it.payWay}`;
const _money7 = SCR.money;
SCR.money = () => {
  const sp = _money7();
  (MONEY_PAY[S.pid] || []).forEach(([title, id]) => {
    const it = (ITEMS[S.pid] || []).find((x) => x.id === id), i = sp.body.indexOf(`<b>${esc(title)}</b>`);
    if (!it || i < 0) return;
    const a = sp.body.indexOf('<button class="mini ', i), z = sp.body.indexOf('</button>', a) + 9;
    if (a < 0 || a > sp.body.indexOf('</div></div>', i) + 12) return;
    const rep = it.paidNow ? `<small style="color:#6b7280">${esc(paidLine(it))}</small>` : mini(`Pay ${money(it.s.kind === 'camp' ? 450 : it.s.price)}`, () => payItem(it));
    sp.body = sp.body.slice(0, a) + rep + sp.body.slice(z);
    if (it.paidNow) sp.body = sp.body.replace(`<b>${esc(title)}</b>`, `<b>${esc(title.replace(' · spot held until 4:35 PM', ''))}</b>`);
  });
  if (S.pid === 's') sp.body = sp.body.replace('@alex-rivera-tennis', PAY_TO.sam.Venmo).replace('alex@riveratennis.com', PAY_TO.sam.Zelle);
  return sp;
};
const _me7 = SCR.me;
SCR.me = () => {
  const sp = _me7(), paid = (id) => { const it = (ITEMS[S.pid] || []).find((x) => x.id === id); return !!(it && it.paidNow); };
  if (S.pid === 'm') { const due = (paid('cardio@2026-12-04') ? 0 : 25) + PACK_CLAIMS.filter((x) => x.pid === 'm' && x.state === 'no').reduce((t, x) => t + x.price, 0); sp.body = sp.body.replace('To pay $25', due ? `To pay ${money(due)}` : 'Nothing to pay'); }
  if (S.pid === 'd' && paid('camp@2026-12-21')) sp.body = sp.body.replace('You pay $450 for Winter Junior Camp', 'Nothing to pay');
  return sp;
};
