'use strict';
// Things you chose to hide, per site. Kept in the encrypted vault; from private tabs and private mode only until you close Krypton.
const MAX = 300;
class Hidden {
  constructor(vault, isPrivate) { this.vault = vault; this.isPrivate = isPrivate; this.temp = {}; }
  saved() { const v = this.vault(); if (!v || !v.unlocked) return {}; return v.data.hidden || (v.data.hidden = {}); }
  list(host, priv) { const own = (o) => (Object.hasOwn(o, host) ? o[host] : []); return [...own(this.saved()), ...(priv || this.isPrivate ? own(this.temp) : [])]; }
  add(host, priv, sel, label) {
    sel = String(sel || ''); label = String(label || '').slice(0, 80);
    // a selector and nothing else: nothing that could turn it into other styling
    if (!host || !sel || sel.length > 700 || /[{}<;@]|\/\*/.test(sel.replace(/"(\\.|[^"\\])*"/g, '""')) || /^(html|body)$/i.test(sel)) return;
    if (this.list(host, priv).some((i) => i.sel === sel) || this.list(host, priv).length >= MAX) return;
    const temp = priv || this.isPrivate, store = temp ? this.temp : this.saved();
    (Object.hasOwn(store, host) ? store[host] : (store[host] = [])).push({ id: require('crypto').randomUUID(), sel, label });
    if (!temp) this.save();
  }
  remove(host, id) {
    for (const store of [this.saved(), this.temp]) {
      if (!Object.hasOwn(store, host)) continue;
      store[host] = store[host].filter((i) => i.id !== id); if (!store[host].length) delete store[host];
    }
    this.save();
  }
  save() { const v = this.vault(); if (v && v.unlocked && !this.isPrivate) v.save(); }
}
module.exports = { Hidden };
