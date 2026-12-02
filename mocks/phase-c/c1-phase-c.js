TOUR_TITLE = 'Phase C: Students and Chat';
TOUR_STEPS = [
  ['Alex: invite last summer’s campers to Winter Camp', () => { setPerson('a'); goTab('students'); S.studentChip = 'summer'; }],
  ['Alex: message a junior group (announcement)', () => { setPerson('a'); goTab('students'); S.studentChip = 'jd'; }],
  ['Alex: select people, then Message or Add to group', () => { setPerson('a'); goTab('students'); S.sel = {}; }],
  ['Alex: a group you made (Rename, Delete)', () => { setPerson('a'); goTab('students'); S.studentChip = 'drill'; }],
  ['Alex: book Ken from his chat', () => { setPerson('a'); openThread(THREADS.a.find((t) => t.id === 'ken')); }],
  ['Alex: a question from a stranger (Reply, Block, Report)', () => { setPerson('a'); goTab('chat'); S.chatF = 'questions'; }],
  ['Dave: one chat per kid with Alex', () => { setPerson('d'); goTab('chat'); }],
  ['Dave: camp announcements (only Alex posts)', () => { setPerson('d'); openThread(THREADS.d.find((t) => t.id === 'camp')); }],
  ['Maya: accept and pay Alex’s invite in the chat', () => { setPerson('m'); openThread(THREADS.m.find((t) => t.id === 'alex')); }],
  ['Priya (new): ask Alex a question before booking', () => { setPerson('np'); goTab('find'); push({ s: 'pro', key: 'alex' }); }],
];
const START = () => { setPerson('a'); goTab('students'); };
