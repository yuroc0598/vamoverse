function student(pid, sid) {
  const id = `${pid}:student:${sid}`;
  return ref(id, () => {
    const s = studentOf(pid, sid), isA = pid === 'a';
    const contact = s.junior ? s.parent : s.name;
    const { body } = screen(id, { name: `${WHO[pid]} · Student · ${s.name}`, title: s.name, sub: s.junior ? `${s.age} · ${s.level} · parent ${s.parent}` : s.level, back: true, tabs: pid, active: isA ? 'students' : 'me', group: grp(pid, 'Students'), note: 'One student. Message goes to the parent for juniors. Notes are private. Money is one quiet line, and only when something isn’t paid.' });
    btn(body, `Message ${firstOf(contact)}`, dm(pid, contact));
    if (s.unpaid) { const r = A(body, B('h', { gap: 8 }), { fill: true }); A(r, T(s.unpaid, { size: 13, color: C.sub }), { fill: true }); mini(r, 'Mark paid', toast('Marked paid.'), true); }
    sec(body, 'Private notes');
    const n = card(body, { gap: 8 });
    A(n, T(s.notes || 'Add a note…', { size: 15, color: s.notes ? C.ink : C.faint, lh: 21 }), { fill: true });
    const nr = A(n, B('h', { gap: 8 }), { fill: true });
    A(nr, T('Only you see these.', { size: 12, color: C.sub }), { fill: true });
    mini(nr, 'Save notes', toast('Saved. Only you see these.'), true);
    sec(body, 'Coming up');
    const up = ITEMS[pid].filter((x) => x.date >= TODAY && !x.cancelled && x.roster && x.roster.includes(sid)).slice(0, 3);
    if (!up.length) para(body, 'Nothing booked.');
    for (const it of up) row(body, it.title, `${dShort(it.date)} · ${tmr(it.start, it.end)}`, item(pid, it.id));
    sec(body, 'Attendance');
    para(body, `Came to ${s.came[0]} of ${s.came[1]} since September.`, { color: C.ink });
    const camps = s.groups.map((g) => GROUPS.find((x) => x.id === g)).filter((g) => g.camp);
    if (camps.length) {
      sec(body, 'Camps');
      for (const g of camps) row(body, g.label.replace(' (ended)', ''), g.ended ? `${g.camp} · came every day` : `${g.camp} · signed up`, g.ended ? students(pid, g.id) : item(pid, 'a_camp@2026-12-21'));
    }
    if (isA) btn(body, 'Add to group', addToGroupSheet(pid, sid), 'secondary');
    btn(body, 'Remove from my students', dialog(`${pid}:remove`, { title: 'Remove from your students?', text: 'They leave your Students list. Bookings already made stay.', group: grp(pid, 'Pop-ups'), buttons: [['Remove', swapToast('Removed. Their bookings stay.'), 'danger'], ['Keep', 'CLOSE', 'secondary']] }), 'danger');
  });
}

function addToGroupSheet(pid, sid) {
  return sheet(`${pid}:addgroup`, { title: 'Add to a group', text: 'Your own groups. Lesson and camp groups fill up from bookings.', group: grp(pid, 'Pop-ups') }, (sh) => {
    opt(sh, 'Tournament squad', 'check', false);
    opt(sh, NEW_GROUP.label, 'check', false);
    btn(sh, 'Save', swapToast('Saved.'));
    textBtn(sh, '+ New group', swap(newGroupSheet(pid)), C.acc, { center: true, fill: true });
  });
}

function invite(pid, added) {
  const id = `${pid}:invite${added ? ':added' : ''}`;
  return ref(id, () => {
    const { body } = screen(id, { name: `${WHO[pid]} · Invite students${added ? ' · added' : ''}`, title: 'Invite students', back: true, tabs: pid, active: 'students', group: grp(pid, 'Students'), note: 'Paste box first, then your share link, then “Invited, not joined yet” below the box.' });
    if (added) banner(body, 'Added 2. Tap Text or Email to send each invite from your phone.');
    para(body, 'Paste from a spreadsheet or your contacts: one person per line, with a name and an email or mobile number.');
    field(body, null, 'Grace Ho, grace.ho@example.com\nOwen Diaz, (510) 555-0175');
    btn(body, 'Add them', invite(pid, true));
    sec(body, 'Or share your link');
    field(body, null, 'vamoverse.app/p/alex-rivera', { action: ['Copy', toast('Link copied.')] });
    btn(body, 'Share', toast('Opens your phone’s share menu.'), 'secondary');
    const list = [['Tom Lee', '(415) 555-0142', 'Text'], ['Jess Wong', 'jess.wong@example.com', 'Email']].concat(added ? [['Grace Ho', 'grace.ho@example.com', 'Email'], ['Owen Diaz', '(510) 555-0175', 'Text']] : []);
    sec(body, `Invited, not joined yet (${list.length})`);
    para(body, 'They show up in Students once they join or book.');
    for (const [name, contact, how] of list) {
      const r = A(body, B('h', { gap: 10, pad: [10, 14], stroke: C.line, r: 12, name: 'Invite · ' + name }), { fill: true });
      const v = A(r, B('v', { gap: 2 }), { fill: true });
      A(v, T(name, { size: 15, w: 'm' }), { fill: true });
      A(v, T(contact, { size: 13, color: C.sub }), { fill: true });
      mini(r, how, toast(how === 'Text' ? 'Opens Messages with the invite ready to send.' : 'Opens Mail with the invite ready to send.'), true);
    }
  });
}

function chat(pid) {
  const id = `${pid}:chat`;
  return ref(id, () => {
    const { body } = screen(id, { name: `${WHO[pid]} · Chat`, title: 'Chat', big: true, tabs: pid, active: 'chat', group: grp(pid, 'Chat'), note: 'A normal chat app. Questions from people who haven’t booked yet sit on top. Group chats: everyone posts. Announcements (a whole camp): only the coach posts, and replies go to the coach privately. For juniors, messages go to the parent, one chat per family.' });
    const qs = QUESTIONS[pid] || [];
    if (qs.length) {
      sec(body, 'Questions · from people who haven’t booked yet');
      for (const q of qs) row(body, q.name, q.text, question(pid, q.id), { avatar: q.name, right: q.at, fill: C.accSoft });
    }
    sec(body, 'Chats');
    for (const t of THREADS[pid]) {
      const last = t.msgs[t.msgs.length - 1];
      const kindLabel = t.kind === 'group' ? 'Group chat' : t.kind === 'announce' ? 'Announcements' : t.sub;
      row(body, t.title, `${kindLabel} · ${last[0] === 'me' ? 'You: ' : ''}${last[1]}`, thread(pid, t.id), { avatar: t.title, right: last[2], badge: t.unread });
    }
  });
}

function threadScreen(id, pid, t, o = {}) {
  const msgs = t.msgs.concat(o.extra || []);
  const owner = t.kind === 'announce' && t.owner !== 'me' ? t.owner : null;
  const draft = t.kind === 'announce' ? 'Reminder: camp starts at 9 AM sharp.' : t.kind === 'group' ? 'See everyone there!' : 'Sounds good, see you then!';
  const { body } = screen(id, {
    name: `${WHO[pid]} · Chat · ${t.title}${o.sent ? ' · sent' : ''}`, title: t.title, sub: t.sub, back: true, tabs: pid, active: 'chat', group: grp(pid, 'Chat'),
    note: owner ? 'Announcements: only the coach posts. Replies go to the coach privately, so a 9-family camp chat doesn’t fill up.' : t.kind === 'group' ? 'Group chat for a lesson series or a small coach-made group: everyone can post.' : 'One-on-one chat.',
    footer: (ft) => {
      if (owner) { para(ft, `Only ${owner} posts here. Replies go to ${owner} privately.`); btn(ft, `Reply to ${owner}`, dm(pid, t.prov)); }
      else if (o.sent) composer(ft, '', toast('Type a message first.'));
      else composer(ft, draft, o.sentTo || threadSent(pid, t, id, draft));
    },
  });
  if (!msgs.length) para(body, o.empty || 'No messages yet.', { color: C.sub });
  for (const [from, text] of msgs) bubble(body, from, text, from === 'me', t.kind !== 'direct');
}

function threadSent(pid, t, baseId, draft) {
  const id = baseId + ':sent';
  return ref(id, () => { threadScreen(id, pid, t, { extra: [['me', draft, 'now']], sent: true }); return REG.get(id).node || PLACED[PLACED.length - 1].frame; });
}

function thread(pid, tid) {
  const id = `${pid}:thread:${tid}`;
  return ref(id, () => { const t = THREADS[pid].find((x) => x.id === tid); threadScreen(id, pid, t); return PLACED[PLACED.length - 1].frame; });
}

function question(pid, qid) {
  const id = `${pid}:question:${qid}`;
  return ref(id, () => {
    const q = QUESTIONS[pid].find((x) => x.id === qid);
    const { body } = screen(id, {
      name: `${WHO[pid]} · Question · ${q.name}`, title: q.name, sub: 'Hasn’t booked with you yet', back: true, tabs: pid, active: 'chat', group: grp(pid, 'Chat'),
      note: 'Anyone can message a coach or hitting partner before booking. Reply turns it into a normal chat. Block stops them.',
      footer: (ft) => {
        const r = A(ft, B('h', { gap: 8 }), { fill: true });
        btn(r, 'Block', dialog(`${pid}:block:${qid}`, { title: `Block ${q.name}?`, text: `${firstOf(q.name)} won’t be able to message you again.`, group: grp(pid, 'Pop-ups'), buttons: [['Block', swapToast(`Blocked. ${firstOf(q.name)} can’t message you.`), 'danger'], ['Not now', 'CLOSE', 'secondary']] }), 'danger');
        btn(r, 'Reply', replied(pid, q));
      },
    });
    bubble(body, q.name, q.text, false, false);
  });
}

function replied(pid, q) {
  const id = `${pid}:replied:${q.id}`;
  return ref(id, () => { threadScreen(id, pid, { id: q.id, kind: 'direct', title: q.name, sub: 'Now a normal chat', msgs: [[q.name, q.text, q.at]] }); return PLACED[PLACED.length - 1].frame; });
}

function dm(pid, key) {
  const p = PROV[key];
  const name = p ? pname(p) : key;
  const found = THREADS[pid].find((t) => (p && t.prov === key) || t.title === name);
  if (found) return thread(pid, found.id);
  const id = `${pid}:dm:${key}`;
  return ref(id, () => {
    threadScreen(id, pid, { id: 'dm-' + key, kind: 'direct', title: name, sub: p ? 'You haven’t booked yet. Ask anything.' : 'New chat', msgs: [] }, { empty: p ? 'Ask a question. You don’t need to book first.' : 'Say hello.' });
    return PLACED[PLACED.length - 1].frame;
  });
}
