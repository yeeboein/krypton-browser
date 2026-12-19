'use strict';
// Krypton Security Checks for a finished download. Everything runs on this PC; the file is never uploaded by Krypton.
// Passing means none of these checks found a problem. It cannot prove a file is safe, and the interface says so.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const blocker = require('./blocker');

const PROGRAM = /\.(exe|msi|dll|scr|com|cpl|sys|ocx|efi|msix|appx|msixbundle|appxbundle)$/i;
const SCRIPT = /\.(bat|cmd|ps1|vbs|vbe|js|jse|jar|lnk|hta|reg|wsf|sh)$/i;
const DISGUISE = /\.(pdf|docx?|xlsx?|pptx?|jpe?g|png|gif|webp|txt|mp3|mp4|mkv|avi|zip)\s*\.(exe|scr|com|bat|cmd|js|vbs|lnk|hta|ps1|msi)$/i;
const HIDDEN_CHARS = /[\u202a-\u202e\u2066-\u2069]/;          // characters that make a name read backwards

function run(file, args, env, timeout) {
  return new Promise((resolve) => execFile(file, args, { env: Object.assign({}, process.env, env), timeout, windowsHide: true, maxBuffer: 1 << 20 },
    (err, stdout) => resolve({ code: err ? err.code : 0, out: String(stdout || '') })));
}

async function virusScan(file) {
  if (process.platform === 'linux') {
    if (!fs.existsSync('/usr/bin/clamscan')) return { ok: false, text: 'It was not scanned for viruses. Install ClamAV (sudo pacman -S clamav, then sudo freshclam) to have downloads scanned.' };
    const c = await run('/usr/bin/clamscan', ['--no-summary', '--', file], {}, 15 * 60e3);
    if (c.code === 0) return { ok: true, text: 'ClamAV scanned it and found no threats.' };
    if (c.code === 1) return { ok: false, text: 'ClamAV found a threat in it. Delete this file.' };
    return { ok: false, text: 'The ClamAV scan did not finish, so it has not been checked for viruses.' };
  }
  const exe = path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Windows Defender', 'MpCmdRun.exe');
  if (!fs.existsSync(exe)) return { ok: false, text: 'It could not be scanned for viruses: Windows Defender was not found.' };
  const r = await run(exe, ['-Scan', '-ScanType', '3', '-File', file, '-DisableRemediation'], {}, 15 * 60e3);
  if (!fs.existsSync(file)) return { ok: false, text: 'Windows security removed the file.' };
  if (r.code === 0) return { ok: true, text: 'Windows Defender scanned it and found no threats.' };
  if (/threat/i.test(r.out) && !/no threats/i.test(r.out)) return { ok: false, text: 'Windows Defender found a threat in it. Delete this file.' };
  return { ok: false, text: 'The Windows Defender scan did not finish, so it has not been checked for viruses.' };
}

async function signature(file) {
  const script = '$s = Get-AuthenticodeSignature -LiteralPath $env:KRYPTON_FILE; [Console]::OutputEncoding = [Text.Encoding]::UTF8; "$($s.Status)"; "$($s.SignerCertificate.Subject)"';
  const r = await run(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    ['-NoProfile', '-NonInteractive', '-Command', script], { KRYPTON_FILE: file, PSModulePath: '' }, 90e3);
  const [status, subject = ''] = r.out.split(/\r?\n/);
  const who = (subject.match(/CN=("[^"]+"|[^,]+)/) || [])[1];
  if (status === 'Valid') return { ok: true, text: `It is signed by ${String(who || 'a verified publisher').replace(/"/g, '')} and has not been changed since.` };
  if (status === 'NotSigned') return { ok: false, text: 'It is a program with no publisher signature, so nobody has vouched for it.' };
  return { ok: false, text: 'Its publisher signature could not be confirmed.' };
}

function hashAndHead(file) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256'); let head = null;
    fs.createReadStream(file, { highWaterMark: 1 << 20 }).on('data', (b) => { if (!head) head = b.subarray(0, 4); hash.update(b); })
      .on('error', reject).on('end', () => resolve({ sha256: hash.digest('hex'), head: head || Buffer.alloc(0) }));
  });
}

const local = (h) => h === 'localhost' || h === '127.0.0.1' || h === '[::1]';
function sources(urls, page) {                       // every address the download passed through
  return [...urls, page].map((u) => { try { return new URL(String(u).replace(/^blob:/, '')); } catch { return null; } }).filter(u => u && /^(https?|ftp):$/.test(u.protocol));
}

async function check({ file, name, urls, page, dataDir, tor }) {
  const reasons = [], add = (ok, text) => reasons.push({ ok, text });

  const used = sources(urls, page);
  if (used.some(u => u.protocol !== 'https:' && !local(u.hostname))) add(false, 'It came over an unencrypted connection, so it could have been changed on the way.');
  else if (used.length) add(true, 'It came over an encrypted connection.');

  let bad = null;
  try { bad = new Set(JSON.parse(fs.readFileSync(path.join(dataDir, 'filters', 'malware.json'), 'utf8'))); } catch {}
  if (!bad) add(null, 'The malware site list is not downloaded, so the source was not compared with it.');
  else {
    const hit = used.find(u => { for (let h = u.hostname.toLowerCase(); h.includes('.'); h = h.slice(h.indexOf('.') + 1)) if (bad.has(h)) return true; return false; });
    add(!hit, hit ? `${hit.hostname} is on the list of sites known to spread malware.` : 'The site is not on the list of known malware sites.');
  }

  let info;
  try { info = await hashAndHead(file); } catch { add(false, 'The file could not be read. Windows security may have blocked or removed it.'); return { pass: false, reasons, sha256: '' }; }

  const runs = PROGRAM.test(name) || SCRIPT.test(name);
  const program = info.head.subarray(0, 2).toString('latin1') === 'MZ' || info.head.toString('latin1') === '\x7fELF';
  if (HIDDEN_CHARS.test(name) || DISGUISE.test(name)) add(false, 'Its name is built to look like a different kind of file.');
  else if (program && !runs && !/\.(iso|img|bin|so|appimage)$/i.test(name)) add(false, 'It is really a program, although its name says it is something else.');
  else add(true, 'Its name matches what kind of file it is.');

  if (process.platform === 'linux' && /\.(appimage|run|deb|rpm|sh|desktop|pkg\.tar\.zst)$/i.test(name)) add(false, 'It can install or run programs on your PC, and there is no publisher signature Krypton can check.');
  else if (PROGRAM.test(name)) { if (process.platform === 'linux') add(false, 'It is a Windows program. Its publisher signature cannot be checked on Linux.'); else if (tor) add(false, 'Its publisher signature was not checked, because checking can go around Tor.'); else reasons.push(await signature(file)); }
  else if (SCRIPT.test(name)) add(false, 'It can run commands on your PC as soon as you open it.');
  else add(true, 'It is not a kind of file that runs by itself when opened.');

  reasons.push(await virusScan(file));
  if (/\.(iso|img|zip|7z|rar|gz|xz|tar)$/i.test(name)) add(null, 'Krypton cannot tell who made this. If the site gives a SHA-256 checksum, compare it with the one below.');
  return { pass: !reasons.some(r => r.ok === false), reasons, sha256: info.sha256 };
}

module.exports = { check };
