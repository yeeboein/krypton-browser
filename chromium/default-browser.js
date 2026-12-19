'use strict';
// Registers Krypton Browser with Windows as a browser (current user only). Windows itself only lets the person pick the default,
// so "make default" registers and then opens the right page of Windows Settings.
const { execFile } = require('child_process');
const path = require('path');

const REG = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'reg.exe');
const reg = (args) => new Promise((res) => execFile(REG, args, { windowsHide: true }, (e, out) => res(e ? '' : String(out))));
const set = (key, name, value) => reg(['add', key, ...(name === null ? ['/ve'] : ['/v', name]), '/t', 'REG_SZ', '/d', value, '/f']);

const BASE = 'HKCU\\Software\\Clients\\StartMenuInternet\\Krypton';
const CLASSES = 'HKCU\\Software\\Classes';
const FILES = { '.htm': 'KryptonHTML', '.html': 'KryptonHTML', '.shtml': 'KryptonHTML', '.xhtml': 'KryptonHTML', '.mht': 'KryptonHTML', '.mhtml': 'KryptonHTML',
  '.svg': 'KryptonHTML', '.pdf': 'KryptonPDF' };

// entries written under the old name (snwleopard) are removed
async function removeOld() {
  await reg(['delete', 'HKCU\\Software\\RegisteredApplications', '/v', 'snwleopard', '/f']);
  await reg(['delete', 'HKCU\\Software\\Clients\\StartMenuInternet\\snwleopard', '/f']);
  for (const id of ['snwleopardHTML', 'snwleopardPDF', 'snwleopardURL']) await reg(['delete', CLASSES + '\\' + id, '/f']);
  for (const [ext, id] of Object.entries(FILES)) await reg(['delete', `${CLASSES}\\${ext}\\OpenWithProgids`, '/v', id.replace('Krypton', 'snwleopard'), '/f']);
}

async function register(exe) {
  await removeOld();
  const open = `"${exe}" -- "%1"`, icon = path.join(path.dirname(exe), 'resources', 'krypton.ico') + ',0';
  await set(BASE, null, 'Krypton Browser');
  await set(BASE + '\\DefaultIcon', null, icon);
  await set(BASE + '\\shell\\open\\command', null, `"${exe}"`);
  const cap = BASE + '\\Capabilities';
  await set(cap, 'ApplicationName', 'Krypton Browser');
  await set(cap, 'ApplicationDescription', 'Private web browser');
  await set(cap, 'ApplicationIcon', icon);
  await set(cap + '\\StartMenu', 'StartMenuInternet', 'Krypton');
  for (const [progId, title] of [['KryptonHTML', 'Krypton HTML document'], ['KryptonPDF', 'Krypton PDF document'], ['KryptonURL', 'Krypton link']]) {
    const k = CLASSES + '\\' + progId;
    await set(k, null, title);
    if (progId === 'KryptonURL') await set(k, 'URL Protocol', '');
    await set(k + '\\DefaultIcon', null, icon);
    await set(k + '\\shell\\open\\command', null, open);
  }
  for (const [ext, progId] of Object.entries(FILES)) {
    await set(cap + '\\FileAssociations', ext, progId);
    await set(`${CLASSES}\\${ext}\\OpenWithProgids`, progId, '');
  }
  for (const p of ['http', 'https']) await set(cap + '\\URLAssociations', p, 'KryptonURL');
  await set('HKCU\\Software\\RegisteredApplications', 'Krypton', 'Software\\Clients\\StartMenuInternet\\Krypton\\Capabilities');
}

async function choice(key) { const m = /ProgId\s+REG_SZ\s+(\S+)/.exec(await reg(['query', key, '/v', 'ProgId'])); return m ? m[1] : ''; }
async function status() {
  if (process.platform === 'linux') { const d = await xdg(['get', 'default-web-browser']); const on = d === 'krypton-browser.desktop'; return { web: on, pdf: on }; }
  const root = 'HKCU\\Software\\Microsoft\\Windows';
  const [web, pdf] = await Promise.all([
    choice(root + '\\Shell\\Associations\\UrlAssociations\\https\\UserChoice'),
    choice(root + '\\CurrentVersion\\Explorer\\FileExts\\.pdf\\UserChoice')]);
  return { web: web === 'KryptonURL', pdf: pdf === 'KryptonPDF' };
}

// Linux: the package installs krypton-browser.desktop, so making it the default is one xdg-settings call.
function xdg(args) { return new Promise((res) => require('child_process').execFile('xdg-settings', args, (e, out) => res(e ? '' : String(out).trim()))); }
async function registerAny(exe) {
  if (process.platform !== 'linux') return register(exe);
  await xdg(['set', 'default-web-browser', 'krypton-browser.desktop']);
}

module.exports = { register: registerAny, status, SETTINGS_URI: 'ms-settings:defaultapps?registeredAppUser=Krypton' };
