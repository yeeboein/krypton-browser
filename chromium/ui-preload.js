'use strict';
const { contextBridge, ipcRenderer } = require('electron');
const IN = new Set(['state', 'focus-address', 'focus-find', 'downloads']);
contextBridge.exposeInMainWorld('snwUI', {
  send: (cmd, arg) => ipcRenderer.send('ui', String(cmd), arg),
  on: (ch, cb) => { if (IN.has(ch)) ipcRenderer.on(ch, (_e, ...a) => cb(...a)); }
});
