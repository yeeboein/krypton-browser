'use strict';
const { contextBridge, ipcRenderer, webFrame } = require('electron');

// ---- web pages: a few small compatibility touches. Krypton does not alter what it says it is: this script only reaches the main page,
//      not embedded frames or workers, so anything changed here would contradict them and bot checks (Cloudflare) read that as tampering.
//      and answer background ("conditional") passkey requests with "not available" so no Windows passkey prompt
//      pops up when you click an email box. Clicking an explicit "Use a passkey" button still works.
if (location.protocol === 'https:' || location.protocol === 'http:') {
  webFrame.executeJavaScript(`(() => { try {
    const ch = window.chrome || {};
    if (!ch.app) ch.app = { isInstalled: false, InstallState: { DISABLED: 'disabled', INSTALLED: 'installed', NOT_INSTALLED: 'not_installed' }, RunningState: { CANNOT_RUN: 'cannot_run', READY_TO_RUN: 'ready_to_run', RUNNING: 'running' } };
    if (!ch.csi) ch.csi = function () { return { onloadT: Date.now(), startE: Date.now(), pageT: performance.now(), tran: 15 }; };
    if (!ch.loadTimes) ch.loadTimes = function () { const t = performance.timing; return { requestTime: t.navigationStart / 1000, startLoadTime: t.navigationStart / 1000, commitLoadTime: t.responseStart / 1000, finishDocumentLoadTime: t.domContentLoadedEventEnd / 1000, finishLoadTime: t.loadEventEnd / 1000, firstPaintTime: 0, firstPaintAfterLoadTime: 0, navigationType: 'Other', wasFetchedViaSpdy: true, wasNpnNegotiated: true, npnNegotiatedProtocol: 'h2', wasAlternateProtocolAvailable: false, connectionInfo: 'h2' }; };
    if (!window.chrome) Object.defineProperty(window, 'chrome', { configurable: true, writable: true, value: ch });
    if (window.PublicKeyCredential) PublicKeyCredential.isConditionalMediationAvailable = () => Promise.resolve(false);
    const cc = navigator.credentials;
    if (cc && cc.get) { const g = cc.get.bind(cc); cc.get = function (o) { if (o && o.publicKey && o.mediation === 'conditional') return Promise.reject(new DOMException('The operation is not allowed.', 'NotAllowedError')); return g(o); }; }
  } catch (e) {} })();`);
}

// ---- keyboard: the page gets every key first. Only keys it leaves unhandled (not preventDefault-ed) become browser shortcuts,
//      so Canva's Ctrl+D, Docs' Ctrl+F, etc. keep working. Synthetic events from the page are ignored (isTrusted).
addEventListener('keydown', (e) => {
  if (!e.isTrusted) return;
  const fn = /^F\d+$/.test(e.key);
  if (!(e.ctrlKey || e.altKey || fn)) return;
  setTimeout(() => { if (!e.defaultPrevented) ipcRenderer.send('page:key', { key: e.key, ctrl: e.ctrlKey, shift: e.shiftKey, alt: e.altKey }); }, 0);
}, true);

// ---- internal snw:// pages get a small, allow-listed API. Web pages never do.
if (location.protocol === 'snw:') {
  contextBridge.exposeInMainWorld('snw', {
    invoke: (cmd, arg) => ipcRenderer.invoke('snw', String(cmd), arg)
  });
}

// ---- web pages: detect login forms and password submits (main process decides what to do)
if (location.protocol === 'https:') {
  const userBefore = (pw) => {
    const all = [...document.querySelectorAll('input')]; const i = all.indexOf(pw);
    for (let k = i - 1; k >= 0; k--) {
      const t = (all[k].type || 'text').toLowerCase();
      if (['text', 'email', 'tel'].includes(t) && all[k].value) return all[k].value;
    }
    return '';
  };
  let last = '';
  const capture = () => {
    const pw = [...document.querySelectorAll('input[type=password]')].find(p => p.value);
    if (!pw) return;
    const payload = { username: userBefore(pw), password: pw.value };
    const sig = payload.username + '\u0000' + payload.password;
    if (sig === last) return; last = sig;
    ipcRenderer.send('page:credentials', payload);
  };
  addEventListener('submit', capture, true);
  addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target && e.target.type === 'password') capture(); }, true);
  addEventListener('click', (e) => { const b = e.target && e.target.closest && e.target.closest('button,input[type=submit],[role=button]'); if (b) capture(); }, true);

  let t = null, state = null;
  const probe = () => {
    t = null; const has = !!document.querySelector('input[type=password]');
    if (has !== state) { state = has; ipcRenderer.send('page:hasLogin', has); }
  };
  const schedule = () => { if (!t) t = setTimeout(probe, 400); };
  addEventListener('DOMContentLoaded', () => { probe(); new MutationObserver(schedule).observe(document.documentElement, { childList: true, subtree: true }); });
}

// ---- "Hide ads and distracting elements": click something on a page and it stays gone on that site.
//      Runs apart from the page's own scripts, which cannot see or call any of it.
if (location.protocol === 'https:' || location.protocol === 'http:') {
  let cssKeys = [], picking = null, anim = true, holdUntil = 0, leaving = [], latest = null;
  const apply = (items) => {
    const old = cssKeys;
    cssKeys = items.map((i) => webFrame.insertCSS(i.sel + '{display:none!important}', { cssOrigin: 'user' }));   // one each, so a stale rule harms no other
    old.forEach((k) => webFrame.removeInsertedCSS(k));
  };
  const moving = () => anim && !matchMedia('(prefers-reduced-motion: reduce)').matches;
  ipcRenderer.invoke('hide:list').then((r) => { anim = r.anim; if (r.items.length) apply(r.items); }).catch(() => {});
  ipcRenderer.on('hide:set', (_e, items) => {
    latest = items;
    setTimeout(() => { apply(latest); leaving.splice(0).forEach((a) => a.cancel()); }, Math.max(0, holdUntil - Date.now()));   // after the effect has played
  });

  const only = (s) => { try { return document.querySelectorAll(s).length === 1; } catch { return false; } };
  const steady = (s) => !!s && s.length < 60 && !/[{}<;@]/.test(s) && !/\d{4,}|[0-9a-f]{8,}|^(css|sc|jsx)-/i.test(s);   // generated names change on every visit
  function selectorFor(el) {
    const path = [];
    for (let n = el; n && n !== document.body && n !== document.documentElement; n = n.parentElement) {
      const tag = CSS.escape(n.localName);
      if (steady(n.id) && only('#' + CSS.escape(n.id))) { path.unshift('#' + CSS.escape(n.id)); return path.join('>'); }
      for (const a of ['data-testid', 'data-ad-slot', 'aria-label']) {
        const v = n.getAttribute(a), s = v && v.length < 80 ? `${tag}[${a}="${CSS.escape(v)}"]` : '';
        if (s && only(s)) { path.unshift(s); return path.join('>'); }
      }
      let part = tag + [...n.classList].filter(steady).slice(0, 2).map((c) => '.' + CSS.escape(c)).join('');
      const same = n.parentElement ? [...n.parentElement.children].filter((c) => c.localName === n.localName) : [];
      if (same.length > 1) part += `:nth-of-type(${same.indexOf(n) + 1})`;
      path.unshift(part);
      if (only(path.join('>'))) return path.join('>');
    }
    return 'body>' + path.join('>');
  }
  function labelFor(el) {
    const text = (el.innerText || el.getAttribute('alt') || el.getAttribute('aria-label') || el.title || '').replace(/\s+/g, ' ').trim();
    if (text) return text.slice(0, 70);
    return { img: 'A picture', iframe: 'An embedded box (often an ad)', video: 'A video', svg: 'An icon' }[el.localName] || 'A ' + el.localName + ' box';
  }

  function make(tag, style, parent) {
    const e = document.createElement(tag);
    Object.assign(e.style, { all: 'initial', position: 'fixed', zIndex: '2147483647', boxSizing: 'border-box' }, style);
    (parent || document.documentElement).appendChild(e);
    return e;
  }
  const under = (x, y) => document.elementsFromPoint(x, y).find((e) => e !== document.documentElement && e !== document.body && !picking.ours.includes(e));
  function outline(el) {
    const s = picking.box.style;
    if (!el) { s.opacity = '0'; return; }
    const r = el.getBoundingClientRect();
    Object.assign(s, { opacity: '1', left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
  }
  function sparkle(r) {
    for (let i = 0; i < 18; i++) {
      const size = 4 + Math.random() * 6;
      const p = make('div', { width: size + 'px', height: size + 'px', borderRadius: '50%', pointerEvents: 'none', background: ['#1e5fd8', '#12a8a0', '#8b5cf6', '#f5c518'][i % 4],
        left: r.left + Math.random() * r.width + 'px', top: r.top + Math.random() * r.height + 'px' });
      p.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: `translate(${(Math.random() - .5) * 110}px,${-20 - Math.random() * 90}px) scale(.2)` }],
        { duration: 500 + Math.random() * 350, easing: 'cubic-bezier(.2,.7,.3,1)', fill: 'forwards' }).onfinish = () => p.remove();
      setTimeout(() => p.remove(), 1200);
    }
  }
  function hide(el) {
    const sel = selectorFor(el), label = labelFor(el);
    outline(null);
    if (moving()) {
      holdUntil = Date.now() + 450;
      sparkle(el.getBoundingClientRect());
      leaving.push(el.animate([{ opacity: 1, transform: 'none', filter: 'blur(0px)' }, { opacity: 0, transform: 'scale(.86) translateY(-16px)', filter: 'blur(12px)' }],
        { duration: 420, easing: 'cubic-bezier(.4,0,.2,1)', fill: 'forwards' }));
    }
    ipcRenderer.send('hide:add', { sel, label });      // saved at once, so pressing Done quickly loses nothing
  }
  function stop() {
    if (!picking) return;
    picking.ours.forEach((e) => e.remove()); picking = null;
    ipcRenderer.send('hide:done');
  }
  ipcRenderer.on('hide:start', (_e, o) => {
    anim = o.anim; if (picking) return;
    const cover = make('div', { inset: '0', cursor: 'crosshair', background: 'transparent' });
    const box = make('div', { border: '2px solid #12a8a0', background: 'rgba(18,168,160,.18)', borderRadius: '6px', pointerEvents: 'none', opacity: '0', transition: moving() ? 'all .12s ease-out' : 'none' });
    const bar = make('div', { left: '50%', bottom: '18px', transform: 'translateX(-50%)', display: 'flex', alignItems: 'center', gap: '14px', padding: '10px 12px 10px 18px', borderRadius: '999px',
      background: '#111827', color: '#fff', font: '600 13px "Segoe UI",system-ui,sans-serif', boxShadow: '0 8px 30px rgba(0,0,0,.35)', whiteSpace: 'nowrap' });
    make('span', { position: 'static', color: '#fff', font: 'inherit' }, bar).textContent = 'Click anything to hide it · Esc to finish';
    const done = make('button', { position: 'static', cursor: 'pointer', padding: '6px 14px', borderRadius: '999px', background: '#12a8a0', color: '#fff', font: 'inherit' }, bar);
    done.textContent = 'Done';
    picking = { cover, box, done, ours: [cover, box, bar, done, ...bar.children] };
  });
  // registered before any page script, so while picking the page never hears the clicks
  for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click', 'auxclick', 'dblclick', 'contextmenu', 'pointermove', 'keydown']) {
    addEventListener(type, (e) => {
      if (!picking) return;
      if (type === 'keydown') { if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); stop(); } return; }
      e.preventDefault(); e.stopImmediatePropagation();
      if (!e.isTrusted) return;
      if (e.target === picking.done) { if (type === 'click') stop(); return; }
      if (picking.ours.includes(e.target) && e.target !== picking.cover) return;
      if (type === 'pointermove') outline(under(e.clientX, e.clientY));
      if (type === 'click') { const el = under(e.clientX, e.clientY); if (el) hide(el); }
    }, true);
  }
}

// ---- tell the browser once you have typed into a form, so the memory saver never puts that tab to sleep and loses it
addEventListener('input', (e) => {
  const t = e.target;
  if (e.isTrusted && t && (t.isContentEditable || /^(textarea|input|select)$/i.test(t.localName))) ipcRenderer.send('page:typed');
}, true);
