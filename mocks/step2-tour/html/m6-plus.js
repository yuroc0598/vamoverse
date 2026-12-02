
SERKEY.camp.roster.splice(0, 99, 'noah', 'leo', 'ava', 'ryan', 'chloe', 'mia', 'ben', 'max');
SUMMER.splice(0, 99, 'noah', 'ethan', 'lily', 'zoe', 'mia');
const andJoin = (a) => a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1];
GROUPS.splice(GROUPS.length - 3, 0, ['drill', 'Saturday drill crew']);
const MADE = { drill: ['jon', 'ana', 'raj', 'kate'] };
const _inChip = inChip;
inChip = function (k, chip) { return MADE[chip] ? MADE[chip].includes(k) : _inChip(k, chip); };
const JUNIOR_CHIPS = ['jd', 'aces', 'camp', 'summer', 'juniors'];
const KIND_OF = (chip) => JUNIOR_CHIPS.includes(chip) ? 'announce' : 'group';

THREADS.a.splice(1, 0, { id: 'ken', title: 'Ken Ito', kind: 'direct', with: 'ken', unread: 1, msgs: [['Ken Ito', 'Could I get a private lesson Thursday evening, around 7?', '10:02 AM']] });
THREADS.a.find((t) => t.id === 'dave').with = 'noah';

S.sel = null;
const fam = (ks) => new Set(ks.map((k) => STU[k].parent || k)).size;

const _students = SCR.students;
SCR.students = (c) => {
  if (S.pid !== 'a') return _students(c);
  const spec = _students(c), chip = S.studentChip;
  if (S.sel) {
    const q = S.search.toLowerCase();
    const ks = ALEX_STU.filter((k) => inChip(k, chip) && (!q || STU[k].name.toLowerCase().includes(q)));
    let b = para('Tap people to pick them.');
    b += listOf(ks.map((k) => `<button class="row" ${on(() => { S.sel[k] = !S.sel[k]; })}><span class="opt ck ${S.sel[k] ? 'on' : ''}" style="border:0;padding:0;width:auto"><i></i></span>${av(STU[k].name)}<div class="m"><b>${esc(STU[k].name)}</b><small>${esc(STU[k].parent ? `${AGE[k]} · parent ${STU[k].parent}` : RATING[k])}</small></div></button>`));
    const picked = Object.keys(S.sel).filter((k) => S.sel[k]);
    const footer = `<div class="cmp" style="flex-direction:column;gap:6px"><div class="p">${picked.length} picked${picked.length ? ` · ${fam(picked)} ${fam(picked) === 1 ? 'family' : 'families'}` : ''}</div>${picked.length ? btns(btn('Message', () => composeSheet(picked, 'Picked people', picked.some((k) => STU[k].parent) ? 'announce' : 'group')), btn('Invite to', () => inviteToSheet(picked), 's'), btn('Add to group', () => addToGroupSheet(picked), 's')) : ''}</div>`;
    return { title: 'Select', body: b, footer, right: [['Done', () => { S.sel = null; }]], note: 'Select, like Photos: tick people, then Message, Invite to, or Add to group.' };
  }
  spec.right = [['Select', () => { S.sel = {}; }], ['Invite', () => inviteSheet()]];
  if (chip !== 'all') {
    const ks = ALEX_STU.filter((k) => inChip(k, chip)), g = GROUPS.find((x) => x[0] === chip)[1], kind = KIND_OF(chip);
    const bar = `<div class="card soft"><div class="p">${ks.length} in ${esc(g)} · ${fam(ks)} ${fam(ks) === 1 ? 'family' : 'families'}. ${kind === 'announce' ? 'Messages go to parents as an announcement.' : 'Messages start a group chat.'}</div>${btns(btn('Message group', () => composeSheet(ks, g, kind)), btn('Invite to', () => inviteToSheet(ks, g), 's'))}${MADE[chip] ? btns(btn('Rename', () => toast('Type a new name.'), 's'), btn('Delete', () => dialog(() => `<h3>Delete ${esc(g)}?</h3>${para('The group goes away. The people stay in your Students.', true)}${btn('Delete group', () => { S.studentChip = 'all'; toast('Group deleted.'); }, 'd')}${btn('Keep', () => { S.ov = null; }, 's')}`), 'd')) : ''}</div>`;
    spec.body = spec.body.replace(/<div class="card soft">[\s\S]*?<\/div><\/div>/, bar);
  }
  spec.note = 'Students: chips for lesson groups, camps (past ones too), groups you made, Juniors, Adults, Not back in 30+ days. A chip shows Message group and Invite to. Select picks any mix of people.';
  return spec;
};

function composeSheet(ks, label, kind) {
  S.form.cKind = S.form.cKind && S.form.cFor === label ? S.form.cKind : kind;
  S.form.cFor = label;
  const n = fam(ks), kids = ks.some((k) => STU[k].parent);
  sheet(() => `<h3>Message ${esc(label)}</h3>${segRow([['Announcement', () => { S.form.cKind = 'announce'; }, S.form.cKind === 'announce'], ['Group chat', () => { S.form.cKind = 'group'; }, S.form.cKind === 'group']])}${para(S.form.cKind === 'announce' ? `Only you post. ${kids ? 'Parents' : 'People'} reply to you privately. Goes to ${n} ${kids ? 'families, one message each' : 'people'}.` : `Everyone in it can post and see replies. ${n} ${kids ? 'families (parents join for their kids)' : 'people'}.`)}${kind === 'announce' ? para('Junior groups and camps start as announcements. You can switch anytime.') : para('Adult groups start as group chats. You can switch anytime.')}<div class="fld"><textarea rows="3" id="cmpText" placeholder="Message">Reminder: bring water and a snack this week.</textarea></div>${btn('Send', () => { const v = document.getElementById('cmpText').value || '…'; const id = 'g:' + label; let t = THREADS.a.find((x) => x.id === id); if (!t) { t = { id, title: label, kind: S.form.cKind === 'announce' ? 'announce' : 'group', owner: 'me', members: ks, msgs: [] }; THREADS.a.unshift(t); } t.kind = S.form.cKind === 'announce' ? 'announce' : 'group'; t.msgs.push(['me', v, 'now']); S.sel = null; openThread(t); toast(`Sent to ${n} ${kids ? 'families' : 'people'}.`); })}`);
}

const CAMPS = [['Winter Junior Camp', 'Dec 21–23 · 9 AM–3 PM · $85 a day', 'camp'], ['Little Aces', 'Sundays 9 AM · 1 spot left', 'aces'], ['Junior Development', 'Tue/Thu 4 PM · 2 spots left', 'jd'], ['Saturday Match Play', 'Saturdays 11 AM · full', 'match']];
inviteToSheet = function (ks, from) {
  sheet(() => `<h3>Invite to</h3>${para(`${ks.length} picked${from ? ' from ' + from : ''}. Pick what to invite them to.`)}${CAMPS.map(([n, s, key]) => row(n, s, () => invitePreview(ks, n, key))).join('')}`);
};
function invitePreview(ks, name, key) {
  const already = ks.filter((k) => SERKEY[key].roster.includes(k)), todo = ks.filter((k) => !already.includes(k));
  const n = fam(todo), kidsNames = todo.filter((k) => STU[k].parent).slice(0, 1).map((k) => firstName(STU[k].name))[0] || firstName(STU[todo[0] || ks[0]].name);
  dialog(() => `<h3>Invite to ${esc(name)}?</h3>${para(`${n === 1 && !todo.some((k) => STU[k].parent) ? `${esc(firstName(STU[todo[0]].name))} gets a text` : `${n} ${n === 1 ? 'family gets' : 'families get'} one text each`} with a sign-up button.${already.length ? ` ${andJoin(already.map((k) => firstName(STU[k].name)))} ${already.length === 1 ? 'is' : 'are'} already signed up, so ${already.length === 1 ? 'that family is' : 'they’re'} skipped.` : ''}`, true)}<div class="card soft"><small class="p">What they get</small><div class="p ink">Alex Rivera invited ${esc(kidsNames)} to ${esc(name)}. See it and sign up: vamoverse.app/c/${key}</div></div>${btn('Send', () => { S.sel = null; toast(n === 1 ? 'Invite sent by text.' : `Invites sent: ${n} texts.`); })}${btn('Back', () => { S.ov = null; }, 's')}`);
}
function addToGroupSheet(ks) {
  sheet(() => `<h3>Add to group</h3>${para('Groups you made. Lesson groups and camps fill up from bookings.')}${row('Saturday drill crew', `${MADE.drill.length} people`, () => { ks.forEach((k) => { if (!MADE.drill.includes(k)) MADE.drill.push(k); }); S.sel = null; toast(`Added to Saturday drill crew.`); })}${row('New group', null, () => { MADE.tour = ks.slice(); GROUPS.splice(GROUPS.length - 3, 0, ['tour', 'Tournament squad']); S.sel = null; S.studentChip = 'tour'; toast('New group: Tournament squad.'); })}`);
}

const _thread = SCR.thread;
SCR.thread = (c) => {
  const t = threadsOf().find((x) => x.id === c.id), spec = _thread(c);
  const right = (spec.right || []).filter(([l]) => l !== 'Book');
  if (P().plus && t.kind === 'direct' && STU[t.with]) right.push(['Book', () => { const said = t.msgs.map((m) => m[1]).join(' '); const thu = /thursday/i.test(said); push({ s: 'form', forName: STU[t.with].name, fromThread: t.id, day: thu ? '2026-12-03' : '', time: /7/.test(said) ? '19:00' : '' }); }]);
  right.push(['Info', () => infoSheet(t)]);
  spec.right = right;
  if (t.kind === 'ask') {
    const sent = t.msgs.concat(extraMsgs(t.id)).filter((m) => m[0] === 'me').length, left = Math.max(0, 3 - sent);
    if (!left) spec.footer = `<div class="cmp" style="flex-direction:column"><div class="p">You’ve sent 3 messages. You can write again once ${esc(firstName(t.title))} replies.</div></div>`;
    else spec.footer = spec.footer.replace('<div class="cmp">', `<div class="cmp" style="flex-wrap:wrap"><div class="p" style="width:100%">${left} of 3 messages left until ${esc(firstName(t.title))} replies. No photos or links yet.</div>`);
    spec.sub = 'You haven’t booked yet';
    spec.note = 'Asking before booking: anyone signed in with a verified phone can ask. Up to 3 messages until the coach replies, no photos or links. Once you book, it’s a normal chat.';
  }
  if (t.kind === 'question' && isDone('reply:' + t.id)) spec.body += para(`Once ${firstName(t.title)} books, this chat moves out of Questions into your normal list.`);
  return spec;
};

function infoSheet(t) {
  const members = t.series ? SERKEY[t.series].roster.map((r) => STU[r].parent ? `${STU[r].parent} (for ${firstName(STU[r].name)})` : STU[r].name) : t.members ? t.members.map((r) => STU[r].parent || STU[r].name) : [t.title.replace(/ · about.*/, '')];
  const bookedIn = t.series && S.pid !== 'a' && ITEMS[S.pid].some((x) => x.s.key === t.series && !x.ended);
  S.form.muted = S.form.muted || {};
  sheet(() => `<h3>${esc(t.title)}</h3>${para(t.kind === 'announce' ? 'Announcements: only the coach posts.' : t.kind === 'group' ? 'Group chat: everyone can post.' : 'One-on-one chat.')}${sec(`Members (${members.length + (t.kind === 'direct' || t.kind === 'ask' || t.kind === 'question' ? 1 : 1)})`)}${listOf([S.pid === 'a' ? 'Alex Rivera (you)' : `${P().name} (you)`].concat(t.series && S.pid !== 'a' ? ['Alex Rivera (coach)'] : []).concat(members.slice(0, 8)).map((m) => `<div class="row"><div class="m"><b>${esc(m)}</b></div></div>`))}${opt('Mute', S.form.muted[t.id], () => { S.form.muted[t.id] = !S.form.muted[t.id]; }, true)}${t.kind === 'group' || t.kind === 'announce' ? (bookedIn ? para('You can’t leave a lesson group while you’re booked in it.') : S.pid === 'a' ? (t.series ? para('This chat belongs to the lesson group. People join and leave by booking.') : btn('Delete chat', () => toast('Chat deleted.'), 'd')) : btn('Leave', () => toast('You left the chat.'), 'd')) : ''}`);
}

const _card = bookingCard;
bookingCard = function (kind) {
  if (kind.startsWith('new:')) { const [name, day, time] = kind.slice(4).split('|'); return `<div class="bk"><b>Private lesson · $90</b><div class="p">${esc(day)} · ${esc(time)} · Fremont Tennis Center</div><div class="btns"><div class="p" style="flex:1">Waiting for ${esc(firstName(name))}</div></div></div>`; }
  if (kind === 'inv' && S.pid === 'm' && !isDone('inv')) {
    const it = findItem('m', 'inv@2026-12-03');
    return `<div class="bk"><b>Private lesson · $90</b><div class="p">Thu, Dec 3 · 7–8 PM · Fremont Tennis Center</div>${btns(mini('Accept', () => payInviteSheet()), mini('Decline', () => toast('Alex is told you said no thanks.'), 's'), mini('View', () => push({ s: 'entry', id: it.id }), 's'))}</div>`;
  }
  if (kind === 'inv' && S.pid === 'm') return `<div class="bk"><b>Private lesson · $90</b><div class="p">Thu, Dec 3 · 7–8 PM · Fremont Tennis Center</div><div class="p ink">Booked · ${esc(S.form.invPay || 'Card')}</div></div>`;
  return _card(kind);
};
function payInviteSheet() {
  S.form.invPay = S.form.invPay || 'Card';
  sheet(() => `<h3>Accept and pay</h3>${para('Private lesson with Alex · Thu, Dec 3 · 7–8 PM · $90')}${sec('How to pay')}${['Card', 'Venmo', 'Zelle', 'Cash at court'].map((m) => opt(m, S.form.invPay === m, () => { S.form.invPay = m; })).join('')}${para('Free to cancel until Wed 7 PM.')}${btn(S.form.invPay === 'Card' ? 'Pay $90' : 'Accept', () => { markDone('inv'); S.invPaid = S.form.invPay === 'Card'; toast(S.form.invPay === 'Card' ? 'Paid. It’s on your calendar. Alex is told.' : `Accepted. Pay Alex by ${S.form.invPay.toLowerCase()}; it shows as paid once he confirms.`); })}`);
}

const _openChatWith = openChatWith;
openChatWith = function (key) {
  const known = (MY_COACHES[S.pid] || []).includes(key) || threadsOf().some((x) => x.with === key);
  if (PROS.find((p) => p.key === key) && !known) {
    const p = PROS.find((x) => x.key === key), nt = { id: 'ask:' + key, title: p.name, kind: 'ask', with: key, msgs: [] };
    if (!threadsOf().some((x) => x.id === nt.id)) THREADS[S.pid] = threadsOf().concat([nt]);
    return openThread(threadsOf().find((x) => x.id === nt.id));
  }
  return _openChatWith(key);
};

