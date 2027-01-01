const { contextBridge, ipcRenderer: ipc } = require('electron');
const api = {};
for (const c of ['create', 'input', 'resize', 'kill', 'attention', 'save', 'copy', 'open', 'fullscreen', 'quit', 'phonesend']) api[c] = (...a) => ipc.send(c, ...a);
for (const c of ['load', 'confirm', 'git', 'paste', 'folder', 'phone', 'getenv', 'setenv']) api[c] = (...a) => ipc.invoke(c, ...a);
for (const c of ['data', 'exit', 'poll', 'status', 'phonemsg', 'phonestate']) api['on' + c] = fn => ipc.on(c, (_e, ...a) => fn(...a));
contextBridge.exposeInMainWorld('app', api);
