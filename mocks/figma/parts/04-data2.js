const STUDENTS = {
  a: [
    { id: 'emma', name: 'Emma Liu', level: 'NTRP 4.0', groups: ['tue'], came: [11, 12], notes: 'Working on a kick second serve. Likes the ad side.', last: '2026-11-24' },
    { id: 'sarah', name: 'Sarah Patel', level: 'NTRP 4.0', groups: ['tue', 'match'], fam: 'patel', came: [12, 13], last: '2026-11-28' },
    { id: 'ava', name: 'Ava Patel', junior: true, age: 10, level: 'Green ball', groups: ['wed', 'summer'], fam: 'patel', parent: 'Sarah Patel', came: [10, 11], notes: 'Shy at first, loves games.', last: '2026-11-25' },
    { id: 'raj', name: 'Raj Mehta', level: 'UTR 6.2', groups: ['tue', 'match'], came: [9, 12], last: '2026-11-28' },
    { id: 'ben', name: 'Ben Carter', level: 'NTRP 4.5', groups: ['tue', 'match'], came: [12, 12], last: '2026-11-28' },
    { id: 'omar', name: 'Omar Haddad', level: 'NTRP 4.0', groups: ['tue'], came: [8, 12], last: '2026-11-24', unpaid: '$40 for Tue, Nov 24 isn’t paid yet.' },
    { id: 'hana', name: 'Hana Sato', level: 'NTRP 3.5', groups: ['tue', 'match'], came: [11, 12], last: '2026-11-28' },
    { id: 'paul', name: 'Paul Novak', level: 'NTRP 4.0', groups: ['tue', 'match'], came: [10, 12], last: '2026-11-28' },
    { id: 'grace', name: 'Grace Liu', level: 'NTRP 3.5', groups: ['tue', 'match'], came: [12, 12], last: '2026-11-28' },
    { id: 'ana', name: 'Ana Gomez', level: 'NTRP 3.5', groups: ['mon'], came: [11, 11], last: '2026-11-23' },
    { id: 'maya', name: 'Maya Chen', level: 'NTRP 3.5', groups: ['mon', 'match'], came: [12, 12], last: '2026-11-28' },
    { id: 'laura', name: 'Laura Kim', level: 'NTRP 3.0', groups: ['mon'], came: [9, 11], last: '2026-11-23' },
    { id: 'nina', name: 'Nina Shah', level: 'NTRP 3.0', groups: ['mon'], came: [10, 11], last: '2026-11-23' },
    { id: 'chris', name: 'Chris Young', level: 'NTRP 3.5', groups: ['mon', 'match'], came: [11, 11], last: '2026-11-28' },
    { id: 'dan', name: 'Dan Ortega', level: 'Beginner', groups: ['mon'], came: [6, 6], last: '2026-11-23' },
    { id: 'kevin', name: 'Kevin Wu', level: 'NTRP 3.5', groups: [], came: [4, 4], last: '2026-10-13' },
    { id: 'mia', name: 'Mia Chen', junior: true, age: 11, level: 'UTR 3.1', groups: ['wed', 'summer', 'squad'], fam: 'chen', parent: 'Dave Chen', came: [11, 12], notes: 'Big forehand. Second serve needs work.', last: '2026-11-25' },
    { id: 'leo', name: 'Leo Chen', junior: true, age: 9, level: 'Orange ball', groups: ['sat', 'summer', 'winter'], fam: 'chen', parent: 'Dave Chen', came: [22, 24], last: '2026-11-28' },
    { id: 'ravi', name: 'Ravi Kumar', junior: true, age: 13, level: 'UTR 4.1', groups: ['wed', 'summer', 'squad', 'winter'], parent: 'Anil Kumar', came: [12, 12], last: '2026-11-25' },
    { id: 'kai', name: 'Kai Ito', junior: true, age: 12, level: 'Intermediate', groups: ['wed', 'summer', 'squad', 'winter'], fam: 'ito', parent: 'Ken Ito', came: [10, 12], last: '2026-11-25' },
    { id: 'ren', name: 'Ren Ito', junior: true, age: 8, level: 'Orange ball', groups: ['sat', 'summer', 'winter'], fam: 'ito', parent: 'Ken Ito', came: [11, 12], last: '2026-11-28' },
    { id: 'zoe', name: 'Zoe Park', junior: true, age: 11, level: 'Green ball', groups: ['wed', 'summer', 'winter'], parent: 'Jin Park', came: [12, 12], last: '2026-11-25' },
    { id: 'ethan', name: 'Ethan Wu', junior: true, age: 9, level: 'Orange ball', groups: ['sat', 'summer'], parent: 'Lisa Wu', came: [9, 12], last: '2026-11-28' },
    { id: 'lily', name: 'Lily Brooks', junior: true, age: 8, level: 'Orange ball', groups: ['sat', 'winter'], parent: 'Megan Brooks', came: [7, 8], last: '2026-11-28' },
    { id: 'lucas', name: 'Lucas Brown', junior: true, age: 12, level: 'Intermediate', groups: ['summer'], parent: 'Tom Brown', came: [5, 5], last: '2026-07-17' },
  ],
  s: [
    { id: 'emma', name: 'Emma Liu', level: 'NTRP 4.0', groups: [], came: [8, 8], notes: 'Wants deep crosscourt rallies, then serve practice.', last: '2026-11-25' },
    { id: 'maya', name: 'Maya Chen', level: 'NTRP 3.5', groups: [], came: [10, 11], last: '2026-11-23' },
    { id: 'ben', name: 'Ben Carter', level: 'NTRP 4.5', groups: [], came: [11, 12], notes: 'Likes to play points the last 15 minutes.', last: '2026-11-28' },
  ],
};
const studentOf = (pid, sid) => STUDENTS[pid].find((s) => s.id === sid);
const firstOf = (name) => name.replace(/^Coach /, '').split(' ')[0];

const GROUPS = [
  { id: 'mon', label: 'Monday adult group', chat: 't_mon', kids: false },
  { id: 'tue', label: 'Tuesday adult group', chat: 't_tue', kids: false },
  { id: 'wed', label: 'Junior Development (10–14)', chat: 't_wed', kids: true },
  { id: 'sat', label: 'Saturday orange ball', chat: 't_sat', kids: true },
  { id: 'match', label: 'Saturday Match Play', chat: null, kids: false },
  { id: 'winter', label: 'Winter Junior Camp', chat: 't_winter', kids: true, camp: 'Dec 21–23' },
  { id: 'summer', label: 'Summer Junior Camp 2026 (ended)', chat: 't_summer', kids: true, camp: 'Jul 13–17', ended: true },
  { id: 'squad', label: 'Tournament squad', chat: 't_squad', kids: true, custom: true },
];
const NEW_GROUP = { id: 'new', label: 'Wednesday doubles', chat: null, kids: false, custom: true, members: ['emma', 'sarah', 'grace', 'hana'] };
const BUILTIN = [{ id: 'all', label: 'All' }, { id: 'juniors', label: 'Juniors' }, { id: 'adults', label: 'Adults' }, { id: 'away', label: 'Haven’t been back in 30+ days' }];

const THREADS = {
  a: [
    { id: 't_dave', kind: 'direct', title: 'Dave Chen', sub: 'Mia & Leo’s dad', unread: 1, msgs: [['Dave Chen', 'Hi Coach, Leo has a school play on Friday the 11th. Can we skip that lesson?', 'Fri'], ['me', 'No problem, I’ll take him off Dec 11.', 'Fri'], ['Dave Chen', 'Thanks! Also sent $35 for Mia by Venmo.', 'Yesterday']] },
    { id: 't_tue', kind: 'group', title: 'Tuesday adult group', sub: 'Group chat · you and 8 players', unread: 2, msgs: [['Sarah Patel', 'Anyone want to hit before class Tuesday?', 'Yesterday'], ['Raj Mehta', 'I’m in, 5:30?', 'Yesterday'], ['Grace Liu', 'Count me in too', '9:02 AM']] },
    { id: 't_lee', kind: 'direct', title: 'Coach Lee', sub: 'Your coach', prov: 'lee', msgs: [['me', 'Can we look at my backhand slice Thursday?', '8:31 AM'], ['Coach Lee', 'Thursday works. Let’s look at your backhand slice.', '8:40 AM']] },
    { id: 't_emma', kind: 'direct', title: 'Emma Liu', sub: 'Tuesday adult group', msgs: [['Emma Liu', 'Hi Alex! Could we work on my second serve on Tuesday?', 'Wed'], ['me', 'Absolutely. Bring a basket of balls and we’ll start with the toss.', 'Wed']] },
    { id: 't_wed', kind: 'group', title: 'Junior Development (10–14)', sub: 'Group chat · you and 5 families', msgs: [['Ken Ito', 'Kai will be 10 minutes late on Wednesday.', 'Thu'], ['me', 'Thanks Ken, no problem.', 'Thu']] },
    { id: 't_mon', kind: 'group', title: 'Monday adult group', sub: 'Group chat · you and 6 players', msgs: [['me', 'Great work on the volleys last week, everyone.', 'Tue']] },
    { id: 't_sat', kind: 'group', title: 'Saturday orange ball', sub: 'Group chat · you and 4 families', msgs: [['Megan Brooks', 'Lily loved last week!', 'Sat']] },
    { id: 't_squad', kind: 'group', title: 'Tournament squad', sub: 'Group chat · you and 3 families', msgs: [['me', 'Fremont Open sign-ups close Friday.', 'Mon']] },
    { id: 't_winter', kind: 'announce', title: 'Winter Junior Camp', sub: 'Announcements · 6 families · only you post', owner: 'me', msgs: [['me', 'Welcome to camp! Courts 1–4, bring water and a hat.', 'Nov 20']] },
    { id: 't_summer', kind: 'announce', title: 'Summer Junior Camp 2026', sub: 'Announcements · 9 families · only you post', owner: 'me', msgs: [['me', 'Thanks for a great summer, everyone!', 'Jul 17']] },
  ],
  e: [
    { id: 't_alex', kind: 'direct', title: 'Coach Alex', sub: 'Your coach', prov: 'alex', msgs: [['me', 'Hi Alex! Could we work on my second serve on Tuesday?', 'Wed'], ['Coach Alex', 'Absolutely. Bring a basket of balls and we’ll start with the toss.', 'Wed']] },
    { id: 't_tue', kind: 'group', title: 'Tuesday adult group', sub: 'Group chat · Coach Alex and 8 players', unread: 2, msgs: [['Sarah Patel', 'Anyone want to hit before class Tuesday?', 'Yesterday'], ['Raj Mehta', 'I’m in, 5:30?', 'Yesterday'], ['Grace Liu', 'Count me in too', '9:02 AM']] },
    { id: 't_sam', kind: 'direct', title: 'Sam Ortiz', sub: 'Your hitting partner', prov: 'sam', msgs: [['Sam Ortiz', 'Same time Wednesday?', 'Mon'], ['me', 'Yes, see you at 6.', 'Mon']] },
  ],
  d: [
    { id: 't_alex', kind: 'direct', title: 'Coach Alex', sub: 'About Mia and Leo', prov: 'alex', msgs: [['me', 'Hi Coach, Leo has a school play on Friday the 11th. Can we skip that lesson?', 'Fri'], ['Coach Alex', 'No problem, I’ll take him off Dec 11.', 'Fri'], ['me', 'Thanks! Also sent $35 for Mia by Venmo.', 'Yesterday']] },
    { id: 't_winter', kind: 'announce', title: 'Winter Junior Camp', sub: 'Announcements from Coach Alex', owner: 'Coach Alex', prov: 'alex', unread: 1, msgs: [['Coach Alex', 'Welcome to camp! Courts 1–4, bring water and a hat.', 'Nov 20']] },
    { id: 't_wed', kind: 'group', title: 'Junior Development (10–14)', sub: 'Group chat · Coach Alex and 5 families', msgs: [['Ken Ito', 'Kai will be 10 minutes late on Wednesday.', 'Thu'], ['Coach Alex', 'Thanks Ken, no problem.', 'Thu']] },
  ],
  s: [
    { id: 't_emma', kind: 'direct', title: 'Emma Liu', sub: 'Hits with you', unread: 1, msgs: [['me', 'Same time Wednesday?', 'Mon'], ['Emma Liu', 'Yes, see you at 6.', 'Mon'], ['Emma Liu', 'Sent $60 by Venmo for last week.', 'Thu']] },
    { id: 't_lee', kind: 'direct', title: 'Coach Lee', sub: 'Your coach', prov: 'lee', msgs: [['Coach Lee', 'See you Friday.', 'Yesterday']] },
    { id: 't_ben', kind: 'direct', title: 'Ben Carter', sub: 'Hits with you', msgs: [['Ben Carter', 'Can we do 8:30 instead of 8 next Saturday?', 'Fri']] },
    { id: 't_maya', kind: 'direct', title: 'Maya Chen', sub: 'Hits with you', msgs: [['me', 'Mondays at 7 still good?', 'Nov 16'], ['Maya Chen', 'Perfect.', 'Nov 16']] },
  ],
  n: [
    { id: 't_winter', kind: 'announce', title: 'Winter Junior Camp', sub: 'Announcements from Coach Alex', owner: 'Coach Alex', prov: 'alex', unread: 1, msgs: [['Coach Alex', 'Welcome to camp! Courts 1–4, bring water and a hat.', 'Nov 20']] },
  ],
};
const QUESTIONS = {
  a: [{ id: 'q_priya', name: 'Priya Shah', text: 'Hi! Do you have room for a 3.0 adult on weekday mornings? I’m free before 11.', at: '8:12 AM' }],
  s: [{ id: 'q_jordan', name: 'Jordan Park', text: 'Hi Sam, do you hit with juniors? My son is UTR 8 and wants match practice before sectionals.', at: 'Yesterday' }],
};

function needsOf(pid) {
  if (pid === 'a') return [
    { text: 'Dave says he sent $35 by Venmo for Mia’s Wednesday group (Nov 25). Did it arrive?', to: item('a', 'a_wed@2026-11-25'), btns: [['Yes', toast('Marked paid. Dave is told.')], ['No', noArrive('a', 'Dave')]] },
    { text: 'Ana Gomez wants a spot in the full Tuesday group (Dec 1). Admit Ana?', to: item('a', 'a_tue@2026-12-01'), btns: [['Admit', admitDlg('a', 'a_tue@2026-12-01', 'ana')]] },
    { text: 'New question from Priya Shah', to: question('a', 'q_priya') },
    { text: 'Pay Coach Lee $90 for Thursday, by Wed 7 PM', to: item('a', 'a_lee@2026-12-03') },
    { text: 'A spot opened in Saturday’s clinic for Sofia. Confirm by 6 PM today', to: item('a', 'a_sw@2026-12-05') },
  ];
  if (pid === 'e') return [
    { text: 'Pay Coach Alex $40 for Tuesday’s group, by Mon 6 PM', to: item('e', 'e_tue@2026-12-01') },
  ];
  if (pid === 'd') return [
    { text: 'Pay Coach Alex $35 for Mia’s Wednesday group, by Tue 4:30 PM', to: item('d', 'd_mia@2026-12-02') },
    { text: 'Coach Alex invited Mia to Winter Junior Camp (Dec 21–23). Sign her up?', to: camp('d', 'winter') },
  ];
  if (pid === 's') return [
    { text: 'Emma says she sent $60 by Venmo for Wednesday’s hit (Nov 25). Did it arrive?', to: item('s', 's_emma@2026-11-25'), btns: [['Yes', toast('Marked paid. Emma is told.')], ['No', noArrive('s', 'Emma')]] },
    { text: 'Pay Coach Lee $90 for Friday, by Thu 6 PM', to: item('s', 's_lee@2026-12-04') },
    { text: 'New question from Jordan Park', to: question('s', 'q_jordan') },
  ];
  return [
    { text: 'Pay Coach Alex $225 for Nora’s camp, by Mon, Dec 14', to: item('n', 'n_camp@2026-12-21') },
  ];
}

function bellOf(pid) {
  if (pid === 'a') return [
    ['Emma Liu booked Tuesday adult group for Dec 8', '9:12 AM', item('a', 'a_tue@2026-12-08')],
    ['Coach Lee: “Thursday works. Let’s look at your backhand slice.”', '8:40 AM', thread('a', 't_lee')],
    ['Priya Shah asked a question', '8:12 AM', question('a', 'q_priya')],
    ['Ana Gomez joined the waitlist for Tuesday adult group', 'Yesterday', item('a', 'a_tue@2026-12-01')],
    ['Ken Ito signed Ren up for Winter Junior Camp', 'Fri', item('a', 'a_camp@2026-12-21')],
  ];
  if (pid === 'e') return [
    ['New in Tuesday adult group: “Count me in too”', '9:02 AM', thread('e', 't_tue')],
    ['Reminder: pay Coach Alex $40 for Tuesday’s group by Mon 6 PM', '9:00 AM', item('e', 'e_tue@2026-12-01')],
    ['Sam Ortiz confirmed Wednesday’s hit', 'Yesterday', item('e', 'e_hit@2026-12-02')],
  ];
  if (pid === 'd') return [
    ['Coach Alex took Leo off Fri, Dec 11', 'Fri', item('d', 'd_leo@2026-12-11')],
    ['Coach Alex invited Mia to Winter Junior Camp', 'Thu', camp('d', 'winter')],
    ['New announcement in Winter Junior Camp', 'Nov 20', thread('d', 't_winter')],
  ];
  if (pid === 's') return [
    ['Emma says she sent $60 by Venmo', 'Thu', item('s', 's_emma@2026-11-25')],
    ['Jordan Park asked a question', 'Yesterday', question('s', 'q_jordan')],
    ['Coach Lee: “See you Friday.”', 'Yesterday', thread('s', 't_lee')],
  ];
  return [
    ['You signed Nora up for Winter Junior Camp', 'Just now', item('n', 'n_camp@2026-12-21')],
    ['Coach Alex posted in Winter Junior Camp', 'Just now', thread('n', 't_winter')],
  ];
}

function tabBadge(pid, t) {
  if (t === 'cal') return needsOf(pid).length || null;
  if (t === 'chat') return THREADS[pid].reduce((a, x) => a + (x.unread || 0), 0) + (QUESTIONS[pid] || []).length || null;
  return null;
}
function tabRoot(pid, t) {
  if (t === 'cal') return calDefault(pid);
  if (t === 'students') return students(pid, 'all');
  if (t === 'chat') return chat(pid);
  if (t === 'find') return find(pid, 'root', '');
  return me(pid);
}
