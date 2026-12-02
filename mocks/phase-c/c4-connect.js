// ---- Connections (owner, Dec 1): a 1:1 exists only after a booking, an invite join, or an accepted request. No Ask a question, no 3-message cap. ----
// Find → Players → Add (optional note) → the other person sees it under Requests with Accept / Decline (silent) / Block / Report.
Object.keys(QS).forEach((k) => { QS[k] = []; });
const REQ = {
  a: [{ id: 'r-jordan', from: 'Jordan Park', note: 'Hi, do you have adult groups on Saturdays? I’m about 3.5.', when: '10:16 AM' }],
  s: [{ id: 'r-lee', from: 'Lee Park', note: 'Are you free to hit Sunday morning?', when: '7:55 AM' }],
  m: [{ id: 'r-lena', from: 'Lena Fischer', note: 'Hi Maya! Found you in Find. Want to hit Saturday morning at Central Park?', when: '11:30 AM' }],
};
const pidOfName = (n) => Object.keys(PEOPLE).find((k) => PEOPLE[k].name === n);
function stuKeyFor(name) {
  let k = Object.keys(STU).find((x) => STU[x].name === name && !STU[x].parent);
  if (!k) { k = 'c' + Object.keys(STU).length; STU[k] = { name, pay: 'card' }; NAME2ID[name] = k; }
  return k;
}
function acceptReq(id) {
  const rq = REQ[S.pid] || [], r = rq.find((x) => x.id === id); if (!r) return;
  rq.splice(rq.indexOf(r), 1);
  const pro = PROS.find((p) => p.name === r.from), key = pro ? pro.key : stuKeyFor(r.from);
  const t = { id: 'dm-' + key, title: r.from, who: pro ? [] : [key], coach: pro ? pro.key : undefined, msgs: [['sys', `You and ${firstName(r.from)} are connected`, 'Now']].concat(r.note ? [[r.from, r.note, r.when]] : []) };
  (DM[S.pid] = DM[S.pid] || []).push(t);
  S.ov = null; openT(t); toast(`Connected with ${firstName(r.from)}.`);
}
function declineReq(id) { const rq = REQ[S.pid] || [], r = rq.find((x) => x.id === id); if (!r) return; rq.splice(rq.indexOf(r), 1); S.ov = null; if (curScr().s === 'req') back(); toast('Declined. They aren’t told.'); }
const reqRow = (r) => `<div class="row">${av(r.from)}<button class="m" style="text-align:left;border:0;background:none;padding:0;flex:1;min-width:0;font:inherit;color:inherit" ${on(() => push({ s: 'req', id: r.id }))}><b>${esc(r.from)}</b>${r.note ? `<small style="display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden">${esc(r.note)}</small>` : ''}</button>${mini('Accept', () => acceptReq(r.id))}${mini('Decline', () => declineReq(r.id), 's')}</div>`;
SCR.req = (c) => {
  const r = (REQ[S.pid] || []).find((x) => x.id === c.id);
  if (!r) return { title: 'Request', body: para('This request is gone.') };
  const d = (typeof playerPool === 'function' ? playerPool() : []).find((x) => x.n === r.from) || (DIR.find((x) => x.n === r.from) ? Object.assign({ role: 'Player' }, DIR.find((x) => x.n === r.from)) : { n: r.from, role: 'Player' });
  let b = `<div style="display:flex;gap:14px;align-items:center">${av(r.from, true)}<div><b style="font-size:18px">${esc(r.from)}</b><div class="p">${esc(playerSub(d))}</div></div></div>`;
  if (r.note) b += `<div class="bub">${esc(r.note)}</div>`;
  b += btns(btn('Accept', () => acceptReq(r.id)), btn('Decline', () => declineReq(r.id), 's'));
  const more = ['More', () => sheet(() => `<h3>${esc(r.from)}</h3>${btn('Block', () => dialog(() => `<h3>Block ${esc(r.from)}?</h3>${para('They can’t send you requests, message you, book with you or join your groups.', true)}${btn('Block', () => { (REQ[S.pid] || []).splice((REQ[S.pid] || []).indexOf(r), 1); S.ov = null; back(); toast(`${r.from} is blocked.`); }, 'd')}${btn('Back', () => { S.ov = null; }, 's')}`), 'd')}${btn('Report', () => { S.ov = null; toast('Reported. We’ll take a look.'); }, 's')}`)];
  return { title: '', right: [more], body: b, note: 'A request to connect. Accept opens your chat with the note in it. Decline is silent, and they can’t ask again for 30 days. Block and Report are under More.' };
};
// ---- sending: Add on a person's page ----
S.sent = S.sent || {};
const sentKey = (n) => S.pid + '>' + n;
function isConn(n) {
  if ((DM[S.pid] || []).some((t) => t.title === n)) return true;
  const pro = PROS.find((p) => p.name === n);
  return !!(pro && (MY_COACHES[S.pid] || []).includes(pro.key));
}
function requestSheet(n) {
  const first = firstName(n);
  S.form.reqNote = '';
  sheet(() => `<h3>Add ${esc(first)}</h3><div class="fld"><textarea rows="3" maxlength="200" placeholder="Note (optional)" oninput="S.form.reqNote=this.value"></textarea></div>${btn('Send request', () => {
    S.sent[sentKey(n)] = true;
    const tp = pidOfName(n);
    if (tp) (REQ[tp] = REQ[tp] || []).unshift({ id: 'r-' + S.pid + '-' + Date.now(), from: P().name, note: (S.form.reqNote || '').trim(), when: 'Now' });
    S.ov = null; toast(`Request sent. You’re connected when ${first} accepts.`);
    // tour only: people who aren't in the tour accept a few seconds later, so the next step (message, book) can be tried
    if (!tp) { const me = S.pid, note = (S.form.reqNote || '').trim(); setTimeout(() => { const pro = PROS.find((p) => p.name === n), key = pro ? pro.key : stuKeyFor(n); if (!(DM[me] || []).some((t) => t.title === n)) (DM[me] = DM[me] || []).push({ id: 'dm-' + key, title: n, who: pro ? [] : [key], coach: pro ? pro.key : undefined, unread: 1, msgs: (note ? [['me', note, 'Now']] : []).concat([['sys', `You and ${first} are connected`, 'Now']]) }); delete S.sent[me + '>' + n]; if (S.pid === me) { toast(`${first} accepted. You’re connected.`); render(); } }, 3000); }
  })}`);
}
const addBtn = (n) => isConn(n) ? null : S.sent[sentKey(n)] ? btn('Requested', () => toast(`Waiting for ${firstName(n)} to accept.`), 's') : btn('Add', () => requestSheet(n), 's');
// player page: Add instead of Message for people you're not connected with
SCR.player = (c) => {
  const d = playerPool().find((x) => x.n === c.n) || { n: c.n, role: 'Player' }, coach = P().plus === 'coach', conn = isConn(d.n);
  let b = `<div style="display:flex;gap:14px;align-items:center">${av(d.n, true)}<div><b style="font-size:18px">${esc(d.n)}</b><div class="p">${esc(playerSub(d))}</div></div></div>`;
  b += conn ? btns(btn('Message', () => openT((DM[S.pid] || []).find((t) => t.title === d.n)), 's'), coach ? btn('Book', () => push({ s: 'form', forName: d.n }), 's') : '') : addBtn(d.n);
  return { title: '', body: b, note: 'A player’s page from Find → Players. Not connected yet: Add sends a request with an optional note. Once they accept, your chat opens and you can message and book.' };
};
// coach / hitting partner page: Add when not connected (booking an open time stays open to anyone and connects you)
const _proC = SCR.pro;
SCR.pro = (c) => {
  const sp = _proC(c), p = PROS.find((x) => x.key === c.key);
  if (!isConn(p.name)) sp.body = sp.body.replace(/<button class="btn s"[^>]*>Message [^<]*<\/button>/, addBtn(p.name));
  sp.note = 'Coach or hitting partner page: anyone can book an open time or a session, and booking connects you. To ask something first, Add sends a request with a note.';
  return sp;
};
// Chat: Requests filter and a Requests block at the top of All
const _chatC = SCR.chat;
SCR.chat = () => {
  const rq = REQ[S.pid] || [];
  if (S.chatF === 'questions') S.chatF = 'requests';
  if (S.chatF === 'requests' && !rq.length) S.chatF = 'all';
  const f0 = S.chatF; if (f0 === 'requests') S.chatF = 'all';
  const sp = _chatC(); S.chatF = f0;
  // replace the chips: All · Groups · Requests
  const chips = chipRow([['all', 'All'], ['groups', 'Groups']].concat(rq.length ? [['requests', `Requests (${rq.length})`]] : []).map(([k, l]) => [l, () => { S.chatF = k; }, k === S.chatF]));
  sp.body = sp.body.replace(/<div class="chips">[\s\S]*?<\/div>/, chips);
  const at = sp.body.indexOf('</div>', sp.body.indexOf('<div class="chips">')) + 6;
  const sent = Object.keys(S.sent).filter((k) => k.startsWith(S.pid + '>')).map((k) => k.split('>')[1]);
  if (S.chatF === 'all' && sent.length && !S.search) sp.body = sp.body.replace(/<div class="p ">No chats yet\.<\/div>/, '') + sec('Requested') + listOf(sent.map((n) => `<div class="row">${av(n)}<div class="m"><b>${esc(n)}</b></div><small style="color:#6b7280;font-size:12px">Waiting</small></div>`));
  if (S.chatF === 'requests') sp.body = sp.body.slice(0, at) + listOf(rq.map(reqRow));
  else if (S.chatF === 'all' && rq.length && !S.search) sp.body = sp.body.slice(0, at) + sec('Requests') + listOf(rq.map(reqRow)) + sp.body.slice(at);
  return sp;
};
// 1:1 header: Book (pick the kid for a family) and Invite to; players get Book to the coach's open times
function bookFrom(t) {
  const ks = (t.who || []).filter((k) => STU[k]), kids = ks.filter((k) => STU[k].parent);
  if (ks.length > 1) return sheet(() => `<h3>Book for</h3>${ks.map((k) => row(STU[k].name, AGE[k] ? String(AGE[k]) : null, () => { S.ov = null; push({ s: 'form', forName: STU[k].name, fromThread: t.id }); }, { avatar: STU[k].name })).join('')}`);
  if (ks.length) push({ s: 'form', forName: STU[ks[0]].name, fromThread: t.id });
}
const _thrC = SCR.thread2;
SCR.thread2 = (c) => {
  const sp = _thrC(c), t = findT(c.id);
  if (t && t.kind === 'dm') {
    const r = (sp.right || []).filter(([l]) => l !== 'Book' && l !== 'Invite to');
    const orig = (sp.right || []).find(([l]) => l === 'Book'), many = (t.who || []).filter((k) => STU[k]).length > 1;
    if (iCoach() && (t.who || []).some((k) => STU[k])) { r.unshift(['Invite to', () => inviteToSheet((t.who || []).filter((k) => STU[k]))]); r.unshift(['Book', () => (orig && !many ? orig[1]() : bookFrom(t))]); }
    else if (!iCoach() && t.coach) r.unshift(['Book', () => push({ s: 'pro', key: t.coach })]);
    sp.right = r;
  }
  return sp;
};
