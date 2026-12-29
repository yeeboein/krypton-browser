'use strict';
const $ = (s) => document.querySelector(s);
const send = (c, a) => window.snwUI.send(c, a);
let S = null, addrTab = 0;

const rectOf = (el) => { const r = el.getBoundingClientRect(); return { x: r.left, y: r.bottom + 4 }; };
const X = '<svg viewBox="0 0 16 16"><path d="M4 4l8 8M12 4l-8 8"/></svg>';

const moving = () => S && S.anim && !matchMedia('(prefers-reduced-motion: reduce)').matches;
const GONE = { maxWidth: '0px', minWidth: '0px', flexBasis: '0px', paddingLeft: '0px', paddingRight: '0px', marginLeft: '-2px', opacity: 0 };
const EASE = { duration: 220, easing: 'cubic-bezier(.2,.8,.2,1)' };
const tabEls = new Map();          // tabs keep their element between updates, so they can move smoothly
let drawn = false;

function makeTab(id) {
  const d = document.createElement('div');
  const fav = document.createElement('span'); fav.className = 'fav';
  const tt = document.createElement('span'); tt.className = 'ttl';
  const cl = document.createElement('button'); cl.className = 'x nd'; cl.innerHTML = X;
  cl.onclick = (e) => { e.stopPropagation(); send('close', id); };
  d.onmousedown = (e) => { if (e.button === 1) { e.preventDefault(); send('close', id); } };
  d.onpointerdown = (e) => { if (e.button === 0 && !e.target.closest('.x')) drag = { id, x: e.screenX, y: e.screenY, pointer: e.pointerId, moved: false }; };
  d.onclick = () => send('activate', id);
  d.dataset.id = id;
  d.append(fav, tt, cl);
  return d;
}

function renderTabs(s) {
  const tabs = $('#tabs'), live = new Set(s.tabs.map(x => x.id));
  for (const [id, d] of tabEls) {          // closed tabs shrink away
    if (live.has(id)) continue;
    tabEls.delete(id);
    if (!moving()) { d.remove(); continue; }
    d.className = 'tab leaving' + (d.classList.contains('private') ? ' private' : '');
    d.animate([{}, GONE], { ...EASE, fill: 'forwards' }).onfinish = () => d.remove();
    setTimeout(() => d.remove(), 600);          // a hidden window does not finish animations
  }
  let at = tabs.firstChild;
  for (const x of s.tabs) {
    let d = tabEls.get(x.id); const fresh = !d;
    if (fresh) { d = makeTab(x.id); tabEls.set(x.id, d); }
    d.className = 'tab' + (x.id === s.activeId ? ' active' : '') + (x.loading ? ' loading' : '') + (x.priv ? ' private' : '') + (x.asleep ? ' asleep' : '');
    d.title = x.asleep ? 'Asleep to save memory. Click to wake it.' : '';
    const [fav, tt] = d.children;
    const icon = x.favicon && x.favicon.startsWith('data:image/') ? x.favicon : '', letter = (x.title || '?').trim().charAt(0).toUpperCase();
    if (fav.dataset.v !== (icon || letter)) {
      fav.dataset.v = icon || letter; fav.textContent = icon ? '' : letter;
      if (icon) { const im = document.createElement('img'); im.src = icon; fav.appendChild(im); }
    }
    tt.textContent = x.title || 'New tab';
    while (at && at.classList.contains('leaving')) at = at.nextSibling;
    if (d === at) at = at.nextSibling; else tabs.insertBefore(d, at);
    if (fresh && drawn && moving()) d.animate([GONE, {}], EASE);
  }
  drawn = true;
}

function render(s) {
  S = s;
  const r = document.documentElement.style, t = s.theme;
  r.setProperty('--c1', t.c1); r.setProperty('--c2', t.c2); r.setProperty('--c3', t.c3); r.setProperty('--c4', t.c4); r.setProperty('--angle', t.angle + 'deg');

  document.documentElement.classList.toggle('anim', !!s.anim);
  renderTabs(s);

  $('#back').disabled = !s.canBack; $('#fwd').disabled = !s.canFwd;
  $('#rl').innerHTML = s.loading ? '<path d="M4 4l8 8M12 4l-8 8"/>' : '<path d="M13 8a5 5 0 1 1-1.6-3.7M13 2.5v3h-3"/>';
  $('#engName').textContent = s.engine.name; $('#engBadge').textContent = s.engine.name.charAt(0);
  const addr = $('#addr');          // the bar keeps "focus" after you click into the page, so only hold it back while you are really typing in the same tab
  if (s.activeId !== addrTab || document.activeElement !== addr || !document.hasFocus()) addr.value = s.url;
  addrTab = s.activeId;
  const sec = $('#sec'); sec.className = s.secure; sec.title = s.secure === 'secure' ? 'Encrypted connection (HTTPS)' : s.secure === 'insecure' ? 'Not secure: this page is not encrypted' : 'Krypton Browser page';
  $('#star').classList.toggle('on', s.bookmarked);
  const key = $('#key'); key.style.display = (s.hasLogin || s.loginMatches) ? '' : 'none'; key.classList.toggle('match', s.loginMatches > 0); key.title = s.locked ? 'Unlock vault to use saved logins' : 'Saved logins';
  $('#mode').hidden = !s.streaming;
  const dls = $('#dls'); dls.hidden = !s.downloads; dls.classList.toggle('busy', !!(s.downloads && s.downloads.active));
  const tor = $('#tor'); tor.classList.toggle('on', s.torOn);
  tor.querySelector('span').textContent = 'Private mode (with Tor)' + (s.torOn ? ': on' + (s.torStatus && s.torStatus !== 'Connected to Tor' ? ' \u00b7 ' + s.torStatus.replace(/^Connecting to Tor /, '') : '') : ': off');
  tor.title = s.torOn ? 'Your internet provider sees only that you use Tor' : 'Off: you are on a direct connection';
  const cnt = $('#cnt'); cnt.textContent = s.blocked ? (s.blocked > 99 ? '99+' : s.blocked) : '';
  $('#shield').title = s.blocked ? s.blocked + ' trackers blocked on this page' : 'Privacy';
  $('#maxbtn').innerHTML = s.maximized ? '<svg viewBox="0 0 16 16"><rect x="3.5" y="5.5" width="7" height="7"/><path d="M6 5.5v-2h6.5v6.5h-2"/></svg>' : '<svg viewBox="0 0 16 16"><rect x="3.5" y="3.5" width="9" height="9"/></svg>';

  const ex = $('#exts'); ex.textContent = '';
  for (const e of s.extensions || []) {
    const b = document.createElement('button'); b.className = 'ext'; b.title = e.name;
    if (e.icon) { const im = document.createElement('img'); im.src = e.icon; b.appendChild(im); } else b.textContent = e.name.charAt(0);
    b.onclick = () => { const r = b.getBoundingClientRect(); send('ext-popup', { id: e.id, rect: { x: r.right, y: r.bottom + 4 } }); };
    b.oncontextmenu = (ev) => { ev.preventDefault(); const r = b.getBoundingClientRect(); send('ext-menu', { id: e.id, rect: { x: r.left, y: r.bottom + 4 } }); };
    ex.appendChild(b);
  }
  $('#extStatus').textContent = s.extStatus || '';

  const bms = $('#bms'); bms.classList.toggle('show', !!s.bookmarks); bms.textContent = '';
  if (s.bookmarks) {
    if (!s.bookmarks.length) { const h = document.createElement('span'); h.className = 'hint'; h.textContent = 'Click the star to bookmark a page'; bms.appendChild(h); }
    for (const b of s.bookmarks) {
      const el = document.createElement('button'); el.className = 'bm'; el.textContent = b.title; el.title = b.url;
      el.onclick = () => send('bm-open', b.id);
      el.oncontextmenu = (e) => { e.preventDefault(); send('bm-menu', { id: b.id, rect: { x: e.clientX, y: e.clientY } }); };
      bms.appendChild(el);
    }
  }
  const sb = $('#savebar'); sb.classList.toggle('show', !!s.saveBar);
  if (s.saveBar) $('#saveTxt').textContent = (s.saveBar.kind === 'update' ? 'Update the saved password for ' : 'Save the password for ') + s.saveBar.host + (s.saveBar.username ? ' (' + s.saveBar.username + ')' : '') + '? It will be stored encrypted.';
  $('#find').classList.toggle('show', s.findOpen);
}

$('#back').onclick = () => send('back'); $('#fwd').onclick = () => send('forward');
$('#reload').onclick = () => send('reload');
$('#newtab').onclick = () => send('newtab');
$('#engine').onclick = () => send('engine-menu', rectOf($('#engine')));
$('#menu').onclick = () => { const r = $('#menu').getBoundingClientRect(); send('main-menu', { x: r.right - 250, y: r.bottom + 4 }); };
$('#star').onclick = () => send('bookmark');
$('#dls').onclick = () => send('dl-toggle');
$('#key').onclick = () => send('fill-menu', rectOf($('#key')));
$('#tor').onclick = () => send('tor-click');
$('#shield').onclick = () => { const r = $('#shield').getBoundingClientRect(); send('privacy-panel', { x: r.right, y: r.bottom + 4 }); };
document.querySelectorAll('[data-win]').forEach(b => b.onclick = () => send('win', b.dataset.win));
$('#saveYes').onclick = () => send('savebar', 'save'); $('#saveNever').onclick = () => send('savebar', 'never'); $('#saveNo').onclick = () => send('savebar', 'dismiss');

// drag a tab out of the window to give it its own; drop it on another window to move it there
let drag = null;
addEventListener('pointermove', (e) => {
  if (!drag || drag.moved || Math.hypot(e.screenX - drag.x, e.screenY - drag.y) < 8) return;
  drag.moved = true; $('#tabs').setPointerCapture(drag.pointer); document.body.style.cursor = 'grabbing';
});
const endDrag = (e) => { const d = drag; drag = null; document.body.style.cursor = ''; if (d && d.moved && e.type === 'pointerup') send('tab-drop', d.id); };
addEventListener('pointerup', endDrag); addEventListener('pointercancel', endDrag);

// holding a file over a tab brings that tab forward, so you can drop the file onto its page
let spring = null;
const cancelSpring = () => { if (spring) clearTimeout(spring.timer); spring = null; };
addEventListener('dragover', (e) => {
  if (!e.dataTransfer || ![...e.dataTransfer.types].includes('Files')) return;
  e.preventDefault(); e.dataTransfer.dropEffect = 'none';          // the toolbar itself never takes the file
  const at = e.target.nodeType === 1 ? e.target : e.target.parentElement, tab = at && at.closest('.tab'), id = tab ? +tab.dataset.id : 0;
  if (!id || (S && id === S.activeId)) return cancelSpring();
  if (spring && spring.id === id) return;
  cancelSpring(); spring = { id, timer: setTimeout(() => { spring = null; send('activate', id); }, 500) };
});
addEventListener('dragleave', (e) => { if (!e.relatedTarget) cancelSpring(); });
addEventListener('drop', (e) => { e.preventDefault(); cancelSpring(); });

const addr = $('#addr');
addr.addEventListener('keydown', (e) => { if (e.key === 'Enter') { send('go', addr.value); addr.blur(); } else if (e.key === 'Escape') { addr.value = S ? S.url : ''; addr.blur(); } });
addr.addEventListener('focus', () => addr.select());
addr.addEventListener('blur', () => { if (S) addr.value = S.url; });

const fq = $('#findq');
fq.addEventListener('input', () => send('find', { text: fq.value }));
fq.addEventListener('keydown', (e) => { if (e.key === 'Enter') send('find', { text: fq.value, forward: !e.shiftKey, next: true }); if (e.key === 'Escape') send('find-close'); });
$('#fnext').onclick = () => send('find', { text: fq.value, forward: true, next: true });
$('#fprev').onclick = () => send('find', { text: fq.value, forward: false, next: true });
$('#fclose').onclick = () => send('find-close');

window.snwUI.on('state', render);
window.snwUI.on('focus-address', () => { addr.focus(); addr.select(); });
window.snwUI.on('focus-find', () => { fq.focus(); fq.select(); });
send('ready');
