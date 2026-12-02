// ---- Chat list swipe actions (like iPhone Messages). Right: Read / Unread. Left: Delete (1:1s, questions, past groups) or Mute / Unmute (groups you're in). ----
// Website on a computer: the same actions in a "…" menu on each row.
S.muted = S.muted || {}; S.hid = S.hid || {}; S.mu = S.mu || {};
const mkey = (id) => S.pid + ':' + id;
const isMuted = (id) => !!S.muted[mkey(id)];
function unmarkDone(id) { (S.done[S.pid] || new Set()).delete(id); }
const _openT3 = openT;
openT = function (t) { delete S.mu[mkey(t.id)]; return _openT3(t); };
const _threadList3 = threadList;
threadList = function (all) { const xs = _threadList3(all); return all ? xs : xs.filter((t) => { const h = S.hid[mkey(t.id)]; return h === undefined || allMsgs(t).length > h; }); };
const leftAct = (t) => t.kind === 'group' && !t.past ? (isMuted(t.id) ? 'Unmute' : 'Mute') : 'Delete';
function swipeDo(id, act) {
  const t = findT(id); if (!t) return;
  S.swOpen = null; S.ov = null;
  if (act === 'Read') { delete S.mu[mkey(id)]; markDone('read:' + id); }
  else if (act === 'Unread') { S.mu[mkey(id)] = true; unmarkDone('read:' + id); }
  else if (act === 'Mute') { S.muted[mkey(id)] = true; toast('Muted. No notifications from this group.'); }
  else if (act === 'Unmute') { delete S.muted[mkey(id)]; toast('Unmuted.'); }
  else if (act === 'Delete' && !S.delOk) { S.delOk = true; S.swOpen = null; dialog(() => `<h3>Delete ${t.kind === 'group' ? esc(t.title) : 'your chat with ' + esc(firstName(t.title))}?</h3>${para(t.kind === 'group' ? 'Only from your list. It comes back if someone posts.' : `Only from your list. It comes back if ${esc(firstName(t.title))} writes.`, true)}${btn('Delete', () => swipeDo(id, 'Delete'), 'd')}${btn('Back', () => { S.delOk = false; S.ov = null; }, 's')}`); render(); return; }
  else if (act === 'Delete') { S.delOk = false; S.hid[mkey(id)] = allMsgs(t).length; toast(t.kind === 'group' ? 'Deleted for you. It comes back if someone posts.' : `Deleted for you. It comes back if ${firstName(t.title)} writes.`); }
  render();
}
function rowMenu(id) {
  const t = findT(id), rd = unreadOf2(t) ? 'Read' : 'Unread', la = leftAct(t);
  sheet(() => `<h3>${esc(t.title)}</h3>${row(rd, null, () => swipeDo(id, rd))}${row(la, null, () => swipeDo(id, la), la === 'Delete' ? { color: '#b91c1c' } : {})}`);
}
const swSvg = { mute: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#9ca3af" stroke-width="2" stroke-linecap="round" style="flex:none;margin-left:4px;vertical-align:-1px" aria-label="Muted"><path d="M6 8a6 6 0 0 1 9.3-5"/><path d="M18 8c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.9 1.9 0 0 0 3.4 0"/><path d="M2 2l20 20"/></svg>' };
function swipeWrap(t, rowHtml) {
  const rd = unreadOf2(t) ? 'Read' : 'Unread', la = leftAct(t), open = S.swOpen && S.swOpen.id === t.id ? S.swOpen.side : null;
  const x = open === 'l' ? 88 : open === 'r' ? -88 : 0;
  const rowH = rowHtml.replace('<span class="arr">›</span>', `${isMuted(t.id) ? swSvg.mute : ''}<span class="arr">›</span>`).replace('<button class="row"', `<button class="row" style="flex:1;min-width:0;border-radius:0"`);
  return `<div class="swp ${open ? 'act' : ''}" data-id="${esc(t.id)}"><button class="swA l" ${on(() => swipeDo(t.id, rd))}>${rd}</button><button class="swA r ${la === 'Delete' ? 'del' : ''}" ${on(() => swipeDo(t.id, la))}>${la}</button><div class="swR" style="transform:translateX(${x}px)">${rowH}<button class="swM" aria-label="More" ${on(() => rowMenu(t.id))}>…</button></div></div>`;
}
(function () {
  const st = document.createElement('style');
  st.textContent = `.swp{position:relative;overflow:hidden;border-bottom:1px solid #f0f1f3;touch-action:pan-y}.swp:last-child{border-bottom:0}
.swR{position:relative;z-index:1;background:#fff;display:flex;align-items:center;transition:transform .18s ease;will-change:transform}
.swR.drag{transition:none}
.swR .row .m{min-width:0}.swR .row .m b,.swR .row .m small{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.swR .row{border-bottom:0!important}
.swA{display:none;position:absolute;top:0;bottom:0;width:88px;border:0;text-align:center;padding:0;color:#fff;font-weight:600;font-size:14px;z-index:0}
.swA.l{left:0;background:#2563eb}.swA.r{right:0;background:#6b7280}.swA.r.del{background:#dc2626}
.swM{display:none;flex:none;width:36px;height:36px;margin-right:8px;border:0;background:none;font-size:20px;color:#6b7280;border-radius:18px}
.swp.act .swA{display:block}
@media (hover:hover) and (pointer:fine){.swM{display:block;visibility:hidden}.swp:hover .swM,.swp.act .swM{visibility:visible}.swM:hover{background:#f3f4f6}}
.phone .swM{display:none!important}`;
  document.head.appendChild(st);
  let drag = null, justDragged = false;
  document.addEventListener('pointerdown', (e) => { if (S.swOpen && !e.target.closest('.swA') && !e.target.closest('.swp.act')) { S.swOpen = null; render(); return; } }, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && S.swOpen) { S.swOpen = null; render(); } });
  document.addEventListener('contextmenu', (e) => { const w = e.target.closest('.swp'); if (!w) return; e.preventDefault(); rowMenu(w.dataset.id); render(); });
  document.addEventListener('pointerdown', (e) => {
    const r = e.target.closest('.swR'); if (!r || e.target.closest('.swM')) return;
    const base = (r.style.transform.match(/-?\d+/) || [0])[0] * 1;
    drag = { r, id: r.parentElement.dataset.id, x0: e.clientX, y0: e.clientY, base, dx: 0, live: false };
  }, true);
  document.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x0, dy = e.clientY - drag.y0;
    if (!drag.live) { if (Math.abs(dx) < 8 || Math.abs(dx) < Math.abs(dy)) { if (Math.abs(dy) > 10) drag = null; return; } drag.live = true; drag.r.classList.add('drag'); drag.r.parentElement.classList.add('act'); }
    drag.dx = dx; const x = Math.max(-140, Math.min(140, drag.base + dx));
    drag.r.style.transform = `translateX(${x}px)`; e.preventDefault();
  }, { passive: false, capture: true });
  const end = () => {
    if (!drag) return; const d = drag; drag = null;
    if (!d.live) return;
    justDragged = true; setTimeout(() => { justDragged = false; }, 50);
    d.r.classList.remove('drag');
    const x = d.base + d.dx, t = findT(d.id);
    if (x > 150 - 10 && t) return swipeDo(d.id, unreadOf2(t) ? 'Read' : 'Unread');
    S.swOpen = x > 44 ? { id: d.id, side: 'l' } : x < -44 ? { id: d.id, side: 'r' } : null;
    render();
  };
  document.addEventListener('pointerup', end, true);
  document.addEventListener('pointercancel', end, true);
  document.addEventListener('click', (e) => {
    if (justDragged && e.target.closest('.swp')) { e.stopPropagation(); e.preventDefault(); return; }
    if (S.swOpen && e.target.closest('.swR')) { e.stopPropagation(); e.preventDefault(); S.swOpen = null; render(); }
  }, true);
})();
// Chat list: wrap each chat row; group pages share the same mute state
const _chat3 = SCR.chat;
SCR.chat = () => {
  const sp = _chat3();
  const ids = threadList().map((t) => t.id);
  // re-render rows with swipe wrappers: match each row by its title in order of appearance
  const rows = sp.body.split('<button class="row"');
  let out = rows[0];
  for (let i = 1; i < rows.length; i++) {
    const html = '<button class="row"' + rows[i], end = html.indexOf('</button>') + 9, rowHtml = html.slice(0, end), rest = html.slice(end);
    const title = (rowHtml.match(/<b[^>]*>([^<]*)<\/b>/) || [])[1], t = title && threadList().find((x) => esc(x.title) === title && ids.includes(x.id));
    out += t ? swipeWrap(t, rowHtml) + rest : rowHtml + rest;
  }
  sp.body = out.replace(/<div class="list">(?=<div class="swp")/g, '<div class="list" style="padding:0;overflow:hidden">');
  sp.note = (sp.note || '') + ' Swipe a chat right for Read / Unread, left for Delete (1:1s, questions, past groups: hides it until a new message) or Mute (groups you’re in; you can’t leave while booked). On the website the same actions are in the … menu.';
  return sp;
};

chatUnread = function () { return threadList().filter((t) => !t.past && !isMuted(t.id)).reduce((n, t) => n + unreadOf2(t), 0); };
