'use strict';
// Import from other browsers. Bookmarks are read straight from their profiles. Passwords only come from a CSV file that you
// export yourself in the other browser: Krypton Browser never reaches into another browser's protected password store.
const fs = require('fs');
const path = require('path');

const local = process.env.LOCALAPPDATA || '', roaming = process.env.APPDATA || '';
const CHROMIUM = [
  ['chrome', 'Google Chrome', [path.join(local, 'Google', 'Chrome', 'User Data')]],
  ['brave', 'Brave', [path.join(local, 'BraveSoftware', 'Brave-Browser', 'User Data')]],
  ['helium', 'Helium', [path.join(local, 'imput', 'Helium', 'User Data'), path.join(local, 'Helium', 'User Data')]],
  ['edge', 'Microsoft Edge', [path.join(local, 'Microsoft', 'Edge', 'User Data')]],
  ['vivaldi', 'Vivaldi', [path.join(local, 'Vivaldi', 'User Data')]],
  ['opera', 'Opera', [path.join(roaming, 'Opera Software', 'Opera Stable'), path.join(roaming, 'Opera Software', 'Opera GX Stable')]],
  ['chromium', 'Chromium', [path.join(local, 'Chromium', 'User Data')]]
];
const GECKO = [
  ['firefox', 'Firefox', path.join(roaming, 'Mozilla', 'Firefox', 'Profiles')],
  ['librewolf', 'LibreWolf', path.join(roaming, 'librewolf', 'Profiles')],
  ['zen', 'Zen', path.join(roaming, 'zen', 'Profiles')],
  ['floorp', 'Floorp', path.join(roaming, 'Floorp', 'Profiles')],
  ['waterfox', 'Waterfox', path.join(roaming, 'Waterfox', 'Profiles')]
];
if (process.platform === 'linux') {          // same browsers, Linux profile folders
  const home = require('os').homedir(), cfg = process.env.XDG_CONFIG_HOME || path.join(home, '.config');
  const where = { chrome: ['google-chrome'], brave: ['BraveSoftware/Brave-Browser'], helium: ['net.imput.helium'], edge: ['microsoft-edge'], vivaldi: ['vivaldi'], opera: ['opera'], chromium: ['chromium'] };
  for (const c of CHROMIUM) c[2] = where[c[0]].map(p => path.join(cfg, p));
  const gecko = { firefox: '.mozilla/firefox', librewolf: '.librewolf', zen: '.zen', floorp: '.floorp', waterfox: '.waterfox' };
  for (const g of GECKO) g[2] = path.join(home, gecko[g[0]]);
}
const dirs = (d) => { try { return fs.readdirSync(d, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => path.join(d, e.name)); } catch { return []; } };

// [{ id, name, kind, files }] for every browser found on this PC
function sources() {
  const out = [];
  for (const [id, name, roots] of CHROMIUM) {
    const files = roots.flatMap(r => [r, ...dirs(r).filter(d => /[\\/](Default|Profile \d+)$/.test(d))]).map(d => path.join(d, 'Bookmarks')).filter(f => fs.existsSync(f));
    if (files.length || roots.some(r => fs.existsSync(path.join(r, 'Local State')))) out.push({ id, name, kind: 'chromium', files });
  }
  for (const [id, name, root] of GECKO) {
    const files = dirs(root).map(d => path.join(d, 'places.sqlite')).filter(f => fs.existsSync(f));
    if (files.length) out.push({ id, name, kind: 'gecko', files });
  }
  return out;
}

function fromChromium(file) {
  const out = [];
  const walk = (n) => { if (!n) return; if (n.type === 'url') out.push({ title: n.name, url: n.url }); else (n.children || []).forEach(walk); };
  Object.values(JSON.parse(fs.readFileSync(file, 'utf8')).roots || {}).forEach(walk);
  return out;
}

function fromGecko(file, tmpDir) {
  const { DatabaseSync } = require('node:sqlite');
  const tmp = fs.mkdtempSync(path.join(tmpDir, 'import-'));       // work on a copy: the original is locked while Firefox runs
  try {
    const copy = path.join(tmp, 'places.sqlite');
    fs.copyFileSync(file, copy);
    if (fs.existsSync(file + '-wal')) fs.copyFileSync(file + '-wal', copy + '-wal');
    const db = new DatabaseSync(copy);
    try { return db.prepare("SELECT b.title AS title, p.url AS url FROM moz_bookmarks b JOIN moz_places p ON b.fk = p.id WHERE b.type = 1 AND p.url LIKE 'http%' ORDER BY b.parent, b.position").all(); }
    finally { db.close(); }
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

function readSource(src, tmpDir) { return src.files.flatMap(f => { try { return src.kind === 'gecko' ? fromGecko(f, tmpDir) : fromChromium(f); } catch (e) { console.error('import', src.id, e.message); return []; } }); }

// the "bookmarks.html" every browser can export
function fromHtml(text) {
  const decode = (s) => s.replace(/&(amp|lt|gt|quot|#39);/g, (_, e) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" }[e]));
  return [...String(text).matchAll(/<a\s[^>]*?href="([^"]*)"[^>]*>([^<]*)<\/a>/gi)].map(m => ({ url: decode(m[1]), title: decode(m[2]) }));
}

function csvRows(text) {
  const rows = []; let row = [], cell = '', quoted = false;
  text = String(text).replace(/^﻿/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c !== '"') cell += c; else if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
    else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (c !== '\r') cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
// password CSV from Chrome / Brave / Helium / Edge / Firefox
function fromCsv(text) {
  const [head, ...rows] = csvRows(text);
  const col = (...names) => head ? head.findIndex(h => names.includes(h.trim().toLowerCase())) : -1;
  const u = col('url', 'login_uri', 'website'), n = col('username', 'login_username'), p = col('password', 'login_password');
  if (u < 0 || p < 0) throw new Error('That is not a password export (no url and password columns).');
  return rows.map(r => ({ url: r[u] || '', username: n < 0 ? '' : r[n] || '', password: r[p] || '' })).filter(x => x.url && x.password);
}

// Cookie export made with a cookie extension in the other browser: JSON (Cookie-Editor style) or Netscape cookies.txt.
// Returns details ready for session.cookies.set().
function fromCookies(text) {
  text = String(text).replace(/^\uFEFF/, '').trim();
  let list;
  if (text.startsWith('[') || text.startsWith('{')) { const j = JSON.parse(text); list = Array.isArray(j) ? j : j.cookies || []; }
  else list = text.split(/\r?\n/).map(line => {
    const httpOnly = line.startsWith('#HttpOnly_'); if (httpOnly) line = line.slice(10); else if (line.startsWith('#')) return null;
    const f = line.split('\t'); if (f.length < 7) return null;
    return { domain: f[0], hostOnly: f[1] !== 'TRUE', path: f[2], secure: f[3] === 'TRUE', expirationDate: +f[4] || undefined, name: f[5], value: f.slice(6).join('\t'), httpOnly };
  }).filter(Boolean);
  const sameSite = { no_restriction: 'no_restriction', none: 'no_restriction', lax: 'lax', strict: 'strict' };
  const out = list.map(c => {
    const host = String(c.domain || '').replace(/^\./, ''); if (!/^[a-z0-9.-]+$/i.test(host) || typeof c.name !== 'string' || typeof c.value !== 'string') return null;
    const secure = !!c.secure || /^__(Secure|Host)-/.test(c.name), path = String(c.path || '/');
    const d = { url: (secure ? 'https://' : 'http://') + host + (path.startsWith('/') ? path : '/'), name: c.name, value: c.value, path, secure, httpOnly: !!c.httpOnly };
    const hostOnly = c.hostOnly !== undefined ? c.hostOnly : !String(c.domain).startsWith('.');
    if (!hostOnly && !c.name.startsWith('__Host-')) d.domain = '.' + host;
    const ss = sameSite[String(c.sameSite || '').toLowerCase()]; if (ss && (ss !== 'no_restriction' || secure)) d.sameSite = ss;
    const exp = +(c.expirationDate || c.expires || 0); if (exp > 0 && !c.session) d.expirationDate = exp;
    return d;
  }).filter(Boolean);
  if (!out.length) throw new Error('No cookies found in that file.');
  return out;
}

module.exports = { sources, readSource, fromHtml, fromCsv, fromCookies };
