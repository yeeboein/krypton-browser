'use strict';
// Which command-line / address-bar inputs may be opened: web links and local documents.
const fs = require('fs');
const path = require('path');
const { pathToFileURL, fileURLToPath } = require('url');

const EXTS = ['html', 'htm', 'xhtml', 'shtml', 'mht', 'mhtml', 'pdf', 'svg', 'txt', 'md', 'log', 'json', 'xml', 'csv',
  'png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'avif', 'ico', 'mp4', 'webm', 'mp3', 'wav', 'ogg', 'flac', 'm4a'];

// Returns a file:// URL for a local document, or ''. Network shares are refused (opening one hands your Windows login hash to that server).
function fileTarget(input, cwd) {
  let p = String(input || '').trim().replace(/^"(.*)"$/, '$1');
  if (!p) return '';
  try { if (/^file:/i.test(p)) p = fileURLToPath(p); } catch { return ''; }
  if (/^[\\/]{2}/.test(p)) return '';
  p = path.resolve(cwd || process.cwd(), p);
  if (/^[\\/]{2}/.test(p) || !EXTS.includes(path.extname(p).slice(1).toLowerCase())) return '';
  try { return fs.statSync(p).isFile() ? pathToFileURL(p).href : ''; } catch { return ''; }
}

// Everything on a command line that should open in a tab.
function targets(argv, cwd) {
  return argv.slice(1).filter(a => !a.startsWith('-')).map(a => /^https?:\/\//i.test(a) ? a : fileTarget(a, cwd)).filter(Boolean);
}

module.exports = { EXTS, fileTarget, targets };
