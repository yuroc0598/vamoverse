
Object.assign(STU, { olivia: { name: 'Olivia Grant', pay: 'card' }, marcus: { name: 'Marcus Lee', pay: 'card' } });
const AGE = { noah: 13, leo: 9, ava: 11, ethan: 12, lily: 13, ryan: 12, zoe: 11, mia: 8, ben: 7, chloe: 8, max: 6 };
const RATING = { maya: 'NTRP 3.5', sarah: 'NTRP 3.5', ken: 'UTR 5.2', tina: 'NTRP 3.5', omar: 'NTRP 3.0', grace: 'NTRP 3.5', jon: 'UTR 6.8', ana: 'UTR 7.1', raj: 'UTR 6.2', li: 'UTR 6.5', eve: 'UTR 7.4', tim: 'UTR 6.0', sue: 'UTR 6.3', kate: 'UTR 6.1', sam: 'UTR 10.5', olivia: 'NTRP 4.0', marcus: 'UTR 5.5', noah: 'UTR 4.5', leo: 'Beginner', ava: 'UTR 3.8', ethan: 'UTR 4.2', lily: 'UTR 4.9', ryan: 'UTR 3.5', zoe: 'UTR 4.0', mia: 'Beginner', ben: 'Beginner', chloe: 'Beginner', max: 'Beginner' };
const SUMMER = ['noah', 'ethan', 'lily', 'zoe', 'mia', 'ben', 'olivia'];
const NOT_BACK = { olivia: 'Oct 14', marcus: 'Oct 22' };
const ALEX_STU = Object.keys(STU).filter((k) => !['alexp', 'kenh', 'mayah'].includes(k));
const GROUPS = [['all', 'All'], ['unpaid', 'Not paid'], ['jd', 'Junior Dev'], ['clinic', 'Doubles Clinic'], ['adv', 'Advanced Group'], ['aces', 'Little Aces'], ['match', 'Match Play'], ['summer', 'Summer Camp 2026'], ['camp', 'Winter Junior Camp'], ['juniors', 'Juniors'], ['adults', 'Adults'], ['notback', 'Not back in 30+ days']];

function inChip(k, chip) {
  if (chip === 'all') return true;
  if (chip === 'unpaid') return unpaidR(k);
  if (chip === 'summer') return SUMMER.includes(k);
  if (chip === 'juniors') return !!STU[k].parent;
  if (chip === 'adults') return !STU[k].parent;
  if (chip === 'notback') return !!NOT_BACK[k];
  return SERKEY[chip].roster.includes(k);
}
function nextOf(k) { const it = ITEMS.a.find((x) => x.side === 'teach' && !x.ended && x.state !== 'invite' && x.s.roster.includes(k)); return it ? `Next: ${WD[dow(it.date)]} ${MO[mon(it.date)]} ${dd(it.date)}, ${tm(it.start)}` : 'Nothing booked'; }
function lastOf(k) { if (NOT_BACK[k]) return `Last: ${NOT_BACK[k]}`; const its = ITEMS.a.filter((x) => x.side === 'teach' && x.ended && x.s.roster.includes(k)); const it = its[its.length - 1]; return it ? `Last: ${MO[mon(it.date)]} ${dd(it.date)}` : 'Last: none yet'; }
const owedOf = (k) => { if (!STU[k].unpaid || isDone('paid:' + k)) return null; const s = SER.find((x) => x.roster.includes(k) && x.coach === 'alex'); return `Not paid ${money(s ? s.price : 0)}`; };
const subOf = (k) => [STU[k].parent ? `${AGE[k]} · ${RATING[k]}` : RATING[k], `${nextOf(k)} · ${lastOf(k)}`].concat(owedOf(k) ? [owedOf(k)] : []);

SCR.students = () => {
  if (S.pid !== 'a') return { title: 'Students', big: true, body: para('No students yet. Share your link or invite people, and they show up here once they book.', true) + btn('Invite', () => inviteSheet()), right: [['Invite', () => inviteSheet()]], note: 'A new coach’s Students tab: empty until someone books or joins.' };
  const chip = S.studentChip, q = S.search.toLowerCase();
  const ks = ALEX_STU.filter((k) => inChip(k, chip) && (!q || STU[k].name.toLowerCase().includes(q) || (STU[k].parent || '').toLowerCase().includes(q)));
  let b = `<div class="fld"><input placeholder="Search students or parents" value="${esc(S.search)}" oninput="S.search=this.value;rerenderSoon()"></div>`;
  b += chipRow(GROUPS.map(([k, l]) => [l, () => { S.studentChip = k; }, k === chip]));
  if (chip !== 'all') {
    const g = GROUPS.find((x) => x[0] === chip)[1], junior = ['jd', 'aces', 'camp', 'summer', 'juniors'].includes(chip);
    b += `<div class="card soft"><div class="p">${ks.length} ${ks.length === 1 ? 'student' : 'students'} in ${esc(g)}. ${junior ? 'Messages go to parents, one per family, as an announcement.' : 'Messages start a group chat.'}</div>${btns(btn('Message group', () => toast(junior ? `Announcement to ${new Set(ks.map((k) => STU[k].parent || k)).size} families. Parents reply to you privately.` : `Group chat with ${ks.length} students opened.`)), btn('Invite to', () => inviteToSheet(ks), 's'))}</div>`;
  }
  const fams = {}, singles = [];
  for (const k of ks) { const par = STU[k].parent; if (par && ks.filter((x) => STU[x].parent === par).length > 1) (fams[par] = fams[par] || []).push(k); else singles.push(k); }
  const rows = [];
  for (const [par, kids] of Object.entries(fams)) rows.push(`<div class="card" style="gap:4px;padding:10px"><div style="font-size:13px;font-weight:600;color:#6b7280">${esc(par.split(' ')[1])} family · ${kids.map((k) => `${firstName(STU[k].name)} ${AGE[k]}`).join(', ')} · parent ${esc(firstName(par))}</div>${kids.map((k) => row(STU[k].name, subOf(k), () => push({ s: 'student', k }), { avatar: STU[k].name })).join('')}</div>`);
  for (const k of singles) rows.push(row(STU[k].name, subOf(k).concat(STU[k].parent ? [`Parent ${STU[k].parent}`] : []), () => push({ s: 'student', k }), { avatar: STU[k].name }));
  b += rows.join('') || para('No one matches.');
  return { title: 'Students', big: true, body: b, right: [['Invite', () => inviteSheet()]], note: 'Students: search, group chips (lesson groups, camps past and present, Juniors, Adults, Not back in 30+ days). Families sit together. Picking a chip shows Message group and Invite to.' };
};
let rerenderTimer = null;
function rerenderSoon() { clearTimeout(rerenderTimer); rerenderTimer = setTimeout(() => { const el = document.activeElement, pos = el && el.selectionStart; render(); const inp = document.querySelector('.body input'); if (inp) { inp.focus(); try { inp.setSelectionRange(pos, pos); } catch (e) {} } }, 250); }

function inviteToSheet(ks) {
  const fam = new Set(ks.map((k) => STU[k].parent || k)).size;
  sheet(() => `<h3>Invite to</h3>${para(`${fam} ${fam === 1 ? 'family gets' : 'families get'} one text each with a sign-up button.`)}${['Winter Junior Camp · Dec 21–23', 'Little Aces · Sundays 9 AM', 'Junior Development · Tue/Thu 4 PM', 'Saturday Match Play · Sat 11 AM'].map((g) => row(g, null, () => toast(`Invites sent: ${fam} texts.`))).join('')}`);
}
function inviteSheet() {
  sheet(() => `<h3>Invite</h3>${para('Paste phone numbers, one per line, or share your link.')}<div class="fld"><textarea rows="3" placeholder="(510) 555-0175&#10;(415) 555-0142"></textarea></div>${btns(btn('Send', () => toast('Invites sent by text.')), btn('Share link', () => toast('Opens the share menu with your link.'), 's'))}${sec('Not joined yet')}${[['Tom Lee', '(415) 555-0142'], ['Jess Wong', '(510) 555-0199']].map(([n, p]) => `<div class="row"><div class="m"><b>${n}</b><small>${p}</small></div>${mini('Resend', () => toast(`Sent again to ${n}.`), 's')}</div>`).join('')}`);
}

SCR.student = (c) => {
  const k = c.k, st = STU[k], first = firstName(st.name);
  const up = ITEMS.a.filter((x) => x.side === 'teach' && !x.ended && x.s.roster.includes(k)).slice(0, 3);
  const past = ITEMS.a.filter((x) => x.side === 'teach' && x.ended && x.s.roster.includes(k));
  const groups = SER.filter((s) => s.coach === 'alex' && s.roster.includes(k) && s.kind !== 'private');
  let b = `<div style="display:flex;gap:14px;align-items:center">${av(st.name, true)}<div><b style="font-size:18px">${esc(st.name)}</b><div class="p">${st.parent ? `${AGE[k]} · ${RATING[k]} · parent ${esc(st.parent)}` : esc(RATING[k] || '')}</div></div></div>`;
  const phoneOnly = /^\(/.test(st.name);
  b += btns(phoneOnly ? '' : btn('Message', () => openChatWith(k), 's'), btn('Book', () => push({ s: 'form', forName: st.name }), 's'));
  b += sec('Coming up') + (up.length ? listOf(up.map((it) => row(it.s.what, `${it.state === 'invite' ? 'Invited · ' : ''}${dShort(it.date)} · ${tmr(it.start, it.end)}`, () => push({ s: 'entry', id: it.id })))) : para('Nothing booked.'));
  b += sec('History') + para(past.length ? `Came to ${Math.max(0, past.length - 1)} of the last ${past.length}. Missed ${dShort(past[0].date)}.` : NOT_BACK[k] ? `Last came ${NOT_BACK[k]}.` : 'No lessons yet.', true);
  if (!phoneOnly) b += sec('Payments') + (owedOf(k) ? `<div class="row"><div class="m"><b style="color:#b91c1c">${esc(owedOf(k))}</b><small>${esc(groups[0] ? groups[0].what : 'Lesson')}</small></div>${mini('Mark paid', () => { markDone('paid:' + k); toast('Marked paid.'); }, 's')}</div>` : para('All paid.', true));
  const camps = [SUMMER.includes(k) ? 'Summer Camp 2026 · came every day' : null, SERKEY.camp.roster.includes(k) ? 'Winter Junior Camp · signed up' : null].filter(Boolean);
  if (camps.length) b += sec('Camps') + listOf(camps.map((x) => `<div class="row"><div class="m"><b>${esc(x.split(' · ')[0])}</b><small>${esc(x.split(' · ')[1] || '')}</small></div></div>`));
  b += sec('Groups') + `<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">${groups.map((g) => (typeof GRP !== 'undefined' && (GRP.find((x) => x.series === g.key) || {}).title) || g.what).concat(typeof GRP !== 'undefined' ? GRP.filter((x) => x.made && !x.past && x.made.includes(k)).map((x) => x.title) : []).map((t) => `<span class="chip">${esc(t)}</span>`).join('')}${mini('Add', () => sheet(() => `<h3>Add ${esc(first)} to a group</h3>${['Saturday drill crew', 'Tournament squad'].map((g) => row(g, null, () => toast(`${first} added to ${g}.`))).join('')}${row('New group', null, () => toast('Name the group, then pick people.'))}`), 's')}</div>`;
  b += sec('Private notes') + `<div class="fld"><textarea rows="3" placeholder="Only you see these">${k === 'noah' ? 'Working on second serve. Wants to try the spring tournament.' : ''}</textarea></div>`;
  return { title: '', body: b, note: 'Student page: coming up, history, payments, camps, groups, private notes. Book opens the same lesson form with this student in “For”.' };
};

const THREADS = {
  a: [
    { id: 'maya', title: 'Maya Chen', kind: 'direct', with: 'maya', unread: 1, msgs: [['Maya Chen', 'Hi Alex! Could we add a lesson this week?', 'Sun'], ['me', 'Sure, Thursday 7 PM works. Sending it now.', 'Sun'], ['Maya Chen', 'Thanks! Will check tonight.', '9:02 AM']] },
    { id: 'clinic', title: '3.5 Doubles Clinic', kind: 'group', series: 'clinic', unread: 2, msgs: [['Tina Ruiz', 'Anyone need a ride Wednesday?', '11:40 AM'], ['Omar Haddad', 'Me please!', '11:52 AM']] },
    { id: 'dave', title: 'Dave Kim', kind: 'direct', with: 'noah', msgs: [['Dave Kim', 'Does 4:30 on Tuesday work for the whole group?', 'Sat'], ['me', 'Yes, this week only. Everyone got the change.', 'Sat']] },
    { id: 'jd', title: 'Junior Development (10–14)', kind: 'announce', series: 'jd', owner: 'me', msgs: [['me', 'Tuesday moves to 4:30 this week only.', 'Sat']] },
    { id: 'camp', title: 'Winter Junior Camp', kind: 'announce', series: 'camp', owner: 'me', msgs: [['me', 'Camp is Dec 21–23, 9 to 3. Bring water and a snack.', 'Nov 20']] },
    { id: 'jordan', title: 'Jordan Park', kind: 'question', unread: 2, msgs: [['Jordan Park', 'Hi, do you have adult groups on Saturdays?', '10:15 AM'], ['Jordan Park', 'I’m about 3.5.', '10:16 AM']] },
  ],
  d: [
    { id: 'alex', title: 'Alex Rivera', kind: 'direct', with: 'alex', unread: 1, msgs: [['Alex Rivera', 'Court is booked at 4, so this Tuesday starts at 4:30.', '9:10 AM']] },
    { id: 'jd', title: 'Junior Development (10–14)', kind: 'announce', series: 'jd', owner: 'Alex', msgs: [['Alex Rivera', 'Tuesday moves to 4:30 this week only.', 'Sat']] },
    { id: 'camp', title: 'Winter Junior Camp', kind: 'announce', series: 'camp', owner: 'Alex', msgs: [['Alex Rivera', 'Camp is Dec 21–23, 9 to 3. Bring water and a snack.', 'Nov 20']] },
    { id: 'maria', title: 'Maria Lopez', kind: 'direct', with: 'maria', msgs: [['Maria Lopez', 'See Leo Thursday at 4:30!', 'Fri']] },
  ],
  m: [
    { id: 'alex', title: 'Alex Rivera', kind: 'direct', with: 'alex', unread: 1, msgs: [['me', 'Hi Alex! Could we add a lesson this week?', 'Sun'], ['Alex Rivera', 'Sure, Thursday 7 PM works. Sending it now.', 'Sun']] },
    { id: 'sam', title: 'Sam Okafor', kind: 'direct', with: 'sam', msgs: [['Sam Okafor', 'Same time Saturday?', 'Fri'], ['me', 'Yes, see you at 9!', 'Fri']] },
    { id: 'clinic', title: '3.5 Doubles Clinic', kind: 'group', series: 'clinic', unread: 2, msgs: [['Tina Ruiz', 'Anyone need a ride Wednesday?', '11:40 AM'], ['Omar Haddad', 'Me please!', '11:52 AM']] },
  ],
  s: [
    { id: 'ken', title: 'Ken Ito', kind: 'direct', with: 'kenh', unread: 1, msgs: [['Ken Ito', 'Sent $60 on Venmo for Tuesday.', '8:30 AM']] },
    { id: 'maya', title: 'Maya Chen', kind: 'direct', with: 'mayah', msgs: [['me', 'Same time Saturday?', 'Fri'], ['Maya Chen', 'Yes, see you at 9!', 'Fri']] },
    { id: 'alex', title: 'Alex Rivera', kind: 'direct', with: 'alex', msgs: [['Alex Rivera', 'Friday 7 AM as usual?', 'Thu']] },
    { id: 'lee', title: 'Lee Park', kind: 'question', unread: 1, msgs: [['Lee Park', 'Are you free to hit Sunday morning?', '7:55 AM']] },
  ],
};
const threadsOf = () => THREADS[S.pid] || [];
const unreadOf = (t) => isDone('read:' + t.id) ? 0 : (t.unread || 0);
function chatUnread() { return threadsOf().reduce((n, t) => n + unreadOf(t), 0); }
const extraMsgs = (tid) => ((S.chats[S.pid] || {})[tid] || []);
function openThread(t) { markDone('read:' + t.id); S.ov = null; S.toast = null; if (curScr().tab === 'chat') S.stack = [rootOf('chat'), { s: 'thread', id: t.id, tab: 'chat' }]; else push({ s: 'thread', id: t.id }); }
function openChatWith(key) {
  const fam = STU[key] && STU[key].parent ? Object.keys(STU).filter((k) => STU[k].parent === STU[key].parent) : [key];
  const t = threadsOf().find((x) => fam.includes(x.with) || (key === 'maya' && x.with === 'mayah'));
  if (t) return openThread(t);
  const pro = typeof PROS !== 'undefined' && PROS.find((p) => p.key === key);
  const name = pro ? pro.name : COACHES[key] ? COACHES[key].full.replace(/^Coach /, '').replace(/ \(.*/, '') : STU[key] ? (STU[key].parent || STU[key].name) : key;
  const nt = { id: 'new:' + key, title: name, kind: 'direct', with: key, msgs: [] };
  THREADS[S.pid] = threadsOf().concat([nt]);
  openThread(nt);
}
function openGroupChat(series) { const t = threadsOf().find((x) => x.series === series); if (t) openThread(t); else toast('Opens the group chat.'); }

SCR.chat = () => {
  const pro = !!P().plus, f = S.chatF;
  const filters = [['all', 'All'], ['unread', 'Unread'], ['groups', 'Groups']].concat(pro ? [['questions', 'Questions']] : []);
  let ts = threadsOf().slice().sort((x, y) => (y.bump || 0) - (x.bump || 0)).filter((t) => f === 'questions' ? t.kind === 'question' : f === 'all' || t.kind !== 'question');
  if (f === 'unread') ts = ts.filter((t) => unreadOf(t));
  if (f === 'groups') ts = ts.filter((t) => t.kind === 'group' || t.kind === 'announce');
  const qn = threadsOf().filter((t) => t.kind === 'question' && unreadOf(t)).length;
  let b = chipRow(filters.map(([k, l]) => [k === 'questions' && qn ? `${l} (${qn})` : l, () => { S.chatF = k; }, k === f]));
  b += ts.length ? listOf(ts.map((t) => { const all = t.msgs.concat(extraMsgs(t.id)).filter((m) => m[0] !== 'card'), last = all[all.length - 1] || ['', 'No messages yet', '']; const kind = t.kind === 'announce' ? 'Announcements · ' : t.kind === 'question' ? 'Question · ' : ''; return row(t.title, `${kind}${last[0] === 'me' ? 'You: ' : t.kind === 'direct' || !last[0] ? '' : firstName(last[0]) + ': '}${last[1]}`, () => openThread(t), { avatar: t.title, right: last[2], badge: unreadOf(t), bold: !!unreadOf(t) }); })) : para(P().empty ? 'No chats yet. Chats start when you book or message a coach.' : 'Nothing here.');
  return { title: 'Chat', big: true, body: b, right: [['New', () => newChatSheet()]], note: 'Chat looks like Messages: newest on top, unread in bold. Filters: All, Unread, Groups, and Questions for coaches and hitting partners. Lesson groups and camps show here too.' };
};
function newChatSheet() {
  const ppl = threadsOf().filter((t) => t.kind === 'direct');
  sheet(() => `<h3>New message</h3>${ppl.length ? ppl.map((t) => row(t.title, null, () => openThread(t), { avatar: t.title })).join('') : para('No one yet.')}${P().plus === 'coach' ? row('New group', null, () => toast('Pick people, then name the group.')) : ''}`);
}

function bookingCard(kind) {
  if (kind === 'inv') {
    const done = isDone('inv'), it = findItem(S.pid, 'inv@2026-12-03');
    const act = S.pid === 'm' ? (done ? `<div class="p ink">Accepted</div>` : btns(mini('Accept', () => { markDone('inv'); toast('Accepted. Alex is told.'); }), mini('Decline', () => toast('Alex is told you said no thanks.'), 's'), mini('View', () => push({ s: 'entry', id: it.id }), 's'))) : `<div class="btns"><div class="p" style="flex:1">Waiting for Maya</div>${mini('View', () => push({ s: 'entry', id: it.id }), 's')}</div>`;
    return `<div class="bk"><b>Private lesson · ${money(90)}</b><div class="p">Thu, Dec 3 · 7–8 PM · Fremont Tennis Center</div>${act}</div>`;
  }
  const done = isDone('move');
  return `<div class="bk"><b>Alex moved Noah’s Tuesday group</b><div class="p">Tue, Dec 1 · 4:30–6 PM (was 4 PM) · Fremont Tennis Center</div>${done ? '<div class="p ink">You said OK</div>' : btns(mini('OK', () => { markDone('move'); toast('Thanks. Alex is told 4:30 works for Noah.'); }), mini('Can’t go', () => cancelDlg(findItem('d', 'jd@2026-12-01')), 's'), mini('View', () => push({ s: 'entry', id: 'jd@2026-12-01' }), 's'))}</div>`;
}

SCR.thread = (c) => {
  const t = threadsOf().find((x) => x.id === c.id), msgs = t.msgs.concat(extraMsgs(t.id));
  const readOnly = t.kind === 'announce' && t.owner !== 'me', q = t.kind === 'question' && !isDone('reply:' + t.id);
  let b = msgs.length ? '' : '';
  for (const m of msgs) {
    if (m[0] === 'card') { b += bookingCard(m[1]); continue; }
    const me = m[0] === 'me';
    b += `<div class="bub ${me ? 'me' : ''}">${!me && t.kind !== 'direct' && t.kind !== 'question' ? `<small>${esc(m[0])}</small>` : ''}${esc(m[1])}</div>`;
  }
  let footer;
  if (readOnly) footer = `<div class="cmp" style="flex-direction:column"><div class="p">Only ${esc(t.owner)} posts here. Replies go to ${esc(t.owner)} privately.</div>${btn('Reply', () => openChatWith('alex'), 's')}</div>`;
  else if (q) footer = `<div class="cmp">${btn('Reply', () => markDone('reply:' + t.id))}${btn('Block', () => dialog(() => `<h3>Block ${esc(t.title)}?</h3>${para('They can’t message you, join your students or book with you.', true)}${btn('Block', () => { back(); toast(`${t.title} is blocked.`); }, 'd')}${btn('Keep', () => { S.ov = null; }, 's')}`), 'd')}${btn('Report', () => toast('Reported. We’ll take a look.'), 's')}</div>`;
  else footer = `<div class="cmp"><input id="cmpIn" placeholder="Message" value="${esc(S.drafts[t.id] || '')}" oninput="S.drafts['${t.id}']=this.value" onkeydown="if(event.key==='Enter')document.getElementById('sendBtn').click()">${`<button class="mini" id="sendBtn" ${on(() => { const v = (S.drafts[t.id] || '').trim(); if (!v) return false; ((S.chats[S.pid] = S.chats[S.pid] || {})[t.id] = extraMsgs(t.id)).push(['me', v, 'now']); t.bump = Date.now(); S.drafts[t.id] = ''; setTimeout(() => { const sc = document.getElementById('scroller'); if (sc) sc.scrollTop = 1e6; }, 0); })}>Send</button>`}</div>`;
  const coach1on1 = !!P().plus && t.kind === 'direct' && STU[t.with];
  const sub = t.kind === 'announce' ? 'Announcements' : t.kind === 'group' ? `${SERKEY[t.series].roster.length + 1} people` : t.kind === 'question' ? 'Hasn’t booked with you yet' : '';
  return { title: t.title, sub, body: b, footer, right: coach1on1 ? [['Book', () => push({ s: 'form', forName: STU[t.with].name })]] : [], note: t.kind === 'announce' ? 'Announcements: only the coach posts; a reply goes to the coach privately. Junior groups and camps start this way; the coach can switch it.' : t.kind === 'question' ? 'Question from someone who isn’t a student yet: Reply, Block or Report.' : 'A normal chat. Booking cards show up right where you talked about the lesson. A coach can tap Book in a 1:1 chat to send a lesson invite.' };
};
