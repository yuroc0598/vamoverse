
const sysLine = (html) => `<div style="align-self:center;text-align:center;color:#6b7280;font-size:12px;max-width:88%;padding:2px 0">${html}</div>`;
function kidsOfParent(name) { return Object.keys(STU).filter((k) => STU[k].parent === name).map((k) => firstName(STU[k].name)); }
function nameIn(g, from) {
  if (from === 'me' || (from === 'coach' && iCoach())) return null;
  if (from === 'coach') return 'Alex Rivera · coach';
  if (iCoach()) { const kids = kidsOfParent(from); return kids.length ? `${from} · ${andList(kids)}’s parent` : from; }
  if (from === P().name) return null;
  return nicksFor(g)[from].name;
}
SCR.chat = () => {
  const pro = !!P().plus, f = S.chatF === 'unread' ? 'all' : S.chatF, q = S.search.toLowerCase();
  const filters = [['all', 'All'], ['groups', 'Groups']].concat(pro || (QS[S.pid] || []).length ? [['questions', 'Questions']] : []);
  let ts = threadList().slice().sort((x, y) => (y.bump || 0) - (x.bump || 0));
  const namesOf = (t) => t.kind === 'group' && iCoach() ? grpRoster(t).map((r) => STU[r].name + ' ' + (STU[r].parent || '')).join(' ') : (t.who || []).map((r) => STU[r] ? STU[r].name : '').join(' ');
  if (q) ts = ts.filter((t) => (t.title + ' ' + namesOf(t)).toLowerCase().includes(q));
  if (f === 'groups') ts = ts.filter((t) => t.kind === 'group');
  else if (f === 'questions') ts = ts.filter((t) => t.kind === 'question');
  else ts = ts.filter((t) => t.kind !== 'question' || true);
  const live = ts.filter((t) => !t.past), past = ts.filter((t) => t.past);
  const qn = threadList().filter((t) => t.kind === 'question').length;
  let b = `<div class="fld"><input type="search" placeholder="Search" value="${esc(S.search)}" oninput="S.search=this.value;rerenderSoon()"></div>`;
  b += chipRow(filters.map(([k, l]) => [k === 'questions' && qn ? `${l} (${qn})` : l, () => { S.chatF = k; }, k === f]));
  const rowOf = (t) => {
    const ms = allMsgs(t).filter((m) => m[0] !== 'card'), last = ms[ms.length - 1] || ['', 'No messages yet', ''];
    const sub = t.kind === 'group' ? grpFact(t) : last[0] === 'sys' ? last[1] : `${last[0] === 'me' ? 'You: ' : ''}${last[1]}`;
    return row(t.title, t.kind === 'question' ? 'Question · ' + sub : sub, () => openT(t), { avatar: t.title, right: last[2], badge: unreadOf2(t), bold: !!unreadOf2(t) });
  };
  const hasPpl = iCoach() && q && Object.keys(STU).some((k) => !['alexp', 'kenh', 'mayah'].includes(k) && (STU[k].name + ' ' + (STU[k].parent || '')).toLowerCase().includes(q));
  b += live.length ? listOf(live.map(rowOf)) : hasPpl ? '' : para(P().empty ? 'No chats yet.' : 'Nothing here.');
  if (past.length) b += sec('Past') + listOf(past.map(rowOf));
  if (iCoach() && q) { const ppl = Object.keys(STU).filter((k) => !['alexp', 'kenh', 'mayah'].includes(k) && (STU[k].name + ' ' + (STU[k].parent || '')).toLowerCase().includes(q)); if (ppl.length) b += sec('People') + listOf(ppl.slice(0, 8).map((k) => row(STU[k].name, STU[k].parent ? `Parent ${STU[k].parent}` : RATING[k], () => push({ s: 'student', k }), { avatar: STU[k].name }))); }
  const right = iCoach() ? [['Invite', () => push({ s: 'invite2' })], ['New', () => newSheet()]] : [['New', () => newSheet()]];
  return { title: 'Chat', big: true, body: b, right, note: 'Chat builds itself: one chat per person or family, started by the first booking or when an invited person joins, with one grey line at the start and nothing automatic after. Every group lesson, clinic and camp has its group; past ones move to Past.' };
};

function newSheet() {
  const dms = (DM[S.pid] || []);
  sheet(() => `<h3>New message</h3>${dms.length ? dms.map((t) => row(t.title, null, () => openT(t), { avatar: t.title })).join('') : para('No one yet.')}${iCoach() ? row('New group', null, () => sheet(() => `<h3>New group</h3>${fld('Name', '', 'For example, Tournament squad', 'gname')}${para('Pick people:')}${['jon', 'ana', 'raj', 'kate', 'grace'].map((k) => opt(STU[k].name, S.form['g:' + k], () => { S.form['g:' + k] = !S.form['g:' + k]; }, true)).join('')}${btn('Create', () => { const ks = ['jon', 'ana', 'raj', 'kate', 'grace'].filter((k) => S.form['g:' + k]); if (!ks.length) return toast('Pick at least one person.'); const g = { id: 'made' + Date.now(), title: S.form.gname || 'New group', made: ks, ann: false, msgs: [], kind: 'group', bump: Date.now() }; GRP.unshift(g); openT(g); })}`)) : ''}`);
}

SCR.thread2 = (c) => {
  const t = findT(c.id), g = t.kind === 'group' ? t : null, coachIn = g && iCoach();
  const readOnly = g && g.ann && !coachIn, q = t.kind === 'question';
  let b = '';
  for (const m of allMsgs(t)) {
    if (m[0] === 'sys') { b += sysLine(esc(t.kind === 'dm' ? m[1].replace(/ with (you|[A-Z][a-z]+)(?= ·)/, '') : m[1])); continue; }
    if (m[0] === 'card') continue;
    const who = g ? nameIn(g, m[0]) : (m[0] === 'me' ? null : m[0]);
    const me = who === null;
    const nk = g && !me && !iCoach() && m[0] !== 'coach' ? nicksFor(g)[m[0]] : null;
    const tmh = `<div style="font-size:11px;color:#9ca3af;align-self:${me ? 'flex-end' : 'flex-start'};margin:-8px 4px 0 ${nk ? '44px' : '4px'}">${esc(m[2] || '')}</div>`;
    b += (nk ? `<div style="display:flex;gap:8px;align-items:flex-end">${nickAv(nk)}<div class="bub"><small>${esc(who)}</small>${esc(m[1])}</div></div>` : `<div class="bub ${me ? 'me' : ''}">${!me && g ? `<small>${esc(who)}</small>` : ''}${esc(m[1])}</div>`) + tmh;
  }
  let footer;
  if (g && g.past) footer = `<div class="cmp"><div class="p">${esc(g.past)}</div></div>`;
  else if (readOnly) footer = `<div class="cmp" style="flex-direction:column"><div class="p">Only Alex posts here.</div>${btn('Reply', () => { const dm = (DM[S.pid] || []).find((x) => x.coach === 'alex'); if (dm) { S.drafts[dm.id] = `About ${g.title}: `; openT(dm); } }, 's')}</div>`;
  else if (q && !isDone('reply:' + t.id)) footer = `<div class="cmp">${btn('Reply', () => markDone('reply:' + t.id))}</div>`;
  else {
    const sent = allMsgs(t).filter((m) => m[0] === 'me').length, capLeft = t.kind === 'ask' ? 3 - sent : 99;
    footer = capLeft <= 0 ? `<div class="cmp"><div class="p">You’ve sent 3 messages. You can write again once ${esc(firstName(t.title))} replies.</div></div>`
      : `<div class="cmp" style="flex-wrap:wrap">${t.kind === 'ask' ? `<div class="p" style="width:100%">${capLeft} of 3 messages left</div>` : ''}<input id="cmpIn" placeholder="Message" value="${esc(S.drafts[t.id] || '')}" oninput="S.drafts['${t.id}']=this.value" onkeydown="if(event.key==='Enter')document.getElementById('sendBtn').click()" style="flex:1">${`<button class="mini" id="sendBtn" ${on(() => { const v = (S.drafts[t.id] || '').trim(); if (!v) return false; ((S.chats[S.pid] = S.chats[S.pid] || {})[t.id] = extraMsgs(t.id)).push([g && iCoach() ? 'coach' : 'me', v, 'now']); t.bump = Date.now(); S.drafts[t.id] = ''; setTimeout(() => { const sc = document.getElementById('scroller'); if (sc) sc.scrollTop = 1e6; }, 0); })}>Send</button>`}</div>`;
  }
  const right = [];
  if (iCoach() && t.kind === 'dm' && t.who && t.who[0] && STU[t.who[0]]) right.push(['Book', () => { const said = t.msgs.map((m) => m[1]).join(' '); push({ s: 'form', forName: STU[t.who[0]].parent ? STU[t.who[0]].name : STU[t.who[0]].name, fromThread: t.id, day: /thursday/i.test(said) ? '2026-12-03' : '', time: /7/.test(said) ? '19:00' : '' }); }]);
  if (q) right.push(['More', () => sheet(() => `<h3>${esc(t.title)}</h3>${btn('Block', () => dialog(() => `<h3>Block ${esc(t.title)}?</h3>${para('They can’t message you, book with you or join your groups.', true)}${btn('Block', () => { markDone('blocked:' + t.id); back(); toast(`${t.title} is blocked. Undo it in Me → Blocked.`); }, 'd')}${btn('Back', () => { S.ov = null; }, 's')}`), 'd')}${btn('Report', () => toast('Reported. We’ll take a look.'), 's')}`)]);
  const sub = g ? grpFact(g) + (g.ann ? ' · Announcements' : '') : t.kind === 'question' ? (P().plus ? 'Not booked yet' : '') : t.kind === 'ask' ? (t.coach ? 'You haven’t booked yet' : '') : t.sub || '';
  const openInfo = () => { if (g) return push({ s: 'members', id: g.id }); const ks = (t.who || []).filter((k) => STU[k]), pro = t.coach ? PROS.find((p) => p.key === t.coach) : PROS.find((p) => p.name === t.title); if (iCoach() && ks.length) return push({ s: 'person', id: t.id }); if (pro) return push({ s: 'pro', key: pro.key }); return push({ s: 'player', n: t.title }); };
  return { title: t.title + ' ›', titleTap: openInfo, avatar: g ? null : t.title, sub, body: b, footer, right, note: g ? (iCoach() ? 'You see everyone’s real names. Members see each other by a group nickname. Tap the name for members.' : 'Other members show by a nickname that’s only for this group, like “Sunny Otter”. Kids’ names never show to other families. Tap the name for members, mute, leave, or to show your name here.') : 'One chat per person or family, forever. A private lesson, paid hitting, an invite join, or a question that turns into a booking starts it with one grey line; a chat that exists because someone wrote (e.g. group families) starts at the first message. After that it’s just your messages. Invites, moves and reminders go to To do and notifications, not here.' };
};

SCR.members = (c) => {
  const g = findT(c.id), ros = grpRoster(g), kids = ros.some((r) => STU[r].parent);
  let b = para(grpFact(g), true);
  if (iCoach()) {
    b += sec(kids ? `Kids (${ros.length})` : `Members (${ros.length})`) + listOf(ros.map((r) => row(STU[r].name, STU[r].parent ? `Parent ${STU[r].parent}` : RATING[r], () => push({ s: 'student', k: r }), { avatar: STU[r].name })));
    b += sw('Announcements', g.ann, () => { g.ann = !g.ann; });
    b += btns(btn('Invite to', () => inviteToSheet(ros, g.title), g.past ? '' : 's'), btn(isMuted(g.id) ? 'Unmute' : 'Mute', () => swipeDo(g.id, isMuted(g.id) ? 'Unmute' : 'Mute'), 's'));
    if (g.made) b += btns(btn('Rename', () => toast('Type a new name.'), 's'), btn('Delete', () => dialog(() => `<h3>Delete ${esc(g.title)}?</h3>${para('The group goes away. The people stay in your chats.', true)}${btn('Delete group', () => { GRP.splice(GRP.indexOf(g), 1); S.stack = [rootOf('chat')]; toast('Group deleted.'); }, 'd')}${btn('Back', () => { S.ov = null; }, 's')}`), 'd'));
  } else {
    const mem = grpMembers(g), nk = nicksFor(g), shown = S.showIn[g.id];
    const rows = [`<div class="row">${av('Alex Rivera')}<div class="m"><b>Alex Rivera</b><small>Coach</small></div></div>`].concat(mem.map((n) => n === P().name ? `<div class="row">${shown ? av(P().name) : nickAv(nk[n])}<div class="m"><b>You</b><small>${shown ? `Others see ${esc(P().name)}` : esc(nk[n].name)}</small></div></div>` : `<div class="row">${nickAv(nk[n])}<div class="m"><b>${esc(nk[n].name)}</b></div></div>`));
    const kidsG = grpRoster(g).some((r) => STU[r].parent);
    b += sec(`Members (${mem.length + 1})`) + listOf(rows);
    b += sw('Show my name and photo', shown, () => { if (shown) { S.showIn[g.id] = false; return; } dialog(() => `<h3>Show your name and photo?</h3>${para(`Everyone in ${g.title} will see them.${kidsG ? ' Other parents may work out which kids are yours.' : ''}`, true)}${btn('Show', () => { S.showIn[g.id] = true; S.ov = null; })}${btn('Not now', () => { S.ov = null; }, 's')}`); });
    b += sw('Mute', isMuted(g.id), () => { S.muted[mkey(g.id)] = !isMuted(g.id); });
    const booked = g.series && ITEMS[S.pid].some((x) => x.s.key === g.series && !x.ended && !x.cancelled);
    const lastB = booked && ITEMS[S.pid].filter((x) => x.s.key === g.series && !x.ended && !x.cancelled).slice(-1)[0];
    b += booked ? btn('Leave', () => dialog(() => `<h3>You’re booked in this group</h3>${para(`You can leave after your last session, ${dShort(lastB.date)}. Until then you can mute it.`, true)}${btn('Mute', () => { S.muted[mkey(g.id)] = true; S.ov = null; toast('Muted.'); })}${btn('OK', () => { S.ov = null; }, 's')}`), 'd') : btn('Leave', () => { GRP.splice(GRP.indexOf(g), 1); S.stack = [rootOf('chat')]; toast('You left the group.'); }, 'd');
  }
  return { title: g.title, body: b, note: iCoach() ? 'Coach view of a group: real names; tap anyone for their page. Booking or registering puts people in; nobody joins without booking.' : 'Member view: the coach plus a nickname for each member, only for this group. No names, no kids. Your own switch to show your name here.' };
};

SCR.person = (c) => {
  const t = findT(c.id), ks = t.who.filter((k) => STU[k]);
  const parentName = ks.map((k) => STU[k].parent).find(Boolean);
  if (!parentName && ks.length === 1) { replace({ s: 'student', k: ks[0] }); return SCR.student({ k: ks[0] }); }
  let b = `<div style="display:flex;gap:14px;align-items:center">${av(t.title, true)}<div><b style="font-size:18px">${esc(t.title)}</b><div class="p">Parent</div></div></div>`;
  b += btns(btn('Message', () => back(), 's'), btn('Book', () => push({ s: 'form', forName: STU[ks.find((k) => STU[k].parent) || ks[0]].name }), 's'), btn('Invite to', () => inviteToSheet(ks), 's'));
  b += sec('Kids') + listOf(ks.filter((k) => STU[k].parent).map((k) => row(STU[k].name, `${AGE[k]} · ${RATING[k]}`, () => push({ s: 'student', k }), { avatar: STU[k].name })));
  return { title: '', body: b, note: 'A family’s page, opened from the chat header: the parent, their kids (tap one for coming up, history, paid or not, notes), Message, Book, Invite.' };
};
const _pro = SCR.pro;
SCR.pro = (c) => { const sp = _pro(c), prev = S.stack[S.stack.length - 2]; if (prev && prev.s === 'thread2') sp.body = sp.body.replace(/<button class="btn s" onclick="R\(\d+,event\)">Message [^<]*<\/button>(<div class="p ">[^<]*<\/div>)?/, ''); return sp; };
const _student = SCR.student;
SCR.student = (c) => { const sp = _student(c); sp.body = sp.body.replace(/(<div class="btns">(?:<button[^>]*>[^<]*<\/button>)+)<\/div>/, `$1${btn('Invite to', () => inviteToSheet([c.k]), 's')}</div>`); return sp; };

SCR.invite2 = () => {
  let b = `<div class="card"><b>vamoverse.app/p/alex-rivera</b>${btns(btn('Share', () => toast('Opens the share menu with your link.')), btn('Copy', () => toast('Link copied.'), 's'))}</div>`;
  b += `<div class="card" style="align-items:center"><div style="width:120px;height:120px;background:repeating-conic-gradient(#111 0 25%,#fff 0 50%) 0 0/20px 20px;border:6px solid #fff;outline:1px solid #e5e7eb"></div></div>`;
  S.invited = S.invited || [];
  b += `<div class="fld"><label>Invite by phone</label><input type="tel" inputmode="tel" placeholder="Phone number" value="${esc(S.form.invPhone || '')}" oninput="S.form.invPhone=this.value"></div>` + btn('Send', () => { const v = (S.form.invPhone || '').trim(); if (!v) return toast('Type a phone number.'); const dg = v.replace(/\D/g, '').slice(-10), nice = dg.length === 10 ? `(${dg.slice(0, 3)}) ${dg.slice(3, 6)}-${dg.slice(6)}` : v; S.invited.unshift([nice, 'Invited today']); S.form.invPhone = ''; toast('Invite sent by text.'); }, 's');
  b += sec('Not joined yet') + listOf(S.invited.concat([['Jess Wong', '(510) 555-0199 · invited Nov 27'], ['Tom Lee', '(415) 555-0142 · invited Nov 20']]).map(([n, p]) => `<div class="row"><div class="m"><b>${n}</b><small>${p}</small></div>${mini('Resend', () => toast(`Sent again to ${n}.`), 's')}</div>`));
  return { title: 'Invite', body: b, note: 'The coach’s invite page: link, QR, phone invites, and the “Not joined yet” list. When someone joins, their chat appears on its own (see Olivia Grant).' };
};

TOUR_STEPS = [
  ['Alex: Chat list (All · Groups · Questions, search, Past)', () => { setPerson('a'); goTab('chat'); }],
  ['Alex: Dave’s family chat with Alex', () => { setPerson('a'); goTab('chat'); openT(findT('dave')); }],
  ['Alex: Junior Development group → members → Noah', () => { setPerson('a'); goTab('chat'); openT(findT('jd')); }],
  ['Alex: Maya’s page (Progress: radar, Set levels, All lessons)', () => { setPerson('a'); goTab('chat'); push({ s: 'student', k: 'maya' }); }],
  ['Alex: Summer Camp 2026 (Past) → re-invite', () => { setPerson('a'); goTab('chat'); openT(findT('summer')); push({ s: 'members', id: 'summer' }); }],
  ['Alex: book Ken from his chat', () => { setPerson('a'); goTab('chat'); openT(findT('ken')); }],
  ['Alex: Invite page (link, QR, Not joined yet)', () => { setPerson('a'); goTab('chat'); push({ s: 'invite2' }); }],
  ['Alex: a request from someone new (Jordan) → Accept', () => { setPerson('a'); goTab('chat'); S.chatF = 'requests'; }],
  ['Dave: one family chat with Alex', () => { setPerson('d'); goTab('chat'); openT(findT('alex')); }],
  ['Dave: Junior Development announcements → Reply', () => { setPerson('d'); goTab('chat'); openT(findT('jd')); }],
  ['Maya: semi-private with another family has a group', () => { setPerson('m'); goTab('chat'); openT(findT('semi')); }],
  ['Dave: Noah and Leo’s semi-private has a group too, even with one family', () => { setPerson('d'); goTab('chat'); S.chatF = 'groups'; }],
  ['Maya: clinic group (nicknames, show my name)', () => { setPerson('m'); goTab('chat'); openT(findT('clinic')); }],
  ['Maya: Me → Progress (her radar)', () => { setPerson('m'); goTab('me'); }],
  ['Dave: Me → Family (each kid’s radar) → Noah', () => { setPerson('d'); goTab('me'); }],
  ['Maya: Chat → swipe a chat right (Read / Unread) or left (Delete, or Mute for a group)', () => { setPerson('m'); goTab('chat'); }],
  ['Maya: Me → tap your photo (take, choose, remove)', () => { setPerson('m'); goTab('me'); }],
  ['Dave: Me → Family → Noah → tap his photo (only his coaches see it)', () => { setPerson('d'); goTab('me'); push({ s: 'kid', k: 'noah' }); }],
  ['Maya: Find → Players → Add someone she doesn’t know', () => { setPerson('m'); goTab('find'); S.findSide = 'players'; }],
  ['Maya: a request from a player she doesn’t know (Requests)', () => { setPerson('m'); goTab('chat'); S.chatF = 'requests'; }],
  ['Alex: New lesson → For (your connections, Someone new, invite by phone)', () => { setPerson('a'); goTab('cal'); push({ s: 'form' }); }],
  ['Maya: Alex’s invite is in To do, not in chat', () => { setPerson('m'); goTab('cal'); }],
  ['Priya (new): Add Alex with a question before booking', () => { setPerson('np'); goTab('find'); push({ s: 'pro', key: 'alex' }); }],
  ['Priya (new): then book Alex’s Friday semi-private → its group, and booking connects her with Alex (one chat)', () => { setPerson('np'); goTab('find'); push({ s: 'pro', key: 'alex' }); }],
];
const START = () => { setPerson('a'); goTab('chat'); };
