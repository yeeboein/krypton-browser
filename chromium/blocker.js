'use strict';
// Domain-level ad / tracker / malware blocker with downloadable filter lists (uBlock, EasyList, EasyPrivacy ...).
// Only plain "||domain^" rules and hosts-file lines are used; cosmetic and path rules are not.
const fs = require('fs');
const path = require('path');

const LISTS = {
  ublock: { name: 'uBlock filters', note: 'Ads, trackers and annoyances', url: 'https://ublockorigin.github.io/uAssets/filters/filters.txt' },
  easyprivacy: { name: 'EasyPrivacy', note: 'Tracking and analytics', url: 'https://easylist.to/easylist/easyprivacy.txt' },
  easylist: { name: 'EasyList', note: 'Ad servers', url: 'https://easylist.to/easylist/easylist.txt' },
  peter: { name: "Peter Lowe's list", note: 'Ad and tracking servers', url: 'https://pgl.yoyo.org/adservers/serverlist.php?hostformat=hosts&showintro=0&mimetype=plaintext' },
  malware: { name: 'Malware domains', note: 'URLhaus malicious hosts', url: 'https://malware-filter.gitlab.io/malware-filter/urlhaus-filter-hosts.txt' }
};
const DEFAULT_ON = ['ublock', 'easyprivacy', 'easylist', 'peter', 'malware'];
const DOM = /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/i;

function site(host) {                          // approximate registrable domain
  const p = String(host || '').toLowerCase().split('.');
  if (p.length <= 2) return p.join('.');
  const sl = p[p.length - 2];
  if (p[p.length - 1].length === 2 && ['co', 'com', 'org', 'net', 'gov', 'ac', 'edu'].includes(sl)) return p.slice(-3).join('.');
  return p.slice(-2).join('.');
}
function parse(text) {
  const out = new Set();
  for (let line of text.split(/\r?\n/)) {
    line = line.trim(); if (!line || '!#['.includes(line[0])) continue;
    let m;
    if (line.startsWith('||')) {
      m = line.match(/^\|\|([a-z0-9.-]+)\^(?:\$(.+))?$/i);
      if (m && DOM.test(m[1]) && (!m[2] || /^(third-party|3p)(,(third-party|3p))*$/i.test(m[2]))) out.add(m[1].toLowerCase());
      continue;
    }
    m = line.match(/^(?:0\.0\.0\.0|127\.0\.0\.1)\s+([a-z0-9.-]+)/i);
    if (m && m[1] !== 'localhost' && DOM.test(m[1])) out.add(m[1].toLowerCase());
  }
  return [...out];
}

class Blocker {
  constructor(dir, builtin) { this.dir = dir; this.builtin = builtin; this.set = new Set(builtin); this.cfg = { lists: {}, custom: [], allow: [], updated: {} }; this.counts = {}; }
  file(id) { return path.join(this.dir, id + '.json'); }
  configure(cfg) {
    this.cfg = Object.assign({ lists: {}, custom: [], allow: [], updated: {} }, cfg || {});
    for (const id of DEFAULT_ON) if (!(id in this.cfg.lists)) this.cfg.lists[id] = true;
    this.rebuild();
  }
  rebuild() {
    const s = new Set(this.builtin); this.counts = {};
    for (const id of Object.keys(LISTS)) {
      if (!this.cfg.lists[id]) continue;
      try { const arr = JSON.parse(fs.readFileSync(this.file(id), 'utf8')); this.counts[id] = arr.length; for (const d of arr) s.add(d); } catch { this.counts[id] = 0; }
    }
    for (const d of this.cfg.custom) s.add(d);
    this.set = s;
  }
  isAllowed(topHost) { const t = site(topHost); return this.cfg.allow.includes(t); }
  matches(host) {
    host = String(host).toLowerCase();
    for (let h = host; h; ) { if (this.set.has(h)) return true; const i = h.indexOf('.'); if (i < 0) break; h = h.slice(i + 1); if (!h.includes('.')) break; }
    return false;
  }
  sources(hosts) {                             // which list names each host (malware first), for the "More info" page
    const found = {};
    const names = (set, host) => { for (let h = host.toLowerCase(); h.includes('.'); h = h.slice(h.indexOf('.') + 1)) if (set.has(h)) return true; return false; };
    for (const id of ['malware', 'custom', 'easyprivacy', 'easylist', 'peter', 'ublock']) {
      let set; try { set = new Set(id === 'custom' ? this.cfg.custom : this.cfg.lists[id] ? JSON.parse(fs.readFileSync(this.file(id), 'utf8')) : []); } catch { continue; }
      for (const h of hosts) if (!found[h] && names(set, h)) found[h] = id;
    }
    return found;
  }
  stale(id) { return this.cfg.lists[id] && (!fs.existsSync(this.file(id)) || Date.now() - (this.cfg.updated[id] || 0) > 7 * 864e5); }
  async update(ses, id) {
    const L = LISTS[id]; if (!L) throw new Error('Unknown list.');
    const r = await ses.fetch(L.url, { bypassCustomProtocolHandlers: true });
    if (!r.ok) throw new Error(L.name + ': HTTP ' + r.status);
    const text = await r.text();
    if (text.length > 40 * 1024 * 1024) throw new Error(L.name + ' is too large.');
    const arr = parse(text);
    if (arr.length < 20) throw new Error(L.name + ' returned no usable rules.');
    fs.mkdirSync(this.dir, { recursive: true });
    fs.writeFileSync(this.file(id), JSON.stringify(arr));
    this.cfg.updated[id] = Date.now();
    return arr.length;
  }
  info() { return Object.entries(LISTS).map(([id, l]) => ({ id, name: l.name, note: l.note, on: !!this.cfg.lists[id], count: this.counts[id] || 0, updated: this.cfg.updated[id] || 0 })); }
}
module.exports = { Blocker, LISTS, site, parse, DOM };
