// Turns the downloaded Electron runtime plus chromium/ into a finished Krypton folder.
// usage: node pack.mjs <folder with node_modules> <output folder>
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const [build, out] = process.argv.slice(2).map((p) => path.resolve(p));
const src = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'chromium');
const modules = path.join(build, 'node_modules');
const load = async (name) => import(pathToFileURL(createRequire(path.join(build, 'x.js')).resolve(name)).href);
const exe = process.platform === 'win32' ? '.exe' : '';

fs.rmSync(out, { recursive: true, force: true });
fs.cpSync(path.join(modules, 'electron', 'dist'), out, { recursive: true, verbatimSymlinks: true });
fs.renameSync(path.join(out, 'electron' + exe), path.join(out, 'krypton' + exe));
fs.rmSync(path.join(out, 'resources', 'default_app.asar'), { force: true });

const stage = path.join(build, 'stage');
fs.rmSync(stage, { recursive: true, force: true });
fs.cpSync(src, stage, { recursive: true });
for (const m of ['electron-chrome-extensions', 'debug', 'ms']) fs.cpSync(path.join(modules, m), path.join(stage, 'node_modules', m), { recursive: true });

// Chromium also exposes a `browser` alias (Proton Pass uses it): mirror the patched extension APIs onto it, as build.ps1 does
const preload = path.join(stage, 'node_modules', 'electron-chrome-extensions', 'dist', 'chrome-extension-api.preload.js');
const code = fs.readFileSync(preload, 'utf8');
const mirror = 'if (globalThis.browser && globalThis.browser !== chrome) { for (const k of Object.keys(apiDefinitions)) { try { if (k in chrome) Object.defineProperty(globalThis.browser, k, { value: chrome[k], enumerable: true, configurable: true }); } catch (e) {} } }';
const patched = code.replace(/delete globalThis\.electron;/, (m) => mirror + ' ' + m);
if (patched === code) throw new Error('Could not patch the extensions preload.');
fs.writeFileSync(preload, patched);

execFileSync(process.execPath, [path.join(modules, '@electron', 'asar', 'bin', 'asar.mjs'), 'pack', stage, path.join(out, 'resources', 'app.asar')], { stdio: 'inherit' });

const { flipFuses, FuseVersion, FuseV1Options } = await load('@electron/fuses');
await flipFuses(path.join(out, 'krypton' + exe), {
  version: FuseVersion.V1,
  [FuseV1Options.RunAsNode]: false,
  [FuseV1Options.EnableCookieEncryption]: true,
  [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
  [FuseV1Options.EnableNodeCliInspectArguments]: false,
  [FuseV1Options.OnlyLoadAppFromAsar]: true,
  [FuseV1Options.GrantFileProtocolExtraPrivileges]: false
});
console.log('Built: ' + path.join(out, 'krypton' + exe));
