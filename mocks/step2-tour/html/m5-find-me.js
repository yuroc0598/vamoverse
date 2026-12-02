
const PROS = [
  { key: 'alex', name: 'Alex Rivera', role: 'Coach', rating: 'UTR 11.2', area: 'Fremont', from: 90, next: 'Tue 6 PM', kinds: ['Private', 'Semi-private', 'Group', 'Camps & tournaments'], kids: true, adults: true, bio: 'Former college player. I coach juniors and adults who want to compete, from first tournament to high school team.', certs: 'USPTA Elite, PTR', where: 'Fremont Tennis Center, Central Park Courts', prices: [['Private 60 min', '$90'], ['Semi-private 60 min', '$55 each'], ['10 lessons', '$800']] },
  { key: 'maria', name: 'Maria Lopez', role: 'Coach', rating: 'UTR 10.1', area: 'Mission Hills', from: 70, next: 'Wed 3 PM', kinds: ['Private', 'Group'], kids: true, adults: true, bio: 'Patient, technique-first coach. Great with beginners and juniors.', certs: 'USPTA', where: 'Mission Hills Park', prices: [['Private 60 min', '$100'], ['Junior private 60 min', '$70'], ['5 lessons', '$470']] },
  { key: 'sam', name: 'Sam Okafor', role: 'Paid hitting partner', rating: 'UTR 10.5', area: 'Fremont', from: 60, next: 'Sun 8 AM', kinds: ['Paid hitting'], adults: true, bio: 'College hitter. Steady, match-pace rallies and point play.', certs: '', where: 'Fremont Tennis Center', prices: [['Paid hitting 90 min', '$60']] },
  { key: 'lee', name: 'Lee Park', role: 'Paid hitting partner', rating: 'UTR 9.8', area: 'Central Park', from: 50, next: 'Sat 7 AM', kinds: ['Paid hitting'], adults: true, bio: 'Lefty. Happy to drill or play sets.', certs: '', where: 'Central Park Courts', prices: [['Paid hitting 60 min', '$50']] },
];
const SESS = [
  { key: 'adv', pro: 'alex', title: 'Adult Advanced Group', when: 'Mondays 7–8:30 PM', level: 'UTR 6–8', kind: 'Group', adults: true, left: '1 spot left', price: 45, day: 'Mon', time: 'Evening' },
  { key: 'clinic', pro: 'alex', title: '3.5 Doubles Clinic', when: 'Wednesdays 6–7:30 PM', level: 'NTRP 3.0–4.0', kind: 'Group', adults: true, left: '2 spots left', price: 40, day: 'Wed', time: 'Evening' },
  { key: 'jd', pro: 'alex', title: 'Junior Development (10–14)', when: 'Tue and Thu 4–5:30 PM', level: 'UTR 3–6', kind: 'Group', kids: true, ages: [10, 14], left: '2 spots left', price: 35, day: 'Tue', time: 'Afternoon' },
  { key: 'jms', pro: 'alex', title: 'Junior Match Play (10–14)', when: 'Sat, Dec 5 and Dec 12 · 9–10:30 AM', level: 'UTR 3–6', kind: 'Group', kids: true, ages: [10, 14], left: '3 spots left', price: 35, day: 'Sat', time: 'Morning' },
  { key: 'aces', pro: 'alex', title: 'Little Aces (6–9)', when: 'Sundays 9–10 AM', level: 'Beginner', kind: 'Group', kids: true, ages: [6, 9], left: '1 spot left', price: 30, day: 'Sun', time: 'Morning' },
  { key: 'camp', pro: 'alex', title: 'Winter Junior Camp', when: 'Dec 21–23 · 9 AM–3 PM', level: 'Ages 8–14', kind: 'Camps & tournaments', kids: true, ages: [8, 14], left: '9 spots left', price: 85, unit: 'a day', day: 'Mon', time: 'Morning' },
  { key: 'match', pro: 'alex', title: 'Saturday Match Play', when: 'Saturdays 11 AM–12:30 PM', level: 'UTR 6–8', kind: 'Group', adults: true, left: 'Full · join the waitlist', price: 40, day: 'Sat', time: 'Morning' },
  { key: 'mgrp', pro: 'maria', title: 'Beginner Adults', when: 'Thursdays 6–7 PM', level: 'NTRP 2.0–3.0', kind: 'Group', adults: true, left: '4 spots left', price: 30, day: 'Thu', time: 'Evening' },
];
const KID_AGE = { noah: 13, leo: 9 };
const fitsKid = (x, k) => x.kids && (!x.ages || (KID_AGE[k] >= x.ages[0] && KID_AGE[k] <= x.ages[1]));
const kidIn = (x, k) => SERKEY[x.key] && SERKEY[x.key].roster.includes(k);
const MY_COACHES = { a: ['maria'], d: ['alex', 'maria'], m: ['alex', 'sam'], s: ['alex'], np: [], nc: [] };
const SELF = { a: 'alex', s: 'sam' };

SCR.find = () => {
  const F_ = S.findF, q = S.search.toLowerCase(), self = SELF[S.pid], parent = !!P().kids;
  const mine = MY_COACHES[S.pid].map((k) => PROS.find((p) => p.key === k));
  let b = (mine.length ? sec('Your coaches') : '') + (mine.length ? `<div class="strip">${mine.map((p) => `<button style="flex:none;width:72px;text-align:center;font-size:12px" ${on(() => push({ s: 'pro', key: p.key }))}>${av(p.name, true).replace('class="av l"', 'class="av l" style="margin:0 auto 4px"')}${esc(firstName(p.name))}</button>`).join('')}</div>` : '');
  b += `<div class="fld"><input type="search" placeholder="Coach, club or area" value="${esc(S.search)}" oninput="S.search=this.value;rerenderSoon()"></div>`;
  const tog = (k, v) => () => { F_[k] = F_[k] === v ? null : v; if (k === 'for' && parent) F_.lvl = !!F_[k]; };
  const kid = parent && (F_.for === 'noah' || F_.for === 'leo') ? F_.for : null;
  const lvlOn = parent ? !!(kid && F_.lvl) : F_.lvl !== false;
  const frow = (label, chips) => `<div style="display:flex;align-items:center;gap:10px"><div style="width:40px;flex:none;font-size:13px;font-weight:600;color:#6b7280">${label}</div><div class="fchips" style="flex:1;min-width:0">${chipRow(chips)}</div></div>`;
  const WHAT = [['All', null], ['Private', 'Private'], ['Semi', 'Semi-private'], ['Group', 'Group'], ['Paid hitting', 'Paid hitting'], ['Camps', 'Camps & tournaments']];
  b += `<!--F0--><div style="display:flex;flex-direction:column;gap:8px">`;
  b += frow('What', WHAT.map(([l, v]) => [l, () => { F_.what = v; }, (F_.what || null) === v]));
  b += frow('For', (parent ? [['Noah', 'noah'], ['Leo', 'leo']] : [['Adults', 'adults'], ['Kids', 'kids']]).map(([l, v]) => [l, tog('for', v), F_.for === v]));
  if (!parent || kid) b += frow('Level', [[kid ? `${firstName(STU[kid].name)}’s level` : 'My level', () => { F_.lvl = true; }, lvlOn], ['Any', () => { F_.lvl = false; }, !lvlOn]]);
  b += frow('When', [[F_.day || 'Any day', () => daySheet(), !!F_.day], [F_.time || 'Any time', () => timeSheet(), !!F_.time]]);
  b += frow('Price', [[F_.max ? `Up to $${F_.max}` : 'Any price', () => priceSheet(), !!F_.max]]);
  b += `</div><!--F1-->`;
  const kidF = kid || F_.for === 'kids';
  const pros = PROS.filter((p) => p.key !== self && (!F_.max || p.from <= F_.max) && (!F_.what || p.kinds.includes(F_.what)) && (!kidF || p.kids) && (F_.for !== 'adults' || p.adults) && (!q || (p.name + p.area + p.where).toLowerCase().includes(q)));
  const sess = SESS.filter((x) => x.pro !== self && (!F_.max || x.price <= F_.max) && (!F_.what || x.kind === F_.what) && (!kidF || (kid ? fitsKid(x, kid) : x.kids)) && (F_.for !== 'adults' || x.adults) && (!F_.day || x.day === F_.day) && (!F_.time || x.time === F_.time) && (!q || (x.title + PROS.find((p) => p.key === x.pro).name).toLowerCase().includes(q)));
  for (const p of pros) b += `<button class="row" ${on(() => push({ s: 'pro', key: p.key }))}>${av(p.name)}<div class="m"><b>${esc(p.name)}</b><small>${esc(p.role)} · ${esc(p.rating)} · ${esc(p.area)}</small><small>From $${p.from} · Next open: ${esc(nextOpen(p.key))}</small></div><span class="arr">›</span></button>`;
  for (const x of sess) { const inIt = kid && kidIn(x, kid); b += `<button class="row" ${on(() => bookSheet(x.pro, x.title, x.when, x))}><div class="m"><b>${nb(x.title)}${x.kids ? ' <span class="tag" style="background:#efe1fb;color:#581c87">Kids only</span>' : ''}</b><small>${esc(x.when)} · ${esc(x.level)}</small><small>${esc(PROS.find((p) => p.key === x.pro).name)} · ${esc(x.left)} · ${money(x.price)}${x.unit ? ' ' + x.unit : ''}</small>${inIt ? `<small style="color:#15803d;font-weight:600">${esc(firstName(STU[kid].name))} is already in this</small>` : ''}</div><span class="arr">›</span></button>`; }
  if (!pros.length && !sess.length) b += para('Nothing matches. Try fewer filters.');
  if (q) { const i = b.indexOf('<!--F0-->'), j = b.indexOf('<!--F1-->') + 9; b = b.slice(0, i) + b.slice(j) + b.slice(i, j); } // typing: results right under the search, above the keyboard
  return { title: 'Find', big: true, body: b, note: 'Find: your coaches on top (most bookings are repeats), search, filter chips, then people and sessions, soonest open time first. For a parent, “For: Noah” shows only what fits Noah’s age and level.' };
};
function daySheet() { sheet(() => `<h3>Day</h3>${['Any day', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => opt(d, (S.findF.day || 'Any day') === d, () => { S.findF.day = d === 'Any day' ? null : d; S.ov = null; })).join('')}`); }
function priceSheet() { sheet(() => `<h3>Price</h3>${[null, 30, 40, 60, 90, 120].map((m) => opt(m ? `Up to $${m}` : 'Any price', (S.findF.max || null) === m, () => { S.findF.max = m; S.ov = null; })).join('')}`); }
function timeSheet() { sheet(() => `<h3>Time</h3>${['Any time', 'Morning', 'Afternoon', 'Evening'].map((d) => opt(d, (S.findF.time || 'Any time') === d, () => { S.findF.time = d === 'Any time' ? null : d; S.ov = null; })).join('')}`); }

const slotTimes = (d) => dow(d) % 2 ? ['7 AM', '3 PM', '6 PM'] : ['9 AM', '1 PM'];
function nextOpen(key) { const taken = new Set(ITEMS[S.pid].filter((x) => x.booked && x.s.coach === key && !x.cancelled).map((x) => x.date + '|' + x.start)); for (let i = 1; i <= 14; i++) { const d = addD(TODAY, i), t = slotTimes(d).find((t) => !taken.has(d + '|' + (parseInt(t) % 12 + (/PM/.test(t) ? 12 : 0)) * 60)); if (t) return `${WD[dow(d)]} ${t}`; } return 'none soon'; }
SCR.pro = (c) => {
  const p = PROS.find((x) => x.key === c.key), hit = p.role === 'Paid hitting partner';
  let b = `<div style="display:flex;gap:14px;align-items:center">${av(p.name, true)}<div><b style="font-size:18px">${esc(p.name)}</b><div class="p">${esc(p.role)} · ${esc(p.rating)} · ${esc(p.area)}</div></div></div>`;
  b += btn(`Message ${firstName(p.name)}`, () => openChatWith(p.key), 's');
  b += para(p.bio, true);
  b += `<div class="card">${p.certs ? kv('Certifications', p.certs) : ''}${kv('Where', p.where)}${p.prices.map(([k, v]) => kv(k, v)).join('')}</div>`;
  b += sec('Open times');
  const days = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13].map((i) => addD(TODAY, i + 1));
  S.form.proDay = S.form.proDay && days.includes(S.form.proDay) ? S.form.proDay : days[0];
  b += `<div class="strip">${days.map((d) => `<button class="chip ${d === S.form.proDay ? 'on' : ''}" ${on(() => { S.form.proDay = d; })}>${WD[dow(d)]} ${dd(d)}</button>`).join('')}</div>`;
  const taken = new Set(ITEMS[S.pid].filter((x) => x.booked && x.s.coach === p.key && !x.cancelled).map((x) => x.date + '|' + x.start));
  const times = slotTimes(S.form.proDay).filter((t) => !taken.has(S.form.proDay + '|' + (parseInt(t) % 12 + (/PM/.test(t) ? 12 : 0)) * 60));
  b += `<div class="chips">${times.map((t) => { const h = parseInt(t) % 12 + (/PM/.test(t) ? 12 : 0), st = h * 60, en = st + (hit ? 90 : 60); return `<button class="chip" ${on(() => bookSheet(p.key, hit ? 'Paid hitting' : 'Private lesson', dShort(S.form.proDay), null, { d: S.form.proDay, st, en }))}>${t}</button>`; }).join('')}</div>`;
  let ss = SESS.filter((x) => x.pro === p.key);
  const semiS = ss.filter((x) => x.kind === 'Semi-private'); ss = ss.filter((x) => x.kind !== 'Semi-private');
  if (semiS.length) b += sec('Semi-private') + listOf(semiS.map((x) => row(x.title, `${x.when} · ${x.left} · ${money(x.price)} each`, () => bookSheet(p.key, x.title, x.when, x))));
  if (ss.length) b += sec('Groups and camps') + listOf(ss.map((x) => row(x.title, `${x.when} · ${x.left} · ${money(x.price)}${x.unit ? ' ' + x.unit : ''}`, () => bookSheet(p.key, x.title, x.when, x))));
  return { title: '', body: b, note: `Coach or hitting partner page: Ask a question is always there (no booking needed). Tap a time to book. A hitting partner’s page says “Book hitting”.` };
};

function bookSheet(pkey, what, when, sess, slot) {
  const p = PROS.find((x) => x.key === pkey), parent = !!P().kids, full = sess && /Full/.test(sess.left), hit = p.role === 'Paid hitting partner';
  const forKid = parent && (S.findF.for === 'noah' || S.findF.for === 'leo') ? firstName(STU[S.findF.for].name) : null;
  S.form.who = S.form.bookKey === what + when ? S.form.who : (parent ? { [forKid || 'Noah']: true } : { Me: true });
  S.form.bookKey = what + when;
  S.form.pay = S.form.pay || 'Card';
  S.form.rep = S.form.rep || 'one';
  const weekly = sess && sess.kind === 'Group';
  const jr = p.prices.find(([k]) => /Junior/.test(k)), price = sess ? sess.price : hit ? 60 : parent && jr ? Number(jr[1].replace(/\D/g, '')) : Number((p.prices[0][1] || '$90').replace(/\D/g, '')) || 90;
  const who = parent ? ['Noah', 'Leo', 'Me'] : ['Me'];
  const why = (w) => { if (!sess || !sess.kids) return w === 'Me' && sess && sess.kids ? 'This one is kids only.' : null; if (w === 'Me') return 'This one is kids only.'; const k = w.toLowerCase(); if (!fitsKid(sess, k)) return `${w} is ${KID_AGE[k]}; this one is for ages ${sess.ages[0]}–${sess.ages[1]}.`; if (kidIn(sess, k)) return `${w} is already in this.`; return null; };
  const adultOnly = (w) => sess && sess.adults && !sess.kids && w !== 'Me' ? 'This one is for adults.' : null;
  sheet(() => {
    const picked = who.filter((w) => S.form.who[w] && !why(w) && !adultOnly(w));
    const total = picked.length * price * (sess && sess.unit ? 3 : 1);
    return `<h3>${esc(what)}</h3>${para(`${p.name} · ${when}${slot ? ' · ' + tmr(slot.st, slot.en) : ''}${sess && SERKEY[sess.key] && !weekly && !sess.unit ? ` · next ${dShort(datesOf(SERKEY[sess.key]).find((d) => d > TODAY))}` : ''}`)}${weekly ? segRow([['Once', () => { S.form.rep = 'one'; }, S.form.rep === 'one'], ['Weekly', () => { S.form.rep = 'all'; }, S.form.rep === 'all']]) + para(S.form.rep === 'all' ? `Every ${sess.day} until Mar 1.` : 'Just the next one.') : ''}${sec('Who’s playing')}${who.map((w) => { const no = why(w) || adultOnly(w); return no ? `<div class="opt ck" style="opacity:.5"><i></i><span>${esc(w)}<small style="display:block;font-size:12px;color:#6b7280">${esc(no)}</small></span></div>` : opt(w, S.form.who[w], () => { S.form.who[w] = !S.form.who[w]; }, true); }).join('')}${sess && sess.key === 'adv' && !parent ? para(`This group is UTR 6–8. You’re ${P().rating || 'NTRP 3.5'}, so Alex will need to OK it.`, true) : ''}${full || !who.some((w) => !why(w) && !adultOnly(w)) ? '' : sec('How to pay') + ['Card', 'Venmo', 'Zelle', 'Cash at court'].map((m) => opt(m, S.form.pay === m, () => { S.form.pay = m; })).join('')}${!full && !who.some((w) => !why(w) && !adultOnly(w)) ? '' : full ? para('It’s full. You’re told as soon as a spot opens.') : `<div class="card soft">${kv('Price', `${money(price)}${sess && sess.unit ? ' a day × 3' : ''}${picked.length > 1 ? ' × ' + picked.length : ''}`)}${kv('Total', money(total))}<div class="p">${slot && ((s2d(slot.d) - s2d(TODAY)) / 60000 + slot.st - NOWMIN) < 1440 ? `It’s less than 24 hours away, so it can’t be cancelled for free. ${S.form.pay === 'Card' ? 'Your card is charged now.' : `Pay ${firstName(p.name)} by ${S.form.pay} now.`}` : `Free to cancel until 24 hours before. ${S.form.pay === 'Card' ? 'Your card is charged when free cancelling ends.' : S.form.pay === 'Cash at court' ? 'Pay at the court.' : `Pay ${firstName(p.name)} by ${S.form.pay} before then.`}`}</div></div>`}${!full && !who.some((w) => !why(w) && !adultOnly(w)) ? '' : btn(full ? 'Join waitlist' : (hit ? 'Book' : 'Book'), () => {
      if (!full && !picked.length) return toast('Pick who’s playing.');
      if (full) return toast('You’re on the waitlist. You’ll get a text if a spot opens.');
      const s = sess && SERKEY[sess.key] ? SERKEY[sess.key] : { key: 'bk' + (++addN), coach: COACHES[pkey] ? pkey : 'alex', what: hit ? 'Paid hitting' : 'Private lesson', short: hit ? 'Paid hitting' : 'Private', where: p.where.split(',')[0], dates: [], start: slot ? slot.st : H_(18), end: slot ? slot.en : H_(19), cap: 1, price, kind: hit ? 'hitting' : 'private', roster: [] };
      const dates = sess && SERKEY[sess.key] ? datesOf(s).filter((d) => d > TODAY).slice(0, S.form.rep === 'all' || sess.unit ? 99 : 1) : [slot ? slot.d : addD(TODAY, 2)];
      let first = null;
      const other = { alex: 'a', sam: 's' }[pkey], rid = (pk) => pk === 'Noah' ? 'noah' : pk === 'Leo' ? 'leo' : S.pid === 'm' ? (pkey === 'sam' ? 'mayah' : 'maya') : null;
      for (const pk of picked) for (const d of dates) if (other && rid(pk) && !(sess && SERKEY[sess.key])) addItem(other, { id: `${s.key}@${d}${pk}t`, s: Object.assign({}, s, { roster: [rid(pk)] }), pid: other, date: d, start: s.start, end: s.end, side: 'teach', f: 'teach', ended: false, booked: true, payWay: S.form.pay });
      for (const pk of picked) for (const d of dates) { const kidKey = pk === 'Me' ? null : pk.toLowerCase(); const it = addItem(S.pid, { id: `${s.key}@${d}${kidKey || 'me'}b`, s, pid: S.pid, date: d, start: s.start, end: s.end, side: kidKey ? 'kid' : 'mine', f: kidKey || 'all', kid: kidKey ? pk : undefined, ended: false, booked: true, payWay: S.form.pay, day: s.dates ? s.dates.indexOf(d) + 1 : undefined }); first = first || it; }
      if (sess && SERKEY[sess.key]) picked.forEach((pk) => { const r = rid(pk); if (r && !SERKEY[sess.key].roster.includes(r)) SERKEY[sess.key].roster.push(r); });
      showOnCalendar(S.pid, first, null);
    })}`;
  });
}

SCR.me = () => {
  const p = P(), pro = !!p.plus;
  let b = `<div style="display:flex;gap:14px;align-items:center">${photoBtn(p.name, true)}<div style="flex:1"><b style="font-size:18px">${esc(p.name)}</b><button class="p" style="display:block" ${on(() => toast('Opens your rating: UTR, NTRP or WTN, or a level if you’re not rated.'))}>${esc(p.rating || (p.kids ? (p.kids.length ? 'Parent of ' + andList(p.kids.map(([n]) => firstName(n))) : 'Add your rating') : 'Add your rating'))} ›</button></div></div>`;
  if (pro) b += btns(btn('Public page', () => toast('Opens your page as people see it from your link.'), 's'), btn('Share', () => toast('Opens the share menu with your page link.'), 's'));
  if (p.kids) b += sec('Family') + listOf(p.kids.map(([n, s]) => row(n, s, () => photoSheet(n), { avatar: n })).concat([row('Add child', null, () => toast('Add a child: name, birth year, rating or level.'))]));
  const earned = (S.pid === 'a' ? 1240 + (isDone('paid:ava') ? 35 : 0) + (isDone('paid:omar') ? 40 : 0) : S.pid === 's' ? 360 + (isDone('paid:kenh') ? 60 : 0) : 0).toLocaleString('en-US');
  const money = { a: `You pay $100 · You get paid $${earned} this month`, d: 'You pay $450 for Winter Junior Camp', m: 'To pay $115', s: `You get paid $${earned} this month`, np: 'Nothing to pay', nc: 'Set up how you get paid' }[S.pid];
  b += listOf([row('Money', money, () => push({ s: 'money' }))]);
  b += listOf([pro ? row('Coaching', null, () => push({ s: 'coaching' })) : row('Start coaching', null, () => toast('Starts a short setup. Coaches also get the Students tab.'))]);
  b += sec('Settings') + listOf([['Notifications', null], ['Calendar sync', null], ['Account', null], ['Help', null], ['Sign out', null]].map(([t, s]) => row(t, s, () => toast(t === 'Sign out' ? 'Signs you out.' : `Opens ${t}.`))).concat([row('Delete account', null, () => toast('Asks you to confirm first.'), { color: '#b91c1c' })]));
  return { title: 'Me', big: true, body: b, note: 'Me has five groups: You, Family (parents), Money (one page for everything money), Coaching (one page: what you offer, prices, cancel rule, bio), Settings.' };
};

SCR.money = () => {
  const pro = !!P().plus;
  const pay = { a: [['Coach Maria Lopez · private lesson', 'Sat, Dec 5 · $100', 'Paid by card']], d: [['Winter Junior Camp · Noah and Leo', 'Due Mon, Dec 14 · $450', 'pay']], m: [['Private lesson with Alex', 'Today · $90', 'pay'], ['Cardio Tennis · spot held until 4:35 PM', '$25', 'pay']], s: [['Private lesson with Alex', 'Fri, Dec 4 · $90', 'Paid by card']], np: [], nc: [] }[S.pid];
  let b = sec('You pay') + (pay.length ? listOf(pay.map(([t, s, st]) => `<div class="row"><div class="m"><b>${esc(t)}</b><small>${esc(s)}</small></div>${st === 'pay' ? mini('Pay ' + s.replace(/.*(\$\d+).*/, '$1'), () => toast('Opens payment.')) : `<small style="color:#6b7280">${esc(st)}</small>`}</div>`)) : para('Nothing to pay.'));
  if (S.pid === 'd' || S.pid === 'm') b += listOf([row('Receipts', null, () => toast('Opens receipts.'))]);
  if (pro) {
    const owed = S.pid === 'a' ? [['Ava Patel · parent Sarah', 'Junior Development · $35'], ['Omar Haddad', '3.5 Doubles Clinic · $40']] : S.pid === 's' ? [['Ken Ito', 'Paid hitting, Tue · $60']] : [];
    b += sec('You get paid') + `<div class="card">${kv('This month', '$' + (S.pid === 'a' ? 1240 + (isDone('paid:ava') ? 35 : 0) + (isDone('paid:omar') ? 40 : 0) : S.pid === 's' ? 360 + (isDone('paid:kenh') ? 60 : 0) : 0).toLocaleString('en-US'))}</div>`;
    const owedLeft = owed.filter(([n]) => !isDone('got:' + n) && !(/Ava/.test(n) && isDone('paid:ava')) && !(/Omar/.test(n) && isDone('paid:omar')) && !(/Ken/.test(n) && isDone('paid:kenh')));
    if (owedLeft.length) b += para('Not paid yet') + listOf(owedLeft.map(([n, s]) => `<div class="row"><div class="m"><b>${esc(n)}</b><small style="color:#b91c1c;font-weight:600">${esc(s)}</small></div>${mini('Remind', () => toast(`Reminder sent to ${n.replace(/.*parent /, '')}.`), 's')}${mini('Got it', () => { markDone('got:' + n); if (/Ava/.test(n)) markDone('paid:ava'); if (/Omar/.test(n)) markDone('paid:omar'); if (/Ken/.test(n)) markDone('paid:kenh'); toast('Marked as paid.'); })}</div>`));
    b += sec('How you get paid') + listOf([['Venmo', S.pid === 'nc' ? 'Add' : '@alex-rivera-tennis'], ['Zelle', S.pid === 'nc' ? 'Add' : 'alex@riveratennis.com'], ['Card', S.pid === 'nc' ? 'Set up' : 'On · paid out weekly'], ['Cash at court', S.pid === 'nc' ? 'Off' : 'On']].map(([k, v]) => row(k, v, () => toast(`Edit ${/^(Card|Cash)/.test(k) ? k.toLowerCase() : k}.`))));
  } else b += sec('How you pay') + listOf([row('Card', 'Visa ending 4242', () => toast('Change card.'))]);
  return { title: 'Money', body: b, note: 'One page for everything about money: what you pay, what you get paid, and how you get paid. There’s no separate Getting paid page.' };
};

SCR.coaching = () => {
  const hit = P().plus === 'hitter';
  const offers = SER.filter((s) => s.coach === (S.pid === 'a' ? 'alex' : S.pid === 's' ? 'sam' : 'none') && !s.state && s.key !== 'pmaya' && s.key !== 'psam');
  let b = sec('What you offer') + (offers.length ? listOf(offers.map((s) => row(s.what, `${s.days ? s.days.map((d) => WD[d]).join('/') : s.dates.map((d) => `${MO[mon(d)]} ${dd(d)}`).join(', ')} · ${tmr(s.start, s.end)} · ${money(s.price)}`, () => push({ s: 'form', key: s.key })))) : para('Nothing yet.')) + btn(hit ? 'Add paid hitting' : 'Add a lesson', () => push({ s: 'form' }), 's');
  b += sec('Prices') + `<div class="card">${kv(hit ? 'Paid hitting 90 min' : 'Private 60 min', hit ? '$60' : '$90')}${kv('Free to cancel until', '24 hours before')}${kv('Late cancel', hit ? '$60' : '$90')}${kv('No-show', hit ? '$60' : '$90')}</div>`;
  b += sec('About you') + listOf([['Bio', PROS.find((p) => p.key === (hit ? 'sam' : 'alex')).bio], [hit ? 'Courts' : 'Where you teach', hit ? 'Fremont Tennis Center' : 'Fremont Tennis Center, Central Park Courts'], ['Certifications', hit ? 'None' : 'USPTA Elite, PTR']].map(([k, v]) => row(k, v, () => toast(`Edit ${k.toLowerCase()}.`))));
  if (hit) b += sec('Players') + listOf([['Ken Ito', 'Tuesdays 7 PM'], ['Maya Chen', 'Saturdays 9 AM']].map(([n, s]) => row(n, s, () => sheet(() => `<h3>${esc(n)}</h3>${para(`Hits with you ${s}. ${n === 'Ken Ito' ? 'Not paid for Tue yet.' : 'All paid.'}`, true)}${btns(btn(`Message ${firstName(n)}`, () => openChatWith(n === 'Ken Ito' ? 'kenh' : 'mayah')), btn('Book', () => push({ s: 'form', forName: n }), 's'))}`), { avatar: n })));
  return { title: 'Coaching', body: b, note: 'One page for coaching: what you offer, prices and cancel rule, bio, where you teach, certifications. Paid hitting partners also see who booked them here.' };
};

function renderWeb() {
  const its = shown('a', 'all'), ws = D0, HH = 36;
  const side = PEOPLE.a.tabs.map((t) => `<button class="it ${t === 'cal' ? 'on' : ''}" ${on(() => { S.mode = 'phone'; goTab(t); })}>${svg(t)}${TABNAME[t]}${t === 'cal' ? ` <span class="badge" style="margin-left:auto">${todosOf('a').length}</span>` : ''}</button>`).join('');
  const grid = weekGrid(ws, its, HH, () => { S.mode = 'phone'; S.stack = [Object.assign(rootOf('cal'), { view: 'day', arg: TODAY })]; }, true);
  const scale = window.innerWidth > 820 ? Math.min(1, (window.innerWidth - 430) / 1280) : (window.innerWidth / 1280);
  return `<div style="width:${1280 * scale}px;height:${800 * scale}px"><div class="web" style="transform:scale(${scale})"><div class="side"><b style="font-size:20px;margin-bottom:12px">Vamoverse</b>${side}<div style="flex:1"></div><div class="p">Alex Rivera · Coach</div></div><div class="wmain"><div style="display:flex;align-items:center;gap:12px"><div style="flex:1"><b style="font-size:28px">Calendar</b><div class="p">Nov 29 – Dec 5, 2026</div></div><div style="width:300px">${segRow(VIEWS.map(([v, l]) => [l, () => toast('Same views as on iPhone.'), v === 'week']))}</div>${mini('+ New', () => toast('Same menu as on iPhone: Lesson or Camp.'))}</div>${todoStrip()}${chipRow(PEOPLE.a.chips.map(([k, l]) => [l, () => toast('Same chips as on iPhone.'), k === 'all']))}${grid}</div></div></div>`;
}

