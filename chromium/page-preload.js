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
