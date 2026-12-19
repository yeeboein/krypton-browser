'use strict';
// Chrome extension support: install from the Chrome Web Store (by ID or URL), unpack the CRX, keep the store ID, load it.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');

const PROTON_PASS = 'ghmbeldphafepmbegfdlkpapadhbakde';
const ID_RE = /[a-p]{32}/;

function varint(buf, pos) { let r = 0, s = 0, b; do { b = buf[pos++]; r += (b & 0x7f) * Math.pow(2, s); s += 7; } while (b & 0x80); return [r, pos]; }
function pbFields(buf) {            // minimal protobuf reader: returns [{field, wire, value}]
  const out = []; let p = 0;
  while (p < buf.length) {
    let tag; [tag, p] = varint(buf, p); const field = tag >>> 3, wire = tag & 7;
    if (wire === 0) { let v; [v, p] = varint(buf, p); out.push({ field, wire, value: v }); }
    else if (wire === 2) { let l; [l, p] = varint(buf, p); out.push({ field, wire, value: buf.subarray(p, p + l) }); p += l; }
    else if (wire === 1) p += 8; else if (wire === 5) p += 4; else break;
  }
  return out;
}
function parseCrx(buf) {
  if (buf.length < 16 || buf.toString('latin1', 0, 4) !== 'Cr24') throw new Error('Not a Chrome extension package.');
  const ver = buf.readUInt32LE(4);
  if (ver === 2) { const pk = buf.readUInt32LE(8), sg = buf.readUInt32LE(12); return { zip: buf.subarray(16 + pk + sg), key: buf.subarray(16, 16 + pk) }; }
  if (ver !== 3) throw new Error('Unsupported extension package version.');
  const hl = buf.readUInt32LE(8), header = pbFields(buf.subarray(12, 12 + hl));
  const signed = header.find(f => f.field === 10000); let crxId = null;
  if (signed) { const sd = pbFields(signed.value).find(f => f.field === 1); if (sd) crxId = sd.value; }
  let key = null;
  for (const f of header.filter(f => f.field === 2 || f.field === 3)) {
    const pk = pbFields(f.value).find(x => x.field === 1); if (!pk) continue;
    if (!crxId || crypto.createHash('sha256').update(pk.value).digest().subarray(0, 16).equals(crxId)) { key = pk.value; break; }
  }
  return { zip: buf.subarray(12 + hl), key };
}
function unzip(zip, dest) {
  let e = -1; for (let i = zip.length - 22; i >= Math.max(0, zip.length - 70000); i--) if (zip.readUInt32LE(i) === 0x06054b50) { e = i; break; }
  if (e < 0) throw new Error('Corrupt extension archive.');
  const count = zip.readUInt16LE(e + 10); let p = zip.readUInt32LE(e + 16);
  const root = path.resolve(dest) + path.sep;
  for (let n = 0; n < count; n++) {
    if (zip.readUInt32LE(p) !== 0x02014b50) throw new Error('Corrupt extension archive.');
    const method = zip.readUInt16LE(p + 10), csize = zip.readUInt32LE(p + 20), nl = zip.readUInt16LE(p + 28), el = zip.readUInt16LE(p + 30), cl = zip.readUInt16LE(p + 32), lo = zip.readUInt32LE(p + 42);
    const name = zip.toString('utf8', p + 46, p + 46 + nl); p += 46 + nl + el + cl;
    if (name.endsWith('/')) continue;
    const target = path.resolve(dest, name);
    if (!target.startsWith(root)) continue;                       // never write outside the extension folder
    const ln = zip.readUInt16LE(lo + 26), le = zip.readUInt16LE(lo + 28), start = lo + 30 + ln + le;
    const data = zip.subarray(start, start + csize);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, method === 8 ? zlib.inflateRawSync(data) : data);
  }
}
const idFrom = (s) => { const m = String(s || '').match(ID_RE); return m ? m[0] : null; };

async function install(ses, dir, input, chromeVersion) {
  const id = idFrom(input); if (!id) throw new Error('Paste a Chrome Web Store link or the 32-letter extension ID.');
  const url = 'https://clients2.google.com/service/update2/crx?response=redirect&os=win&arch=x64&os_arch=x86_64&nacl_arch=x86-64&prod=chromecrx&prodchannel=&prodversion=' +
    chromeVersion + '&lang=en-US&acceptformat=crx2,crx3&x=' + encodeURIComponent('id=' + id + '&installsource=ondemand&uc');
  const r = await ses.fetch(url, { bypassCustomProtocolHandlers: true });
  if (!r.ok) throw new Error('The Chrome Web Store did not return this extension (HTTP ' + r.status + ').');
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length > 80 * 1024 * 1024) throw new Error('Extension is too large.');
  const { zip, key } = parseCrx(buf);
  const dest = path.join(dir, id);
  fs.rmSync(dest, { recursive: true, force: true });
  unzip(zip, dest);
  const mf = path.join(dest, 'manifest.json');
  const m = JSON.parse(fs.readFileSync(mf, 'utf8').replace(/^﻿/, ''));
  if (key && !m.key) { m.key = key.toString('base64'); fs.writeFileSync(mf, JSON.stringify(m)); }   // keeps the Web Store ID
  const ext = await ses.extensions.loadExtension(dest, { allowFileAccess: false });
  return ext;
}
async function loadAll(ses, dir) {
  if (!fs.existsSync(dir)) return [];
  const loaded = [];
  for (const id of fs.readdirSync(dir)) {
    const p = path.join(dir, id);
    if (!fs.existsSync(path.join(p, 'manifest.json'))) continue;
    try { loaded.push(await ses.extensions.loadExtension(p, { allowFileAccess: false })); } catch (e) { console.error('extension failed', id, e.message); }
  }
  return loaded;
}
function remove(ses, dir, id) {
  if (!/^[a-p]{32}$/.test(id)) return;
  try { ses.extensions.removeExtension ? ses.extensions.removeExtension(id) : ses.removeExtension(id); } catch {}
  fs.rmSync(path.join(dir, id), { recursive: true, force: true });
}
function iconOf(ext) {
  try {
    const m = ext.manifest || {}; const icons = Object.assign({}, m.icons, (m.action || m.browser_action || {}).default_icon && typeof (m.action || m.browser_action).default_icon === 'object' ? (m.action || m.browser_action).default_icon : {});
    const best = Object.keys(icons).map(Number).sort((a, b) => b - a)[0]; if (!best) return '';
    const f = path.join(ext.path, icons[best]); if (!f.startsWith(path.resolve(ext.path))) return '';
    return 'data:image/png;base64,' + fs.readFileSync(f).toString('base64');
  } catch { return ''; }
}
const popupOf = (ext) => { const m = ext.manifest || {}; return (m.action || m.browser_action || m.page_action || {}).default_popup || ''; };
module.exports = { install, loadAll, remove, iconOf, popupOf, idFrom, PROTON_PASS };
