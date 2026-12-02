const PL = (plat) => plat === 'web' ? 'Website' : 'iPhone';
const popGrp = (pid, plat) => `${PEOPLE[pid].who} · ${PL(plat)} · Pop-ups`;

function page(id, pid, plat, o, build) {
  const P = PEOPLE[pid], name = `${P.who} · ${PL(plat)} · ${o.name}`, group = o.group || `${P.who} · ${PL(plat)}`;
  if (plat === 'web') {
    const { body } = webScreen(id, { pid, active: o.active, title: o.title, sub: o.sub, back: o.back, backLabel: o.backLabel, name, group, note: o.note });
    const col = A(body, B('v', { gap: 12, name: 'Column' }));
    fixW(col, 640);
    build(col);
    if (o.footer) o.footer(col);
  } else {
    const { body } = screen(id, { name, title: o.title, sub: o.sub, big: o.big, back: o.back, tabs: pid, active: o.active, group, note: o.note, footer: o.footer });
    build(body);
  }
}

const coachFirst = (it) => COACHES[it.s.coach].first;
const minsUntil = (it) => (s2d(it.date) - s2d(TODAY)) / 60000 + it.start - NOWMIN;
const isLate = (it) => minsUntil(it) < 24 * 60;
const deadline = (it) => `${addD(it.date, -1) === TODAY ? 'today' : WD[dow(addD(it.date, -1))]} ${tm(it.start)}`;
const lessonWord = (it) => it.s.kind === 'camp' ? 'camp day' : 'lesson';

function item(pid, iid, plat) {
  const id = `${pid}:${plat}:item:${iid}`;
  return ref(id, () => {
    const it = findItem(pid, iid), teach = it.side === 'teach';
    page(id, pid, plat, { name: `Entry · ${entryTitle(it)} · ${dShort(it.date)}`, title: entryTitle(it), sub: `${dLong(it.date)} · ${tmr(it.start, it.end)}`, back: true, backLabel: 'Calendar', active: 'cal', note: teach ? 'Coach side of an entry: who’s booked and paid, then one-tap actions. Move and Cancel this day show who is affected before anything changes.' : 'Player and parent side of an entry: when, where, coach, price and pay, then the actions. Can’t make it offers Pick another time only before the free-cancel time ends.' }, (b) => teach ? teachBody(b, pid, it, plat) : playBody(b, pid, it, plat));
  });
}

function playBody(b, pid, it, plat) {
  const first = coachFirst(it), tag = payTag(pid, it), cl = clashOf(pid, it);
  if (it.state === 'held') { banner(b, HOLD_LINE); btn(b, 'Finish paying', toast('Opens payment. Once paid, the spot is yours.')); }
  if (it.state === 'invite') { banner(b, `${first} invited you to this private lesson · ${money(it.s.price)}`); const r = A(b, B('h', { gap: 8 }), { fill: true }); btn(r, 'Accept', toast(`Accepted. It’s on your calendar. ${first} is told.`)); btn(r, 'No thanks', toast(`${first} is told you said no thanks.`), 'secondary'); }
  if (it.state === 'wait') { banner(b, `You’re #${it.pos} on the waitlist. If a spot opens, you get a text.`); }
  if (it.state === 'moved') { banner(b, `${first} moved this to ${tmr(it.start, it.end)} (it was ${it.moved.was}). OK?`); const r = A(b, B('h', { gap: 8 }), { fill: true }); btn(r, 'OK', toast(`Thanks. ${first} is told it works for ${it.kid}.`)); btn(r, 'Can’t make it', cantSheet(pid, it, plat), 'secondary'); }
  if (cl) A(b, T(cl, { size: 14, w: 's', color: C.red }), { fill: true });
  const info = card(b, { gap: 8 });
  if (it.kid) kv(info, 'For', it.kid);
  kv(info, 'Coach', COACHES[it.s.coach].full);
  kv(info, 'Price', it.s.kind === 'camp' ? '$85 a day, or $225 for all 3 days' : money(it.s.price));
  if (tag) { const r = A(info, B('h', { gap: 12 }), { fill: true }); A(r, T('Pay', { size: 14, color: C.sub }), { fill: true }); tagPill(r, tag); }
  row(b, it.s.where, 'Tap for directions', toast('Opens Maps with directions.'));
  if (tag === 'Not paid') btn(b, it.s.kind === 'camp' ? 'Pay $450 for Noah and Leo' : `Pay ${money(it.s.price)}`, toast('Opens payment.'));
  const r = A(b, B('h', { gap: 8 }), { fill: true });
  btn(r, 'Add to my phone calendar', toast(plat === 'web' ? 'Downloads a calendar file for your phone or computer.' : 'Added to your phone’s calendar.'), 'secondary');
  btn(r, `Message ${first}`, toast(`Opens your chat with ${first} in Chat.`), 'secondary');
  if (it.s.group) btn(b, 'Group chat', toast('Opens the group chat in Chat.'), 'secondary');
  if (it.state === 'wait') btn(b, 'Leave the waitlist', toast('You left the waitlist.'), 'danger');
  else if (it.ended) para(b, 'This one is over.');
  else if (!it.state || it.state === 'moved') btn(b, 'Can’t make it', cantSheet(pid, it, plat), 'danger');
}

function cantSheet(pid, it, plat) {
  const first = coachFirst(it), late = isLate(it);
  return sheet(`${pid}:${plat}:cant:${it.id}`, { web: plat === 'web', title: 'Can’t make it?', text: late ? 'It’s less than 24 hours away, so picking another time is closed.' : `Free to cancel until ${deadline(it)}.`, group: popGrp(pid, plat), note: 'Pick another time only before the free-cancel time ends. After that: ask the coach, or cancel and see the fee first.' }, (sh) => {
    if (!late && it.s.kind !== 'camp') row(sh, 'Pick another time', `${first}’s other open times for this kind of ${lessonWord(it)}`, swap(pickTime(pid, it, plat)));
    row(sh, `Ask ${first} for a time`, 'Opens your chat with the date filled in', swapToast(`Opens your chat with ${first}: “Can we find another time instead of ${dShort(it.date)} at ${tm(it.start)}?”`));
    row(sh, it.s.kind === 'camp' ? 'Cancel this camp day' : 'Cancel', late ? `${first} charges ${money(it.s.price)} for late cancels` : 'Free right now', swap(cancelDlg(pid, it, plat)), { color: C.red });
  });
}

function pickTime(pid, it, plat) {
  const first = coachFirst(it);
  const opts = it.s.cap === 1 ? [['Tue, Dec 1', H_(18)], ['Thu, Dec 3', H_(17)], ['Sat, Dec 5', H_(15)]].map(([d, st]) => `${d} · ${tmr(st, st + it.end - it.start)}`)
    : datesOf(it.s).filter((d) => d > TODAY).slice(1, 4).map((d) => `${dShort(d)} · ${tmr(it.s.start, it.s.end)} · 2 spots left`);
  return sheet(`${pid}:${plat}:pick:${it.s.key}`, { web: plat === 'web', title: 'Pick another time', text: `${first}’s open times for this kind of ${lessonWord(it)}.`, group: popGrp(pid, plat) }, (sh) => {
    opts.forEach((o, i) => row(sh, o, null, swap(dialog(`${pid}:${plat}:move:${it.s.key}:${i}`, { web: plat === 'web', title: `Move to ${o.split(' · ').slice(0, 2).join(' · ')}?`, text: `Your current spot is freed in the same step.${payTag(pid, it) === 'Paid' ? ' What you paid moves over.' : ''} ${first} is told.`, group: popGrp(pid, plat), buttons: [['Move it', swapToast(`Moved. ${first} is told.`)], ['Back', 'CLOSE', 'secondary']] }))));
  });
}

function cancelDlg(pid, it, plat) {
  const first = coachFirst(it), late = isLate(it);
  return dialog(`${pid}:${plat}:cancel:${it.id}`, { web: plat === 'web', title: it.s.kind === 'camp' ? 'Cancel this camp day?' : 'Cancel this lesson?', text: late ? `It’s less than 24 hours away. ${first} charges ${money(it.s.price)} for that.` : `Free to cancel until ${deadline(it)}.`, group: popGrp(pid, plat), buttons: [[it.s.kind === 'camp' ? 'Cancel camp day' : 'Cancel lesson', swapToast(`Cancelled. ${first} is told.`), 'danger'], ['Keep it', 'CLOSE', 'secondary']] });
}

function teachBody(b, pid, it, plat) {
  const s = it.s, kids = !!STU[s.roster[0]].parent, solo = s.cap === 1, who = solo ? firstName(studentName(s.roster[0])) : null;
  if (it.state === 'invite') banner(b, 'Invite sent to Maya. Waiting for her to accept.');
  if (it.moved) banner(b, `You moved this from ${it.moved.was} to ${tm(it.start)}. Everyone was told. Dave Kim hasn’t answered yet; he gets one reminder.`);
  row(b, s.where, 'Tap for directions', toast('Opens Maps with directions.'));
  if (it.ended) btn(b, 'Who came?', whoCame(pid, it.id, plat));
  sec(b, solo ? 'Booked' : `Booked (${s.roster.length} of ${s.cap})`);
  const list = card(b, { gap: 10 });
  for (const r of s.roster) {
    const st = STU[r], line = A(list, B('h', { gap: 8 }), { fill: true });
    const v = A(line, B('v', { gap: 0 }), { fill: true });
    A(v, T(st.name, { size: 15, w: 'm' }), { fill: true });
    if (st.parent) A(v, T('Parent ' + st.parent, { size: 12, color: C.sub }), { fill: true });
    if (s.kind !== 'camp' && it.state !== 'invite') tagPill(line, st.unpaid ? 'Not paid' : 'Paid');
    if (st.unpaid) mini(line, 'Mark paid', toast(`Marked paid. ${st.parent || st.name} sees it as paid.`), true);
  }
  if (s.wait) { sec(b, 'Waitlist'); para(b, s.wait.map((w, i) => `${i + 1}. ${studentName(w)}`).join('   '), { color: C.ink }); }
  const r = A(b, B('h', { gap: 8 }), { fill: true });
  btn(r, solo ? `Message ${who}` : 'Message everyone', toast(solo ? `Opens your chat with ${who} in Chat.` : 'Opens the group chat in Chat.'), 'secondary');
  if (!solo && s.roster.length < s.cap) btn(r, 'Add someone', addSomeone(pid, it, plat), 'secondary');
  btn(b, 'Edit this lesson time', lessonForm(pid, plat, s.key), 'secondary');
  if (!it.ended) {
    btn(b, 'Move this lesson', moveSheet(pid, it, plat), 'secondary');
    btn(b, 'Cancel this day', cancelDay(pid, it.date, plat), 'danger');
  }
}

function whoCame(pid, iid, plat) {
  const it = findItem(pid, iid);
  return sheet(`${pid}:${plat}:came:${iid}`, { web: plat === 'web', title: `Who came to ${it.s.short}?`, text: dShort(it.date), group: popGrp(pid, plat) }, (sh) => {
    btn(sh, 'Everyone came', swapToast('Saved. Everyone came.'));
    para(sh, 'Or tap the ones who didn’t come:');
    for (const r of it.s.roster) opt(sh, studentName(r), 'check', false);
    btn(sh, 'Save', swapToast('Saved.'), 'secondary');
  });
}

function moveSheet(pid, it, plat) {
  const s = it.s, many = s.roster.length, kids = !!STU[s.roster[0]].parent;
  const names = s.roster.map((r) => STU[r].parent || STU[r].name);
  const preview = dialog(`${pid}:${plat}:movepv:${it.id}`, { web: plat === 'web', title: 'Before you move it', text: `${many} ${kids ? (many === 1 ? 'family' : 'families') : (many === 1 ? 'person' : 'people')} will be told: ${names.join(', ')}. Silence counts as OK; anyone who doesn’t answer gets one reminder. Anyone who can’t make it can cancel for free until it starts.`, group: popGrp(pid, plat), buttons: [['Move and tell everyone', swapToast('Moved. Everyone is told.')], ['Back', 'CLOSE', 'secondary']] });
  return sheet(`${pid}:${plat}:movesh:${it.id}`, { web: plat === 'web', title: 'Move this lesson', text: 'Pick the new time or place. You’ll see who’s affected before anything changes.', group: popGrp(pid, plat) }, (sh) => {
    opt(sh, `Just ${dShort(it.date)}`, 'radio', true);
    if (!s.dates) opt(sh, `${dShort(it.date)} and every one after`, 'radio', false);
    field(sh, 'New day', WDL[(dow(it.date) + 1) % 7]);
    field(sh, 'New time', tmr(it.start, it.end));
    field(sh, 'Where', s.where);
    btn(sh, 'See who’s affected', swap(preview));
  });
}

function cancelDay(pid, date, plat) {
  const its = ITEMS[pid].filter((x) => x.date === date && x.side === 'teach' && x.state !== 'invite');
  const ppl = its.flatMap((x) => x.s.roster), card_ = ppl.filter((r) => STU[r].pay === 'card' && !STU[r].unpaid).length, self = ppl.filter((r) => STU[r].pay !== 'card' && !STU[r].unpaid).length;
  const kids = ppl.some((r) => STU[r].parent), what = its.map((x) => `${x.s.kind === 'camp' ? x.s.what + ' day ' + x.day : x.s.what} at ${tm(x.start)}`).join(' and '), unpaid = ppl.filter((r) => STU[r].unpaid).length;
  const text = `${what}. ${ppl.length} ${kids ? 'families' : 'players'} will be told. ${card_} paid by card get a full refund.${self ? ` ${self} paid by Venmo or Zelle: you’ll refund them yourself.` : ''}${unpaid ? ` ${unpaid} hadn’t paid yet.` : ''}`;
  return dialog(`${pid}:${plat}:cday:${date}`, { web: plat === 'web', title: `Cancel everything on ${dShort(date)}?`, text, group: popGrp(pid, plat), note: 'Rain: one step for the whole day, lessons and camp days together.', buttons: [['Cancel and tell everyone', swapToast('Cancelled. Everyone is told.'), 'danger'], ['Keep', 'CLOSE', 'secondary']] });
}

function addSomeone(pid, it, plat) {
  const kids = !!STU[it.s.roster[0]].parent;
  const cands = Object.keys(STU).filter((k) => !it.s.roster.includes(k) && !!STU[k].parent === kids && !['alexp', 'sam', 'kenh', 'mayah'].includes(k)).slice(0, 3);
  return sheet(`${pid}:${plat}:add:${it.s.key}`, { web: plat === 'web', title: 'Add someone', text: 'Pick a student. They get an invite to accept and pay.', group: popGrp(pid, plat) }, (sh) => {
    for (const k of cands) row(sh, STU[k].name, STU[k].parent ? 'Parent ' + STU[k].parent : null, swapToast(`Invite sent to ${STU[k].parent || STU[k].name}.`), { avatar: STU[k].name });
  });
}
