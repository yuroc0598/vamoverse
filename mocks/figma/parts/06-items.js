function deadline(it) {
  if (it.camp) return CAMPS.winter.payBy;
  const p = PROV[it.prov];
  const total = it.start - p.cancel * 60;
  const off = Math.floor(total / 1440);
  return `${dShort(addD(it.date, off))}, ${tm(total - off * 1440)}`;
}
function isLate(it) {
  if (it.camp) return false;
  const p = PROV[it.prov];
  const total = it.start - p.cancel * 60;
  const off = Math.floor(total / 1440);
  const d = addD(it.date, off), m = total - off * 1440;
  return d < TODAY || (d === TODAY && m <= NOWMIN);
}
function payState(it) { return it.pay || (it.date < TODAY ? 'paid' : it.method === 'card' ? 'card' : 'later'); }

function item(pid, iid) {
  const id = `${pid}:item:${iid}`;
  return ref(id, () => {
    const it = findItem(pid, iid);
    if (!it) throw new Error('No item ' + iid);
    if (it.kind === 'teach' || it.kind === 'hit') return teachPage(id, pid, it);
    if (it.kind === 'wait') return waitPage(id, pid, it);
    return ownPage(id, pid, it);
  });
}

function teachPage(id, pid, it) {
  const past = it.date < TODAY;
  const { f, body } = screen(id, { name: `${WHO[pid]} · ${it.title} · ${dShort(it.date)}`, title: it.title, sub: `${dLong(it.date)} · ${tmr(it.start, it.end)}`, back: true, tabs: pid, active: 'cal', group: grp(pid, 'Sessions'), note: 'A session you run. Everything is on one page: who’s coming, plus Message, Change time, Cancel and Rain out. Any change tells everyone booked.' });
  if (it.cancelled) banner(body, 'Cancelled · ' + it.cancelled, C.soft);
  const ic = card(body, { fill: C.soft, stroke: false });
  A(ic, T(it.place, { size: 14 }), { fill: true });
  A(ic, T(it.priv ? (it.kind === 'hit' ? 'Paid hitting · 1 hour' : 'Private lesson') : `${it.roster.length} of ${it.cap} booked${it.wait ? ` · ${it.wait.length} on the waitlist` : ''}`, { size: 14, color: C.sub }), { fill: true });
  if (it.check) {
    const c = card(body, { fill: C.accSoft, stroke: false, gap: 10 });
    A(c, T(`${it.check.payer} says ${it.check.pron} sent ${money(it.check.amount)} by Venmo${it.check.forWho}. Did it arrive?`, { size: 14, w: 'm', lh: 20 }), { fill: true });
    const r = A(c, B('h', { gap: 8 }));
    mini(r, 'Yes, it arrived', toast(`Marked paid. ${it.check.payer} is told.`));
    mini(r, 'No', noArrive(pid, it.check.payer), true);
  }
  sec(body, it.priv ? 'Who' : 'Who’s coming');
  for (const sid of it.roster) {
    const s = studentOf(pid, sid);
    row(body, s.name, s.level + (s.junior ? ` · parent ${firstOf(s.parent)}` : ''), student(pid, sid));
  }
  if (it.wait && it.wait.length) {
    sec(body, 'Waitlist');
    for (const w of it.wait) {
      const s = studentOf(pid, w);
      const r = A(body, B('h', { gap: 10, pad: [10, 14], stroke: C.line, r: 12, name: 'Waitlist · ' + s.name }), { fill: true });
      const v = A(r, B('v', { gap: 2 }), { fill: true });
      A(v, T(s.name, { size: 15, w: 'm' }), { fill: true });
      A(v, T(s.level, { size: 13, color: C.sub }), { fill: true });
      mini(r, 'Admit', admitDlg(pid, it.id, w));
    }
  }
  const s0 = it.roster.length ? studentOf(pid, it.roster[0]) : null;
  if (it.isNew) banner(body, 'Just added. No one booked yet.');
  const msgTo = it.chat ? thread(pid, it.chat) : s0 ? dm(pid, s0.junior ? s0.parent : s0.name) : toast('Link copied. Send it to anyone you want to book.');
  const msgLabel = it.chat ? 'Message this group' : s0 ? `Message ${firstOf(s0.junior ? s0.parent : s0.name)}` : 'Share a link to book';
  if (past || it.cancelled) {
    para(body, past ? 'This one is over.' : 'Everyone booked was told.');
    btn(body, msgLabel, msgTo, 'secondary');
  } else {
    btn(body, msgLabel, msgTo, 'primary');
    btn(body, 'Change time', changeSheet(pid, it), 'secondary');
    btn(body, 'Cancel this day', cancelTeachDlg(pid, it), 'danger');
    btn(body, 'Rain out the whole day', rainDlg(pid, it.date), 'danger');
  }
  return f;
}

function ownTitle(it) {
  if (it.kind === 'kid') return it.title === 'Private lesson' ? `${it.who}’s lesson` : `${it.who}’s ${it.title}`;
  return it.title === 'Paid hit' ? 'Your paid hit' : it.title === 'Private lesson' ? 'Your lesson' : it.title;
}

function ownPage(id, pid, it) {
  const p = PROV[it.prov], pn = pname(p), past = it.date < TODAY;
  const { f, body } = screen(id, { name: `${WHO[pid]} · ${ownTitle(it)} · ${dShort(it.date)}`, title: ownTitle(it), sub: `${dLong(it.date)} · ${tmr(it.start, it.end)}`, back: true, tabs: pid, active: 'cal', group: grp(pid, 'Sessions'), note: 'Your own booking (or your child’s): coach, place, how to pay, and exactly what comes back if you can’t make it. Venmo opens filled in. Zelle shows the coach’s email or phone with Copy.' });
  if (it.cancelled) banner(body, 'Cancelled · ' + it.cancelled, C.soft);
  if (it.isNew) banner(body, 'Just booked.');
  const ic = card(body, { fill: C.soft, stroke: false });
  A(ic, T(it.place, { size: 14 }), { fill: true });
  A(ic, T(it.camp ? `Camp · ${CAMPS.winter.range} · 9 AM–12 PM` : `${money(it.price)}${it.kind === 'kid' ? ` · for ${it.who}` : ''}`, { size: 14, color: C.sub }), { fill: true });
  row(body, pn, p.kind === 'coach' ? 'Coach' : 'Hitting partner', prov(pid, it.prov), { avatar: p.name });
  if (!it.cancelled) payBlock(body, pid, it);
  if (!past && !it.cancelled) {
    btn(body, `Message ${pn}`, dm(pid, it.prov), 'secondary');
    btn(body, 'Add to calendar', toast('Added to your phone’s calendar.'), 'secondary');
    btn(body, 'Can’t make it', cantDlg(pid, it), 'danger');
  }
  return f;
}

function payBlock(body, pid, it) {
  const p = PROV[it.prov], pn = pname(p), st = payState(it);
  sec(body, 'Paying');
  const c = card(body, { gap: 10 });
  if (st === 'paid') A(c, T(it.method === 'card' ? `Paid ${money(it.price)} by card.` : `Paid ${money(it.price)} by ${METHOD[it.method]}. ${pn} confirmed it.`, { size: 14, lh: 20 }), { fill: true });
  else if (st === 'sent') A(c, T(`You said you sent ${money(it.price)} by ${METHOD[it.method]}. Waiting for ${pn} to confirm it arrived.`, { size: 14, lh: 20 }), { fill: true });
  else if (st === 'card') { const fee = cardFee(it.price); A(c, T(`Card: ${money(it.price + fee)} (${money(it.price)} + ${money(fee)} card fee) is charged ${deadline(it)}, when free cancelling ends.`, { size: 14, lh: 20 }), { fill: true }); }
  else {
    A(c, T(`Pay ${money(it.price)} by ${deadline(it)}${it.camp ? ', when the full refund ends' : ', when free cancelling ends'}.`, { size: 14, w: 'm', lh: 20 }), { fill: true });
    const r = A(c, B('h', { gap: 8 }), { fill: true });
    r.layoutWrap = 'WRAP'; r.counterAxisSpacing = 8;
    for (const m of p.methods) {
      if (m === 'venmo') mini(r, 'Venmo', venmoSheet(pid, it), true);
      if (m === 'zelle') mini(r, 'Zelle', zelleSheet(pid, it), true);
      if (m === 'cash') mini(r, 'Cash', toast(`Bring ${money(it.price)} cash. ${pn} marks it paid.`), true);
      if (m === 'card') mini(r, 'Card', cardSheet(pid, it), true);
    }
  }
}

function payNote(pid, it) { return `${it.camp ? it.title : it.title === 'Private lesson' ? 'Lesson' : it.title} · ${it.kind === 'kid' ? it.who : PEOPLE[pid].first}`; }
const payKey = (pid, it) => `${pid}:${it.prov}:${it.price}:${it.title}:${it.who || ''}`;

function venmoSheet(pid, it) {
  const p = PROV[it.prov], pn = pname(p);
  return sheet(`venmo:${payKey(pid, it)}`, { title: 'Pay by Venmo', text: 'Venmo opens with this filled in:', group: grp(pid, 'Pop-ups'), note: 'Venmo opens prefilled. It counts as paid only after the coach confirms it arrived.' }, (sh) => {
    const c = card(sh, { fill: C.soft, stroke: false });
    kv(c, 'To', '@' + p.venmo); kv(c, 'Amount', money(it.price)); kv(c, 'Note', payNote(pid, it));
    btn(sh, 'Open Venmo', swapToast('Opening Venmo…'));
    btn(sh, 'I sent it', swapToast(`Thanks. ${pn} is asked to confirm it arrived.`), 'secondary');
    btn(sh, 'Not now', 'CLOSE', 'secondary');
  });
}
function zelleSheet(pid, it) {
  const p = PROV[it.prov], pn = pname(p);
  return sheet(`zelle:${payKey(pid, it)}`, { title: 'Pay by Zelle', text: `Send ${money(it.price)} to ${pn} in your bank’s app, using Zelle:`, group: grp(pid, 'Pop-ups'), note: 'Zelle shows the coach’s email or phone with a Copy button. No screenshot needed.' }, (sh) => {
    field(sh, 'Zelle email or phone', p.zelle, { action: ['Copy', swapToast('Copied.')] });
    para(sh, `Name in Zelle: ${p.name}`);
    btn(sh, 'I sent it', swapToast(`Thanks. ${pn} is asked to confirm it arrived.`));
    btn(sh, 'Not now', 'CLOSE', 'secondary');
  });
}
function cardSheet(pid, it) {
  const fee = cardFee(it.price), total = Math.round((it.price + fee) * 100) / 100;
  return sheet(`card:${payKey(pid, it)}`, { title: 'Pay by card', text: `${money(it.price)} + ${money(fee)} card fee = ${money(total)}`, group: grp(pid, 'Pop-ups'), note: 'Card shows the small fee up front.' }, (sh) => {
    btn(sh, `Pay ${money(total)}`, swapToast('Paid. The receipt is in Payments.'));
    btn(sh, 'Not now', 'CLOSE', 'secondary');
  });
}

function cantDlg(pid, it) {
  const p = PROV[it.prov], pn = pname(p), st = payState(it);
  let back;
  if (it.camp) back = st === 'paid' ? `You get ${money(it.price)} back on your card (full refund until ${CAMPS.winter.payBy.split(',').slice(0, 2).join(',')}).` : 'Nothing was paid, so there’s nothing to refund.';
  else if (isLate(it)) back = `It’s less than ${p.cancel} hours before, so ${pn} may ask for ${money(it.price)} in late cancellation fees.`;
  else if (st === 'paid' || st === 'sent') back = it.method === 'card' ? `You get ${money(it.price)} back on your card.` : `${pn} will send your ${money(it.price)} back by ${METHOD[it.method]}.`;
  else if (st === 'card') back = 'Your card won’t be charged.';
  else back = 'Nothing was paid, so there’s nothing to refund.';
  const what = it.camp ? 'camp' : it.title === 'Paid hit' ? 'hit' : 'lesson';
  const title = it.kind === 'kid' ? `Cancel ${it.who}’s ${what}?` : `Cancel your ${what}?`;
  return dialog(`${pid}:cant:${title}:${back}`, { title, text: `${back} ${pn} will be told.`, group: grp(pid, 'Pop-ups'), note: 'Says exactly what comes back before you cancel.', buttons: [['Cancel it', swapToast(`Cancelled. ${pn} is told.`), 'danger'], ['Keep it', 'CLOSE', 'secondary']] });
}

function waitPage(id, pid, it) {
  const p = PROV[it.prov], pn = pname(p);
  const { f, body } = screen(id, { name: `${WHO[pid]} · Waitlist · ${it.title} · ${dShort(it.date)}`, title: it.title, sub: `${dLong(it.date)} · ${tmr(it.start, it.end)}`, back: true, tabs: pid, active: 'cal', group: grp(pid, 'Sessions'), note: 'Waitlist spots stay on the calendar, greyed out with a dashed edge, so they’re never mistaken for bookings.' });
  const ic = card(body, { fill: C.soft, stroke: false });
  A(ic, T(it.place, { size: 14 }), { fill: true });
  A(ic, T(`${money(it.price)}${it.who ? ` · for ${it.who}` : ''}`, { size: 14, color: C.sub }), { fill: true });
  row(body, pn, 'Coach', prov(pid, it.prov), { avatar: p.name });
  if (it.spot) {
    banner(body, 'A spot opened! Confirm by 6 PM today, or it goes to the next person.');
    btn(body, `Confirm ${it.who}’s spot`, toast(`${it.who}’s in. Pay ${pn} by ${deadline(it)}.`));
    btn(body, 'Give the spot away', dialog(`${pid}:pass:${it.id}`, { title: 'Give the spot away?', text: `${it.who} stays off ${it.title} on ${dShort(it.date)}. The next person gets the spot.`, group: grp(pid, 'Pop-ups'), buttons: [['Give it away', swapToast('Done. The next person gets it.'), 'danger'], ['Keep it', 'CLOSE', 'secondary']] }), 'secondary');
  } else {
    para(body, `You’re #${it.pos || 1} on the waitlist. We’ll text you if a spot opens.`, { color: C.ink });
    btn(body, 'Leave the waitlist', dialog(`${pid}:leave:${it.id}`, { title: 'Leave the waitlist?', text: `You won’t hear about spots in ${it.title} on ${dShort(it.date)}.`, group: grp(pid, 'Pop-ups'), buttons: [['Leave', swapToast('You’re off the waitlist.'), 'danger'], ['Stay on it', 'CLOSE', 'secondary']] }), 'danger');
  }
  return f;
}

function noArrive(pid, payer) {
  return dialog(`${pid}:noarrive:${payer}`, { title: `Tell ${payer} it hasn’t arrived?`, text: 'We ask them to check Venmo. It stays not paid until you say it arrived.', group: grp(pid, 'Pop-ups'), buttons: [[`Tell ${payer}`, swapToast(`${payer} is told it hasn’t arrived yet.`)], ['Not now', 'CLOSE', 'secondary']] });
}
function admitDlg(pid, iid, sid) {
  const it = findItem(pid, iid), s = studentOf(pid, sid), n = it.roster.length;
  return dialog(`${pid}:admit:${iid}:${sid}`, { title: `Admit ${firstOf(s.name)}?`, text: `${it.title} on ${dShort(it.date)} is full (${n} of ${it.cap}). Admitting ${firstOf(s.name)} makes it ${n + 1} of ${it.cap}. ${firstOf(s.name)} is told.`, group: grp(pid, 'Pop-ups'), buttons: [[`Admit ${firstOf(s.name)}`, swapToast(`${firstOf(s.name)} is in and told.`)], ['Not now', 'CLOSE', 'secondary']] });
}
function cancelTeachDlg(pid, it) {
  const n = it.roster.length;
  return dialog(`${pid}:cancel:${it.sid}:${n}`, { title: 'Cancel this day?', text: `Just this ${WDL[dow(it.date)]} of ${it.title}. ${n === 1 ? 'They’re' : `All ${n} are`} told, and anyone who paid gets it back.`, group: grp(pid, 'Pop-ups'), buttons: [['Cancel this day', swapToast('Cancelled. Everyone is told.'), 'danger'], ['Keep it', 'CLOSE', 'secondary']] });
}
function rainDlg(pid, date) {
  const its = ITEMS[pid].filter((x) => x.date === date && (x.kind === 'teach' || x.kind === 'hit') && !x.cancelled);
  const list = its.map((x) => `• ${x.title}, ${tmr(x.start, x.end)}`).join('\n');
  return dialog(`${pid}:rain:${date}`, { title: `Rain out ${dShort(date)}?`, text: `This cancels everything you run that day:\n${list}\nEveryone is told, and anyone who paid gets it back.`, group: grp(pid, 'Pop-ups'), note: 'One tap cancels the whole day.', buttons: [['Rain out the day', swapToast('Rained out. Everyone is told.'), 'danger'], ['Keep it', 'CLOSE', 'secondary']] });
}
function changeSheet(pid, it) {
  return sheet(`${pid}:change:${it.sid}`, { title: 'Change time', text: 'Everyone booked is told about the new time.', group: grp(pid, 'Pop-ups') }, (sh) => {
    field(sh, 'Day', `This ${WDL[dow(it.date)]}`);
    field(sh, 'Starts', tm(it.start));
    field(sh, 'Length', it.end - it.start === 60 ? '1 hour' : it.end - it.start === 90 ? '1 hour 30 min' : `${(it.end - it.start) / 60} hours`);
    btn(sh, 'Save and tell everyone', swapToast('Moved. Everyone booked is told.'));
    btn(sh, 'Not now', 'CLOSE', 'secondary');
  });
}
