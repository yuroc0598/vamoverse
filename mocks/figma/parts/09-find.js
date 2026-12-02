const TIMEOF = (m) => m < 720 ? 'morning' : m < 1020 ? 'afternoon' : 'evening';
const LEVELS = [['', 'Any level'], ['kids', 'Kids'], ['beg', 'New to tennis or beginner'], ['int', 'Intermediate (NTRP 3.0–3.5)'], ['adv', 'Advanced (NTRP 4.0+)']];
const DAYS = [['', 'Any day'], ['wkday', 'Weekdays'], ['wkend', 'Weekends']];
const TIMES = [['', 'Any time'], ['morning', 'Mornings'], ['afternoon', 'Afternoons'], ['evening', 'Evenings']];
const TYPES = [['coaches', 'Coaches'], ['hitters', 'Hitting partners'], ['classes', 'Group classes'], ['camps', 'Camps']];

function catalog(pid) {
  const own = PEOPLE[pid].prov, out = [];
  for (const p of Object.values(PROV)) {
    if (p.id === own) continue;
    out.push({ type: p.kind === 'coach' ? 'coaches' : 'hitters', name: p.kind === 'coach' ? `Coach ${p.name}` : p.name, sub: `${p.kind === 'coach' ? 'Coach' : 'Hitting partner'} · ${p.area}${p.rating ? ' · plays ' + p.rating : ''}`, right: `${money(p.rate)}/hr`, lv: p.lv, days: p.days, times: p.times, to: prov(pid, p.id) });
  }
  for (const c of CLASSES) {
    if (c.prov === own) continue;
    out.push({ type: 'classes', name: c.title, sub: `${c.aud} · ${WDL[c.wd]}s ${tmr(c.start, c.start + c.dur)} · ${PROV[c.prov].call}`, right: c.taken >= c.cap ? 'Full' : `${c.cap - c.taken} left`, lv: c.lv, days: [c.wd], times: [TIMEOF(c.start)], to: cls(pid, c.id) });
  }
  for (const k of Object.values(CAMPS)) {
    if (k.prov === own) continue;
    out.push({ type: 'camps', name: k.title, sub: `Kids only · ages ${k.ages} · ${k.range} · ${PROV[k.prov].call}`, right: `${money(k.day)}/day`, lv: ['kids'], days: k.dates.map(dow), times: ['morning'], to: camp(pid, k.id) });
  }
  return out;
}

function find(pid, mode, key) {
  const id = `${pid}:find:${mode}:${key}`;
  return ref(id, () => {
    const P = PEOPLE[pid];
    const label = mode === 'root' ? '' : mode === 'q' ? ' · search “Lee”' : ` · ${(mode === 'type' ? TYPES : mode === 'level' ? LEVELS : mode === 'day' ? DAYS : TIMES).find((x) => x[0] === key)[1]}`;
    const { body } = screen(id, { name: `${WHO[pid]} · Find${label}`, title: 'Find', big: true, tabs: pid, active: 'find', group: grp(pid, 'Find & book'), note: 'Your coaches first, for one-tap rebooking. Then search, type chips and three filters that really filter. Classes say Adults or Kids only. Coaches use Find too.' });
    if (mode === 'root' && P.coaches.length) {
      sec(body, 'Your coaches');
      const r = A(body, B('h', { gap: 8 }), { fill: true });
      for (const c of P.coaches) {
        const p = PROV[c];
        const cc = A(r, B('v', { gap: 6, pad: 12, stroke: C.line, r: 12, cross: 'CENTER', name: 'Tap · ' + pname(p) }), { fill: true });
        A(cc, avatar(p.name, 44));
        A(cc, T(pname(p), { size: 14, w: 's' }));
        A(cc, T('Book again', { size: 13, w: 'm', color: C.acc }));
        L(cc, prov(pid, c));
      }
    }
    field(body, null, mode === 'q' ? 'Lee' : '', { placeholder: 'Search coaches, classes, camps', iconName: 'search', to: mode === 'q' ? find(pid, 'root', '') : find(pid, 'q', '') });
    chips(body, TYPES.map(([k, l]) => [l, mode === 'type' && key === k ? find(pid, 'root', '') : find(pid, 'type', k), mode === 'type' && key === k]));
    const fr = A(body, B('h', { gap: 8 }), { fill: true });
    for (const [kind, list, title] of [['level', LEVELS, 'Level'], ['day', DAYS, 'Day'], ['time', TIMES, 'Time']]) {
      const on = mode === kind;
      const b = A(fr, B('h', { gap: 4, pad: [8, 10], r: 10, stroke: on ? null : C.line, fill: on ? C.dark : C.white, main: 'CENTER', name: 'Tap · ' + title }), { fill: true });
      A(b, T(on ? list.find((x) => x[0] === key)[1].split(' (')[0] : title, { size: 13, w: 'm', color: on ? C.white : C.ink }));
      A(b, icon('down', on ? C.white : C.sub, 14));
      L(b, filterSheet(pid, kind, list, title));
    }
    let res = catalog(pid);
    if (mode === 'type') res = res.filter((x) => x.type === key);
    if (mode === 'level') res = res.filter((x) => x.lv.includes(key));
    if (mode === 'day') res = res.filter((x) => x.days.some((d) => key === 'wkend' ? d === 0 || d === 6 : d >= 1 && d <= 5));
    if (mode === 'time') res = res.filter((x) => x.times.includes(key));
    if (mode === 'q') res = res.filter((x) => (x.name + ' ' + x.sub).toLowerCase().includes('lee'));
    if (!res.length) para(body, 'No one matches. Try another filter.');
    for (const [k, l] of TYPES) {
      const g = res.filter((x) => x.type === k);
      if (!g.length) continue;
      sec(body, l);
      for (const x of g) row(body, x.name, x.sub, x.to, { right: x.right });
    }
  });
}

function filterSheet(pid, kind, list, title) {
  return sheet(`${pid}:filter:${kind}`, { title, group: grp(pid, 'Pop-ups') }, (sh) => {
    for (const [k, l] of list) row(sh, l, null, k ? find(pid, kind, k) : find(pid, 'root', ''));
  });
}

function prov(pid, provId) {
  const id = `${pid}:prov:${provId}`;
  return ref(id, () => {
    const p = PROV[provId];
    const { body } = screen(id, { name: `${WHO[pid]} · ${pname(p)}`, title: p.kind === 'coach' ? `Coach ${p.name}` : p.name, sub: `${p.kind === 'coach' ? 'Coach' : 'Hitting partner'} · ${p.area}`, back: true, tabs: pid, active: 'find', group: grp(pid, 'Find & book'), note: 'A coach or hitting partner’s page. Ask a question works before booking. Open times, classes, camps and the cancel rule are all here.' });
    const c = card(body, { fill: C.soft, stroke: false });
    A(c, T(p.head, { size: 14, lh: 20 }), { fill: true });
    A(c, T(`${money(p.rate)} an hour${p.rating ? ' · plays ' + p.rating : ''}${p.verified ? ' · safety check completed' : ''}`, { size: 13, color: C.sub }), { fill: true });
    btn(body, 'Ask a question', dm(pid, provId), 'secondary');
    sec(body, 'Open times');
    const r = A(body, B('h', { gap: 8 }), { fill: true });
    r.layoutWrap = 'WRAP'; r.counterAxisSpacing = 8;
    p.slots.forEach(([d, m], i) => btn(r, `${dShort(d)} · ${tm(m)}`, bookStart(pid, `slot:${provId}:${i}`), 'miniLight', false));
    para(body, `Free cancellation up to ${p.cancel} hours before.`);
    const cl = CLASSES.filter((x) => x.prov === provId);
    if (cl.length) { sec(body, 'Group classes'); for (const x of cl) row(body, x.title, `${x.aud} · ${WDL[x.wd]}s ${tmr(x.start, x.start + x.dur)}`, cls(pid, x.id), { right: x.taken >= x.cap ? 'Full' : `${x.cap - x.taken} left` }); }
    const ca = Object.values(CAMPS).filter((x) => x.prov === provId);
    if (ca.length) { sec(body, 'Camps'); for (const x of ca) row(body, x.title, `Kids only · ${x.range} · ${money(x.day)} a day or ${money(x.all)} for all 3 days`, camp(pid, x.id)); }
  });
}

function nextWd(wd) { let d = addD(TODAY, 1); while (dow(d) !== wd) d = addD(d, 1); return d; }
function offerOf(key) {
  const [kind, a, b] = key.split(':');
  if (kind === 'slot') { const p = PROV[a], [d, m] = p.slots[Number(b)]; return { prov: a, date: d, start: m, dur: 60, price: p.rate, title: p.kind === 'coach' ? 'Private lesson' : 'Paid hit', aud: 'any', place: p.place }; }
  const c = CLASSES.find((x) => x.id === a);
  return { prov: c.prov, date: nextWd(c.wd), start: c.start, dur: c.dur, price: c.price, title: c.title, aud: c.aud, place: PROV[c.prov].place };
}
function whoOptions(pid, o) {
  const P = PEOPLE[pid], out = [];
  if (o.aud !== 'Kids only' && P.plays) out.push('me');
  if (o.aud !== 'Adults') for (const k of P.kids) out.push(k.first);
  return out;
}

function bookStart(pid, key) {
  const o = offerOf(key), who = whoOptions(pid, o);
  if (!who.length) return noOneSheet(pid, o);
  if (who.length === 1) return bookPage(pid, key, who[0]);
  const id = `${pid}:book:${key}:who`;
  return ref(id, () => {
    const { body } = screen(id, { name: `${WHO[pid]} · Book · who’s playing`, title: 'Who’s playing?', sub: `${o.title} · ${dShort(o.date)}, ${tm(o.start)}`, back: true, group: grp(pid, 'Find & book'), note: 'Step 1 of booking, only for people who book for more than one person.' });
    for (const w of who) row(body, w === 'me' ? 'Me' : w, w === 'me' ? PEOPLE[pid].rating : PEOPLE[pid].kids.find((k) => k.first === w).level, bookPage(pid, key, w));
  });
}
function noOneSheet(pid, o) {
  return sheet(`${pid}:noone:${o.aud}`, { title: o.aud === 'Kids only' ? 'This one is for kids' : 'This one is for adults', text: o.aud === 'Kids only' ? 'Add a child in Me, then book for them.' : 'Turn on “I play tennis” in Me to book for yourself.', group: grp(pid, 'Pop-ups') }, (sh) => {
    btn(sh, o.aud === 'Kids only' ? 'Add a child' : 'Go to Me', o.aud === 'Kids only' ? kids(pid) : me(pid));
    btn(sh, 'Not now', 'CLOSE', 'secondary');
  });
}

function conflictOf(pid, o, who) {
  return ITEMS[pid].find((x) => x.date === o.date && !x.cancelled && x.kind !== 'wait' && x.start < o.start + o.dur && o.start < x.end && (who === 'me' ? ['teach', 'hit', 'mine'].includes(x.kind) : x.kind === 'kid' && x.who === who));
}
function plainName(x) { return x.kind === 'teach' || x.kind === 'hit' || x.kind === 'kid' ? x.title : line(x).replace(/^Your /, 'your '); }

function bookPage(pid, key, who) {
  const id = `${pid}:book:${key}:${who}`;
  return ref(id, () => {
    const o = offerOf(key), p = PROV[o.prov], pn = pname(p), fee = cardFee(o.price);
    const total = Math.round((o.price + fee) * 100) / 100;
    const due = deadline({ prov: o.prov, date: o.date, start: o.start });
    const { body } = screen(id, { name: `${WHO[pid]} · Book · ${o.title} · ${who}`, title: 'Book', back: true, group: grp(pid, 'Find & book'), note: 'One page: what you’re booking, how to pay, then Book. If it overlaps something already on your calendar, you’re asked first. The pay choices toggle when tapped.' });
    const c = card(body, { fill: C.soft, stroke: false });
    A(c, T(`${o.title} with ${pn}`, { size: 15, w: 's' }), { fill: true });
    A(c, T(`${dLong(o.date)} · ${tmr(o.start, o.start + o.dur)}`, { size: 14 }), { fill: true });
    A(c, T(`${o.place} · ${money(o.price)}${who !== 'me' ? ` · for ${who}` : ''}`, { size: 13, color: C.sub }), { fill: true });
    sec(body, 'How to pay');
    p.methods.forEach((m, i) => {
      const label = m === 'card' ? `Card\n${money(total)} (${money(o.price)} + ${money(fee)} card fee), charged now` : m === 'venmo' ? `Venmo\nPay by ${due}. Venmo opens filled in.` : m === 'zelle' ? `Zelle\nSend to ${p.zelle} by ${due}.` : `Cash\nBring ${money(o.price)} to the court.`;
      opt(body, label, 'radio', i === 0);
    });
    para(body, `Free cancellation up to ${p.cancel} hours before.`);
    const conf = conflictOf(pid, o, who);
    const done = booked(pid, key, who);
    btn(body, 'Book', conf ? dialog(`${pid}:conflict:${key}:${who}`, { title: 'Already booked then', text: `${who === 'me' ? 'You’re' : who + ' is'} already at ${plainName(conf)}, ${tmr(conf.start, conf.end)}. Book anyway?`, group: grp(pid, 'Pop-ups'), note: 'Double-booking check before booking.', buttons: [['Book anyway', done], ['Pick another time', 'CLOSE', 'secondary']] }) : done);
  });
}

function booked(pid, key, who) {
  const id = `${pid}:booked:${key}:${who}`;
  return ref(id, () => {
    const o = offerOf(key), p = PROV[o.prov], pn = pname(p);
    const iid = `bk-${key.replace(/:/g, '-')}-${who}@${o.date}`;
    const it = { id: iid, sid: 'bk', kind: who === 'me' ? 'mine' : 'kid', who: who === 'me' ? null : who, f: who === 'me' ? 'mine' : who.toLowerCase(), prov: o.prov, title: o.title, short: who === 'me' ? pn : who, place: o.place, date: o.date, start: o.start, end: o.start + o.dur, price: o.price, method: 'venmo', isNew: true };
    EXTRA[`${pid}|${iid}`] = it;
    EXTRA_SETS[`${pid}-${iid}`] = [it];
    const { body } = screen(id, { name: `${WHO[pid]} · You’re booked · ${o.title}`, title: 'You’re booked', group: grp(pid, 'Find & book'), note: 'Booked. “See it on your calendar” opens the day with the new booking on it.' });
    const ok = A(body, B('h', { main: 'CENTER', cross: 'CENTER', fill: C.teach, r: 32 }));
    fix(ok, 64, 64); A(ok, icon('check', C.teachInk, 32));
    A(body, T(`${line(it)}`, { size: 17, w: 's', lh: 23 }), { fill: true });
    para(body, `${dLong(o.date)} · ${tmr(o.start, o.start + o.dur)} · ${o.place}`, { color: C.ink });
    para(body, `Card is charged now. Venmo, Zelle or cash: pay by ${deadline({ prov: o.prov, date: o.date, start: o.start })}. ${pn} is told.`);
    btn(body, 'See it on your calendar', calDay(pid, o.date, `${pid}-${iid}`));
    btn(body, `Message ${pn}`, dm(pid, o.prov), 'secondary');
  });
}

function cls(pid, cid) {
  const id = `${pid}:class:${cid}`;
  return ref(id, () => {
    const c = CLASSES.find((x) => x.id === cid), p = PROV[c.prov], full = c.taken >= c.cap;
    const { body } = screen(id, { name: `${WHO[pid]} · ${c.title}`, title: c.title, sub: `${c.aud} · ${p.call}`, back: true, tabs: pid, active: 'find', group: grp(pid, 'Find & book'), note: 'A group class. Labelled Adults or Kids only, so parents and adults know at a glance.' });
    const k = card(body, { fill: C.soft, stroke: false });
    A(k, T(`${WDL[c.wd]}s · ${tmr(c.start, c.start + c.dur)}`, { size: 15, w: 's' }), { fill: true });
    A(k, T(`${p.place}\nLevel: ${c.level}${c.ages ? ` · ages ${c.ages}` : ''}\n${money(c.price)} a session · ${full ? 'Full' : `${c.cap - c.taken} of ${c.cap} spots left`}`, { size: 14, color: C.sub, lh: 20 }), { fill: true });
    row(body, pname(p), 'Coach', prov(pid, c.prov), { avatar: p.name });
    if (full) btn(body, 'Join the waitlist', toast('You’re on the waitlist. We’ll text you if a spot opens.'));
    else btn(body, `Book ${dShort(nextWd(c.wd))}`, bookStart(pid, `class:${cid}`));
    btn(body, 'Ask a question', dm(pid, c.prov), 'secondary');
  });
}

function campBody(body, pid, k, kidsList, signedUp, doneTo, addKidTo) {
  const p = PROV[k.prov];
  const c = card(body, { fill: C.soft, stroke: false });
  A(c, T(`${dShort(k.dates[0])} – ${dShort(k.dates[k.dates.length - 1])} · ${tmr(k.start, k.end)}`, { size: 15, w: 's' }), { fill: true });
  A(c, T(`${k.place}\nKids only · ages ${k.ages}\nLevel: ${k.level}\n${money(k.day)} a day, or ${money(k.all)} for all 3 days · ${k.left} spots left`, { size: 14, color: C.sub, lh: 20 }), { fill: true });
  para(body, k.refund);
  if (!doneTo) return;
  sec(body, 'Who’s going');
  const ok = kidsList.filter((x) => x.age >= k.amin && x.age <= k.amax && !signedUp.includes(x.first));
  for (const x of kidsList.filter((x) => signedUp.includes(x.first))) para(body, `${x.first} · already signed up`);
  for (const x of kidsList.filter((x) => !signedUp.includes(x.first) && !(x.age >= k.amin && x.age <= k.amax))) para(body, `${x.first} · this camp is for ages ${k.ages}`);
  if (!ok.length) { para(body, 'Add a child to sign up.', { color: C.ink }); btn(body, 'Add a child', addKidTo); return; }
  ok.forEach((x, i) => opt(body, `${x.name}\n${x.age} · ${x.level}`, 'radio', i === 0));
  sec(body, 'Which days');
  opt(body, `All 3 days · ${money(k.all)}`, 'radio', true);
  k.dates.forEach((d) => opt(body, `${dShort(d)} only · ${money(k.day)}`, 'check', false));
  sec(body, 'How to pay');
  opt(body, `Card\n${money(k.all)} + card fee, charged now`, 'radio', true);
  opt(body, `Venmo\nPay ${p.call} by ${k.payBy}, when the full refund ends`, 'radio', false);
  opt(body, `Zelle\nSend to ${p.zelle} by ${k.payBy}`, 'radio', false);
  const wr = A(body, B('h', { gap: 8 }), { fill: true });
  const wo = opt(wr, 'I agree to the camp waiver', 'check', false);
  mini(wr, 'Read it', sheet(`waiver:${pid}`, { title: 'Camp waiver', text: WAIVER, group: grp(pid, 'Pop-ups') }, (sh) => btn(sh, 'Close', 'CLOSE', 'secondary')), true);
  btn(body, `Sign up ${ok[0].first}`, doneTo);
}

function camp(pid, kid) {
  const id = `${pid}:camp:${kid}`;
  return ref(id, () => {
    const k = CAMPS[kid], P = PEOPLE[pid];
    const signed = ITEMS[pid].filter((x) => x.camp && x.kind === 'kid').map((x) => x.who);
    const { body } = screen(id, { name: `${WHO[pid]} · ${k.title}`, title: k.title, sub: `${PROV[k.prov].call} · ${k.range}`, back: true, tabs: pid, active: 'find', group: grp(pid, 'Find & book'), note: 'A camp page, signed in: pick the child, whole camp or single days, and how to pay.' });
    const kidOk = P.kids.find((x) => x.age >= k.amin && x.age <= k.amax && !signed.includes(x.first));
    campBody(body, pid, k, P.kids, signed, kidOk ? campDone(pid, kid, kidOk.first) : null, kids(pid));
    if (!kidOk) {
      for (const x of P.kids) para(body, signed.includes(x.first) ? `${x.first} · already signed up` : `${x.first} · this camp is for ages ${k.ages}`);
      para(body, 'Add a child to sign up.', { color: C.ink });
      btn(body, 'Add a child', kids(pid));
    }
    btn(body, `Ask ${PROV[k.prov].call} a question`, dm(pid, k.prov), 'secondary');
  });
}

function campDone(pid, kid, who) {
  const id = `${pid}:campdone:${kid}:${who}`;
  return ref(id, () => {
    const k = CAMPS[kid], p = PROV[k.prov];
    const key = `${pid}-camp-${kid}-${who}`;
    EXTRA_SETS[key] = k.dates.map((d) => ({ id: `cs-${kid}-${who}@${d}`, kind: 'kid', who, f: who.toLowerCase(), prov: k.prov, title: k.title, short: `${who} · camp`, place: k.place, date: d, start: k.start, end: k.end, price: k.all, method: 'card', pay: 'paid', camp: true, isNew: true }));
    for (const x of EXTRA_SETS[key]) EXTRA[`${pid}|${x.id}`] = x;
    const { body } = screen(id, { name: `${WHO[pid]} · ${who} is signed up`, title: `${who} is signed up`, group: grp(pid, 'Find & book'), note: 'Signed up. It shows on the calendar right away.' });
    const ok = A(body, B('h', { main: 'CENTER', cross: 'CENTER', fill: C.teach, r: 32 }));
    fix(ok, 64, 64); A(ok, icon('check', C.teachInk, 32));
    para(body, `${k.title} · ${k.range} · ${tmr(k.start, k.end)} · ${k.place}`, { color: C.ink });
    para(body, `${p.call} is told. If you picked Venmo or Zelle, pay by ${k.payBy}.`);
    btn(body, 'See it on your calendar', calList(pid, 'all', key));
    btn(body, `Message ${p.call}`, dm(pid, k.prov), 'secondary');
  });
}
