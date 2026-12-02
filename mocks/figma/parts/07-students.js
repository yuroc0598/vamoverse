function bell(pid) {
  const id = `${pid}:bell`;
  return ref(id, () => {
    const { body } = screen(id, { name: `${WHO[pid]} · Notifications`, title: 'Notifications', back: true, tabs: pid, active: 'cal', group: grp(pid, 'Calendar'), note: 'The bell. Each notification takes you to the right place: a session, a chat, or a question.' });
    for (const [text, when, to] of bellOf(pid)) row(body, text, when, to, { weight: 'r' });
  });
}

const OFFERS = {
  a: [
    { id: 'o_mon', title: 'Monday adult group', sub: 'Mondays 6–7:30 PM · $40 · 6 of 8 · Adults', chat: 't_mon', kind: 'lesson' },
    { id: 'o_tue', title: 'Tuesday adult group', sub: 'Tuesdays 6–7:30 PM · $40 · full (8 of 8) · Adults', chat: 't_tue', kind: 'lesson' },
    { id: 'o_wed', title: 'Junior Development (10–14)', sub: 'Wednesdays 4:30–6 PM · $35 · 5 of 6 · Kids only', chat: 't_wed', kind: 'lesson' },
    { id: 'o_sat', title: 'Saturday orange ball', sub: 'Saturdays 9–10:30 AM · $30 · 4 of 6 · Kids only', chat: 't_sat', kind: 'lesson' },
    { id: 'o_match', title: 'Saturday Match Play', sub: 'Saturdays 11 AM–12:30 PM · $30 · full · Adults', kind: 'lesson' },
    { id: 'o_priv', title: 'Private lesson', sub: '$90 an hour · open times Monday to Saturday', kind: 'lesson' },
    { id: 'o_camp', title: 'Winter Junior Camp', sub: 'Dec 21–23 · 9 AM–12 PM · $85 a day or $225 for all 3 days · 6 of 12', chat: 't_winter', kind: 'camp' },
  ],
  s: [
    { id: 'o_hit', title: 'Hitting session', sub: '$60 an hour · weekday evenings and Saturday mornings', kind: 'hitting' },
  ],
};

function offers(pid) {
  const id = `${pid}:offers`;
  return ref(id, () => {
    const { body } = screen(id, { name: `${WHO[pid]} · What I offer`, title: 'What I offer', back: true, tabs: pid, active: PEOPLE[pid].tabs.includes('students') ? 'cal' : 'cal', group: grp(pid, 'Me'), note: 'Everything people can book from you, in one list. Reached from the Calendar header and from Me.' });
    for (const o of OFFERS[pid]) row(body, o.title, o.sub, offer(pid, o.id));
    btn(body, pid === 's' ? 'Add hitting times' : 'Add something new', addSheet(pid), 'secondary');
  });
}

function offer(pid, oid) {
  const id = `${pid}:offer:${oid}`;
  return ref(id, () => {
    const o = OFFERS[pid].find((x) => x.id === oid);
    const p = PROV[PEOPLE[pid].prov];
    const { body } = screen(id, { name: `${WHO[pid]} · ${o.title}`, title: o.title, back: true, tabs: pid, active: 'cal', group: grp(pid, 'Me'), note: 'One thing you offer. Edit uses the same simple form as adding.' });
    const c = card(body, { fill: C.soft, stroke: false });
    A(c, T(o.sub, { size: 14, lh: 20 }), { fill: true });
    A(c, T(`Free cancellation up to ${p.cancel} hours before.`, { size: 13, color: C.sub }), { fill: true });
    btn(body, 'See it on the calendar', calWeek(pid, 0, 'all'), 'secondary');
    if (o.chat) btn(body, 'Message this group', thread(pid, o.chat), 'secondary');
    if (pid === 'a') btn(body, 'Invite students', students(pid, 'all'), 'secondary');
    else btn(body, 'Share my page', toast('Link copied: vamoverse.app/p/sam-ortiz'), 'secondary');
    btn(body, 'Edit', form(pid, o.kind, oid));
  });
}

const ADD_LABELS = { lesson: 'Add a lesson', hitting: 'Add hitting times', camp: 'New camp', tournament: 'New tournament' };
function addSheet(pid) {
  const kinds = pid === 's' ? ['hitting'] : ['lesson', 'camp', 'tournament'];
  return sheet(`${pid}:add`, { title: 'Add to your calendar', group: grp(pid, 'Pop-ups'), note: 'The + button. Coaches get lessons, camps and tournaments. Hitting partners get hitting times.' }, (sh) => {
    for (const k of kinds) row(sh, ADD_LABELS[k], null, form(pid, k));
  });
}

const FORM_ADDED = {
  lesson: { title: 'Private lesson', short: 'New lesson', date: '2026-12-03', start: 600, dur: 60, view: ['week', 0] },
  hitting: { title: 'Paid hit (open)', short: 'Open hit', date: '2026-12-03', start: 600, dur: 60, view: ['week', 0] },
  camp: { title: 'Presidents’ Day Camp', short: 'Camp', date: '2027-02-15', start: 540, dur: 180, view: ['month', '2027-02'], more: ['2027-02-16', '2027-02-17'] },
  tournament: { title: 'Fremont Junior Open', short: 'Tournament', date: '2027-01-16', start: 480, dur: 480, view: ['month', '2027-01'] },
};

function form(pid, kind, editId) {
  const id = `${pid}:form:${kind}${editId ? ':' + editId : ''}`;
  return ref(id, () => {
    const edit = editId && OFFERS[pid].find((x) => x.id === editId);
    const { body } = screen(id, { name: `${WHO[pid]} · ${edit ? 'Edit ' + edit.title : ADD_LABELS[kind]}`, title: edit ? 'Edit' : ADD_LABELS[kind], back: true, group: grp(pid, 'Me'), note: 'One short form. Price is required. Fields can’t be typed in a Figma prototype; values show what a coach would enter. Tap the ticks to switch them on and off.' });
    if (kind === 'lesson') {
      field(body, 'Name', edit ? edit.title : 'Private lesson');
      sec(body, 'Kind'); opt(body, 'Private (1 person)', 'radio', !edit || edit.id === 'o_priv'); opt(body, 'Group', 'radio', !!edit && edit.id !== 'o_priv');
      sec(body, 'Who can book'); opt(body, 'Adults', 'radio', true); opt(body, 'Kids only', 'radio', false);
      field(body, 'Day', 'Thu, Dec 3'); field(body, 'Starts', '10 AM'); field(body, 'Length', '1 hour');
      opt(body, 'Repeat every week', 'check', false);
      field(body, 'Spots', '1'); field(body, 'Price (required)', '$90');
    } else if (kind === 'hitting') {
      field(body, 'Name', 'Hitting session'); field(body, 'Day', 'Thu, Dec 3'); field(body, 'Starts', '10 AM'); field(body, 'Length', '1 hour');
      opt(body, 'Repeat every week', 'check', false); field(body, 'Price (required)', '$60');
    } else if (kind === 'camp') {
      field(body, 'Name', edit ? edit.title : 'Presidents’ Day Camp'); field(body, 'First day', edit ? 'Mon, Dec 21' : 'Mon, Feb 15'); field(body, 'Last day', edit ? 'Wed, Dec 23' : 'Wed, Feb 17');
      field(body, 'Each day', '9 AM–12 PM'); field(body, 'Ages', '8–14'); field(body, 'Spots', '12');
      field(body, 'Price per day (required)', '$85'); field(body, 'Price for all days', '$225');
    } else {
      field(body, 'Name', 'Fremont Junior Open'); field(body, 'Day', 'Sat, Jan 16'); field(body, 'Starts', '8 AM'); field(body, 'Ages', '10–14'); field(body, 'Spots', '32'); field(body, 'Entry fee (required)', '$40');
    }
    sec(body, 'How people can pay');
    opt(body, 'Card (players pay the card fee)', 'check', true); opt(body, 'Venmo', 'check', true); opt(body, 'Zelle', 'check', true); opt(body, 'Cash', 'check', false);
    if (edit) { btn(body, 'Save', toast('Saved. Everyone booked is told.')); return; }
    const a = FORM_ADDED[kind];
    const key = `${pid}-added-${kind}`;
    const base = { kind: kind === 'hitting' ? 'hit' : 'teach', f: kind === 'hitting' ? 'hit' : 'teach', title: a.title, short: a.short, start: a.start, dur: a.dur, end: a.start + a.dur, place: PROV[PEOPLE[pid].prov].place, cap: kind === 'lesson' || kind === 'hitting' ? 1 : 12, roster: [], priv: kind === 'lesson' || kind === 'hitting', isNew: true };
    EXTRA_SETS[key] = [a.date].concat(a.more || []).map((d) => Object.assign({}, base, { id: `new-${kind}@${d}`, date: d }));
    for (const x of EXTRA_SETS[key]) EXTRA[`${pid}|${x.id}`] = x;
    btn(body, 'Save', a.view[0] === 'week' ? calWeek(pid, 0, 'all', key) : calMonth(pid, a.view[1], key));
  });
}

function chipMembers(pid, chip) {
  const all = STUDENTS[pid];
  if (chip === 'all') return all;
  if (chip === 'juniors') return all.filter((s) => s.junior);
  if (chip === 'adults') return all.filter((s) => !s.junior);
  if (chip === 'away') return all.filter((s) => s.last < '2026-10-30');
  if (chip === 'new') return all.filter((s) => NEW_GROUP.members.includes(s.id));
  return all.filter((s) => s.groups.includes(chip));
}
function chipLabel(chip) { const g = BUILTIN.concat(GROUPS, [NEW_GROUP]).find((x) => x.id === chip); return g.label; }
function nextFor(pid, sid) {
  const it = ITEMS[pid].find((x) => x.date >= TODAY && !x.cancelled && x.roster && x.roster.includes(sid));
  return it ? `Next: ${dShort(it.date)}, ${tm(it.start)}` : 'Nothing booked';
}
function inText(s) {
  const labels = s.groups.map((g) => GROUPS.find((x) => x.id === g).label);
  if (s.id === 'leo') labels.unshift('Private lessons');
  return labels.length ? labels.slice(0, 2).join(' · ') + (labels.length > 2 ? ` +${labels.length - 2}` : '') : 'Not in a group';
}
function units(list) {
  const out = [], seen = {};
  for (const s of list) {
    const k = s.fam || s.id;
    if (!seen[k]) { seen[k] = []; out.push(seen[k]); }
    seen[k].push(s);
  }
  return out;
}
function unitTitle(u) {
  const last = u[0].name.split(' ').slice(1).join(' ');
  const firsts = u.map((s) => firstOf(s.name)).join(' & ');
  const kids = u.filter((s) => s.junior);
  if (kids.length === u.length) return `${u.length > 1 ? firsts + ' ' + last : u[0].name} · parent ${firstOf(u[0].parent)}`;
  return `${firsts} ${last}`;
}

function memberRow(p, pid, s) {
  const r = A(p, B('h', { gap: 10, pad: [8, 0], name: 'Tap · ' + s.name }), { fill: true });
  const v = A(r, B('v', { gap: 2 }), { fill: true });
  A(v, T(s.name, { size: 15, w: 'm' }), { fill: true });
  A(v, T(`${s.junior ? s.age + ' · ' : ''}${s.level} · ${inText(s)}`, { size: 13, color: C.sub, lh: 18 }), { fill: true });
  A(v, T(nextFor(pid, s.id), { size: 13, color: C.sub }), { fill: true });
  A(r, T('›', { size: 20, color: C.faint }));
  L(r, student(pid, s.id));
}

function studentList(body, pid, list) {
  for (const u of units(list)) {
    if (u.length === 1 && !u[0].junior) { const s = u[0]; row(body, s.name, [`${s.level} · ${inText(s)}`, nextFor(pid, s.id)], student(pid, s.id)); continue; }
    const c = card(body, { gap: 0, pad: [10, 14] });
    A(c, T(unitTitle(u), { size: 13, w: 's', color: C.sub }), { fill: true });
    for (const s of u) memberRow(c, pid, s);
  }
}

function students(pid, chip, search) {
  const id = `${pid}:students:${chip}${search ? ':q' : ''}`;
  return ref(id, () => {
    const isA = pid === 'a';
    const right = isA ? [{ text: 'Invite', to: invite(pid, false) }] : [];
    const { body } = screen(id, { name: `${WHO[pid]} · Students${chip !== 'all' ? ' · ' + chipLabel(chip) : ''}${search ? ' · search' : ''}`, title: 'Students', big: isA, back: !isA, right, tabs: pid, active: isA ? 'students' : 'me', group: grp(pid, 'Students'), note: isA ? 'Students moved from the menu into its own tab. Families show together. Chips filter by group, including past camps, so you can invite last summer’s camp kids to Winter camp in one go.' : 'For a hitting partner, the people they hit with stay a “Students” row in Me, as today.' });
    field(body, null, search ? 'pa' : '', { placeholder: 'Search by name', iconName: 'search', to: search ? students(pid, chip) : students(pid, chip, true) });
    let list = chipMembers(pid, chip);
    if (search) list = list.filter((s) => (s.name + ' ' + (s.parent || '')).toLowerCase().includes('pa'));
    if (isA && !search) {
      const extra = chip === 'new' ? [NEW_GROUP] : [];
      chips(body, BUILTIN.concat(GROUPS, extra).map((g) => [g.label, students(pid, g.id), g.id === chip]).concat([['+ New group', newGroupSheet(pid), false]]));
      if (chip !== 'all') {
        const r = A(body, B('h', { gap: 8 }), { fill: true });
        const g = GROUPS.concat([NEW_GROUP]).find((x) => x.id === chip);
        btn(r, 'Message this group', g && g.chat ? thread(pid, g.chat) : msgGroupSheet(pid, chip), 'primary');
        btn(r, 'Invite to…', inviteToSheet(pid, chip), 'secondary');
      }
    }
    para(body, `${list.length} ${list.length === 1 ? 'person' : 'people'}`);
    studentList(body, pid, list);
  });
}

const KID_TARGETS = ['winter', 'wed', 'sat'], ADULT_TARGETS = ['mon', 'tue', 'match'];
function inviteToSheet(pid, chip) {
  const members = chipMembers(pid, chip);
  const kids = members.every((s) => s.junior), adults = members.every((s) => !s.junior);
  const targets = kids ? KID_TARGETS : adults ? ADULT_TARGETS : KID_TARGETS.concat(ADULT_TARGETS);
  return sheet(`${pid}:inviteTo:${chip}`, { title: `Invite ${chipLabel(chip)} to…`, text: 'Pick a lesson or camp. You confirm before anything is sent.', group: grp(pid, 'Pop-ups') }, (sh) => {
    for (const t of targets.filter((t) => t !== chip)) row(sh, GROUPS.find((g) => g.id === t).label, null, swap(inviteDlg(pid, chip, t)));
  });
}
function inviteDlg(pid, chip, target) {
  const members = chipMembers(pid, chip), already = members.filter((s) => s.groups.includes(target)), todo = members.length - already.length;
  const kids = members.every((s) => s.junior), tl = GROUPS.find((g) => g.id === target).label;
  const text = todo === 0 ? `Everyone in ${chipLabel(chip)} is already in ${tl}.` : `${already.length ? `${already.length} already ${already.length === 1 ? 'is' : 'are'} in it. ` : ''}${kids ? 'Their parents get' : 'They get'} a text with the link.`;
  return dialog(`${pid}:invite:${chip}:${target}`, { title: todo ? `Invite ${todo} ${kids ? (todo === 1 ? 'kid' : 'kids') : (todo === 1 ? 'person' : 'people')} to ${tl}?` : 'Nothing to send', text, group: grp(pid, 'Pop-ups'), buttons: todo ? [[`Invite ${todo}`, swapToast(`Invited ${todo}. They show on ${tl} once they sign up.`)], ['Not now', 'CLOSE', 'secondary']] : [['OK', 'CLOSE']] });
}
function msgGroupSheet(pid, chip) {
  const n = units(chipMembers(pid, chip)).length;
  return sheet(`${pid}:msg:${chip}`, { title: `Message ${chipLabel(chip)}`, text: 'Each family gets it as a private message. Replies come to you.', group: grp(pid, 'Pop-ups') }, (sh) => {
    field(sh, null, 'Hi! Winter Junior Camp is open, Dec 21–23. Want a spot?');
    btn(sh, `Send to ${n} ${n === 1 ? 'family' : 'families'}`, swapToast(`Sent to ${n} ${n === 1 ? 'family' : 'families'}.`));
  });
}
function newGroupSheet(pid) {
  return sheet(`${pid}:newgroup`, { title: 'New group', text: 'Your own group, like a doubles team or a tournament squad. Only you see it.', group: grp(pid, 'Pop-ups') }, (sh) => {
    field(sh, 'Name', NEW_GROUP.label);
    for (const sid of ['emma', 'sarah', 'grace', 'hana', 'raj']) opt(sh, studentOf(pid, sid).name, 'check', NEW_GROUP.members.includes(sid));
    btn(sh, 'Create group', students(pid, 'new'));
  });
}
