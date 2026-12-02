const PAYS = {
  a: { pay: [['Coach Lee · your lesson Thu, Dec 3', '$90 · pay by Wed, Dec 2, 7 PM', 'a_lee@2026-12-03'], ['Coach Lee · Sofia’s lesson Mon, Nov 30', '$90 + card fee · charged Sun, Nov 29, 4 PM', 'a_sofia@2026-11-30']], paid: 'Paid in November: $720', get: 'November so far: $3,240 from 61 sessions', getRows: [['Dave says he sent $35 by Venmo', 'For Mia, Wed, Nov 25 · did it arrive?', ['item', 'a_wed@2026-11-25']], ['Omar Haddad · $40 not paid yet', 'Tuesday adult group, Nov 24', ['student', 'omar']]] },
  e: { pay: [['Coach Alex · Tuesday adult group, Dec 1', '$40 · pay by Mon, Nov 30, 6 PM', 'e_tue@2026-12-01'], ['Sam Ortiz · paid hit, Wed, Dec 2', '$60 + card fee · charged Wed, Dec 2, 6 AM', 'e_hit@2026-12-02']], paid: 'Paid in November: $340' },
  d: { pay: [['Coach Alex · Mia’s group, Wed, Dec 2', '$35 · pay by Tue, Dec 1, 4:30 PM', 'd_mia@2026-12-02'], ['Coach Alex · Leo’s lesson, Fri, Dec 4', '$90 + card fee · charged Thu, Dec 3, 5 PM', 'd_leo@2026-12-04'], ['Winter Junior Camp · Leo', '$225 · paid by card on Nov 12', 'd_camp@2026-12-21']], paid: 'Paid in November: $610' },
  s: { pay: [['Coach Lee · your lesson Fri, Dec 4', '$90 · pay by Thu, Dec 3, 6 PM', 's_lee@2026-12-04']], paid: 'Paid in November: $360', get: 'November so far: $1,080 from 18 hits', getRows: [['Emma says she sent $60 by Venmo', 'Wed, Nov 25 · did it arrive?', ['item', 's_emma@2026-11-25']]] },
  n: { pay: [['Coach Alex · Winter Junior Camp, Nora', '$225 · pay by Mon, Dec 14', 'n_camp@2026-12-21']], paid: null },
};

function meRows(body, pid) {
  const P = PEOPLE[pid];
  row(body, 'Kids', P.kids.length ? P.kids.map((k) => `${k.first} · ${k.level}`).join('  ·  ') : 'Add a child', kids(pid));
  row(body, 'Payments', P.prov ? 'You pay · You get paid' : 'You pay', payments(pid));
  if (P.prov) {
    row(body, 'What I offer', null, offers(pid));
    row(body, 'Getting paid', 'Venmo, Zelle, cards', gettingPaid(pid));
    row(body, 'Cancellation rule', `Free cancellation up to ${PROV[P.prov].cancel} hours before`, cancelRule(pid));
  }
  if (pid === 's') row(body, 'Students', 'People you hit with', students('s', 'all'));
  if (!P.prov) row(body, 'Start coaching or offer paid hitting', 'Turn it on any time', startProv(pid));
  row(body, 'Notifications & texts', null, texts(pid));
  row(body, 'Calendar sync', 'Apple, Google or Outlook', calSync(pid));
  textBtn(body, 'Sign out', dialog(`${pid}:signout`, { title: 'Sign out?', text: 'Sign back in with your phone number and password.', group: grp(pid, 'Pop-ups'), buttons: [['Sign out', siMain(), 'danger'], ['Stay signed in', 'CLOSE', 'secondary']] }), C.red, { pad: [12, 4] });
}

function me(pid) {
  const id = `${pid}:me`;
  return ref(id, () => {
    const P = PEOPLE[pid];
    const { body } = screen(id, { name: `${WHO[pid]} · Me`, title: 'Me', big: true, tabs: pid, active: 'me', group: grp(pid, 'Me'), note: P.prov === 'alex' ? 'Payments is one row, not a tab. Coaches set Getting paid and their Cancellation rule here. Students is a tab for coaches, so it isn’t repeated here.' : P.prov ? 'Hitting partner: Students stays a row here, as today.' : 'Players and parents: Kids, Payments, and a way to start coaching or offer paid hitting later.' });
    row(body, P.name, [P.rating || 'Doesn’t play', P.phone], profile(pid), { avatar: P.name });
    meRows(body, pid);
  });
}

function simple(pid, key, title, note, build, back = true) {
  const id = `${pid}:${key}`;
  return ref(id, () => { const { body } = screen(id, { name: `${WHO[pid]} · ${title}`, title, back, tabs: pid, active: 'me', group: grp(pid, 'Me'), note }); build(body); });
}

function profile(pid) {
  const P = PEOPLE[pid];
  return simple(pid, 'profile', 'Profile', 'Name, rating, phone. Email is optional and lives here.', (b) => {
    field(b, 'Your name', P.name);
    opt(b, 'I play tennis', 'check', P.plays);
    if (P.plays) field(b, 'Rating', P.rating);
    field(b, 'Mobile number', P.phone, { action: ['Change', toast('We’ll text a code to the new number.')] });
    field(b, 'Email (optional)', '', { placeholder: 'Add an email' });
    btn(b, 'Save', toast('Saved.'));
  });
}

function kids(pid) {
  const P = PEOPLE[pid];
  return simple(pid, 'kids', 'Kids', 'Each child has a rating or a level, so coaches can place them.', (b) => {
    if (!P.kids.length) para(b, 'No kids added yet.');
    for (const k of P.kids) row(b, k.name, `Born ${k.born} · ${k.level}`, sheet(`${pid}:kid:${k.first}`, { title: k.name, group: grp(pid, 'Pop-ups') }, (sh) => {
      field(sh, 'Name', k.name); field(sh, 'Birth year', String(k.born)); field(sh, 'Rating or level', k.level);
      btn(sh, 'Save', swapToast('Saved.')); btn(sh, 'Not now', 'CLOSE', 'secondary');
    }));
    btn(b, 'Add a child', addKidSheet(pid), 'secondary');
  });
}
function addKidSheet(pid) {
  return sheet(`${pid}:addkid`, { title: 'Add a child', text: 'A rating or a level is required.', group: grp(pid, 'Pop-ups') }, (sh) => {
    field(sh, 'Child’s name', 'Sam Lee'); field(sh, 'Birth year', '2016'); field(sh, 'Rating (UTR, NTRP or WTN)', '', { placeholder: 'e.g. UTR 3.5' }); field(sh, 'No rating? Pick a level', 'Green ball');
    btn(sh, 'Save', swapToast('Added.')); btn(sh, 'Not now', 'CLOSE', 'secondary');
  });
}

function payments(pid) {
  const P = PEOPLE[pid], d = PAYS[pid];
  return simple(pid, 'payments', 'Payments', 'Two parts: what you pay, and what you get paid. Each part shows only if it applies. Kept light on purpose.', (b) => {
    if (d.pay && d.pay.length) {
      sec(b, 'You pay');
      for (const [t, s, iid] of d.pay) row(b, t, s, item(pid, iid));
      if (d.paid) para(b, d.paid);
    }
    if (P.prov && d.get) {
      sec(b, 'You get paid');
      para(b, d.get, { color: C.ink });
      for (const [t, s, [kind, k]] of d.getRows) row(b, t, s, kind === 'item' ? item(pid, k) : student(pid, k));
      para(b, 'Card payments reach your bank in 2 days.');
    }
  });
}

function texts(pid) {
  return simple(pid, 'texts', 'Notifications & texts', 'Texts only for things that change plans.', (b) => {
    opt(b, 'Texts about your bookings\nOnly for things that change your plans: cancellations, moved lessons, spots opening up, payment problems.', 'check', true);
    opt(b, 'Phone notifications', 'check', true);
    opt(b, 'Email\nAdd an email in your profile first.', 'check', false);
    btn(b, 'Save', toast('Saved.'));
  });
}
function calSync(pid) {
  return simple(pid, 'calsync', 'Calendar sync', 'Shows Vamoverse sessions in the phone’s own calendar.', (b) => {
    para(b, 'Show your Vamoverse calendar in your phone’s calendar. It updates by itself.', { color: C.ink });
    btn(b, 'Add to Apple Calendar', toast('Added to Apple Calendar.'), 'secondary');
    btn(b, 'Add to Google Calendar', toast('Added to Google Calendar.'), 'secondary');
    btn(b, 'Copy calendar link', toast('Link copied.'), 'secondary');
  });
}
function gettingPaid(pid) {
  const p = PROV[PEOPLE[pid].prov];
  return simple(pid, 'gettingpaid', 'Getting paid', 'Venmo username and Zelle email or phone. No screenshot needed; the QR code is optional.', (b) => {
    field(b, 'Venmo username', '@' + p.venmo);
    field(b, 'Zelle email or phone', p.zelle);
    para(b, 'No screenshot needed. Players see these with a Copy button.');
    const r = A(b, B('h', { gap: 8 }), { fill: true });
    A(r, T('Zelle QR code (optional)', { size: 14 }), { fill: true });
    mini(r, 'Add', toast('Pick a photo of your Zelle QR code.'), true);
    sec(b, 'Cards');
    para(b, 'Card payments are on. Players pay the card fee on top of your price.', { color: C.ink });
    mini(b, 'Change bank account', toast('Opens Stripe to change your bank account.'), true);
    btn(b, 'Save', toast('Saved.'));
  });
}
function cancelRule(pid) {
  return simple(pid, 'cancelrule', 'Cancellation rule', 'What players see before they book. Tap to pick.', (b) => {
    sec(b, 'Free cancellation');
    for (const [l, on] of [['Up to 24 hours before', true], ['Up to 12 hours before', false], ['Up to 48 hours before', false], ['Any time before start', false]]) opt(b, l, 'radio', on);
    sec(b, 'Later than that');
    for (const [l, on] of [['No late-cancel fee', true], ['50% fee for later cancellations', false], ['Full price', false]]) opt(b, l, 'radio', on);
    para(b, 'Players see: Free cancellation up to 24 hours before; no late-cancel fee; no no-show fee.');
    btn(b, 'Save', toast('Saved.'));
  });
}
function startProv(pid) {
  return simple(pid, 'startprov', 'Start coaching or offer paid hitting', 'Same app, no separate mode. Turning this on adds the + button, What I offer and Getting paid.', (b) => {
    opt(b, 'I coach tennis\nRun lessons, get paid, manage your students', 'check', false);
    opt(b, 'I’m a paid hitting partner\nOffer hitting sessions by the hour', 'check', false);
    para(b, 'You keep everything you have now. Calendar gets a + button, and Me gets What I offer and Getting paid.');
    btn(b, 'Turn on', toast('Done. Add your first lesson with + on Calendar.'));
  });
}

function flow(id, o, build) {
  return ref(id, () => { const { body } = screen(id, { name: o.name, title: o.title, sub: o.sub, big: o.big, back: o.back, right: o.right, group: o.group, note: o.note }); build(body); });
}
const SU = 'Sign up', SI = 'Sign in';
function suCamp() {
  return flow('su:camp', { name: 'Sign up 1 · Camp link (signed out)', title: 'Winter Junior Camp', sub: 'Coach Alex Rivera · Dec 21–23', right: [{ text: 'Sign in', to: siMain() }], group: SU, note: 'A new parent opens Coach Alex’s camp link. They see the whole camp before making an account.' }, (b) => {
    campBody(b, 'n', CAMPS.winter, [], [], null, null);
    para(b, 'Bring water and a hat.', { color: C.ink });
    btn(b, 'Sign up', suPhone());
    btn(b, 'Ask Coach Alex a question', suPhone(), 'secondary');
    para(b, 'You make an account first, so Coach Alex can write back.');
  });
}
function suPhone() {
  return flow('su:phone', { name: 'Sign up 2 · Phone', title: 'Your mobile number', back: true, group: SU, note: 'Phone first. US and Canada numbers. No email, no Apple or Google buttons.' }, (b) => {
    para(b, 'We’ll text you a 6-digit code. US or Canada numbers.');
    field(b, 'Mobile number', '(415) 555-0199');
    btn(b, 'Text me a code', suCode());
    textBtn(b, 'Already have an account? Sign in', siMain(), C.acc, { center: true, fill: true });
  });
}
function codeScreen(id, name, group, phone, next, other) {
  return flow(id, { name, title: 'Enter the code', back: true, group, note: 'Six digits, with a resend countdown and “Use a different number”.' }, (b) => {
    para(b, `We texted a code to ${phone}.`);
    codeBoxes(b, ['4', '8', '2', '9', '1', '7']);
    btn(b, 'Verify', next);
    textBtn(b, 'Send a new code in 24s', toast('You can ask for a new code in 24 seconds.'), C.faint, { center: true, fill: true });
    textBtn(b, 'Use a different number', other, C.acc, { center: true, fill: true });
  });
}
function suCode() { return codeScreen('su:code', 'Sign up 3 · Code', SU, '(415) 555-0199', suPass(), suPhone()); }
function suPass() {
  return flow('su:pass', { name: 'Sign up 4 · Password', title: 'Set a password', back: true, group: SU, note: 'A password, so next time it’s phone + password.' }, (b) => {
    field(b, 'Password', '••••••••••');
    para(b, 'At least 8 characters. Next time, sign in with your phone number and this password.');
    btn(b, 'Continue', suAbout());
  });
}
function suAbout() {
  return flow('su:about', { name: 'Sign up 5 · About you', title: 'About you', back: true, group: SU, note: 'One short page. If “I play tennis” is ticked, a rating or level is required. Coaching or paid hitting is optional and can be turned on later in Me. Tap the ticks to switch them.' }, (b) => {
    field(b, 'Your name', 'Jen Morales');
    opt(b, 'I’m 18 or older', 'check', true);
    opt(b, 'I play tennis\nThen add your rating, or pick a level. Required if ticked.', 'check', false);
    opt(b, 'I book for my kids', 'check', true);
    sec(b, 'Do you coach or offer paid hitting? (optional)');
    opt(b, 'I coach tennis', 'check', false);
    opt(b, 'I’m a paid hitting partner', 'check', false);
    para(b, 'You can turn these on later in Me.');
    btn(b, 'Continue', suChild());
  });
}
function suChild() {
  return flow('su:child', { name: 'Sign up 6 · Add a child', title: 'Add your child', back: true, group: SU, note: 'Name, birth year, and a rating or level (required).' }, (b) => {
    field(b, 'Child’s name', 'Nora Morales');
    field(b, 'Birth year', '2016');
    sec(b, 'Rating or level (required)');
    field(b, 'Rating (UTR, NTRP or WTN)', '', { placeholder: 'e.g. UTR 3.5' });
    field(b, 'No rating? Pick a level', 'Green ball');
    textBtn(b, '+ Add another child', toast('Saved Nora. Add the next child.'), C.acc, { center: true, fill: true });
    btn(b, 'Continue', suCampIn());
  });
}
function suCampIn() {
  return flow('su:campin', { name: 'Sign up 7 · Same camp page, signed in', title: 'Winter Junior Camp', sub: 'Coach Alex Rivera · Dec 21–23', back: true, group: SU, note: 'Back on the same camp page, now signed in: pick the child, whole camp or single days, and how to pay.' }, (b) => {
    campBody(b, 'n', CAMPS.winter, PEOPLE.n.kids, [], suDone(), null);
  });
}
function suDone() {
  return flow('su:done', { name: 'Sign up 8 · Signed up', title: 'Nora is signed up', group: SU, note: 'Done. The camp is on Jen’s calendar.' }, (b) => {
    const ok = A(b, B('h', { main: 'CENTER', cross: 'CENTER', fill: C.teach, r: 32 })); fix(ok, 64, 64); A(ok, icon('check', C.teachInk, 32));
    para(b, 'Winter Junior Camp · Dec 21–23 · 9 AM–12 PM · Fremont Tennis Center', { color: C.ink });
    para(b, 'Coach Alex is told. If you picked Venmo or Zelle, pay by Mon, Dec 14, 9 AM.');
    btn(b, 'See it on your calendar', calList('n', 'all'));
  });
}
function siMain() {
  return flow('si:main', { name: 'Sign in 1 · Phone + password', title: 'Sign in', big: true, group: SI, note: 'Phone and password. “Text me a code instead” and “Forgot password?” are right here. No email, Apple or Google.' }, (b) => {
    field(b, 'Mobile number', '(415) 555-0123');
    field(b, 'Password', '••••••••');
    btn(b, 'Sign in', calDefault('e'));
    textBtn(b, 'Text me a code instead', siCode(), C.acc, { center: true, fill: true });
    textBtn(b, 'Forgot password?', fpPhone(), C.acc, { center: true, fill: true });
    textBtn(b, 'New here? Sign up', suPhone(), C.sub, { center: true, fill: true });
  });
}
function siCode() { return codeScreen('si:code', 'Sign in 2 · Code instead', SI, '(415) 555-0123', calDefault('e'), 'BACK'); }
function fpPhone() {
  return flow('fp:phone', { name: 'Sign in 3 · Forgot password', title: 'Reset your password', back: true, group: SI, note: 'Forgot password: phone, code, new password.' }, (b) => {
    para(b, 'We’ll text a code to your mobile number.');
    field(b, 'Mobile number', '(415) 555-0123');
    btn(b, 'Text me a code', fpCode());
  });
}
function fpCode() { return codeScreen('fp:code', 'Sign in 4 · Reset code', SI, '(415) 555-0123', fpPass(), 'BACK'); }
function fpPass() {
  return flow('fp:pass', { name: 'Sign in 5 · New password', title: 'New password', back: true, group: SI, note: 'Then straight into the app.' }, (b) => {
    field(b, 'New password', '••••••••••');
    para(b, 'At least 8 characters.');
    btn(b, 'Save and sign in', calDefault('e'));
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

function layout() {
  const groups = new Map();
  for (const p of PLACED) { if (!groups.has(p.group)) groups.set(p.group, []); groups.get(p.group).push(p); }
  const order = [...groups.keys()].sort((a, b) => groupRank(a) - groupRank(b));
  let y = 600;
  for (const g of order) {
    const head = T(g, { size: 48, w: 'b' }); head.x = 0; head.y = y; y += 110;
    let x = 0, rowH = 0, col = 0;
    for (const it of groups.get(g)) {
      it.frame.x = x; it.frame.y = y;
      let h = it.frame.height;
      if (it.note) { const n = T(it.note, { size: 18, color: C.sub, lh: 26 }); n.resize(W, 20); n.textAutoResize = 'HEIGHT'; n.x = x; n.y = y + it.frame.height + 24; h += 24 + n.height; }
      rowH = Math.max(rowH, h);
      x += W + 90; col++;
      if (col === 10) { col = 0; x = 0; y += rowH + 160; rowH = 0; }
    }
    y += rowH + 320;
  }
}

function intro() {
  const t = T('Vamoverse · new layout (wireframes for approval)', { size: 72, w: 'b' }); t.x = 0; t.y = 0;
  const s = T('Press the Present button (top right) and pick a flow on the left: Coach Alex, Emma, Dave, Sam, “New parent: camp link → sign up”, or “Sign in”.\nToday in the mock is Sunday, Nov 29, 2026. The note under each screen explains its design choice. Pay and tick choices toggle when tapped; text fields can’t be typed in a Figma prototype.', { size: 26, color: C.sub, lh: 38 });
  s.resize(2400, 40); s.textAutoResize = 'HEIGHT'; s.x = 0; s.y = 120;
}

async function main() {
  await Promise.all(Object.values(F).map((f) => figma.loadFontAsync(f)));
  PAGE = figma.createPage(); PAGE.name = 'Wireframes';
  PARTS = figma.createPage(); PARTS.name = 'Parts';
  await figma.setCurrentPageAsync(PAGE);
  for (const k of Object.keys(BTN_STYLE)) makeBtn(k);
  await makeOpt('radio'); await makeOpt('check');
  const starts = [['Coach Alex Rivera', calDefault('a')], ['Emma Liu', calDefault('e')], ['Dave Chen (parent)', calDefault('d')], ['Sam Ortiz (hitting partner)', calDefault('s')], ['New parent: camp link → sign up', suCamp()], ['Sign in', siMain()]];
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
  intro();
  PAGE.flowStartingPoints = starts.map(([name, id]) => ({ nodeId: REG.get(id).node.id, name }));
  figma.viewport.scrollAndZoomIntoView([REG.get(starts[0][1]).node]);
  figma.closePlugin(`Done: ${n} screens and pop-ups, ${LINKS.length} links. Press Present and pick a flow.`);
}

main().catch((e) => { console.error(e); figma.closePlugin('Something went wrong: ' + (e && e.message ? e.message : String(e))); });
