'use strict';
// Encrypted vault: logins, bookmarks and settings.
//  - key   = scrypt(master password, random salt)           (memory-hard, brute-force resistant)
//  - data  = AES-256-GCM (authenticated, fresh random IV on every save)
//  - file  = additionally wrapped with Windows DPAPI (safeStorage), so it only opens for this Windows user
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const SCRYPT = { N: 1 << 17, r: 8, p: 1, maxmem: 256 * 1024 * 1024 };
const AAD = Buffer.from('snwleopard-vault-v1');

class Vault {
  constructor(file, safeStorage) {
    this.file = file;
    this.ss = safeStorage;
    this.key = null;
    this.salt = null;
    this.data = null;
    this.fails = 0;
    this.blockedUntil = 0;
    this.timer = null;
  }
  // ---- automatic mode: a random 256-bit key kept in a DPAPI-protected key file (opens for this Windows user, no typing)
  get keyFile() { return path.join(path.dirname(this.file), 'vault.key'); }
  get auto() { return fs.existsSync(this.keyFile); }
  _writeKeyFile(key) {
    if (!this.dpapi) throw new Error(process.platform === 'linux' ? 'No keyring was found. Install and unlock gnome-keyring or KWallet, then start Krypton again.' : 'Windows data protection is not available on this account.');
    fs.writeFileSync(this.keyFile, this.ss.encryptString(key.toString('base64')));
  }
  autoCreate(initial) {
    this.salt = crypto.randomBytes(16);
    this.key = crypto.randomBytes(32);
    this._writeKeyFile(this.key);
    this.data = initial;
    this.saveNow();
  }
  autoUnlock() {
    const key = Buffer.from(this.ss.decryptString(fs.readFileSync(this.keyFile)), 'base64');
    const blob = this._unwrap(fs.readFileSync(this.file));
    const d = crypto.createDecipheriv('aes-256-gcm', key, blob.subarray(16, 28));
    d.setAAD(AAD); d.setAuthTag(blob.subarray(28, 44));
    const json = Buffer.concat([d.update(blob.subarray(44)), d.final()]).toString('utf8');
    this.salt = Buffer.from(blob.subarray(0, 16)); this.key = key; this.data = JSON.parse(json);
  }
  convertToAuto() {           // used once if an older vault still has a typed master password
    const key = crypto.randomBytes(32);
    this._writeKeyFile(key);
    this.key = key; this.salt = crypto.randomBytes(16);
    this.saveNow();
  }
  exists() { return fs.existsSync(this.file); }
  get unlocked() { return !!this.key && !!this.data; }
  get dpapi() {      // on Linux, "basic_text" means no real keyring: treated as no protection, never silently accepted
    if (process.platform === 'linux' && this.ss && this.ss.getSelectedStorageBackend && this.ss.getSelectedStorageBackend() === 'basic_text') return false;
    return !!(this.ss && this.ss.isEncryptionAvailable());
  }

  _derive(pw, salt) { return crypto.scryptSync(Buffer.from(String(pw).normalize('NFKC'), 'utf8'), salt, 32, SCRYPT); }

  _wrap(buf) {
    if (this.dpapi) return Buffer.concat([Buffer.from('SNW2'), this.ss.encryptString(buf.toString('base64'))]);
    return Buffer.concat([Buffer.from('SNW1'), buf]);
  }
  _unwrap(raw) {
    const tag = raw.subarray(0, 4).toString('latin1');
    const body = raw.subarray(4);
    if (tag === 'SNW2') return Buffer.from(this.ss.decryptString(body), 'base64');
    if (tag === 'SNW1') return body;
    throw new Error('This vault file is not recognised.');
  }
  _seal() {
    const iv = crypto.randomBytes(12);
    const c = crypto.createCipheriv('aes-256-gcm', this.key, iv);
    c.setAAD(AAD);
    const ct = Buffer.concat([c.update(Buffer.from(JSON.stringify(this.data), 'utf8')), c.final()]);
    return Buffer.concat([this.salt, iv, c.getAuthTag(), ct]);
  }

  create(password, initial) {
    if (String(password).length < 8) throw new Error('Use at least 8 characters.');
    this.salt = crypto.randomBytes(16);
    this.key = this._derive(password, this.salt);
    this.data = initial;
    this.saveNow();
  }

  unlock(password) {
    const now = Date.now();
    if (now < this.blockedUntil) throw new Error('Too many attempts. Wait ' + Math.ceil((this.blockedUntil - now) / 1000) + 's.');
    try {
      const blob = this._unwrap(fs.readFileSync(this.file));
      const salt = blob.subarray(0, 16), iv = blob.subarray(16, 28), tag = blob.subarray(28, 44), ct = blob.subarray(44);
      const key = this._derive(password, salt);
      const d = crypto.createDecipheriv('aes-256-gcm', key, iv);
      d.setAAD(AAD); d.setAuthTag(tag);
      const json = Buffer.concat([d.update(ct), d.final()]).toString('utf8');
      this.salt = Buffer.from(salt); this.key = key; this.data = JSON.parse(json);
      this.fails = 0;
      return true;
    } catch (e) {
      if (/not recognised|ENOENT/.test(e.message)) throw e;
      this.fails++;
      if (this.fails >= 3) this.blockedUntil = Date.now() + Math.min(30000, 1000 * Math.pow(2, this.fails - 3));
      throw new Error('Wrong master password.');
    }
  }

  verify(password) {
    // re-check the master password without changing state (used before revealing a saved password)
    const blob = this._unwrap(fs.readFileSync(this.file));
    try {
      const key = this._derive(password, blob.subarray(0, 16));
      const d = crypto.createDecipheriv('aes-256-gcm', key, blob.subarray(16, 28));
      d.setAAD(AAD); d.setAuthTag(blob.subarray(28, 44));
      d.update(blob.subarray(44)); d.final();
      return true;
    } catch { return false; }
  }

  changePassword(oldPw, newPw) {
    if (!this.verify(oldPw)) throw new Error('Current master password is wrong.');
    if (String(newPw).length < 8) throw new Error('Use at least 8 characters.');
    this.salt = crypto.randomBytes(16);
    this.key = this._derive(newPw, this.salt);
    this.saveNow();
  }

  save() {
    if (!this.unlocked) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { try { this.saveNow(); } catch {} }, 300);
  }
  saveNow() {
    if (!this.unlocked) return;
    clearTimeout(this.timer);
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, this._wrap(this._seal()));
    fs.renameSync(tmp, this.file);
  }

  lock() {
    try { this.saveNow(); } catch {}
    if (this.key) this.key.fill(0);
    this.key = null; this.data = null;
  }
}
module.exports = { Vault };
