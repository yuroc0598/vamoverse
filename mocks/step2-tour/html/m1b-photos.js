// ---- Profile photos: drawn portraits (made here, nothing from the web). Initials when someone has no photo. ----
// Kids' photos: only coaches and the kid's own parent see them. Groups keep the generated nickname avatar (nickAv) until "Show name" is on.
const NO_PHOTO = ['Omar Haddad', 'Tim Brooks', 'Ben Torres', 'Priya Shah', 'Raj Mehta', 'Jordan Blake', 'Dana Cole', 'Lee Park'];
const PHOTO_STATE = {}; // name -> 'none' (removed) | number (a new photo)
function photoHash(str) { let h = 2166136261; for (const ch of str) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); } return () => { h ^= h << 13; h ^= h >>> 17; h ^= h << 5; return (h >>> 0) / 4294967296; }; }
function personNames() {
  const out = new Set();
  Object.values(PEOPLE).forEach((p) => out.add(p.name));
  Object.values(STU).forEach((s) => { out.add(s.name); if (s.parent) out.add(s.parent); });
  ['Alex Rivera', 'Maria Lopez', 'Sam Okafor'].forEach((n) => out.add(n));
  if (typeof PROS !== 'undefined') PROS.forEach((p) => out.add(p.name));
  if (typeof DIR !== 'undefined') DIR.forEach((d) => out.add(d.n));
  if (typeof QS !== 'undefined') Object.values(QS).forEach((xs) => xs.forEach((q) => out.add(q.title)));
  return out;
}
function kidParentOf(n) { const k = Object.keys(STU).find((x) => STU[x].name === n && STU[x].parent); return k ? STU[k].parent : null; }
function hasPhoto(n) {
  if (!n || PHOTO_STATE[n] === 'none') return false;
  if (typeof PHOTO_STATE[n] === 'number') return true;
  return !NO_PHOTO.includes(n) && personNames().has(n);
}
function canSeePhoto(n) {
  const par = kidParentOf(n);
  if (!par) return true;
  return P().plus === 'coach' || P().name === par;
}
function portrait(n) {
  const r = photoHash(n + '#' + (PHOTO_STATE[n] || 0)), pick = (a) => a[Math.floor(r() * a.length)];
  const skin = pick(['#f6d3b3', '#eebd94', '#d9a066', '#b97a4b', '#8d5a36', '#f1c7a4']);
  const hair = pick(['#2b1d14', '#4a3020', '#6e4325', '#a8743d', '#1c1c1c', '#cfa86a', '#7a7a7a']);
  const bg = pick(['#dbeafe', '#fde2e4', '#e0f2e9', '#fef3c7', '#ede9fe', '#e0f2fe', '#fce7f3']);
  const shirt = pick(['#c2410c', '#1d4ed8', '#047857', '#7c3aed', '#be123c', '#0f766e', '#334155']);
  const style = Math.floor(r() * 4), kid = !!kidParentOf(n);
  const hy = kid ? 18 : 17, hr = kid ? 8.6 : 8;
  let back = '', top = '';
  if (style === 1) back = `<path d="M${20 - hr - 1.5} ${hy} Q20 ${hy - 13} ${20 + hr + 1.5} ${hy} L${20 + hr + 1.5} ${hy + 11} L${20 - hr - 1.5} ${hy + 11} Z" fill="${hair}"/>`;
  if (style === 3) back = `<circle cx="20" cy="${hy - hr - 1}" r="3.6" fill="${hair}"/>`;
  top = style === 2
    ? `<path d="M${20 - hr} ${hy - 1} Q20 ${hy - hr - 3.5} ${20 + hr} ${hy - 1} Q20 ${hy - hr + 0.5} ${20 - hr} ${hy - 1} Z" fill="${hair}"/>`
    : `<path d="M${20 - hr - 0.6} ${hy + 1} Q${20 - hr} ${hy - hr - 2} 20 ${hy - hr - 1.5} Q${20 + hr} ${hy - hr - 2} ${20 + hr + 0.6} ${hy + 1} Q${20 + 3} ${hy - 4.5} ${20 - 4} ${hy - 4} Q${20 - hr + 1} ${hy - 3} ${20 - hr - 0.6} ${hy + 1} Z" fill="${hair}"/>`;
  return `<svg viewBox="0 0 40 40" aria-hidden="true"><rect width="40" height="40" fill="${bg}"/>${back}<ellipse cx="20" cy="44" rx="15" ry="12" fill="${shirt}"/><rect x="17.2" y="${hy + 5}" width="5.6" height="6" rx="2" fill="${skin}"/><circle cx="20" cy="${hy}" r="${hr}" fill="${skin}"/>${top}<circle cx="16.9" cy="${hy + 1}" r="0.95" fill="#2b2b2b"/><circle cx="23.1" cy="${hy + 1}" r="0.95" fill="#2b2b2b"/><path d="M17.6 ${hy + 4} Q20 ${hy + 5.8} 22.4 ${hy + 4}" stroke="#8a4b3a" stroke-width="0.9" fill="none" stroke-linecap="round"/></svg>`;
}
function photoAv(n, l) {
  const show = hasPhoto(n) && canSeePhoto(n);
  return `<div class="av ${l ? 'l' : ''}" role="img" aria-label="${esc(n)}">${show ? portrait(n) : esc(initials(n))}</div>`;
}
function photoSheet(n) {
  const kid = !!kidParentOf(n), first = firstName(n), mine = n === P().name;
  const saved = () => { PHOTO_STATE[n] = (typeof PHOTO_STATE[n] === 'number' ? PHOTO_STATE[n] : 0) + 1; S.ov = null; toast(kid ? `Saved. Only ${first}’s coaches see it.` : 'Photo saved.'); };
  const seen = kid ? coachesOfKid(n) : [];
  sheet(() => `<h3>${mine ? 'Your photo' : `${esc(first)}’s photo`}</h3>${kid ? para(`Seen by ${esc(first)}’s coaches${seen.length ? ': ' + esc(andList(seen)) : ''}.`) : ''}<div style="display:flex;justify-content:center;padding:4px 0 8px">${photoAv(n, true).replace('class="av l"', 'class="av l" style="width:96px;height:96px;border-radius:48px;font-size:30px"')}</div>${row('Take photo', null, saved)}${row('Choose photo', null, saved)}${hasPhoto(n) ? row('Remove', null, () => dialog(() => `<h3>Remove ${mine ? 'your' : esc(first) + '’s'} photo?</h3>${btn('Remove', () => { PHOTO_STATE[n] = 'none'; S.ov = null; toast('Photo removed.'); }, 'd')}${btn('Back', () => photoSheet(n), 's')}`), { color: '#b91c1c' }) : ''}`);
}
const CAM = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>';
const photoBtn = (n, l) => `<button style="position:relative;padding:0;border:0;background:none;border-radius:50%;flex:none" aria-label="Change photo" ${on(() => photoSheet(n))}>${photoAv(n, l)}<span style="position:absolute;right:-2px;bottom:-2px;width:22px;height:22px;border-radius:11px;background:#1f2328;border:2px solid #fff;display:flex;align-items:center;justify-content:center">${CAM}</span></button>`;
function coachesOfKid(n) { const k = Object.keys(STU).find((x) => STU[x].name === n); const out = []; if (typeof SER !== 'undefined') SER.forEach((s) => { if (k && s.roster.includes(k) && COACHES[s.coach] && s.kind !== 'hitting' && !out.includes(COACHES[s.coach].first)) out.push(COACHES[s.coach].first); }); return out; }
