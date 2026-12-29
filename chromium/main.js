'use strict';
const electron = require('electron');
const { app, BaseWindow, BrowserWindow, WebContentsView, ipcMain, session, protocol, Menu, safeStorage, dialog, shell, powerMonitor, nativeImage, clipboard, nativeTheme } = electron;
const components = electron.components; // only present in the Widevine-capable Chromium build
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { spawn, execFile } = require('child_process');
const { Vault } = require('./vault');
const extmgr = require('./extensions');
const openfiles = require('./openfiles');
const defaultBrowser = require('./default-browser');
const importer = require('./importer');
const suggest = require('./suggest');
const filecheck = require('./filecheck');
const { ElectronChromeExtensions } = require('electron-chrome-extensions');
const trackers = require('./trackers');
const { Hidden } = require('./hider');
const { Blocker, LISTS: BLOCK_LISTS, site: siteOf, DOM: DOMAIN_RE } = require('./blocker');

// ------------------------------------------------------------------ constants
const PRIVATE = process.argv.includes('--snw-private');          // private mode: Tor on, nothing written to disk
const PARTITION = PRIVATE ? 'snw-private' : fs.existsSync(path.join(process.resourcesPath, 'streaming')) ? 'snw-bigscreen' : 'persist:snw';   // Streaming Mode: memory only
const HOME = 'snw://app/';
const PAGES = path.join(__dirname, 'pages');
const PRELOAD_PAGE = path.join(__dirname, 'page-preload.js');
const PRELOAD_UI = path.join(__dirname, 'ui-preload.js');
const ICON = path.join(__dirname, 'assets', 'logo.png');
const LINUX = process.platform === 'linux';
const BIG_ICO = path.join(__dirname, 'assets', LINUX ? 'logo-bigscreen.png' : 'bigscreen.ico');
const ICO = fs.existsSync(path.join(process.resourcesPath, 'streaming')) ? { colour: BIG_ICO, light: BIG_ICO, dark: BIG_ICO } : LINUX ? { colour: path.join(__dirname, 'assets', 'logo.png'), light: path.join(__dirname, 'assets', 'logo-light.png'), dark: path.join(__dirname, 'assets', 'logo-dark.png') }
  : { colour: path.join(__dirname, 'assets', 'snwleopard.ico'), light: path.join(__dirname, 'assets', 'snwleopard-light.ico'), dark: path.join(__dirname, 'assets', 'snwleopard-dark.ico') };
const TAB_H = 38, BAR_H = 46, BM_H = 32, SAVE_H = 44, FIND_H = 42;
const TOR_PORT = 9250;
const CHROME_MAJOR = String(process.versions.chrome).split('.')[0];
const UA = `Mozilla/5.0 (${LINUX ? 'X11; Linux x86_64' : 'Windows NT 10.0; Win64; x64'}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${CHROME_MAJOR}.0.0.0 Safari/537.36`;
app.userAgentFallback = UA;       // embedded frames from other sites and service workers use this, not the per-tab setting

const ENGINES = {
  duckduckgo: ['DuckDuckGo', 'https://duckduckgo.com/?q=%s'],
  brave: ['Brave Search', 'https://search.brave.com/search?q=%s'],
  startpage: ['Startpage', 'https://www.startpage.com/do/search?q=%s'],
  google: ['Google', 'https://www.google.com/search?q=%s'],
  ecosia: ['Ecosia', 'https://www.ecosia.org/search?q=%s'],
  youtube: ['YouTube', 'https://www.youtube.com/results?search_query=%s'],
  wikipedia: ['Wikipedia', 'https://en.wikipedia.org/w/index.php?search=%s']
};
const DEFAULTS = {
  engine: 'duckduckgo', c1: '#1e5fd8', c2: '#12a8a0', c3: '#5b6b7f', c4: '#ffffff', angle: 135,
  httpsOnly: true, blockTrackers: true, stripParams: true, block3p: true, showBookmarks: false, clearOnExit: true, icon: 'auto', animations: true, memorySaver: true
};
const TRACKERS = ('doubleclick.net googlesyndication.com googleadservices.com adservice.google.com google-analytics.com scorecardresearch.com quantserve.com ' +
  'adnxs.com criteo.com criteo.net taboola.com outbrain.com hotjar.com mixpanel.com amplitude.com fullstory.com mouseflow.com crazyegg.com adsrvr.org ' +
  'rubiconproject.com pubmatic.com openx.net casalemedia.com 2mdn.net moatads.com adsafeprotected.com demdex.net omtrdc.net everesttech.net bluekai.com ' +
  'krxd.net agkn.com rlcdn.com tapad.com bidswitch.net smartadserver.com yieldmo.com sharethrough.com teads.tv amazon-adsystem.com ads-twitter.com ' +
  'px.ads.linkedin.com snap.licdn.com bat.bing.com clarity.ms analytics-sg.tiktok.com ct.pinterest.com adsymptotic.com mathtag.com liadm.com id5-sync.com ' +
  'sitescout.com contextweb.com adform.net serving-sys.com turn.com exelator.com eyeota.net 3lift.com indexww.com media.net advertising.com').split(' ');
const RISKY_EXT = /\.(exe|msi|bat|cmd|ps1|vbs|vbe|js|jse|jar|scr|com|lnk|hta|reg|msix|appx)$/i;

// Krypton Streaming Mode: a second copy built for protected video. It keeps its own profile and does not open local files or act as a browser.
const STREAMING = fs.existsSync(path.join(process.resourcesPath, 'streaming'));

// ------------------------------------------------------------------ process-level setup (before ready)
app.setName('Krypton Browser');
const APP_ID = process.env.SNW_DATA ? 'Krypton.Browser.test' : 'Krypton.Browser';
app.setAppUserModelId(APP_ID);
// Window managers such as i3 or Hyprland are not recognised by Chromium, which would then fall back to an unprotected key store.
if (LINUX && !/kde/i.test(process.env.XDG_CURRENT_DESKTOP || '')) app.commandLine.appendSwitch('password-store', 'gnome-libsecret');
if (process.env.SNW_DATA) app.setPath('userData', process.env.SNW_DATA);
else if (STREAMING) app.setPath('userData', path.join(app.getPath('appData'), 'Krypton Streaming'));
else {                                            // saved data from before the rename (Krypton Browser) moves across once
  const appData = app.getPath('appData'), oldDir = path.join(appData, 'snwleopard'); let dataDir = path.join(appData, 'Krypton Browser');
  if (fs.existsSync(path.join(oldDir, 'vault.snw'))) {
    try {                                           // never delete: anything already under the new name is set aside
      if (fs.existsSync(dataDir)) fs.renameSync(dataDir, dataDir + ' (before move ' + Date.now() + ')');
      fs.renameSync(oldDir, dataDir);
    } catch { dataDir = oldDir; }
  }
  app.setPath('userData', dataDir);
}
// Private mode: decided before Chromium starts, so no part of it (pages, extensions, component updates) can connect directly.
const TORIFY = PRIVATE && !!findTor();
let torReady = false, torWait = [];
if (TORIFY) {
  app.commandLine.appendSwitch('proxy-server', `socks5://127.0.0.1:${TOR_PORT}`);
  app.commandLine.appendSwitch('proxy-bypass-list', '<-loopback>');
  app.commandLine.appendSwitch('force-webrtc-ip-handling-policy', 'disable_non_proxied_udp');
  app.commandLine.appendSwitch('disable-quic');
}
protocol.registerSchemesAsPrivileged([{ scheme: 'snw', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }]);
app.enableSandbox();
// de-Google the Chromium base: no sync, safe-browsing, field trials, metrics, crash upload, suggestions, autofill/optimization servers
for (const sw of ['no-pings', 'disable-background-networking', 'disable-domain-reliability', 'disable-sync', 'disable-client-side-phishing-detection', 'disable-default-apps',
  'disable-breakpad', 'disable-crash-reporter', 'no-default-browser-check', 'no-first-run', 'disable-field-trial-config', 'disable-component-extensions-with-background-pages', 'disable-search-engine-choice-screen']) app.commandLine.appendSwitch(sw);
app.commandLine.appendSwitch('disable-features', 'Translate,MediaRouter,OptimizationHints,InterestFeedContentSuggestions,WebAuthenticationConditionalUI,PrivacySandboxAdsAPIs,BackForwardCache,' +
  'SafeBrowsingEnhancedProtection,AutofillServerCommunication,AutofillAssistant,NetworkTimeServiceQuerying,CertificateTransparencyComponentUpdater,UserAgentClientHint3PDelegation,GoogleOneTapSignIn,DIPS,SpareRendererForSitePerProcess,BrowsingTopics,InterestGroupStorage,Fledge,AttributionReporting,SharedStorageAPI');   // DIPS keeps a list of the sites you clicked on, with times
app.commandLine.appendSwitch('host-resolver-rules', ['safebrowsing.googleapis.com', 'safebrowsing.google.com', 'sb-ssl.google.com', 'clients1.google.com', 'clients4.google.com', 'optimizationguide-pa.googleapis.com',
  'content-autofill.googleapis.com', 'tools.google.com', 'redirector.gvt1.com', 'beacons.gcp.gvt2.com', 'beacons.gvt2.com', 'android.clients.google.com'].map(h => 'MAP ' + h + ' ~NOTFOUND').concat(TORIFY ? ['MAP * ~NOTFOUND', 'EXCLUDE 127.0.0.1'] : []).join(', '));   // under Tor no name is ever looked up by this PC
if (app.commandLine.hasSwitch('remote-debugging-port') && !process.env.SNW_DEV) app.exit(1);   // no debug backdoor in normal use
app.commandLine.appendSwitch('enable-features', 'StrictOriginIsolation,BlockInsecurePrivateNetworkRequests');
app.commandLine.appendSwitch('site-per-process');
app.commandLine.appendSwitch('process-per-site');      // tabs of one site share a process; different sites stay apart
app.commandLine.appendSwitch('lang', 'en-US');        // scripts report the same first language the request headers do
if (!app.requestSingleInstanceLock()) { app.quit(); }
else if (STREAMING) forgetBigScreen();

// Streaming Mode starts and ends empty. Only the video-protection module (and its settings file) stays; neither holds anything about you.
function forgetBigScreen() {
  const dir = app.getPath('userData');
  if (path.basename(dir) !== 'Krypton Streaming' && !/-big$/.test(process.env.SNW_DATA || '')) return;   // never anyone else's folder
  let names = []; try { names = fs.readdirSync(dir); } catch {}
  for (const n of names) if (!['WidevineCdm', 'Local State', 'handoff.json', 'lockfile'].includes(n)) { try { fs.rmSync(path.join(dir, n), { recursive: true, force: true }); } catch {} }
}

// ------------------------------------------------------------------ state
let chromeExt = null, vault, ses, blocker = null, panel = null, blockedTotal = 0, blockSave = null;
const topHost = (d) => { try { return d.webContents ? new URL(d.webContents.getURL()).hostname : ''; } catch { return ''; } };
function countBlock(d, host) {
  const tab = allTabs().find(t => t.wc.id === d.webContentsId); if (!tab) return;
  tab.blocked++; tab.blockedHosts[host] = (tab.blockedHosts[host] || 0) + 1;
  blockedTotal++;
  if (vault && vault.unlocked && !PRIVATE) { vault.data.stats = vault.data.stats || {}; vault.data.stats.blocked = (vault.data.stats.blocked || 0) + 1;
    if (!blockSave) blockSave = setTimeout(() => { blockSave = null; try { vault.save(); } catch {} }, 20000); }
  pushState();
}
// every browser window keeps its own tabs; `cur` is the one last used
const wins = []; let cur = null, nextTabId = 1;
const allTabs = () => wins.flatMap(w => w.tabs);
let torOn = false, torProc = null, torStatus = '';
let quitting = false;
let unlockP = null, unlockWin = null;
const sessionMediaAllow = new Set();
let extStatus = '', extPopup = null;
const extDir = () => path.join(app.getPath('userData'), 'extensions');
const extList = () => (ses && ses.extensions ? ses.extensions.getAllExtensions() : []).map(e => ({ id: e.id, name: e.name, version: e.version, icon: extmgr.iconOf(e), popup: !!extmgr.popupOf(e) }));
function flashExt(msg, ms = 6000) { extStatus = msg; pushState(); if (ms) setTimeout(() => { if (extStatus === msg) { extStatus = ''; pushState(); } }, ms); }
async function installExtension(input, fromAuto) {
  if (torOn) throw new Error('Turn Tor off to install extensions (they are downloaded from the Chrome Web Store).');
  const e = await extmgr.install(ses, extDir(), input, process.versions.chrome);
  if (vault.unlocked) { const r = vault.data.removedDefaults || []; vault.data.removedDefaults = r.filter(x => x !== e.id); vault.save(); }
  pushState(); return e;
}
async function autoInstallDefaults() {
  if (torOn || !vault.unlocked) return;
  const removed = vault.data.removedDefaults || [];
  for (const id of [extmgr.PROTON_PASS]) {
    if (removed.includes(id) || (ses.extensions.getExtension(id))) continue;
    flashExt('Installing Proton Pass...', 0);
    try { const e = await installExtension(id, true); flashExt(e.name + ' is ready'); }
    catch (err) { flashExt('Proton Pass install failed: ' + err.message, 12000); }
  }
}
function openExtPopup(id, rect) {
  const e = ses.extensions.getExtension(id); if (!e) return; const pop = extmgr.popupOf(e); if (!pop) return;
  if (extPopup && !extPopup.isDestroyed()) extPopup.close();
  const b = cur.win.getContentBounds();
  extPopup = new BrowserWindow({ width: 400, height: 620, x: Math.round(b.x + Math.max(0, Math.min(rect.x - 330, b.width - 410))), y: Math.round(b.y + rect.y), frame: false, resizable: false, skipTaskbar: true, alwaysOnTop: true, backgroundColor: '#ffffff',
    webPreferences: { session: ses, sandbox: true, contextIsolation: true, nodeIntegration: false } });
  extPopup.webContents.setWindowOpenHandler(({ url }) => { if (isHttp(url)) createTab(url); return { action: 'deny' }; });   // extension asks for a window: show it as a tab
  extPopup.loadURL(`chrome-extension://${id}/${pop.replace(/^\//, '')}`);
  extPopup.on('blur', () => { if (extPopup && !extPopup.isDestroyed() && !extPopup.webContents.isDevToolsOpened()) extPopup.close(); });
}
const efs = { state: 'unknown' };

// ---- privacy panel (small popup under the shield button) and blocker lists
function openPanel(rect) {
  if (panel && !panel.isDestroyed()) { panel.close(); return; }
  const b = cur.win.getContentBounds(); const W = 340, H = Math.max(420, Math.min(690, b.height - Math.round(rect.y) - 6));
  panel = new BrowserWindow({ width: W, height: H, x: Math.round(b.x + Math.max(0, Math.min(rect.x - W + 24, b.width - W - 6))), y: Math.round(b.y + rect.y), frame: false, resizable: false, skipTaskbar: true, alwaysOnTop: true,
    backgroundColor: '#ffffff', show: false, webPreferences: { preload: PRELOAD_PAGE, sandbox: true, contextIsolation: true, nodeIntegration: false, devTools: !!process.env.SNW_DEV } });
  panel.once('ready-to-show', () => panel.show());
  panel.on('blur', () => { if (panel && !panel.isDestroyed()) panel.close(); });
  panel.on('closed', () => { panel = null; });
  panel.loadURL('snw://app/privacy.html');
}
let listsBusy = false;
async function updateLists(force) {
  if (listsBusy || torOn || !blocker || !vault.unlocked) return;
  listsBusy = true; const errs = [];
  for (const id of Object.keys(BLOCK_LISTS)) {
    if (!blocker.cfg.lists[id] || !(force || blocker.stale(id))) continue;
    try { await blocker.update(ses, id); } catch (e) { errs.push(e.message); }
  }
  blocker.rebuild(); vault.data.blocker = blocker.cfg; if (!PRIVATE) vault.save(); listsBusy = false; pushState();
  return errs;
}
function privacyInfo() {
  const t = activeTab(); const url = t ? t.wc.getURL() : ''; const host = safeHost(url); const st = settings();
  return { hidden: t && isHttp(url) ? hidden.list(host, t.priv).map(i => ({ id: i.id, label: i.label })) : [], host: /^https?:/i.test(url) ? host : '', blocked: t ? t.blocked : 0, total: (vault.data.stats && vault.data.stats.blocked || 0) + (PRIVATE ? blockedTotal : 0),
    hosts: t ? Object.entries(t.blockedHosts).sort((a, b) => b[1] - a[1]).slice(0, 7) : [], allowed: !!(host && blocker.isAllowed(host)), secure: /^https:/i.test(url),
    settings: { blockTrackers: st.blockTrackers, httpsOnly: st.httpsOnly, stripParams: st.stripParams, block3p: st.block3p }, priv: PRIVATE, torOn, rules: blocker.set.size };
}

const settings = () => { const s = Object.assign({}, DEFAULTS, vault && vault.data ? vault.data.settings : {}); if (!ENGINES[s.engine]) s.engine = DEFAULTS.engine; return s; };   // an engine that was removed falls back
const bookmarks = () => (vault && vault.data ? vault.data.bookmarks : []);
const activeTab = (w = cur) => (w && w.tabs.find(t => t.id === w.activeId)) || null;
const originOf = (u) => { try { return new URL(u).origin; } catch { return ''; } };
const safeHost = (u) => { try { return new URL(u).hostname; } catch { return ''; } };
const isHttp = (u) => /^https?:\/\//i.test(u);

let brandHeader = '';          // filled from the engine itself before the first tab opens

// ------------------------------------------------------------------ helpers: URL resolving
function resolveInput(text, priv) {
  text = String(text || '').trim();
  if (!text) return HOME;
  if (!STREAMING && (/^(file:|"?[a-z]:[\\/])/i.test(text) || (LINUX && text.startsWith('/')))) { const f = openfiles.fileTarget(text); if (f) return f; }   // a local document you typed or pasted
  if (/^(javascript|data|file|blob|vbscript|view-source|chrome|devtools):/i.test(text)) return searchUrl(text, priv);
  if (/^https?:\/\//i.test(text)) return text;
  if (/^snw:\/\/app\//i.test(text)) return text;
  if (/^(snw|krypton):\/\/downloads$/i.test(text)) return 'snw://app/manager.html';
  if (/^(snw|krypton):\/\/(settings|passwords)$/i.test(text)) return 'snw://app/settings.html' + (/passwords/i.test(text) ? '#passwords' : '');
  if (/^(localhost|(\d{1,3}\.){3}\d{1,3})(:\d+)?(\/\S*)?$/i.test(text)) return 'http://' + text;
  if (/^[^\s/]+\.[a-z]{2,}(:\d+)?(\/\S*)?$/i.test(text)) return 'https://' + text;
  return searchUrl(text, priv);
}
function searchUrl(q, priv) { const e = ENGINES[priv ? 'duckduckgo' : settings().engine] || ENGINES.duckduckgo; return e[1].replace('%s', encodeURIComponent(q)); }
function displayUrl(u) {
  if (!u || u === HOME || u === 'snw://app' || u.startsWith('snw://app/downloading.html')) return '';
  if (u === 'snw://app/manager.html') return 'krypton://downloads';
  if (u.startsWith('snw://app/trackers.html')) return '';
  if (/^file:/i.test(u)) { try { return decodeURI(u); } catch { return u; } }
  if (/^snw:\/\/app\/settings/i.test(u)) return 'krypton://settings';
  return u.replace(/^https:\/\//i, '').replace(/\/$/, '');
}

// ---- themed dialogs (replace the native Windows message boxes) and the light/dark taskbar icon
const dlgs = new Map();
function ask(parent, o) {
  return new Promise((resolve) => {
    const buttons = o.buttons && o.buttons.length ? o.buttons : ['OK'];
    const opts = { title: o.title || 'Krypton Browser', message: o.message || '', detail: o.detail || '', buttons, defaultId: Number.isInteger(o.defaultId) ? o.defaultId : buttons.length - 1, cancelId: Number.isInteger(o.cancelId) ? o.cancelId : 0 };
    const cfg = { width: 460, height: 200, frame: false, resizable: false, minimizable: false, maximizable: false, skipTaskbar: true, show: false, alwaysOnTop: true,
      backgroundColor: nativeTheme.shouldUseDarkColors ? '#171a20' : '#ffffff', icon: ICO.colour,
      webPreferences: { preload: PRELOAD_PAGE, sandbox: true, contextIsolation: true, nodeIntegration: false, devTools: !!process.env.SNW_DEV } };
    const bw = new BrowserWindow(cfg);
    const entry = { opts, resolve, bw, done: false };
    dlgs.set(bw.webContents.id, entry);
    bw.on('closed', () => { dlgs.delete(entry.id); if (!entry.done) { entry.done = true; resolve({ response: opts.cancelId, checkboxChecked: false }); } });
    entry.id = bw.webContents.id;
    bw.loadURL('snw://app/dialog.html');
  });
}
function iconFile() {
  const pref = settings().icon;
  if (ICO[pref]) return ICO[pref];                                        // colour / light / dark chosen by hand
  return nativeTheme.shouldUseDarkColorsForSystemIntegratedUI ? ICO.dark : ICO.light;   // auto: match the Windows taskbar theme
}
function applyIcon() { for (const w of wins) { try { w.win.setIcon(iconFile()); } catch {} } }
nativeTheme.on('updated', applyIcon);
// ------------------------------------------------------------------ links that start another program
// Web pages may not start programs on this PC. The one exception is Roblox's Play button: only from roblox.com, only
// after you say yes, and never from private mode (the Roblox app connects directly).
const APP_LINKS = { 'roblox-player:': { name: 'Roblox', site: 'roblox.com' }, 'roblox:': { name: 'Roblox', site: 'roblox.com' } };
function appLink(url, page) {
  try { const u = new URL(url), p = new URL(page), a = APP_LINKS[u.protocol]; return a && !STREAMING && p.protocol === 'https:' && siteOf(p.hostname) === a.site ? a : null; } catch { return null; }
}
let askingApp = false;
function openAppLink(wc, url, cb) {
  const a = appLink(url, wc.getURL()); if (!a || askingApp) return cb(false);
  const tab = allTabs().find(t => t.wc === wc), priv = PRIVATE || torOn || !!(tab && tab.priv);
  askingApp = true;
  ask(tab ? tab.w.win : cur?.win, priv
    ? { type: 'info', buttons: ['OK'], title: a.name, message: `${a.name} can't be started from private mode.`, detail: `The ${a.name} app connects directly, so your internet provider would see it. Use a normal tab.` }
    : { type: 'question', buttons: ['Cancel', 'Open ' + a.name], defaultId: 1, cancelId: 0, title: 'Open ' + a.name, message: `Start ${a.name} on this PC?`, detail: `${a.name} runs outside Krypton, so Krypton's protection does not apply to it.` })
    .then(r => { askingApp = false; cb(!priv && r.response === 1); });
}
// ------------------------------------------------------------------ links without the tracking
const TRACK_PARAM = /^(utm_[a-z]+|fbclid|gclid|gclsrc|dclid|msclkid|mc_eid|mc_cid|igshid|igsh|yclid|_hsenc|_hsmi|twclid|ttclid|wbraid|gbraid|mibextid|srsltid|li_fat_id|mkt_tok|epik|s_kwcid|vero_id|oly_enc_id|oly_anon_id|ml_subscriber|ml_subscriber_hash|_openstat)$/i;
// links that send you through a tracker first: [host, path, parameter that holds the real address]
const BOUNCES = [[/(^|\.)google\.[a-z.]+$/, '/url', ['q', 'url']], [/^lm?\.facebook\.com$/, '/l.php', ['u']], [/^l\.instagram\.com$/, '/', ['u']], [/(^|\.)youtube\.com$/, '/redirect', ['q']], [/^out\.reddit\.com$/, null, ['url']]];
function cleanUrl(text) {
  let u; try { u = new URL(text); } catch { return text; }
  if (!/^https?:$/.test(u.protocol)) return text;
  for (const [host, path, keys] of BOUNCES) {
    if (!host.test(u.hostname) || (path && u.pathname !== path)) continue;
    const to = keys.map(k => u.searchParams.get(k)).find(v => v && /^https?:\/\//i.test(v)); if (to) { try { u = new URL(to); } catch {} }
    break;
  }
  const drop = [...u.searchParams.keys()].filter(k => TRACK_PARAM.test(k) || (k === 'si' && /(^|\.)(youtube\.com|youtu\.be|spotify\.com)$/.test(u.hostname)));
  for (const k of drop) u.searchParams.delete(k);
  return drop.length || u.href !== new URL(text).href ? u.href : text;
}
async function forgetSite(tab) {
  const host = safeHost(tab.wc.getURL()), site = siteOf(host); if (!host) return;
  const r = await ask(tab.w.win, { type: 'warning', buttons: ['Cancel', 'Forget this site'], defaultId: 0, cancelId: 0, title: 'Forget this site',
    message: `Delete everything ${site} saved?`, detail: 'Its cookies and stored data are removed, so you will be signed out of it.' });
  if (r.response !== 1) return;
  const s = tabSes(tab), mine = (d) => siteOf(d.replace(/^\./, '')) === site;
  const origins = new Set([originOf(tab.wc.getURL()), 'https://' + host, 'https://' + site, 'https://www.' + site]);
  for (const c of await s.cookies.get({})) if (mine(c.domain)) { const d = c.domain.replace(/^\./, ''); origins.add('https://' + d); await s.cookies.remove((c.secure ? 'https://' : 'http://') + d + c.path, c.name).catch(() => {}); }
  for (const origin of origins) await s.clearStorageData({ origin }).catch(() => {});
  if (!tab.wc.isDestroyed()) tab.wc.reload();
}
// ------------------------------------------------------------------ session hardening
function hostBlocked(host) { return TRACKERS.some(t => host === t || host.endsWith('.' + t)); }
const isLocalHost = (h) => h === 'localhost' || h === '127.0.0.1' || h === '[::1]' || /^10\./.test(h) || /^192\.168\./.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h) || h.endsWith('.local');

function hardenSession(s) {
  s.setUserAgent(UA, 'en-US,en');
  s.setSpellCheckerEnabled(false);
  s.setPermissionRequestHandler((wc, perm, cb, details) => {
    const url = details.requestingUrl || wc.getURL();
    const origin = originOf(url);
    if (['fullscreen', 'clipboard-sanitized-write', 'pointerLock', 'mediaKeySystem', 'keyboardLock'].includes(perm)) return cb(true);
    if (perm === 'media' && origin.startsWith('https://')) {
      const key = origin + '|' + (details.mediaTypes || []).join(',');
      if (sessionMediaAllow.has(key)) return cb(true);
      const what = (details.mediaTypes || []).map(m => m === 'video' ? 'camera' : 'microphone').join(' and ') || 'camera or microphone';
      ask(cur?.win, { type: 'question', buttons: ['Block', 'Allow this session'], defaultId: 0, cancelId: 0, title: 'Permission request',
        message: `${new URL(origin).host} wants to use your ${what}.`, detail: 'It stays allowed until you close Krypton Browser.' })
        .then(r => { if (r.response === 1) sessionMediaAllow.add(key); cb(r.response === 1); });
      return;
    }
    if (perm === 'openExternal') return openAppLink(wc, details.externalURL || '', cb);
    cb(false);
  });
  s.setPermissionCheckHandler((wc, perm) => ['fullscreen', 'clipboard-sanitized-write', 'mediaKeySystem', 'pointerLock', 'keyboardLock'].includes(perm));
  s.setDevicePermissionHandler(() => false);

  s.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }, (d, cb) => {
    let u; try { u = new URL(d.url); } catch { return cb({}); }
    const st = settings();
    const top = topHost(d), allowed = top && blocker && blocker.isAllowed(top);
    if (st.blockTrackers && !STREAMING && !allowed && d.resourceType !== 'mainFrame' && blocker && blocker.matches(u.hostname) && siteOf(u.hostname) !== siteOf(top)) { countBlock(d, u.hostname); return cb({ cancel: true }); }
    if (d.resourceType === 'mainFrame' && d.method === 'GET' && st.stripParams) {   // drop tracking from links you open
      const clean = cleanUrl(d.url), c = new URL(clean);
      if (clean !== d.url && !(c.protocol === 'http:' && !isLocalHost(c.hostname))) return cb({ redirectURL: clean });
    }
    if (st.httpsOnly && (u.protocol === 'http:' || u.protocol === 'ws:') && !isLocalHost(u.hostname)) {
      u.protocol = u.protocol === 'http:' ? 'https:' : 'wss:';
      return cb({ redirectURL: u.toString() });
    }
    cb({});
  });
  const thirdParty = (d) => { if (d.resourceType === 'mainFrame') return false; const top = topHost(d); if (!top) return false; try { return siteOf(new URL(d.url).hostname) !== siteOf(top); } catch { return false; } };
  s.webRequest.onHeadersReceived({ urls: ['http://*/*', 'https://*/*'] }, (d, cb) => {      // optional: drop cookies set by third parties
    if (!settings().block3p || !thirdParty(d) || !d.responseHeaders) return cb({});
    const h = d.responseHeaders; for (const k of Object.keys(h)) if (k.toLowerCase() === 'set-cookie') delete h[k];
    cb({ responseHeaders: h });
  });
  s.webRequest.onBeforeSendHeaders({ urls: ['http://*/*', 'https://*/*'] }, (d, cb) => {
    const h = d.requestHeaders;
    h['Sec-GPC'] = '1'; h['DNT'] = '1';
    // Electron leaves out the identity headers every Chromium browser sends, while scripts still report that identity. A
    // browser that says one thing to scripts and nothing to servers looks forged to bot checks, so send what scripts see.
    if (brandHeader && /^(https|wss):/i.test(d.url)) { h['sec-ch-ua'] = brandHeader; h['sec-ch-ua-mobile'] = '?0'; h['sec-ch-ua-platform'] = LINUX ? '"Linux"' : '"Windows"'; }
    if (settings().block3p && thirdParty(d)) for (const k of Object.keys(h)) if (k.toLowerCase() === 'cookie') delete h[k];
    for (const k of Object.keys(h)) {
      if (k.toLowerCase() === 'referer') {
        try { const r = new URL(h[k]); if (r.origin !== new URL(d.url).origin) h[k] = r.origin + '/'; } catch {}
      }
    }
    cb({ requestHeaders: h });
  });

  s.on('will-download', (e, item, from) => {
    const name = item.getFilename();
    if (process.env.SNW_DEV && process.env.SNW_DL) item.setSavePath(path.join(process.env.SNW_DL, path.basename(name)));   // test runs only: no save box
    trackDownload(item, from);
    if (RISKY_EXT.test(name)) {
      item.pause();
      ask(cur?.win, { type: 'warning', buttons: ['Cancel download', 'Keep it'], defaultId: 0, cancelId: 0, title: 'Risky file',
        message: `"${name}" can run code on your PC.`, detail: 'Only keep it if you trust the site and expected this file.' })
        .then(r => { if (r.response === 1) item.resume(); else item.cancel(); });
    }
  });
  try { s.setSSLConfig({ minVersion: 'tls1.2' }); } catch {}
  if (app.configureHostResolver) app.configureHostResolver({ secureDnsMode: 'secure', secureDnsServers: ['https://dns.quad9.net/dns-query'] });
}

app.on('web-contents-created', (_, c) => {
  c.on('will-attach-webview', e => e.preventDefault());
  const guard = (e, url) => {
    if (/^file:/i.test(url) && /^file:/i.test(c.getURL())) return;
    if (!/^(https?|snw):/i.test(url)) return appLink(url, c.getURL()) ? undefined : e.preventDefault();   // an allowed app link goes on to ask you
    if (/^snw:/i.test(url) && !/^snw:/i.test(c.getURL())) e.preventDefault();   // web pages can never open internal pages
  };
  c.on('will-navigate', guard);
  c.on('will-redirect', guard);
  c.on('before-input-event', (e, input) => { if (input.type === 'keyDown' && !/^devtools:/i.test(c.getURL()) && shortcut(input, c, false)) e.preventDefault(); });
});
app.on('certificate-error', (e, wc, url, err, cert, cb) => { e.preventDefault(); cb(false); });

// ------------------------------------------------------------------ internal pages (snw://app/...)
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.json': 'application/json' };
const CSP = "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; font-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
// added to internal pages (and the small popups) while animations are on; Windows' own "animation effects" switch also stops them
const PAGE_ANIM = '<style>@media (prefers-reduced-motion: no-preference){body{animation:snwin .24s cubic-bezier(.2,.8,.2,1) backwards}@keyframes snwin{from{opacity:0;transform:translateY(8px)}}' +
  'button{transition:background-color .15s,filter .15s,transform .12s}button:active{transform:scale(.96)}}</style>';
function registerScheme(s, withUI) {
  s.protocol.handle('snw', (req) => {
    const u = new URL(req.url);
    const root = u.host === 'app' ? PAGES : (withUI && u.host === 'ui') ? path.join(__dirname, 'ui') : null;
    if (!root) return new Response('Not found', { status: 404 });
    let p = decodeURIComponent(u.pathname);
    if (p.endsWith('/config.js')) {
      const st = settings();
      const js = 'window.SNW=' + JSON.stringify({ version: app.getVersion(), streaming: STREAMING, tor: torOn, engine: st.engine, engines: Object.fromEntries(Object.entries(ENGINES).map(([k, v]) => [k, v[0]])), theme: { c1: st.c1, c2: st.c2, c3: st.c3, c4: st.c4, angle: st.angle } }) + ';';
      return new Response(js, { headers: { 'content-type': 'text/javascript', 'cache-control': 'no-store' } });
    }
    if (p === '/' || p === '') p = '/home/index.html';
    const file = path.normalize(path.join(root, p));
    if (!file.startsWith(root + path.sep)) return new Response('Forbidden', { status: 403 });
    try {
      const body = fs.readFileSync(file);
      const out = path.extname(file) === '.html' && root === PAGES && settings().animations ? body.toString('utf8').replace('</head>', PAGE_ANIM + '</head>') : body;
      return new Response(out, { headers: { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'content-security-policy': CSP, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });
    } catch { return new Response('Not found', { status: 404 }); }
  });
}

// ------------------------------------------------------------------ vault / unlock
const EMPTY_VAULT = () => ({ settings: {}, bookmarks: [], logins: [], neverSave: [] });
function ensureUnlocked() {
  if (vault.unlocked) return Promise.resolve(true);
  if (!vault.exists()) { try { vault.autoCreate(EMPTY_VAULT()); } catch (e) { dialog.showErrorBox('Krypton Browser', e.message); } return Promise.resolve(vault.unlocked); }
  if (vault.auto) {                         // normal case: opens silently with your Windows account
    try { vault.autoUnlock(); } catch (e) { dialog.showErrorBox('Krypton Browser', 'The vault could not be opened with this Windows account.\n\n' + e.message); }
    return Promise.resolve(vault.unlocked);
  }
  if (unlockP) return unlockP;              // older vault that still has a master password: ask once, then switch to automatic
  unlockP = new Promise((resolve) => {
    const mode = vault.exists() ? 'unlock' : 'create';
    unlockWin = new BrowserWindow({ width: 440, height: 610, resizable: false, minimizable: false, maximizable: false, title: 'Krypton Browser',
      autoHideMenuBar: true, icon: ICO.colour, backgroundColor: '#0f2a5c', show: false,
      webPreferences: { preload: PRELOAD_PAGE, sandbox: true, contextIsolation: true, nodeIntegration: false } });
    unlockWin.removeMenu();
    unlockWin.once('ready-to-show', () => unlockWin.show());
    unlockWin.on('closed', () => { unlockWin = null; unlockP = null; resolve(vault.unlocked); pushState(); });
    unlockWin.loadURL('snw://app/unlock.html?mode=' + mode);
  });
  return unlockP;
}

// Disney+ answers "error code 83" where protected video cannot play: say what to do instead (never inside Streaming Mode itself)
const NOTICE_JS = `(()=>{if(window.__kNotice)return;window.__kNotice=1;
const bad=/error code\\W{0,3}83\\b/i;
const fix=(root)=>{const w=document.createTreeWalker(root,NodeFilter.SHOW_TEXT),hit=[];for(let n=w.nextNode();n;n=w.nextNode())if(bad.test(n.nodeValue)&&n.parentElement&&!/^(SCRIPT|STYLE)$/.test(n.parentElement.tagName))hit.push(n.parentElement);
for(const e of hit)e.textContent='You need to play this on streaming mode';for(const e of root.querySelectorAll('*'))if(e.shadowRoot)fix(e.shadowRoot);};
setInterval(()=>{try{fix(document.body)}catch(e){}},700);})()`;

function rememberGrant(id, origins, permissions) {
  if (PRIVATE || !vault.unlocked) return;
  const all = vault.data.extGrants || (vault.data.extGrants = {}), g = all[id] || { origins: [], permissions: [] };
  all[id] = { origins: [...new Set([...g.origins, ...origins])], permissions: [...new Set([...g.permissions, ...permissions])] };
  vault.save();
}
function forgetGrants(id) { if (vault.unlocked && vault.data.extGrants && vault.data.extGrants[id]) { delete vault.data.extGrants[id]; vault.save(); } }

// ------------------------------------------------------------------ downloads (the list lives in memory only: nothing is saved about them)
const downloads = []; let nextDl = 1;
const byId = new Map();          // includes downloads still waiting for a save location
const DL_W = 344;
const MANAGER = 'snw://app/manager.html';
function trackDownload(item, from) {
  const tab = allTabs().find(t => t.wc === from), w = tab ? tab.w : cur;
  const d = { id: nextDl++, item, name: item.getFilename(), path: '', state: 'progressing', got: 0, total: 0, paused: false, risky: false, listed: false };
  let last = '';
  byId.set(d.id, d);
  const urls = item.getURLChain(), page = from && !from.isDestroyed() ? from.getURL() : '';   // where it came from, for the security checks
  // a tab that was opened only to start this download has nothing to show: give it a progress page
  const ownTab = !!tab && ['', 'about:blank'].includes(from.getURL());
  if (ownTab) setImmediate(() => { if (!from.isDestroyed()) from.loadURL('snw://app/downloading.html?id=' + d.id).catch(() => {}); });
  const sync = (end) => {
    d.path = item.getSavePath(); if (d.path) d.name = path.basename(d.path);
    d.got = item.getReceivedBytes(); d.total = item.getTotalBytes(); d.paused = !end && item.isPaused(); d.risky = RISKY_EXT.test(d.name);
    d.state = end || (item.getState() === 'interrupted' ? 'interrupted' : 'progressing');
    if (!d.listed && d.path && end !== 'cancelled') {        // appears once you have picked where to save it
      d.listed = true; downloads.unshift(d); if (!ownTab && w && !w.win.isDestroyed()) openDl(w, true);   // its own tab already shows it
    }
    const now = [d.listed, d.state, d.got, d.paused].join();
    if (d.listed && now !== last) { last = now; downloadsChanged(); }
  };
  const poll = setInterval(() => { try { sync(); } catch { clearInterval(poll); } }, 300);
  item.once('done', (e, state) => {
    clearInterval(poll); sync(state); d.item = null;
    if (state === 'completed') app.getFileIcon(d.path).then(i => { d.icon = i; }).catch(() => {});   // shown under the mouse when dragged out
    if (state === 'completed') {                    // verdicts are shown on the download page and in the manager
      d.check = { checking: true }; downloadsChanged();
      filecheck.check({ file: d.path, name: d.name, urls, page, dataDir: app.getPath('userData'), tor: torOn })
        .catch(() => ({ pass: false, reasons: [{ ok: false, text: 'The checks could not be run.' }], sha256: '' }))
        .then((result) => { d.check = result; downloadsChanged(); });
    }
  });
}
const dlList = () => downloads.map(d => ({ id: d.id, name: d.name, path: d.path, state: d.state, got: d.got, total: d.total, paused: d.paused, risky: d.risky, check: d.check || null }));
function sendDl(w) { if (w.dl && !w.dl.webContents.isDestroyed()) w.dl.webContents.send('downloads', { items: dlList(), auto: w.dlAuto, anim: settings().animations }); }
function downloadsChanged() { for (const w of wins) if (w.dlOpen) sendDl(w); pushState(); }
function openDl(w, auto) {
  w.dlAuto = auto && (!w.dlOpen || w.dlAuto);
  w.dlOpen = true;
  if (!w.dl) {
    w.dl = new WebContentsView({ webPreferences: { preload: PRELOAD_UI, sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false, devTools: !!process.env.SNW_DEV } });
    w.dl.setBackgroundColor('#00000000'); w.dl.setBorderRadius(12);
    w.dl.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    w.dl.webContents.loadURL('snw://ui/downloads.html');
  } else sendDl(w);
  layout(w);
}
function closeDl(w) {            // the panel's page is thrown away, not just hidden, to free its memory
  w.dlOpen = false; const v = w.dl; w.dl = null;
  if (v && !w.win.isDestroyed()) { w.win.contentView.removeChildView(v); setImmediate(() => { try { v.webContents.close(); } catch {} }); }
}
function downloadAction(w, cmd, arg) {
  const d = byId.get(arg);
  if (cmd === 'dl-toggle') w.dlOpen ? closeDl(w) : openDl(w, false);
  else if (cmd === 'dl-close') closeDl(w);
  else if (cmd === 'dl-manager') {                 // the full page: one per window
    const open = w.tabs.find(t => t.wc.getURL() === MANAGER);
    closeDl(w); if (open) activateTab(open.id); else createTab(MANAGER, true, w);
  }
  else if (cmd === 'dl-ready') sendDl(w);
  else if (cmd === 'dl-size') { w.dlHeight = Math.max(80, Math.min(440, +arg || 120)); if (w.dlOpen) layout(w); }
  else if (cmd === 'dl-clear') { for (let i = downloads.length - 1; i >= 0; i--) if (downloads[i].state !== 'progressing') downloads.splice(i, 1); downloadsChanged(); }
  else if (cmd === 'dl-cancel' && d && d.item) d.item.cancel();
  else if (cmd === 'dl-drag' && d && d.state === 'completed' && w.dl && fs.existsSync(d.path)) {   // drag the file into a folder or onto a page
    const drag = { file: d.path, icon: d.icon && !d.icon.isEmpty() ? d.icon : nativeImage.createFromPath(ICO.colour).resize({ width: 32, height: 32 }) };
    w.dl.webContents.startDrag(drag);
  }
  else if (cmd === 'dl-open' && d && d.state === 'completed' && !d.risky) shell.openPath(d.path);
  else if (cmd === 'dl-folder' && d && d.state === 'completed') shell.showItemInFolder(d.path);
}


// ------------------------------------------------------------------ private tabs
// A private tab sits next to normal tabs: its own memory-only session (no cookies, logins or cache reach the disk), its own Tor
// connection, DuckDuckGo for searches, and no saved logins, bookmarks or extensions. Closing the last one wipes the session.
const PTAB = 'snw-ptab', PTOR_PORT = TOR_PORT + 1;
let privSes = null, privProxy = null, privTorProc = null, privTorReady = false, privTorDir = '', privWait = [];
function getPrivSes() {
  if (privSes) return privSes;
  privSes = session.fromPartition(PTAB);                                   // no "persist:" prefix: kept in memory only
  hardenSession(privSes); registerScheme(privSes);
  privProxy = privSes.setProxy({ proxyRules: `socks5://127.0.0.1:${PTOR_PORT}`, proxyBypassRules: '<-loopback>' });   // set before any page: fails closed while Tor boots
  return privSes;
}
function tabSes(tab) { return tab && tab.priv ? getPrivSes() : ses; }
function startPrivTor() {
  if (privTorProc) return;
  const exe = findTor(); if (!exe) { for (const x of privWait.splice(0)) x.status('Tor was not found'); return; }
  privTorDir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'krypton-ptor-'));
  const log = path.join(privTorDir, 'notice.log'), fw = (p) => p.replace(/\\/g, '/');
  fs.writeFileSync(path.join(privTorDir, 'torrc'), [`SocksPort 127.0.0.1:${PTOR_PORT}`, `DataDirectory ${fw(privTorDir)}/state`, `Log notice file ${fw(log)}`, 'ClientOnly 1', 'AvoidDiskWrites 1', `__OwningControllerProcess ${process.pid}`].join('\n'));
  const proc = privTorProc = spawn(exe, ['-f', path.join(privTorDir, 'torrc')], { windowsHide: true, stdio: 'ignore' });
  const dir = privTorDir;
  proc.on('error', () => {});
  proc.on('exit', () => { if (privTorProc === proc) { privTorProc = null; privTorReady = false; for (const x of privWait.splice(0)) x.status('Tor stopped'); } setTimeout(() => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} }, 1500); });
  const iv = setInterval(() => {
    if (privTorProc !== proc) return clearInterval(iv);
    let txt = ''; try { txt = fs.readFileSync(log, 'utf8'); } catch {}
    const m = [...txt.matchAll(/Bootstrapped (\d+)%/g)].pop(); if (!m) return;
    if (+m[1] === 100) { clearInterval(iv); privTorReady = true; Promise.resolve(privProxy).then(() => { for (const x of privWait.splice(0)) x.go(); }); }
    else for (const x of privWait) x.status(`Connecting to Tor ${m[1]}%`);
  }, 700);
}
function whenPrivTor(go, status) { if (privTorReady) return go(); privWait.push({ go, status }); startPrivTor(); }
function stopPrivTor() { privWait = []; privTorReady = false; if (privTorProc) { try { privTorProc.kill(); } catch {} } }
async function endPrivate() {                       // the last private tab closed: forget everything it did
  stopPrivTor();
  if (!privSes) return;
  try { await privSes.clearStorageData(); await privSes.clearCache(); await privSes.clearAuthCache(); await privSes.clearHostResolverCache(); await privSes.closeAllConnections(); } catch {}
}
async function openPrivateTab(url, w = cur) {
  if (PRIVATE || STREAMING) return createTab(url || HOME, true, w);
  if (!findTor()) {
    const d = await ask(w && w.win, { type: 'question', buttons: ['Not now', 'Download Tor'], defaultId: 1, cancelId: 0, title: 'Private tab', message: 'Private tabs use Tor, which is not installed yet.',
      detail: 'Download the official Tor bundle (about 24 MB) from torproject.org? It is checked against its published SHA-256 and kept inside Krypton Browser\'s encrypted folder.' });
    if (d.response !== 1) return;
    try { await installTor(); } catch (e) { flashExt('', 1); ask(w && w.win, { type: 'error', message: 'Could not install Tor.', detail: String(e.message || e) }); return; }
  }
  getPrivSes();
  const t = createTab(url || HOME, true, w, true);
  if (t && !url) sendUI('focus-address');
  return t;
}

// ------------------------------------------------------------------ tabs
function createTab(url, activate = true, w = cur, priv = false) {
  if (!w || w.win.isDestroyed()) return null;
  if (priv) getPrivSes();
  const view = new WebContentsView({ webPreferences: { partition: priv ? PTAB : PARTITION, sandbox: true, contextIsolation: true, nodeIntegration: false, preload: PRELOAD_PAGE, spellcheck: false, plugins: true, safeDialogs: true, webSecurity: true, allowRunningInsecureContent: false, navigateOnDragDrop: false, devTools: true } });
  const wc = view.webContents;
  const tab = { w, priv: !!priv, id: nextTabId++, view, wc, title: 'New tab', favicon: '', loading: false, hasLogin: false, blocked: 0, blockedHosts: {}, seen: Date.now() };
  wc.on('did-start-navigation', (d) => { if (d.isMainFrame && !d.isSameDocument) { tab.blocked = 0; tab.blockedHosts = {}; } });
  w.tabs.push(tab);
  if (chromeExt && !priv) { try { chromeExt.addTab(wc, w.win); } catch (e) { console.error('addTab', e.message); } }
  w.win.contentView.addChildView(view);
  view.setVisible(false);
  wc.setUserAgent(UA);
  wc.setWebRTCIPHandlingPolicy(torOn || priv ? 'disable_non_proxied_udp' : 'default_public_interface_only');
  const upd = () => pushState();
  wc.on('page-title-updated', (e, t) => { tab.title = t; upd(); });
  wc.on('page-favicon-updated', async (e, f) => {
    tab.favicon = '';
    const u = f && f.find(x => /^https:/i.test(x)); if (!u) return upd();
    try {                                  // fetched through the tab's own session, so Tor/proxy rules apply
      const r = await tabSes(tab).fetch(u, { bypassCustomProtocolHandlers: true });
      const ct = (r.headers.get('content-type') || '').split(';')[0];
      const buf = Buffer.from(await r.arrayBuffer());
      if (r.ok && /^image\/(png|x-icon|vnd\.microsoft\.icon|jpeg|gif|webp)$/.test(ct) && buf.length < 60000) tab.favicon = `data:${ct};base64,${buf.toString('base64')}`;
    } catch {}
    upd();
  });
  wc.on('did-start-loading', () => { tab.loading = true; upd(); });
  wc.on('did-navigate', (e, u) => { tab.typed = false; tab.picking = false; if (!canInspect(u) && wc.isDevToolsOpened()) wc.closeDevTools(); });
  wc.on('devtools-opened', () => { if (!canInspect(wc.getURL())) wc.closeDevTools(); });
  wc.on('did-stop-loading', () => { tab.loading = false; upd(); });
  wc.on('did-navigate', () => { tab.hasLogin = false; const sb = tab.w.saveBar; if (sb && sb.tabId === tab.id && originOf(wc.getURL()) !== sb.origin) { tab.w.saveBar = null; layout(tab.w); } upd(); });
  wc.on('did-navigate-in-page', upd);
  wc.on('dom-ready', () => { if (!STREAMING && /(^|\.)disneyplus\.com$/i.test(safeHost(wc.getURL()))) wc.executeJavaScript(NOTICE_JS).catch(() => {}); });
  const offerStreaming = (u) => {          // protected video only plays in the signed streaming app
    if (STREAMING || PRIVATE || tab.priv || tab.offered === u || !PLAYER_PAGE.test(u) || !fs.existsSync(STREAM_EXE)) return;
    tab.offered = u; sendToStreaming(tab).catch((e) => console.error(e));
  };
  wc.on('did-navigate', (e, u) => offerStreaming(u));
  wc.on('did-navigate-in-page', (e, u, isMain) => { if (isMain) offerStreaming(u); });
  wc.on('enter-html-full-screen', () => { tab.htmlFull = true; tab.w.fullscreen = true; tab.w.win.setFullScreen(true); layout(tab.w); });
  wc.on('leave-html-full-screen', () => { tab.htmlFull = false; tab.w.fullscreen = false; tab.w.win.setFullScreen(false); layout(tab.w); });
  wc.on('render-process-gone', () => { if (tab.asleep) return; tab.title = 'Page crashed'; upd(); });
  wc.on('did-fail-load', (e, code, desc, url, isMain) => {
    if (!isMain || code === -3 || /^snw:/i.test(url)) return;
    wc.loadURL('snw://app/error.html?u=' + encodeURIComponent(url) + '&d=' + encodeURIComponent(desc));
  });
  wc.setWindowOpenHandler(({ url, disposition, features }) => {
    if (!isHttp(url)) return { action: 'deny' };
    if (disposition === 'new-window' && features) {        // real pop-ups (e.g. "Sign in with Google") keep their opener
      return { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true, icon: ICO.colour, parent: undefined } };
    }
    createTab(url, disposition !== 'background-tab', tab.w, tab.priv);
    return { action: 'deny' };
  });
  wc.on('context-menu', (e, p) => buildContextMenu(tab, p));
  wc.on('input-event', (e, ev) => { if (ev.type === 'mouseDown' && tab.w.dlOpen) closeDl(tab.w); });   // clicking the page puts the downloads panel away
  if (priv) { tab.title = 'Connecting to Tor...'; whenPrivTor(() => { if (!wc.isDestroyed()) { tab.title = 'New tab'; wc.loadURL(url); } }, (m) => { tab.title = m; upd(); }); }
  else if (TORIFY && !torReady && isHttp(url)) { tab.title = 'Connecting to Tor...'; torWait.push(() => { if (!wc.isDestroyed()) wc.loadURL(url); }); }   // links opened at start wait for Tor
  else wc.loadURL(url);
  if (activate) activateTab(tab.id);
  return tab;
}
function leaveFullScreen(tab) {             // the page is told to drop it too, or it would stay stuck in its full screen layout
  tab.htmlFull = false; tab.w.fullscreen = false;
  tab.wc.executeJavaScript('document.fullscreenElement && document.exitFullscreen()', true).catch(() => {});
  if (!tab.w.win.isDestroyed()) tab.w.win.setFullScreen(false);
}
function activateTab(id) {
  const t = allTabs().find(x => x.id === id); if (!t) return;
  const w = t.w; const before = activeTab(w); if (before) before.seen = Date.now();
  w.activeId = id; t.seen = Date.now(); wakeTab(t);
  for (const x of w.tabs) if (x !== t && x.htmlFull) leaveFullScreen(x);
  for (const x of w.tabs) x.view.setVisible(x === t);
  layout(w); t.wc.focus(); if (chromeExt && !t.priv) { try { chromeExt.selectTab(t.wc); } catch {} }
  pushState();
}
// Memory saver: a tab you have not looked at for a while gives its memory back and reloads when you return to it.
const SLEEP_AFTER = (process.env.SNW_DEV && +process.env.SNW_SLEEP * 1000) || 5 * 60000;
function canSleep(t) {
  const wc = t.wc;
  return !wc.isDestroyed() && t.id !== t.w.activeId && !t.typed && !t.htmlFull && !t.picking && !t.hasLogin && isHttp(wc.getURL())
    && Date.now() - t.seen > SLEEP_AFTER && !wc.isLoading() && !wc.isCurrentlyAudible() && !wc.isDevToolsOpened();
}
function sleepTabs() {
  for (const w of wins) { const a = activeTab(w); if (a) a.seen = Date.now(); }
  if (!vault || !vault.unlocked || !settings().memorySaver) return;
  const byProcess = new Map();              // tabs can share a process: all of them must be idle
  for (const t of allTabs()) { if (t.asleep || t.wc.isDestroyed()) continue; const pid = t.wc.getOSProcessId(); byProcess.set(pid, [...(byProcess.get(pid) || []), t]); }
  for (const [pid, tabs] of byProcess) {
    if (!pid || !tabs.every(canSleep)) continue;
    for (const t of tabs) t.asleep = true;
    tabs[0].wc.forcefullyCrashRenderer();
  }
  pushState();
}
function wakeTab(t) { if (!t.asleep) return; t.asleep = false; t.wc.reload(); }
function closeTab(id) {
  const t = allTabs().find(x => x.id === id); if (!t || t.moving) return;
  const w = t.w, i = w.tabs.indexOf(t);
  w.tabs.splice(i, 1);
  if (chromeExt) { try { chromeExt.removeTab(t.wc); } catch {} }
  if (t.priv) setTimeout(() => { if (!allTabs().some(x => x.priv)) endPrivate(); }, 300);
  if (w.win.isDestroyed()) return;             // window is closing: extensions still report each tab going away
  w.win.contentView.removeChildView(t.view);
  try { t.wc.close(); } catch {}
  if (!w.tabs.length) { if (wins.length > 1) return w.win.close(); createTab(HOME, true, w); }
  else if (w.activeId === id) activateTab(w.tabs[Math.min(i, w.tabs.length - 1)].id);
  pushState();
}
function moveTab(tab, to) {                    // the page keeps running; only the window around it changes
  const from = tab.w; if (from === to) return;
  const i = from.tabs.indexOf(tab);
  tab.moving = true;
  if (chromeExt) { try { chromeExt.removeTab(tab.wc); } catch {} }
  from.tabs.splice(i, 1); from.win.contentView.removeChildView(tab.view);
  if (from.saveBar && from.saveBar.tabId === tab.id) from.saveBar = null;
  tab.w = to; to.tabs.push(tab); to.win.contentView.addChildView(tab.view);
  if (chromeExt && !tab.priv) { try { chromeExt.addTab(tab.wc, to.win); } catch (e) { console.error('addTab', e.message); } }
  tab.moving = false;
  if (!from.tabs.length) from.win.close();
  else if (from.activeId === tab.id) activateTab(from.tabs[Math.min(i, from.tabs.length - 1)].id);
  activateTab(tab.id); cur = to; to.win.focus();
}
function dropTab(id) {                         // a tab was dragged and let go: where is the mouse?
  const tab = allTabs().find(x => x.id === id); if (!tab) return;
  const from = tab.w, p = electron.screen.getCursorScreenPoint();
  const inside = (w) => { const b = w.win.getBounds(); return p.x >= b.x && p.x < b.x + b.width && p.y >= b.y && p.y < b.y + b.height; };
  if (inside(from)) return;
  const other = wins.find(w => w !== from && !w.win.isMinimized() && inside(w));
  if (other) return moveTab(tab, other);
  const size = from.win.getNormalBounds(), area = electron.screen.getDisplayNearestPoint(p).workArea;
  const at = { width: Math.min(size.width, area.width), height: Math.min(size.height, area.height) };
  at.x = Math.round(Math.max(area.x, Math.min(p.x - 120, area.x + area.width - at.width)));
  at.y = Math.round(Math.max(area.y, Math.min(p.y - 18, area.y + area.height - at.height)));
  if (from.tabs.length === 1) return from.win.setBounds(at);     // its only tab: just move the window
  moveTab(tab, createWindow({ bounds: at, empty: true }));
}
function chromeHeight(w) {
  if (w.fullscreen) return 0;
  const st = settings();
  return TAB_H + BAR_H + (st.showBookmarks && vault.unlocked ? BM_H : 0) + (w.saveBar ? SAVE_H : 0) + (w.findOpen ? FIND_H : 0);
}
function layout(only) {
  for (const w of only ? [only] : wins) {
    if (w.win.isDestroyed()) continue;
    const b = w.win.getContentBounds(); const top = chromeHeight(w);
    w.ui.setVisible(!w.fullscreen);
    w.ui.setBounds({ x: 0, y: 0, width: b.width, height: Math.max(top, 1) });
    for (const t of w.tabs) t.view.setBounds({ x: 0, y: top, width: b.width, height: Math.max(b.height - top, 1) });
    if (w.dl) {
      const show = w.dlOpen && !w.fullscreen;
      if (show) { w.win.contentView.addChildView(w.dl);          // adding again keeps it above the page
        w.dl.setBounds({ x: Math.max(0, b.width - DL_W - 8), y: top + 4, width: DL_W, height: Math.max(80, Math.min(w.dlHeight || 120, b.height - top - 12)) }); }
      w.dl.setVisible(show);
    }
  }
}

const canInspect = (u) => /^(https?|file):/i.test(u);
function inspect(tab, x, y) {
  const wc = tab.wc; if (!canInspect(wc.getURL())) return;
  if (!wc.isDevToolsOpened()) wc.openDevTools({ mode: 'detach' });   // its own window
  if (x !== undefined) wc.inspectElement(x, y);
}
function buildContextMenu(tab, p) {
  const wc = tab.wc; const tpl = [];
  if (p.linkURL && isHttp(p.linkURL)) {
    tpl.push({ label: 'Open link in new tab', click: () => createTab(p.linkURL, false, tab.w, tab.priv) },
      ...(tab.priv ? [] : [{ label: 'Open link in private tab', click: () => openPrivateTab(p.linkURL, tab.w) }, { label: 'Open link in new window', click: () => createWindow({ urls: [p.linkURL] }) }]),
      { label: 'Copy link address', click: () => clipboard.writeText(cleanUrl(p.linkURL)) }, { type: 'separator' });
  }
  if (p.mediaType === 'image' && /^(https?|data|blob):/i.test(p.srcURL || '')) {     // data: and blob: pictures exist only inside the page
    if (p.hasImageContents) tpl.push({ label: 'Save image...', click: () => wc.downloadURL(p.srcURL) }, { label: 'Copy image', click: () => wc.copyImageAt(p.x, p.y) });
    if (isHttp(p.srcURL)) tpl.push({ label: 'Open image in new tab', click: () => createTab(p.srcURL, false, tab.w, tab.priv) }, { label: 'Copy image address', click: () => clipboard.writeText(p.srcURL) });
    tpl.push({ type: 'separator' });
  }
  if (p.selectionText) tpl.push({ role: 'copy' }, { label: `Search ${(ENGINES[settings().engine] || ENGINES.duckduckgo)[0]} for "${p.selectionText.slice(0, 24)}"`, click: () => createTab(searchUrl(p.selectionText, tab.priv), true, tab.w, tab.priv) }, { type: 'separator' });
  if (p.isEditable) tpl.push({ role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }, { type: 'separator' });
  tpl.push({ label: 'Back', enabled: wc.navigationHistory.canGoBack(), click: () => wc.navigationHistory.goBack() },
    { label: 'Forward', enabled: wc.navigationHistory.canGoForward(), click: () => wc.navigationHistory.goForward() },
    { label: 'Reload', click: () => wc.reload() });
  if (canInspect(wc.getURL())) tpl.push({ type: 'separator' }, { label: 'Inspect element', accelerator: 'F12', click: () => inspect(tab, p.x, p.y) });
  Menu.buildFromTemplate(tpl).popup({ window: tab.w.win });
}

// ------------------------------------------------------------------ shortcuts
// Websites get first pick of every key (Canva's Ctrl+D, Google Docs' Ctrl+F ...). Only the keys no site can sensibly use
// (new/close tab, tab switch, F11, clear data) are taken before the page. Everything else runs only if the page did NOT
// handle it (the page preload reports unhandled keys through 'page:key').
function shortcut(input, wc, fromPage) {
  const tab = allTabs().find(x => x.wc === wc);
  const w = tab ? tab.w : wins.find(x => x.ui.webContents === wc) || cur;
  if (!w || w.win.isDestroyed()) return false;
  cur = w;
  const ctrl = input.control || input.meta, k = (input.key || '').toLowerCase();
  const t = activeTab();
  if (!fromPage && tab) {
    const reserved = (ctrl && !input.alt && ['t', 'n', 'w', 'tab'].includes(k)) || k === 'f11' || (ctrl && input.shift && k === 'delete');
    if (!reserved) return false;
  }
  if (ctrl && !input.alt) {
    if (input.shift && k === 'p' && !STREAMING && !PRIVATE) { openPrivateTab(); return true; }
    if (k === 't') { createTab(HOME); sendUI('focus-address'); return true; }
    if (k === 'n') { createWindow(); return true; }
    if (k === 'w') { if (t) closeTab(t.id); return true; }
    if (k === 'l') { sendUI('focus-address'); return true; }
    if (k === 'o') { openFileDialog(); return true; }
    if (k === 'r') { if (t) input.shift ? t.wc.reloadIgnoringCache() : t.wc.reload(); return true; }
    if (k === 'd') { toggleBookmark(); return true; }
    if (k === 'f') { openFind(); return true; }
    if (k === 'tab') { cycleTab(input.shift ? -1 : 1); return true; }
    if (/^[1-9]$/.test(k)) { const x = k === '9' ? w.tabs[w.tabs.length - 1] : w.tabs[+k - 1]; if (x) activateTab(x.id); return true; }
    if (k === '=' || k === '+') { if (t) t.wc.setZoomLevel(Math.min(5, t.wc.getZoomLevel() + 0.5)); return true; }
    if (k === '-') { if (t) t.wc.setZoomLevel(Math.max(-5, t.wc.getZoomLevel() - 0.5)); return true; }
    if (k === '0') { if (t) t.wc.setZoomLevel(0); return true; }
    if (k === 'delete' && input.shift) { clearBrowsingData(); return true; }
  }
  if (input.alt && k === 'arrowleft' && t) { t.wc.navigationHistory.goBack(); return true; }
  if (input.alt && k === 'arrowright' && t) { t.wc.navigationHistory.goForward(); return true; }
  if (k === 'f5' && t) { t.wc.reload(); return true; }
  if (tab && (k === 'f12' || (ctrl && input.shift && k === 'i'))) { if (tab.wc.isDevToolsOpened()) tab.wc.closeDevTools(); else inspect(tab); return true; }
  if (k === 'f11') { w.win.setFullScreen(!w.win.isFullScreen()); return true; }
  if (k === 'escape' && w.findOpen) { closeFind(); return true; }
  return false;
}
function cycleTab(d) { const i = cur.tabs.findIndex(t => t.id === cur.activeId); const n = cur.tabs[(i + d + cur.tabs.length) % cur.tabs.length]; if (n) activateTab(n.id); }
function openFind() { cur.findOpen = true; layout(cur); sendUI('focus-find'); pushState(); }
function closeFind() { cur.findOpen = false; const t = activeTab(); if (t) t.wc.stopFindInPage('clearSelection'); layout(cur); pushState(); }

// ------------------------------------------------------------------ bookmarks / logins
function toggleBookmark() {
  const t = activeTab(); if (!t || t.priv || !vault.unlocked) return;
  const url = t.wc.getURL(); if (!isHttp(url)) return;
  const bm = vault.data.bookmarks; const i = bm.findIndex(b => b.url === url);
  if (i >= 0) bm.splice(i, 1); else bm.push({ id: crypto.randomUUID(), title: t.title || displayUrl(url), url });
  vault.save(); layout(); pushState();
}
function loginsFor(origin) { return vault.unlocked ? vault.data.logins.filter(l => l.origin === origin) : []; }
function fillLogin(tab, l) {
  const js = `(()=>{const u=${JSON.stringify(l.username)},p=${JSON.stringify(l.password)};
    const set=(el,v)=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,v);el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));};
    const vis=e=>e.offsetParent!==null;const all=[...document.querySelectorAll('input')];
    const pw=all.find(e=>e.type==='password'&&vis(e));
    if(pw){const i=all.indexOf(pw);for(let k=i-1;k>=0;k--){const t=(all[k].type||'text').toLowerCase();if(['text','email','tel'].includes(t)&&vis(all[k])){set(all[k],u);break;}}set(pw,p);}
    else{const el=all.find(e=>['email','text','tel'].includes((e.type||'text').toLowerCase())&&vis(e));if(el)set(el,u);}})()`;
  tab.wc.executeJavaScript(js, true).catch(() => {});
}

// ------------------------------------------------------------------ files and importing
async function pickFile(title, name, extensions) {
  const r = await dialog.showOpenDialog(cur.win, { title, properties: ['openFile'], filters: [{ name, extensions }] });
  return r.canceled ? '' : r.filePaths[0];
}
async function openFileDialog() {
  if (STREAMING) return;
  const p = await pickFile('Open file', 'Documents, pages and media', openfiles.EXTS);
  const url = p && openfiles.fileTarget(p); if (url) createTab(url);
}
function addBookmarks(list) {
  const bm = vault.data.bookmarks, have = new Set(bm.map(b => b.url)); let added = 0;
  for (const x of list) {
    const url = String(x.url || '');
    if (!isHttp(url) || url.length > 4000 || have.has(url) || bm.length >= 5000) continue;
    have.add(url); added++; bm.push({ id: crypto.randomUUID(), title: String(x.title || '').slice(0, 200) || displayUrl(url), url });
  }
  if (added) { vault.save(); layout(); pushState(); }
  return { found: list.length, added };
}
async function importPasswords() {
  const file = await pickFile('Choose the password CSV you exported', 'Password export (CSV)', ['csv']);
  if (!file) return null;
  const list = importer.fromCsv(fs.readFileSync(file, 'utf8')); let added = 0;
  for (const x of list) {
    const origin = originOf(x.url); if (!/^https?:/i.test(origin)) continue;
    const username = x.username.slice(0, 256), password = x.password.slice(0, 1024);
    if (vault.data.logins.some(l => l.origin === origin && l.username === username)) continue;
    vault.data.logins.push({ id: crypto.randomUUID(), origin, username, password, created: Date.now() }); added++;
  }
  vault.save(); pushState();
  const r = await ask(cur?.win, { type: 'question', title: 'Delete the export?', message: 'Delete the CSV file now?', detail: path.basename(file) + ' holds your passwords in plain text. They are now saved encrypted in Krypton Browser. Deleting it cannot be undone.', buttons: ['Keep file', 'Delete it'], defaultId: 1, cancelId: 0 });
  if (r.response === 1) fs.rmSync(file, { force: true });
  return { found: list.length, added };
}

async function importCookies() {
  const file = await pickFile('Choose the cookie file you exported', 'Cookie export (JSON or cookies.txt)', ['json', 'txt']);
  if (!file) return null;
  const list = importer.fromCookies(fs.readFileSync(file, 'utf8')); let added = 0;
  for (const c of list) { if (c.expirationDate && c.expirationDate * 1000 < Date.now()) continue; try { await ses.cookies.set(c); added++; } catch {} }
  await ses.cookies.flushStore();
  const r = await ask(cur?.win, { type: 'question', title: 'Delete the export?', message: 'Delete the cookie file now?', detail: path.basename(file) + ' lets anyone who has it sign in to your accounts. The cookies are now stored encrypted in Krypton Browser. Deleting it cannot be undone.', buttons: ['Keep file', 'Delete it'], defaultId: 1, cancelId: 0 });
  if (r.response === 1) fs.rmSync(file, { force: true });
  return { found: list.length, added };
}

// ------------------------------------------------------------------ carry one site's sign-in from the main browser to Krypton Streaming Mode
const STREAM_EXE = path.join(path.dirname(process.execPath), '..', 'krypton-bigscreen', 'Krypton.exe');
const PLAYER_PAGE = /^https:\/\/www\.(disneyplus\.com\/([a-z-]+\/)?(play|video)\/|netflix\.com\/watch\/)/i;
const SIGNIN_DOMAINS = { 'disneyplus.com': ['disneyplus.com', 'disney.com', 'bamgrid.com'] };
const MAIN_EXE = STREAMING ? path.join(path.dirname(process.execPath), '..', 'krypton-app', 'Krypton.exe') : process.execPath;
const bigData = () => process.env.SNW_DATA ? process.env.SNW_DATA + '-big' : path.join(app.getPath('appData'), 'Krypton Streaming');
function openBigScreen() {
  if (PRIVATE || torOn) { ask(cur?.win, { type: 'warning', message: 'Streaming Mode does not go through Tor.', detail: 'Leave private mode first, then open Streaming Mode.' }); return; }
  if (!fs.existsSync(STREAM_EXE)) return;
  const env = { ...process.env }; if (env.SNW_DATA) env.SNW_DATA = bigData();
  spawn(STREAM_EXE, [], { detached: true, stdio: 'ignore', env }).unref();
}
function setJumpList() {                       // right-click menu on the taskbar button
  if (process.platform !== 'win32' || !app.isPackaged) return;
  const task = (title, args, icon) => ({ program: MAIN_EXE, arguments: args, title, description: title, iconPath: icon, iconIndex: 0 });
  app.setUserTasks([task('New tab', '--new-tab', MAIN_EXE), task('New window', '--new-window', MAIN_EXE), ...(fs.existsSync(STREAM_EXE) ? [task('Streaming Mode window', '--big-screen', STREAM_EXE)] : [])]);
}
function tagShortcuts() {                      // pinned and desktop shortcuts need the same identity, or Windows shows two taskbar buttons
  if (process.platform !== 'win32' || !app.isPackaged || STREAMING || process.env.SNW_DATA) return;
  const start = path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs');
  for (const dir of [app.getPath('desktop'), start, path.join(app.getPath('appData'), 'Microsoft', 'Internet Explorer', 'Quick Launch', 'User Pinned', 'TaskBar')]) {
    let names = []; try { names = fs.readdirSync(dir).filter(f => /\.lnk$/i.test(f)); } catch {}
    for (const f of names) {
      try {
        const file = path.join(dir, f), s = shell.readShortcutLink(file);
        if (s.target.toLowerCase() === process.execPath.toLowerCase() && s.appUserModelId !== APP_ID) shell.writeShortcutLink(file, 'update', { target: s.target, appUserModelId: APP_ID });
      } catch {}
    }
  }
}
async function sendToStreaming(auto) {
  const t = auto || activeTab(); if (!t || PRIVATE || torOn || STREAMING) return;
  const url = t.wc.getURL(); if (!/^https:/i.test(url)) return;
  const site = siteOf(safeHost(url)), domains = SIGNIN_DOMAINS[site] || [site];
  const r = await ask(cur?.win, { type: 'question', title: 'Krypton Streaming Mode', message: auto ? 'You need to play this on streaming mode. Open it there?' : `Open ${site} in Krypton Streaming Mode, still signed in?`, detail: 'Krypton Streaming Mode is Krypton\'s movie player. It turns off some security locks so films can play. Only your sign-in for this site is copied there, and Streaming Mode forgets it when you close it. Your saved passwords and other accounts stay here.', buttons: ['Cancel', 'Open it'], defaultId: 1, cancelId: 0 });
  if (r.response !== 1) return;
  const cookies = (await ses.cookies.get({})).filter(c => { const h = c.domain.replace(/^\./, ''); return domains.some(d => h === d || h.endsWith('.' + d)); });
  let storage = {}; try { storage = JSON.parse(await t.wc.executeJavaScript('JSON.stringify(Object.assign({}, localStorage))')); } catch {}
  const dir = bigData(); fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'handoff.json'), JSON.stringify({ at: Date.now(), url, cookies, storage }));   // read once and deleted by the other app
  setTimeout(() => { try { fs.rmSync(path.join(dir, 'handoff.json'), { force: true }); } catch {} }, 30000);
  openBigScreen();
  if (auto) { if (t.wc.navigationHistory.canGoBack()) t.wc.navigationHistory.goBack(); else t.wc.loadURL(HOME); }
}
async function receiveHandoff() {
  if (!STREAMING) return;
  const file = path.join(app.getPath('userData'), 'handoff.json'); let data;
  try { data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return; } finally { try { fs.rmSync(file, { force: true }); } catch {} }
  if (Date.now() - data.at > 120000 || !/^https:\/\//.test(data.url)) return;
  await ses.clearStorageData(); await ses.clearCache(); await ses.clearAuthCache();
  for (const c of data.cookies.length ? importer.fromCookies(JSON.stringify(data.cookies)) : []) { try { await ses.cookies.set(c); } catch {} }
  const tab = createTab(data.url); if (!tab) return;
  for (const other of allTabs()) if (other !== tab) closeTab(other.id);
  tab.wc.once('did-finish-load', async () => {
    try {
      await tab.wc.executeJavaScript(`(()=>{if(location.origin!==${JSON.stringify(new URL(data.url).origin)})return;const d=${JSON.stringify(data.storage)};for(const k in d)localStorage.setItem(k,d[k]);})()`);
      tab.wc.loadURL(data.url);
    } catch {}
  });
}

// ------------------------------------------------------------------ privacy actions
async function clearBrowsingData() {
  await ses.clearStorageData();      // everything incl. cookies
  await ses.clearCache(); await ses.clearHostResolverCache();
  allTabs().forEach(t => t.wc.reload());
}
async function clearTransient() {
  try {
    await ses.clearCache(); await ses.clearHostResolverCache();
    await ses.clearStorageData({ storages: ['cachestorage', 'serviceworkers', 'shadercache', 'websql', 'filesystem'] });
  } catch {}
}
function enableEFS() {
  if (process.platform !== 'win32') return;
  const marker = path.join(app.getPath('userData'), '.efs-done');
  if (fs.existsSync(marker)) { efs.state = 'on'; return; }
  execFile('cipher', ['/e', '/a', '/s:' + app.getPath('userData')], { windowsHide: true, timeout: 120000 }, (err, out) => {
    efs.state = (!err && !/error|denied|not supported/i.test(out || '')) ? 'on' : 'unavailable';
    if (efs.state === 'on') { try { fs.writeFileSync(marker, '1'); } catch {} }
  });
}

// ------------------------------------------------------------------ Tor
function findTor() {
  if (LINUX) return ['/usr/bin/tor', '/usr/sbin/tor'].find(p => fs.existsSync(p)) || null;
  const home = process.env.USERPROFILE || '', local = process.env.LOCALAPPDATA || '';
  const list = [path.join(app.getPath('userData'), 'tor', 'tor.exe'),
    path.join(home, 'Desktop', 'Tor Browser', 'Browser', 'TorBrowser', 'Tor', 'tor.exe'),
    path.join(home, 'OneDrive', 'Desktop', 'Tor Browser', 'Browser', 'TorBrowser', 'Tor', 'tor.exe'),
    path.join(local, 'Tor Browser', 'Browser', 'TorBrowser', 'Tor', 'tor.exe'),
    path.join(process.env.ProgramFiles || '', 'Tor Browser', 'Browser', 'TorBrowser', 'Tor', 'tor.exe'),
    path.join(home, 'Downloads', 'Tor Browser', 'Browser', 'TorBrowser', 'Tor', 'tor.exe')];
  return list.find(p => fs.existsSync(p)) || null;
}
async function setTor(on) {
  if (on === torOn) return;
  if (on) {
    const exe = findTor();
    if (!exe) { ask(cur?.win, { type: 'warning', message: 'Tor was not found.', detail: 'Install Tor Browser (winget install TorProject.TorBrowser) and try again. Nothing was changed, so you are still on a normal connection.' }); return; }
    torOn = true; torStatus = 'Starting Tor...';
    await ses.setProxy({ proxyRules: `socks5://127.0.0.1:${TOR_PORT}`, proxyBypassRules: '<-loopback>' });   // proxy first: fail closed while Tor boots
    await ses.closeAllConnections();
    allTabs().forEach(t => t.wc.setWebRTCIPHandlingPolicy('disable_non_proxied_udp'));
    pushState();
    const dir = path.join(app.getPath('userData'), 'tor-data'); fs.mkdirSync(dir, { recursive: true });
    const log = path.join(dir, 'notice.log'); try { fs.rmSync(log); } catch {}
    const fw = (p) => p.replace(/\\/g, '/');
    fs.writeFileSync(path.join(dir, 'torrc'), [`SocksPort 127.0.0.1:${TOR_PORT}`, `DataDirectory ${fw(dir)}/state`, `Log notice file ${fw(log)}`, 'ClientOnly 1', 'AvoidDiskWrites 1', `__OwningControllerProcess ${process.pid}`].join('\n'));
    torProc = spawn(exe, ['-f', path.join(dir, 'torrc')], { windowsHide: true, stdio: 'ignore' });
    torProc.on('exit', () => { if (torOn) { torStatus = 'Tor stopped'; pushState(); } });
    const iv = setInterval(() => {
      let txt = ''; try { txt = fs.readFileSync(log, 'utf8'); } catch {}
      const m = [...txt.matchAll(/Bootstrapped (\d+)%/g)].pop();
      if (m) { torStatus = +m[1] === 100 ? 'Connected to Tor' : `Connecting to Tor ${m[1]}%`; pushState(); if (+m[1] === 100) { clearInterval(iv); torReady = true; if (PRIVATE) createTab('https://check.torproject.org/'); else allTabs().forEach(t => t.wc.reload()); for (const go of torWait.splice(0)) go(); } }
      if (!torOn) clearInterval(iv);
    }, 700);
  } else {
    torOn = false; torStatus = '';
    await ses.setProxy({ mode: 'system' }); await ses.closeAllConnections();
    stopTor();
    allTabs().forEach(t => { t.wc.setWebRTCIPHandlingPolicy('default_public_interface_only'); });
    pushState();
  }
}
function stopTor() { if (torProc) { try { torProc.kill(); } catch {} torProc = null; } }
async function installTor() {
  if (LINUX) throw new Error('Install Tor with:  sudo pacman -S tor');
  flashExt('Downloading Tor...', 0);
  const get = async (u) => { const r = await ses.fetch(u, { bypassCustomProtocolHandlers: true }); if (!r.ok) throw new Error('torproject.org answered HTTP ' + r.status); return r; };
  const ver = (await (await get('https://aus1.torproject.org/torbrowser/update_3/release/downloads.json')).json()).version;
  if (!/^\d+(\.\d+)+$/.test(String(ver))) throw new Error('Unexpected Tor version reply.');
  const name = `tor-expert-bundle-windows-x86_64-${ver}.tar.gz`, base = `https://dist.torproject.org/torbrowser/${ver}/`;
  const sums = await (await get(base + 'sha256sums-signed-build.txt')).text();
  const want = (sums.split(/\r?\n/).find(l => l.includes(name)) || '').trim().split(/\s+/)[0];
  if (!/^[0-9a-f]{64}$/i.test(want)) throw new Error('Could not read the published checksum.');
  const buf = Buffer.from(await (await get(base + name)).arrayBuffer());
  if (crypto.createHash('sha256').update(buf).digest('hex') !== want.toLowerCase()) throw new Error('Checksum mismatch. The download was discarded.');
  flashExt('Installing Tor...', 0);
  const dir = app.getPath('userData'), tmp = path.join(dir, 'tor-download.tar.gz');
  fs.writeFileSync(tmp, buf);
  await new Promise((res, rej) => execFile(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe'), ['-xzf', tmp, '-C', dir], { windowsHide: true, timeout: 120000 }, (e) => e ? rej(e) : res()));
  try { fs.rmSync(tmp); } catch {}
  if (!findTor()) throw new Error('Tor was unpacked but tor.exe was not found.');
  flashExt('Tor ' + ver + ' installed');
}
function restartApp(priv) {
  const args = process.argv.slice(1).filter(a => a.startsWith('--') && !['--', '--snw-private', '--new-tab', '--new-window', '--big-screen'].includes(a));   // switches only, not opened links or files
  if (priv) args.push('--snw-private');
  app.relaunch({ args }); app.quit();
}
async function torPrompt() {
  if (PRIVATE) {
    const r = await ask(cur?.win, { type: 'question', buttons: ['Stay private', 'Yes, restart'], defaultId: 0, cancelId: 0, title: 'Private mode (with Tor)', message: 'Turn off private mode?', detail: 'The browser restarts on a normal connection. Nothing from this private session is kept.' });
    if (r.response === 1) restartApp(false);
    return;
  }
  if (!findTor()) {
    const d = await ask(cur?.win, { type: 'question', buttons: ['Not now', 'Download Tor'], defaultId: 1, cancelId: 0, title: 'Private mode (with Tor)', message: 'Private mode uses Tor, which is not installed yet.',
      detail: 'Download the official Tor bundle (about 24 MB) from torproject.org? It is checked against its published SHA-256 and kept inside Krypton Browser\'s encrypted folder.' });
    if (d.response !== 1) return;
    try { await installTor(); } catch (e) { flashExt('', 1); ask(cur?.win, { type: 'error', message: 'Could not install Tor.', detail: String(e.message || e) }); return; }
  }
  const r = await ask(cur?.win, { type: 'question', buttons: ['No', 'Yes, restart'], defaultId: 0, cancelId: 0, title: 'Private mode (with Tor)', message: 'Restart in private mode?',
    detail: 'All traffic goes through Tor, so your internet provider can see that you use Tor but not what you search or which sites you visit. No cookies, logins or history are kept.' });
  if (r.response === 1) restartApp(true);
}

// ------------------------------------------------------------------ UI <-> main
function sendUI(ch, ...a) { if (cur && !cur.ui.webContents.isDestroyed()) cur.ui.webContents.send(ch, ...a); }
function buildState(w) {
  const t = activeTab(w); const st = settings(); const url = t ? t.wc.getURL() : '';
  const eng = ENGINES[st.engine] || ENGINES.duckduckgo;
  return {
    tabs: w.tabs.map(x => ({ id: x.id, title: x.title, favicon: x.favicon, loading: x.loading, priv: !!x.priv, asleep: !!x.asleep })), activeId: w.activeId,
    url: displayUrl(url), rawUrl: url, secure: /^https:/i.test(url) ? 'secure' : /^http:/i.test(url) ? 'insecure' : 'internal',
    canBack: !!t && t.wc.navigationHistory.canGoBack(), canFwd: !!t && t.wc.navigationHistory.canGoForward(), loading: !!t && t.loading,
    engine: { id: st.engine, name: eng[0] }, torOn, torStatus, locked: !vault.unlocked, priv: PRIVATE, streaming: STREAMING,
    blocked: t ? t.blocked : 0, siteAllowed: !!(t && blocker && blocker.isAllowed(safeHost(url))),
    bookmarks: vault.unlocked && st.showBookmarks ? bookmarks().map(b => ({ id: b.id, title: b.title, url: b.url })) : null,
    bookmarked: !!t && vault.unlocked && bookmarks().some(b => b.url === url),
    hasLogin: !!t && t.hasLogin, loginMatches: t ? loginsFor(originOf(url)).length : 0,
    saveBar: w.saveBar ? { host: new URL(w.saveBar.origin).host, username: w.saveBar.username, kind: w.saveBar.kind } : null,
    extensions: extList().map(e => ({ id: e.id, name: e.name, icon: e.icon, popup: e.popup })), extStatus,
    findOpen: w.findOpen, maximized: w.win.isMaximized(), anim: st.animations,
    downloads: downloads.length ? { active: downloads.filter(d => d.state === 'progressing').length } : null,
    theme: { c1: st.c1, c2: st.c2, c3: st.c3, c4: st.c4, angle: st.angle }
  };
}
function pushState() {
  for (const w of wins) {
    if (w.timer) continue;
    w.timer = setTimeout(() => { w.timer = null; if (!w.win.isDestroyed() && !w.ui.webContents.isDestroyed()) w.ui.webContents.send('state', buildState(w)); }, 16);
  }
}
function popup(menu, rect) { menu.popup({ window: cur.win, x: Math.round(rect.x), y: Math.round(rect.y) }); }

function setSetting(patch) {
  if (!vault.unlocked) return;
  Object.assign(vault.data.settings, patch); vault.save(); layout(); applyIcon(); pushState();
}

function onUI(e, cmd, arg) {
  const w = wins.find(x => x.ui.webContents.id === e.sender.id || (x.dl && x.dl.webContents.id === e.sender.id)); if (!w) return;
  cur = w;
  if (String(cmd).startsWith('dl-')) return downloadAction(w, cmd, arg);
  const t = activeTab();
  switch (cmd) {
    case 'ready': pushState(); break;
    case 'go': if (t) { t.wc.loadURL(resolveInput(arg, t.priv)); t.wc.focus(); } break;
    case 'back': t && t.wc.navigationHistory.goBack(); break;
    case 'forward': t && t.wc.navigationHistory.goForward(); break;
    case 'reload': t && (t.loading ? t.wc.stop() : t.wc.reload()); break;
    case 'tor-click': torPrompt(); break;
    case 'privacy-panel': openPanel(arg); break;
    case 'newtab': createTab(HOME); sendUI('focus-address'); break;
    case 'newprivate': openPrivateTab(); break;
    case 'activate': activateTab(arg); break;
    case 'close': closeTab(arg); break;
    case 'tab-drop': dropTab(+arg); break;
    case 'win': if (arg === 'min') w.win.minimize(); else if (arg === 'max') (w.win.isMaximized() ? w.win.unmaximize() : w.win.maximize()); else if (arg === 'close') w.win.close(); break;
    case 'bookmark': toggleBookmark(); break;
    case 'bm-open': { const b = bookmarks().find(x => x.id === arg); if (b && t) t.wc.loadURL(b.url); break; }
    case 'bm-menu': { const b = bookmarks().find(x => x.id === arg.id); if (!b) break;
      popup(Menu.buildFromTemplate([{ label: 'Open in new tab', click: () => createTab(b.url, false) }, { label: 'Remove bookmark', click: () => { vault.data.bookmarks = vault.data.bookmarks.filter(x => x.id !== b.id); vault.save(); pushState(); } }]), arg.rect); break; }
    case 'engine-menu': {
      const cur = settings().engine;
      popup(Menu.buildFromTemplate(Object.entries(ENGINES).map(([id, v]) => ({ label: v[0], type: 'radio', checked: id === cur, click: () => { setSetting({ engine: id }); } }))), arg); break; }
    case 'fill-menu': {
      ensureUnlocked().then(ok => { if (!ok) return; const tt = activeTab(); if (!tt || tt.priv) return; const list = loginsFor(originOf(tt.wc.getURL()));
        const items = list.length ? list.map(l => ({ label: l.username || '(no username)', click: () => fillLogin(tt, l) })) : [{ label: 'No saved logins for this site', enabled: false }];
        items.push({ type: 'separator' }, { label: 'Manage passwords...', click: () => createTab('snw://app/settings.html#passwords') });
        popup(Menu.buildFromTemplate(items), arg); }); break; }
    case 'main-menu': {
      const st = settings();
      const bm = bookmarks().slice(0, 30).map(b => ({ label: b.title.slice(0, 50) || b.url, click: () => createTab(b.url) }));
      popup(Menu.buildFromTemplate([
        { label: 'New tab', accelerator: 'Ctrl+T', click: () => { createTab(HOME); sendUI('focus-address'); } },
        { label: 'New window', accelerator: 'Ctrl+N', click: () => createWindow() },
        ...(!STREAMING && !PRIVATE ? [{ label: 'New private tab (with Tor)', accelerator: 'Ctrl+Shift+P', click: () => openPrivateTab() }] : []),
        ...(!STREAMING && fs.existsSync(STREAM_EXE) ? [{ label: 'Streaming Mode window', click: openBigScreen }] : []),
        { label: 'Open file...', accelerator: 'Ctrl+O', click: openFileDialog },
        ...(!STREAMING && !PRIVATE && fs.existsSync(STREAM_EXE) && t && /^https:/i.test(t.wc.getURL()) ? [{ label: 'Watch this page in Streaming Mode (stay signed in)', click: () => sendToStreaming() }] : []),
        { label: 'Find in page', accelerator: 'Ctrl+F', click: openFind },
        { label: 'Bookmarks', submenu: bm.length ? bm : [{ label: 'None yet', enabled: false }] },
        { label: 'Show bookmarks bar', type: 'checkbox', checked: st.showBookmarks, click: (mi) => setSetting({ showBookmarks: mi.checked }) },
        { label: 'Animations', type: 'checkbox', checked: st.animations, click: (mi) => setSetting({ animations: mi.checked }) },
        { label: 'Memory saver (sleep idle tabs)', type: 'checkbox', checked: st.memorySaver, click: (mi) => setSetting({ memorySaver: mi.checked }) },
        { type: 'separator' },
        { label: 'Passwords', click: () => createTab('snw://app/settings.html#passwords') },
        { label: 'Settings', click: () => createTab('snw://app/settings.html') },
        { label: 'Clear cookies and site data', accelerator: 'Ctrl+Shift+Del', click: clearBrowsingData },
        { type: 'separator' },
        { label: 'Quit', click: () => app.quit() }
      ]), arg); break; }
    case 'savebar': {
      const s = w.saveBar; w.saveBar = null; layout(w);
      if (s && arg === 'save' && vault.unlocked) {
        const L = vault.data.logins; const ex = L.find(l => l.origin === s.origin && l.username === s.username);
        if (ex) { ex.password = s.password; ex.updated = Date.now(); } else L.push({ id: crypto.randomUUID(), origin: s.origin, username: s.username, password: s.password, created: Date.now() });
        vault.save();
      } else if (s && arg === 'never' && vault.unlocked) { vault.data.neverSave.push(s.origin); vault.save(); }
      pushState(); break; }
    case 'find': if (t && arg.text) t.wc.findInPage(arg.text, { forward: arg.forward !== false, findNext: !!arg.next }); else if (t) t.wc.stopFindInPage('clearSelection'); break;
    case 'find-close': closeFind(); break;
    case 'unlock': ensureUnlocked().then(() => { layout(); pushState(); }); break;
    case 'ext-popup': openExtPopup(String(arg.id), arg.rect); break;
    case 'ext-menu': { const e = ses.extensions.getExtension(String(arg.id)); if (!e) break;
      popup(Menu.buildFromTemplate([{ label: e.name, enabled: false }, { type: 'separator' }, { label: 'Manage extensions', click: () => createTab('snw://app/settings.html#extensions') },
        { label: 'Remove extension', click: () => { extmgr.remove(ses, extDir(), e.id); forgetGrants(e.id); if (vault.unlocked) { (vault.data.removedDefaults = vault.data.removedDefaults || []).push(e.id); vault.save(); } pushState(); } }]), arg.rect); break; }
  }
}

// credentials captured from web pages (origin comes from Chromium, never from the page)
ipcMain.on('page:credentials', (e, c) => {
  if (PRIVATE || STREAMING || !vault.unlocked || !e.senderFrame || e.senderFrame !== e.sender.mainFrame) return;
  const tab = allTabs().find(t => t.wc.id === e.sender.id); if (!tab || tab.priv) return;
  const origin = originOf(e.senderFrame.url); if (!/^https:/i.test(origin)) return;
  if (vault.data.neverSave.includes(origin)) return;
  const username = String(c && c.username || '').slice(0, 256), password = String(c && c.password || '').slice(0, 1024);
  if (!password) return;
  const ex = vault.data.logins.find(l => l.origin === origin && l.username === username);
  if (ex && ex.password === password) return;
  tab.w.saveBar = { origin, username, password, kind: ex ? 'update' : 'save', tabId: tab.id };
  layout(tab.w); pushState();
});
ipcMain.on('page:key', (e, k) => {           // a key the page itself did not handle: treat as a browser shortcut
  const tab = allTabs().find(t => t.wc.id === e.sender.id); if (!tab || tab.id !== tab.w.activeId || !k || typeof k.key !== 'string') return;
  shortcut({ control: !!k.ctrl, meta: false, shift: !!k.shift, alt: !!k.alt, key: k.key.slice(0, 12) }, tab.wc, true);
});
ipcMain.on('page:hasLogin', (e, v) => {
  const tab = allTabs().find(t => t.wc.id === e.sender.id); if (!tab) return;
  if (tab.hasLogin !== !!v) { tab.hasLogin = !!v; pushState(); }
});

// things hidden on web pages
const hidden = new Hidden(() => vault, PRIVATE);
const pageOf = (e) => {          // the tab and site a page message really comes from
  const tab = allTabs().find(t => t.wc.id === e.sender.id);
  return tab && e.senderFrame && e.senderFrame === e.sender.mainFrame && isHttp(e.senderFrame.url) ? { tab, host: safeHost(e.senderFrame.url) } : null;
};
function sendHidden(host) { for (const t of allTabs()) if (!t.wc.isDestroyed() && safeHost(t.wc.getURL()) === host) t.wc.send('hide:set', hidden.list(host, t.priv)); }
ipcMain.handle('hide:list', (e) => { const p = pageOf(e); return { items: p ? hidden.list(p.host, p.tab.priv) : [], anim: settings().animations }; });
ipcMain.on('hide:add', (e, c) => { const p = pageOf(e); if (!p || !p.tab.picking || !c) return; hidden.add(p.host, p.tab.priv, c.sel, c.label); sendHidden(p.host); });
ipcMain.on('hide:done', (e) => { const p = pageOf(e); if (p) p.tab.picking = false; });
ipcMain.on('page:typed', (e) => { const p = pageOf(e); if (p) p.tab.typed = true; });

// internal pages (settings, unlock, home) -> main
const isInternal = (e) => e.senderFrame && e.senderFrame === e.sender.mainFrame && /^snw:\/\/app\//i.test(e.senderFrame.url);
ipcMain.handle('snw', async (e, cmd, arg) => {
  if (!isInternal(e)) throw new Error('blocked');
  if (STREAMING && /^(import:|logins:add|ext:install)/.test(cmd)) throw new Error('Do that in Krypton Browser. Streaming Mode is only for watching.');
  const needVault = () => { if (!vault.unlocked) throw new Error('Vault is locked.'); };
  switch (cmd) {
    case 'dlg:get': { const d = dlgs.get(e.sender.id); if (!d) throw new Error('blocked'); return d.opts; }
    case 'dlg:size': { const d = dlgs.get(e.sender.id); if (!d) return false; const h = Math.max(140, Math.min(640, Math.ceil(+arg || 200) + 2));
      d.bw.setContentSize(460, h); const pb = (cur && !cur.win.isDestroyed()) ? cur.win.getBounds() : require('electron').screen.getPrimaryDisplay().workArea;
      d.bw.setPosition(Math.round(pb.x + (pb.width - 462) / 2), Math.round(pb.y + Math.max(40, (pb.height - h) / 3))); d.bw.show(); return true; }
    case 'dlg:answer': { const d = dlgs.get(e.sender.id); if (!d || d.done) return false; d.done = true; d.resolve({ response: Math.max(0, Math.min(d.opts.buttons.length - 1, +arg | 0)), checkboxChecked: false }); d.bw.close(); return true; }
    case 'vault:exists': return vault.exists();
    case 'vault:unlock': { vault.unlock(arg); vault.convertToAuto(); if (unlockWin) unlockWin.close(); return true; }
    case 'vault:prompt': await ensureUnlocked(); return vault.unlocked;
    case 'vault:isUnlocked': return vault.unlocked;
    case 'settings:get': needVault(); return { settings: settings(), engines: Object.fromEntries(Object.entries(ENGINES).map(([k, v]) => [k, v[0]])) };
    case 'settings:set': {
      needVault(); const ok = {}; for (const k of Object.keys(DEFAULTS)) if (arg && k in arg && typeof arg[k] === typeof DEFAULTS[k]) ok[k] = arg[k];
      if ('engine' in ok && !ENGINES[ok.engine]) delete ok.engine;
      if ('icon' in ok && !['auto', 'light', 'dark', 'colour'].includes(ok.icon)) delete ok.icon;
      for (const k of ['c1', 'c2', 'c3', 'c4']) if (k in ok && !/^#[0-9a-f]{6}$/i.test(ok[k])) delete ok[k];
      setSetting(ok); return settings(); }
    case 'engine:set': if (vault.unlocked && ENGINES[arg]) setSetting({ engine: arg }); return true;
    case 'search:results': {          // links for the home page dropdown, from whichever engine is selected
      const ptab = allTabs().find(x => x.wc.id === e.sender.id), pv = !!(ptab && ptab.priv), tr = torOn || pv;
      const query = String(arg || '').trim().slice(0, 300), engine = !pv && ENGINES[settings().engine] ? settings().engine : 'duckduckgo'; if (!query) return [];
      return suggest.results({ engine, query, ua: UA, tor: tr, prepare: hardenSession, preload: PRELOAD_PAGE,
        proxy: tr ? { proxyRules: `socks5://127.0.0.1:${pv ? PTOR_PORT : TOR_PORT}`, proxyBypassRules: '<-loopback>' } : { mode: 'system' } }); }
    case 'search:icon': return suggest.icon(String(arg || '').slice(0, 100));
    case 'go': { const tb = allTabs().find(x => x.wc.id === e.sender.id); if (tb) tb.wc.loadURL(resolveInput(arg, tb.priv)); return true; }
    case 'bookmarks:list': return vault.unlocked ? bookmarks().map(b => ({ id: b.id, title: b.title, url: b.url })) : [];
    case 'bookmarks:remove': needVault(); vault.data.bookmarks = vault.data.bookmarks.filter(b => b.id !== arg); vault.save(); pushState(); return true;
    case 'privacy:get': return privacyInfo();
    case 'privacy:hide': { const t = activeTab(); if (panel && !panel.isDestroyed()) panel.close();
      if (t && isHttp(t.wc.getURL())) { t.picking = true; t.wc.focus(); t.wc.send('hide:start', { anim: settings().animations }); } return true; }
    case 'privacy:unhide': { const t = activeTab(), h = t ? safeHost(t.wc.getURL()) : ''; if (h) { hidden.remove(h, String(arg)); sendHidden(h); } return privacyInfo(); }
    case 'privacy:forget': { const t = activeTab(); if (panel && !panel.isDestroyed()) panel.close(); if (t && isHttp(t.wc.getURL())) forgetSite(t); return true; }
    case 'privacy:more': { const t = activeTab(); if (panel && !panel.isDestroyed()) panel.close(); if (t) createTab('snw://app/trackers.html?t=' + t.id, true, t.w); return true; }
    case 'trackers:get': { const t = allTabs().find(x => x.id === Number(arg)); if (!t) return { gone: true, items: [] };
      const list = blocker.sources(Object.keys(t.blockedHosts));
      return { host: safeHost(t.wc.getURL()), items: Object.entries(t.blockedHosts).map(([h, n]) => ({ ...trackers.describe(h, list[h]), count: n })).sort((a, b) => a.rank - b.rank || b.count - a.count) }; }
    case 'privacy:set': { needVault(); const ok = {}; for (const k of ['blockTrackers', 'httpsOnly', 'stripParams', 'block3p', 'clearOnExit', 'memorySaver']) if (k in arg && typeof arg[k] === 'boolean') ok[k] = arg[k];
      setSetting(ok); return privacyInfo(); }
    case 'privacy:site': { needVault(); const t = activeTab(); const h = t ? siteOf(safeHost(t.wc.getURL())) : ''; if (!h || t.priv) return privacyInfo();
      const a = blocker.cfg.allow; const i = a.indexOf(h); if (arg && i < 0) a.push(h); if (!arg && i >= 0) a.splice(i, 1);
      vault.data.blocker = blocker.cfg; vault.save(); t.wc.reload(); pushState(); return privacyInfo(); }
    case 'privacy:open': createTab(String(arg) === 'blocker' ? 'snw://app/settings.html#blocker' : 'snw://app/settings.html#privacy'); if (panel && !panel.isDestroyed()) panel.close(); return true;
    case 'privacy:tor': if (panel && !panel.isDestroyed()) panel.close(); torPrompt(); return true;
    case 'blocker:info': needVault(); return { lists: blocker.info(), custom: blocker.cfg.custom, allow: blocker.cfg.allow, total: blocker.set.size, torOn, busy: listsBusy };
    case 'blocker:toggle': { needVault(); if (!BLOCK_LISTS[arg.id]) throw new Error('Unknown list.'); blocker.cfg.lists[arg.id] = !!arg.on; blocker.rebuild(); vault.data.blocker = blocker.cfg; vault.save();
      if (arg.on) await updateLists(false); return true; }
    case 'blocker:update': { needVault(); if (torOn) throw new Error('Filter lists are downloaded without Tor. Leave private mode to update them.'); const errs = await updateLists(true); return errs || []; }
    case 'blocker:custom': { needVault(); const d = String(arg.domain || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, ''); if (!DOMAIN_RE.test(d) || !d.includes('.')) throw new Error('Enter a domain like ads.example.com');
      const c = blocker.cfg.custom; const i = c.indexOf(d); if (arg.remove) { if (i >= 0) c.splice(i, 1); } else if (i < 0) c.push(d);
      blocker.rebuild(); vault.data.blocker = blocker.cfg; vault.save(); return true; }
    case 'blocker:allow': { needVault(); const a = blocker.cfg.allow; const i = a.indexOf(String(arg)); if (i >= 0) a.splice(i, 1); vault.data.blocker = blocker.cfg; vault.save(); return true; }
    case 'logins:list': needVault(); return vault.data.logins.map(l => ({ id: l.id, origin: l.origin, username: l.username, created: l.created }));
    case 'logins:reveal': { needVault();
      const r = await ask(cur?.win, { type: 'question', buttons: ['Cancel', 'Show password'], defaultId: 0, cancelId: 0, title: 'Show saved password', message: 'Show this saved password on screen?' });
      if (r.response !== 1) throw new Error('Cancelled.');
      const l = vault.data.logins.find(x => x.id === arg.id); return l ? l.password : ''; }
    case 'logins:add': { needVault(); const o = originOf(arg.origin.includes('://') ? arg.origin : 'https://' + arg.origin); if (!o) throw new Error('Invalid site.');
      vault.data.logins.push({ id: crypto.randomUUID(), origin: o, username: String(arg.username || ''), password: String(arg.password || ''), created: Date.now() }); vault.save(); pushState(); return true; }
    case 'logins:delete': needVault(); vault.data.logins = vault.data.logins.filter(l => l.id !== arg); vault.save(); pushState(); return true;
    case 'data:clear': await clearBrowsingData(); return true;
    case 'status': return { dpapi: vault.dpapi, efs: efs.state, widevine: components ? JSON.stringify(components.status()) : 'not available in this build', chromium: process.versions.chrome, electron: process.versions.electron, tor: torOn, torFound: !!findTor() };
    case 'open': if (isHttp(arg)) createTab(arg); return true;
    case 'dl:get': { const d = byId.get(+arg); return d ? { name: d.name, path: d.path, state: d.state, got: d.got, total: d.total, paused: d.paused, risky: d.risky, check: d.check || null } : null; }
    case 'dl:list': return dlList();
    case 'dl:clear': case 'dl:cancel': case 'dl:open': case 'dl:folder': downloadAction(cur, cmd.replace(':', '-'), +arg); return true;
    case 'ext:list': return extList();
    case 'default:get': return defaultBrowser.status();
    case 'default:set': if (STREAMING) throw new Error('Set the default from the main Krypton Browser.'); await defaultBrowser.register(process.execPath); if (!LINUX) await shell.openExternal(defaultBrowser.SETTINGS_URI); return true;
    case 'import:sources': return importer.sources().map(x => ({ id: x.id, name: x.name, empty: !x.files.length }));
    case 'import:browser': { needVault(); if (PRIVATE) throw new Error('Leave private mode to import.'); const src = importer.sources().find(x => x.id === arg); if (!src) throw new Error('That browser was not found.');
      return addBookmarks(importer.readSource(src, app.getPath('userData'))); }
    case 'import:bookmarks-file': { needVault(); if (PRIVATE) throw new Error('Leave private mode to import.'); const file = await pickFile('Choose an exported bookmarks file', 'Bookmarks (HTML)', ['html', 'htm']);
      return file ? addBookmarks(importer.fromHtml(fs.readFileSync(file, 'utf8'))) : null; }
    case 'import:cookies': needVault(); if (PRIVATE) throw new Error('Leave private mode to import.'); return importCookies();
    case 'import:passwords': needVault(); if (PRIVATE) throw new Error('Leave private mode to import.'); return importPasswords();
    case 'ext:install': { const e = await installExtension(String(arg)); return { id: e.id, name: e.name }; }
    case 'ext:remove': { needVault(); const id = String(arg); extmgr.remove(ses, extDir(), id); forgetGrants(id); (vault.data.removedDefaults = vault.data.removedDefaults || []); if (!vault.data.removedDefaults.includes(id)) vault.data.removedDefaults.push(id); vault.save(); pushState(); return true; }
  }
  throw new Error('unknown command');
});
ipcMain.on('ui', onUI);

// ------------------------------------------------------------------ boot
const openTargets = (argv, cwd) => openfiles.targets(argv, cwd).filter(u => !STREAMING || isHttp(u));
function createWindow({ urls, bounds, empty } = {}) {
  const near = cur && !cur.win.isDestroyed() ? cur.win.getNormalBounds() : null;
  const at = bounds || (near ? { x: near.x + 28, y: near.y + 28, width: near.width, height: near.height } : { width: 1320, height: 840 });
  const win = new BaseWindow({ ...at, minWidth: 720, minHeight: 460, frame: false, backgroundColor: '#ffffff', icon: ICO.colour, show: false, title: STREAMING ? 'Krypton Streaming Mode' : PRIVATE ? 'Krypton Browser (private)' : 'Krypton Browser' });
  const ui = new WebContentsView({ webPreferences: { preload: PRELOAD_UI, sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false, devTools: !!process.env.SNW_DEV } });
  const w = { win, ui, tabs: [], activeId: null, saveBar: null, findOpen: false, fullscreen: false, timer: null };
  wins.push(w); cur = w;
  win.contentView.addChildView(ui);
  ui.webContents.on('did-fail-load', (e, code, desc, url) => { console.error('UI load failed', code, desc, url); });
  ui.webContents.loadURL('snw://ui/ui.html');
  ui.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  for (const ev of ['resize', 'maximize', 'unmaximize']) win.on(ev, () => { layout(w); pushState(); });
  win.on('focus', () => { cur = w; });
  win.on('closed', () => {
    wins.splice(wins.indexOf(w), 1); if (cur === w) cur = wins[wins.length - 1] || null;
    for (const t of w.tabs.splice(0)) { if (chromeExt) { try { chromeExt.removeTab(t.wc); } catch {} } try { t.wc.close(); } catch {} }
    try { ui.webContents.close(); } catch {}
    if (w.dl) { try { w.dl.webContents.close(); } catch {} }
  });
  applyIcon();
  ui.webContents.once('did-finish-load', async () => {
    win.show(); pushState();
    if (!brandHeader) brandHeader = await ui.webContents.executeJavaScript(`navigator.userAgentData.brands.map(b => '"' + b.brand + '";v="' + b.version + '"').join(', ')`).catch(() => '');
    if (empty) return;                                    // a dragged tab is moving in
    if (urls && urls.length) urls.forEach(u => createTab(u, true, w)); else createTab(HOME, true, w);
    receiveHandoff();
    if (process.env.SNW_SHOT) setTimeout(async () => { fs.writeFileSync(process.env.SNW_SHOT, (await ui.webContents.capturePage()).toPNG()); }, 6000);
  });
  layout(w);
  return w;
}

app.on('second-instance', (e, argv, cwd) => {
  if (argv.includes('--big-screen') && !STREAMING) return openBigScreen();
  if (!cur) return;
  const urls = openTargets(argv, cwd);
  if (argv.includes('--new-window')) return createWindow({ urls });
  if (cur.win.isMinimized()) cur.win.restore(); cur.win.focus();
  urls.forEach(u => createTab(u));
  if (argv.includes('--new-tab')) { createTab(HOME); cur.ui.webContents.focus(); sendUI('focus-address'); }
  receiveHandoff();
});
app.on('window-all-closed', () => app.quit());
app.on('before-quit', (e) => {
  if (quitting) return; quitting = true; e.preventDefault();
  stopTor(); stopPrivTor();
  const done = () => { try { vault.lock(); } catch {} if (STREAMING) forgetBigScreen(); app.exit(0); };
  (async () => { try { if (settings().clearOnExit) await clearTransient(); } catch {} done(); })();
});

// Chromium keeps small site-visit records that are not history you can see but still show where you have been: the site-interaction
// database, shared compression dictionaries and private-state tokens. They are removed at every start, before anything can open them.
function forgetSiteTraces() {
  const base = app.getPath('userData');
  for (const dir of [base, path.join(base, 'Partitions', 'snw')]) {
    for (const name of ['DIPS', 'DIPS-journal', 'DIPS-wal', 'DIPS-shm', 'Shared Dictionary']) { try { fs.rmSync(path.join(dir, name), { recursive: true, force: true }); } catch {} }
    // Trust Tokens: private-state tokens; TransportSecurity: every site that asked for HTTPS-only (HSTS); Network Persistent State: per-site connection hints
    for (const name of ['Trust Tokens', 'Trust Tokens-journal', 'TransportSecurity', 'Network Persistent State', 'NetworkDataMigrated']) { try { fs.rmSync(path.join(dir, 'Network', name), { force: true }); } catch {} }
    for (const name of ['declarative_performance_observer.db', 'declarative_performance_observer.db-journal']) { try { fs.rmSync(path.join(dir, name), { force: true }); } catch {} }
  }
}

app.whenReady().then(async () => {
  if (!STREAMING && !PRIVATE && process.argv.includes('--big-screen') && fs.existsSync(STREAM_EXE)) { openBigScreen(); return app.exit(0); }   // taskbar menu while Krypton is closed
  if (components && components.whenReady && !TORIFY) { try { await Promise.race([components.whenReady(), new Promise(r => setTimeout(r, 15000))]); } catch {} }
  forgetSiteTraces();
  vault = new Vault(path.join(app.getPath('userData'), 'vault.snw'), safeStorage);
  ses = session.fromPartition(PARTITION);
  hardenSession(ses); registerScheme(ses); registerScheme(session.defaultSession, true);
  enableEFS();
  if (!(await ensureUnlocked())) return app.quit();
  if (STREAMING && !vault.data.bookmarks.length) {          // starting points on the streaming home page
    for (const [title, url] of [['Disney+', 'https://www.disneyplus.com/'], ['Netflix', 'https://www.netflix.com/']]) vault.data.bookmarks.push({ id: crypto.randomUUID(), title, url });
    vault.save();
  }
  setInterval(sleepTabs, Math.min(30000, SLEEP_AFTER));
  blocker = new Blocker(path.join(app.getPath('userData'), 'filters'), TRACKERS);
  blocker.configure(vault.data.blocker);
  chromeExt = new ElectronChromeExtensions({
    session: ses,
    createTab: async (d) => {                                    // chrome.tabs.create from an extension (e.g. Proton Pass "Sign in")
      let u = String(d.url || HOME);
      const okExt = /^chrome-extension:\/\/([a-p]{32})\//.exec(u);
      if (!isHttp(u) && !(okExt && ses.extensions.getExtension(okExt[1]))) u = HOME;
      const tb = createTab(u, d.active !== false); return [tb.wc, tb.w.win];
    },
    requestPermissions: async (ext, perms) => {                 // chrome.permissions.request (Proton Pass asks for account.proton.me / pass.proton.me)
      const origins = perms.origins || [], api = perms.permissions || [], mf = ext.manifest || {};
      const declared = [].concat(mf.optional_host_permissions || [], mf.host_permissions || [], mf.optional_permissions || [], mf.permissions || []);
      const covers = (pat, o) => pat === o || pat === '<all_urls>' || (/^(\*|https?):\/\/\*\/\*$/.test(pat) && (pat.startsWith('*') || pat.slice(0, pat.indexOf(':')) === o.slice(0, o.indexOf(':'))));
      if (!origins.every(o => declared.some(p => covers(p, o))) || !api.every(x => declared.includes(x))) return false;       // never grant what the extension did not declare
      const saved = (vault.data.extGrants || {})[ext.id];
      if (saved && origins.every(o => saved.origins.includes(o)) && api.every(x => saved.permissions.includes(x))) return true;   // you already said yes
      const what = origins.length ? origins.map(o => o.replace(/^https?:\/\//, '').replace(/\/\*$/, '')).join(' and ') : api.join(', ');
      const r = await ask(cur?.win, { title: 'Extension permission', message: `Let ${ext.name} access ${what}?`, detail: 'The extension asked for this itself. Krypton remembers your answer. You can remove the extension any time in Settings > Extensions.', buttons: ['Deny', 'Allow'], defaultId: 1, cancelId: 0 });
      if (r.response !== 1) return false;
      rememberGrant(ext.id, origins, api);
      return true;
    },    selectTab: (wc) => { const x = allTabs().find(q => q.wc === wc); if (x && !x.moving && x.w.activeId !== x.id) activateTab(x.id); },
    removeTab: (wc) => { const x = allTabs().find(q => q.wc === wc); if (x) closeTab(x.id); },
    createWindow: async (d) => { const u = Array.isArray(d.url) ? d.url[0] : d.url; return createWindow({ urls: [isHttp(String(u || '')) ? u : HOME] }).win; }
  });
  // the extension library forgets allowed permissions at every start, so put the saved ones back as each extension loads
  (ses.extensions || ses).on('extension-loaded', (e, ext) => {
    const map = chromeExt.api.permissions.permissionMap, now = map.get(ext.id), saved = (vault.data.extGrants || {})[ext.id];
    if (now && saved) map.set(ext.id, { origins: [...new Set([...now.origins, ...saved.origins])], permissions: [...new Set([...now.permissions, ...saved.permissions])] });
  });
  try { if (!STREAMING) await extmgr.loadAll(ses, extDir()); } catch (e) { console.error(e); }
  if (TORIFY) await setTor(true);
  createWindow({ urls: openTargets(process.argv) });
  setJumpList(); tagShortcuts();
  if (app.isPackaged && !LINUX && !PRIVATE && !STREAMING && !process.env.SNW_DEV) defaultBrowser.register(process.execPath).catch(() => {});
  if (PRIVATE && !TORIFY) setTor(true);                      // reports that Tor is missing
  if (!STREAMING) setTimeout(() => autoInstallDefaults().then(() => updateLists(false)).catch(() => {}), 1500);
});
