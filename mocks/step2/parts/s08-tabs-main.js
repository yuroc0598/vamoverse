function tabRoot(pid, t, plat) {
  const P = PEOPLE[pid];
  if (t === 'cal') return plat === 'web' ? webCal(pid, P.webDef, defArg(P.webDef)) : cal(pid, P.def, defArg(P.def));
  return tabPage(pid, t, plat);
}

const LATER = {
  students: ['Students', 'Students gets its own mock in step 3: chips for groups, families shown together, invite a group to a lesson or camp, private notes.'],
  chat: ['Chat', 'Chat gets its own mock in step 4: questions from people who haven’t booked yet, group chats, announcements.'],
  find: ['Find', 'Find gets its own mock in step 6: your coaches, search and filters, coach pages, booking.'],
};

function tabPage(pid, t, plat) {
  const id = `${pid}:${plat}:tab:${t}`;
  return ref(id, () => {
    const P = PEOPLE[pid];
    if (t === 'me') return page(id, pid, plat, { name: 'Me', title: 'Me', big: true, active: 'me', note: 'Me, in the plan’s order: you, family, Money (one row), the coach rows, the switches, then settings. What I offer lives only here.' }, (b) => meBody(b, pid, plat));
    const [title, text] = LATER[t];
    page(id, pid, plat, { name: title, title, big: true, active: t, note: 'Placeholder. This step only decides that the tab is here and in this order.' }, (b) => {
      para(b, text, { color: C.ink, size: 15, lh: 22 });
      textBtn(b, 'Back to Calendar', tabRoot(pid, 'cal', plat));
    });
  });
}

function switchRow(p, label, sub, on, to) {
  const r = A(p, B('h', { gap: 12, pad: [12, 14], stroke: C.line, r: 12, name: 'Tap · ' + label }), { fill: true });
  const v = A(r, B('v', { gap: 2 }), { fill: true });
  A(v, T(label, { size: 15, w: 'm' }), { fill: true });
  if (sub) A(v, T(sub, { size: 13, color: C.sub, lh: 18 }), { fill: true });
  const sw = A(r, B('h', { pad: 3, r: 13, fill: on ? C.green : C.line, main: on ? 'MAX' : 'MIN' }));
  fix(sw, 46, 26);
  const k = A(sw, B('h', { r: 10, fill: C.white })); fix(k, 20, 20);
  L(r, to);
}

function meBody(b, pid, plat) {
  const P = PEOPLE[pid], pro = !!P.plus;
  const hd = A(b, B('h', { gap: 14, name: 'You' }), { fill: true });
  A(hd, avatar(P.name, 56));
  const v = A(hd, B('v', { gap: 2 }), { fill: true });
  A(v, T(P.name, { size: 18, w: 's' }), { fill: true });
  if (P.rating) textBtn(v, `${P.rating} · tap to update`, toast('Opens your rating. UTR, NTRP or WTN, or pick a level if you’re not rated.'), C.sub, { size: 13, pad: [0, 0] });
  if (pro) {
    const r = A(b, B('h', { gap: 8 }), { fill: true });
    btn(r, 'See my public page', toast('Opens your page as people see it from your link.'), 'secondary');
    btn(r, 'Share my link', toast(plat === 'web' ? 'Link copied. Paste it anywhere.' : 'Opens your phone’s share menu with your page link.'), 'secondary');
  }
  if (P.kids) {
    sec(b, 'My family');
    for (const [n, s] of P.kids) row(b, n, s, toast(`Opens ${firstName(n)}’s details: name, birth year, rating.`), { avatar: n });
    textBtn(b, '+ Add a child', toast('Opens Add a child: name, birth year, rating or level.'));
  }
  row(b, 'Money', pro ? 'You pay · You get paid' : 'You pay', toast('Money gets its own mock in step 8.'));
  if (pro) {
    sec(b, P.plus === 'hitter' ? 'Your hitting' : 'Your coaching');
    row(b, 'What I offer', pid === 'a' ? 'Private 60 min $90 · Junior Development · Winter Junior Camp · and more' : pid === 's' ? 'Hitting 90 min $60' : 'Nothing yet', toast('Opens What I offer: tap one to edit, pause or end it.'));
    row(b, 'Business', 'Prices, cancel rule, late-cancel and no-show fees, bio, where I teach, certifications', toast('Opens Business.'));
    row(b, 'Getting paid', 'Card, Venmo, Zelle, cash', toast('Opens Getting paid: card, Venmo name, Zelle email or phone, cash.'));
    row(b, 'Plan', null, toast('Opens your plan.'));
    if (P.plus === 'hitter') row(b, 'Students', 'People who booked you', toast('Opens the list of people who booked you.'));
  }
  sec(b, 'More');
  if (P.plus !== 'coach') switchRow(b, 'I also coach', 'Turning it on starts a short setup and adds the coach tabs.', false, toast('Starts a short coach setup, then adds Students to your tabs.'));
  if (P.plus !== 'hitter') switchRow(b, 'I also offer paid hitting', 'Turning it on starts a short setup.', false, toast('Starts a short hitting setup. What I offer shows up here in Me.'));
  for (const [t, s] of [['Notifications', 'Push and text, per type'], ['Calendar sync', 'Show your Vamoverse calendar in your phone’s calendar'], ['Account', 'Phone, password, email (optional)'], ['Help', null]]) row(b, t, s, toast(`Opens ${t}.`));
  row(b, 'Sign out', null, toast('Signs you out.'));
  row(b, 'Delete account', null, toast('Asks you to confirm before anything is deleted.'), { color: C.red });
}

function lessonForm(pid, plat, key) {
  const id = `${pid}:${plat}:form:${key || 'new'}`;
  return ref(id, () => {
    const P = PEOPLE[pid], s = key ? SERKEY[key] : null, hitter = P.plus === 'hitter';
    const title = key ? 'Edit this lesson time' : hitter ? 'New hitting time' : 'New lesson time';
    const kidsOnly = s ? !!STU[s.roster[0]].parent : false;
    page(id, pid, plat, { name: title + (s ? ' · ' + s.short : ''), title, back: true, active: 'cal', note: key ? 'Edit from the lesson itself. Saving tells everyone booked what changed.' : 'One short form for every kind of lesson time. Camps and tournaments have their own form (step 5).', footer: (ft) => btn(ft, 'Save', toast(key ? 'Saved. Everyone booked is told what changed.' : 'Saved. It’s on your calendar and your page.')) }, (b) => {
      sec(b, 'Kind');
      const kinds = hitter ? ['Hitting'] : ['Private', 'Semi-private', 'Group', 'Hitting'];
      const cur = s ? { private: 'Private', group: 'Group', hitting: 'Hitting' }[s.kind] : kinds[0];
      for (const k of kinds) opt(b, k, 'radio', k === cur);
      field(b, 'Name', s ? s.what : '', { placeholder: hitter ? 'Hitting' : 'For example, Tue/Thu Advanced Group' });
      field(b, 'Day', s ? (s.days ? s.days.map((d) => WDL[d]).join(' and ') : s.dates.map(dShort).join(', ')) : '', { placeholder: 'Pick a day' });
      field(b, 'Time', s ? tmr(s.start, s.end) : '', { placeholder: 'Pick a time' });
      opt(b, 'Repeat weekly', 'check', s ? !s.dates : true);
      field(b, 'Price', s ? money(s.price) : '', { placeholder: '$ per person' });
      field(b, 'Level', s ? (s.key === 'adv' ? 'UTR 6–8' : 'Any level') : '', { placeholder: 'Any level' });
      sec(b, 'Who it’s for');
      opt(b, 'Adults', 'radio', !kidsOnly);
      opt(b, 'Kids only', 'radio', kidsOnly);
      field(b, 'Spots', s ? String(s.cap) : '', { placeholder: 'How many people' });
      field(b, 'Where', s ? s.where : '', { placeholder: 'Pick a court' });
    });
  });
}

function plusSheet(pid, plat) {
  const P = PEOPLE[pid], hitter = P.plus === 'hitter';
  return sheet(`${pid}:${plat}:plus`, { web: plat === 'web', title: 'Add', group: popGrp(pid, plat), note: 'The + button: coaches and hitting partners only.' }, (sh) => {
    row(sh, hitter ? 'New hitting time' : 'New lesson time', hitter ? null : 'Private, semi-private, group or hitting', lessonForm(pid, plat));
    if (!hitter) row(sh, 'New camp or tournament', null, swapToast('The camp form gets its own mock in step 5.'));
    row(sh, hitter ? 'Book someone in' : 'Book a student in', 'Pick who, pick a time. They get an invite to accept and pay.', swap(bookIn(pid, plat)));
  });
}

function bookIn(pid, plat) {
  const names = pid === 'a' ? ['Maya Chen', 'Ken Ito', 'Sarah Patel'] : pid === 's' ? ['Ken Ito', 'Maya Chen'] : [];
  return sheet(`${pid}:${plat}:bookin`, { web: plat === 'web', title: 'Pick who', group: popGrp(pid, plat) }, (sh) => {
    if (!names.length) { para(sh, 'No students yet. Share your link to get your first booking.'); btn(sh, 'Share my link', swapToast(plat === 'web' ? 'Link copied. Paste it anywhere.' : 'Opens your phone’s share menu with your page link.')); return; }
    for (const n of names) row(sh, n, null, swap(sheet(`${pid}:${plat}:booktime:${n}`, { web: plat === 'web', title: `${firstName(n)}: pick a time`, group: popGrp(pid, plat) }, (s2) => {
      opt(s2, 'Tue, Dec 1 · 6–7 PM', 'radio', true);
      opt(s2, 'Thu, Dec 3 · 5–6 PM', 'radio', false);
      opt(s2, 'Sat, Dec 5 · 3–4 PM', 'radio', false);
      btn(s2, 'Send invite', swapToast(`Invite sent. ${firstName(n)} accepts and pays.`));
    })), { avatar: n });
  });
}

function startPage() {
  const id = 'start';
  return ref(id, () => {
    const f = B('v', { gap: 16, pad: [48, 64], fill: C.white, name: 'Start here · who sees which tabs' });
    fix(f, WW, WH);
    A(f, T('Step 2: tabs and calendar', { size: 32, w: 'b' }), { fill: true });
    A(f, T('Today in the mock is Monday, Nov 30, 2026, 4:25 PM. Each line says exactly which tabs that person sees. Tap iPhone or Website to open their calendar.', { size: 16, color: C.sub, lh: 24 }), { fill: true });
    for (const pid of PIDS) {
      const r = A(f, B('h', { gap: 12, pad: [12, 16], stroke: C.line, r: 12, name: 'Person ' + pid }), { fill: true });
      A(r, T(TAB_LINE[pid], { size: 16, w: 'm', lh: 22 }), { fill: true });
      mini(r, 'iPhone', tabRoot(pid, 'cal', 'phone'));
      mini(r, 'Website', tabRoot(pid, 'cal', 'web'), true);
    }
    A(f, T('Kids have no login. Everything about a kid goes to the parent’s account.', { size: 15, color: C.ink, lh: 22 }), { fill: true });
    A(f, T('Not in this step: Students (step 3), Chat (step 4), Find (step 6) and Money (step 8) are placeholders. Me is drawn in the plan’s order.', { size: 15, color: C.sub, lh: 22 }), { fill: true });
    place(id, f, 'Start here', null);
    return f;
  });
}

function reaction(to) {
  const nodeOf = (id) => { const r = REG.get(id); if (!r || !r.node) throw new Error('Link to missing screen ' + id); return r.node; };
  let action;
  if (to === 'BACK') action = { type: 'BACK' };
  else if (to === 'CLOSE') action = { type: 'CLOSE' };
  else if (typeof to === 'string') action = { type: 'NODE', destinationId: nodeOf(to).id, navigation: 'NAVIGATE', transition: null };
  else if (to.ov) action = { type: 'NODE', destinationId: nodeOf(to.ov).id, navigation: 'OVERLAY', transition: null };
  else if (to.swap) action = { type: 'NODE', destinationId: nodeOf(to.swap).id, navigation: 'SWAP', transition: null };
  else throw new Error('Bad link');
  return { trigger: { type: 'ON_CLICK' }, actions: [action] };
}

function groupOrder() {
  const o = ['Start here'];
  for (const pid of PIDS) for (const g of ['iPhone', 'iPhone · Pop-ups', 'Website', 'Website · Pop-ups']) o.push(`${PEOPLE[pid].who} · ${g}`);
  o.push('Pop-up messages');
  return o;
}

function layout() {
  const groups = new Map(), order = groupOrder();
  for (const p of PLACED) { if (!groups.has(p.group)) groups.set(p.group, []); groups.get(p.group).push(p); }
  const keys = [...groups.keys()].sort((a, b) => (order.indexOf(a) + 1 || 999) - (order.indexOf(b) + 1 || 999));
  let y = 400;
  for (const g of keys) {
    const head = T(g, { size: 48, w: 'b' }); head.x = 0; head.y = y; y += 110;
    let x = 0, rowH = 0;
    for (const it of groups.get(g)) {
      const fw = it.frame.width;
      if (x > 0 && x + fw > 9200) { x = 0; y += rowH + 160; rowH = 0; }
      it.frame.x = x; it.frame.y = y;
      let h = it.frame.height;
      if (it.note) { const n = T(it.note, { size: 18, color: C.sub, lh: 26 }); n.resize(Math.max(W, Math.min(fw, 900)), 20); n.textAutoResize = 'HEIGHT'; n.x = x; n.y = y + it.frame.height + 24; h += 24 + n.height; }
      rowH = Math.max(rowH, h);
      x += fw + 90;
    }
    y += rowH + 320;
  }
  const t = T('Vamoverse · step 2: tabs and calendar (iPhone and website)', { size: 72, w: 'b' }); t.x = 0; t.y = 0;
  const s = T('Press Present (top right) and pick a flow on the left. “Start here” lists every person with their exact tabs. Tick and radio choices toggle when tapped; text fields can’t be typed in a Figma prototype.', { size: 26, color: C.sub, lh: 38 });
  s.resize(2400, 40); s.textAutoResize = 'HEIGHT'; s.x = 0; s.y = 120;
}

async function main() {
  await Promise.all(Object.values(F).map((f) => figma.loadFontAsync(f)));
  PAGE = figma.createPage(); PAGE.name = 'Step 2 · tabs and calendar';
  PARTS = figma.createPage(); PARTS.name = 'Parts';
  await figma.setCurrentPageAsync(PAGE);
  for (const k of Object.keys(BTN_STYLE)) makeBtn(k);
  await makeOpt('radio'); await makeOpt('check');
  const starts = [['Start here', startPage()]];
  for (const pid of PIDS) { starts.push([`${PEOPLE[pid].who} · iPhone`, tabRoot(pid, 'cal', 'phone')]); starts.push([`${PEOPLE[pid].who} · Website`, tabRoot(pid, 'cal', 'web')]); }
  let n = 0;
  while (QUEUE.length) {
    const id = QUEUE.shift();
    REG.get(id).build(id);
    if (!REG.get(id).node) throw new Error('Screen did not build: ' + id);
    if (++n % 40 === 0) { figma.notify(`Building… ${n} screens`, { timeout: 1500 }); await new Promise((r) => setTimeout(r, 0)); }
  }
  let k = 0;
  for (const [node, to] of LINKS) { await node.setReactionsAsync([reaction(to)]); if (++k % 500 === 0) await new Promise((r) => setTimeout(r, 0)); }
  layout();
  PAGE.flowStartingPoints = starts.map(([name, id]) => ({ nodeId: REG.get(id).node.id, name }));
  figma.viewport.scrollAndZoomIntoView([REG.get('start').node]);
  figma.closePlugin(`Done: ${n} screens and pop-ups, ${LINKS.length} links. Press Present and pick a flow.`);
}

main().catch((e) => { console.error(e); figma.closePlugin('Something went wrong: ' + (e && e.message ? e.message : String(e))); });
