'use strict';
const $ = (s) => document.querySelector(s);
const send = (c, a) => window.snwUI.send(c, a);
let state = { items: [], auto: false }, hideTimer = 0, over = false, height = 0;

const size = (n) => { if (!n) return '0 KB'; const u = ['KB', 'MB', 'GB']; let v = n / 1024, i = 0; while (v >= 1024 && i < 2) { v /= 1024; i++; } return (v < 10 ? v.toFixed(1) : Math.round(v)) + ' ' + u[i]; };
function status(d) {
  if (d.state === 'completed') return 'Done · ' + size(d.got);
  if (d.state === 'cancelled') return 'Cancelled';
  if (d.state === 'interrupted') return 'Failed';
  if (d.paused) return 'Waiting for your OK';
  return size(d.got) + (d.total ? ' of ' + size(d.total) : '');
}
function button(label, cmd, id) { const b = document.createElement('button'); b.textContent = label; b.onclick = () => send(cmd, id); return b; }

function render(s) {
  state = s;
  document.documentElement.classList.toggle('noanim', s.anim === false);
  const list = $('#list'), top = list.scrollTop; list.textContent = '';
  if (!s.items.length) { const e = document.createElement('div'); e.className = 'empty'; e.textContent = 'No downloads yet'; list.appendChild(e); }
  for (const d of s.items) {
    const el = document.createElement('div'); el.className = 'item';
    const name = document.createElement('div'); name.className = 'name'; name.textContent = d.name; name.title = d.path;
    const sub = document.createElement('div'); sub.className = 'sub' + (d.state === 'interrupted' || d.paused ? ' bad' : ''); sub.textContent = status(d);
    el.append(name, sub);
    if (d.state === 'completed') {
      el.draggable = true; el.title = 'Drag into a folder or onto a page';
      el.ondragstart = (e) => { e.preventDefault(); send('dl-drag', d.id); };
    }
    const acts = document.createElement('div'); acts.className = 'acts';
    if (d.state === 'progressing') {
      const bar = document.createElement('div'); bar.className = 'bar' + (d.total ? '' : ' unknown'); const fill = document.createElement('i');
      if (d.total) fill.style.width = Math.min(100, d.got / d.total * 100) + '%';
      bar.appendChild(fill); el.appendChild(bar); acts.append(button('Cancel', 'dl-cancel', d.id));
    } else if (d.state === 'completed') {
      if (!d.risky) acts.append(button('Open', 'dl-open', d.id));     // files that can run code are never started from here
      acts.append(button('Show in folder', 'dl-folder', d.id));
    }
    el.appendChild(acts); list.appendChild(el);
  }
  list.scrollTop = top;
  fit(); autoHide();
}
function fit() {
  const h = Math.ceil($('#head').offsetHeight + $('#list').scrollHeight + $('#manager').offsetHeight + 10);
  if (h !== height) { height = h; send('dl-size', h); }
}
// a panel that opened by itself also leaves by itself once everything has finished and the mouse is elsewhere
function autoHide() {
  clearTimeout(hideTimer);
  if (state.auto && !over && state.items.length && state.items.every(d => d.state !== 'progressing')) hideTimer = setTimeout(() => send('dl-close'), 7000);
}
addEventListener('mouseover', () => { over = true; clearTimeout(hideTimer); });
document.documentElement.addEventListener('mouseleave', () => { over = false; autoHide(); });
addEventListener('keydown', (e) => { if (e.key === 'Escape') send('dl-close'); });
$('#manager').onclick = () => send('dl-manager');
$('#close').onclick = () => send('dl-close');
$('#clear').onclick = () => send('dl-clear');
window.snwUI.on('downloads', render);
send('dl-ready');
