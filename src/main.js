const { app, BrowserWindow, ipcMain, dialog, shell, clipboard, Menu, powerMonitor, powerSaveBlocker } = require('electron');
const { execFile } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');
const pty = require('node-pty');
const phoneLink = require('./phone-link.js');

if (!app.requestSingleInstanceLock()) app.exit(0);
Menu.setApplicationMenu(null); // its shortcuts would take keys away from the terminals

const stateFile = path.join(app.getPath('userData'), 'windows.json');
// The status line script (scripts/statusline.sh) leaves its data here, one file per window.
const runDir = fs.mkdtempSync(path.join(process.env.XDG_RUNTIME_DIR || os.tmpdir(), 'multi-claude-'));
const statusFile = id => path.join(runDir, id + '.json');
// Environment variables from the settings box. They may be secrets: only this user can read the file, and it is not part of windows.json.
const envFile = path.join(app.getPath('userData'), 'env.json');
let userEnv = {}; try { userEnv = JSON.parse(fs.readFileSync(envFile, 'utf8')); } catch { /* none yet */ }
ipcMain.handle('getenv', () => userEnv);
ipcMain.handle('setenv', (_e, vars) => {
  fs.rmSync(envFile + '.tmp', { force: true }); fs.writeFileSync(envFile + '.tmp', JSON.stringify(vars, null, 2), { mode: 0o600 }); fs.renameSync(envFile + '.tmp', envFile); userEnv = vars;
});
const terms = new Map();
let win, busy = 0, quitting = false;
const send = (...a) => { if (win && !win.isDestroyed()) win.webContents.send(...a); };

ipcMain.on('create', (_e, { id, cwd, cols, rows }) => {
  // If the app was started from inside Claude Code, do not pass that on to the shells.
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDECODE|CLAUDE_PID|CLAUDE_EFFORT|CLAUDE_CODE_(CHILD_.*|SESSION_.*|MESSAGING_.*|ENTRYPOINT|EXECPATH|STARTER_.*))$/.test(k)));
  const p = pty.spawn(process.env.SHELL || 'bash', [], { name: 'xterm-256color', cwd: fs.existsSync(cwd) ? cwd : os.homedir(), env: { ...env, ...userEnv, COLORTERM: 'truecolor', TERM_PROGRAM: 'multi-claude', MC_STATUS_FILE: statusFile(id) }, cols, rows });
  terms.set(id, p);
  p.onData(d => send('data', id, d));
  p.onExit(() => { terms.delete(id); fs.rmSync(statusFile(id), { force: true }); if (!quitting) send('exit', id); });
});
function readStatus(id, p) {
  try {
    const at = fs.statSync(statusFile(id)).mtimeMs;
    if (at === p.statusAt) return;
    const j = JSON.parse(fs.readFileSync(statusFile(id), 'utf8'));
    j.resumable = !!j.transcript_path && fs.existsSync(j.transcript_path); // a conversation without messages cannot be resumed
    p.statusAt = at; send('status', id, j);
  } catch { /* no status line here */ }
}
// Once a second: is something running in front of the shell, where is the shell, and does the program read single keys?
setInterval(() => { for (const [id, p] of terms) {
  try {
    const stat = fs.readFileSync(`/proc/${p.pid}/stat`, 'utf8'), f = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    const o = { running: f[5] !== f[2], cwd: fs.readlinkSync(`/proc/${p.pid}/cwd`), raw: false, secret: false }; // terminal's front group vs the shell's own
    if (!o.running) { fs.rmSync(statusFile(id), { force: true }); p.statusAt = 0; send('poll', id, o); continue; }
    readStatus(id, p);
    execFile('stty', ['-F', fs.readlinkSync(`/proc/${p.pid}/fd/0`), '-a'], { timeout: 900 }, (err, out) => {
      if (err) return;
      o.raw = /(^|\s)-icanon/.test(out); o.secret = !o.raw && /(^|\s)-echo(\s|$)/.test(out);
      send('poll', id, o);
    });
  } catch { /* just exited */ }
} }, 1000);
ipcMain.on('input', (_e, id, data) => terms.get(id)?.write(data));
ipcMain.on('resize', (_e, id, cols, rows) => { try { terms.get(id)?.resize(cols, rows); } catch { /* just exited */ } });
ipcMain.on('kill', (_e, id) => terms.get(id)?.kill());
ipcMain.on('attention', (_e, n, nBusy, flash) => {
  busy = nBusy;
  win.setTitle((n ? `(${n}) ` : '') + 'Multi Claude');
  if (flash && !win.isFocused()) win.flashFrame(true);
});
ipcMain.on('save', (_e, data) => { fs.writeFileSync(stateFile + '.tmp', JSON.stringify(data, null, 2)); fs.renameSync(stateFile + '.tmp', stateFile); });
ipcMain.on('copy', (_e, text) => clipboard.writeText(text));
ipcMain.on('open', (_e, url) => { if (/^https?:\/\//.test(url)) shell.openExternal(url); });
ipcMain.on('fullscreen', () => win.setFullScreen(!win.isFullScreen()));
ipcMain.on('quit', () => win.close());
ipcMain.handle('paste', () => clipboard.readText());
ipcMain.handle('load', () => { let saved = {}; try { saved = JSON.parse(fs.readFileSync(stateFile)); } catch { /* first run */ } return { saved, home: os.homedir() }; });
ipcMain.handle('confirm', (_e, message, detail, ok) => dialog.showMessageBoxSync(win, { type: 'question', message, detail, buttons: [ok, 'Cancel'], defaultId: 1, cancelId: 1 }) === 0);
ipcMain.handle('git', (_e, cwd) => new Promise(done => execFile('git', ['-C', cwd, '--no-optional-locks', 'status', '--porcelain', '--branch', '-uno'], { timeout: 4000 }, (err, out) => {
  if (err) return done(null);
  const [head, ...files] = out.trimEnd().split('\n');
  done({ branch: head.slice(3).replace(/^No commits yet on /, '').split('...')[0], dirty: files.length > 0 });
})));

// Phone access (off until you turn it on): src/phone-link.js talks to the relay, src/phone.mjs to the windows.
ipcMain.handle('folder', (_e, text) => { // what a phone typed, as a real folder or null
  const dir = path.resolve(os.homedir(), text.replace(/^~(?=\/|$)/, os.homedir()));
  try { return fs.statSync(dir).isDirectory() ? dir : null; } catch { return null; }
});
let link, awake = null;
ipcMain.handle('phone', (_e, what, arg) => link[what](arg));
ipcMain.on('phonesend', (_e, p, m) => link.send(p, m));

app.on('second-instance', () => { if (win.isMinimized()) win.restore(); win.focus(); });
app.whenReady().then(() => {
  win = new BrowserWindow({ width: 1600, height: 950, fullscreen: !process.argv.includes('--windowed'), title: 'Multi Claude', icon: path.join(__dirname, '../assets/icon.png'), backgroundColor: '#0c0e11',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', e => e.preventDefault());
  win.on('page-title-updated', e => e.preventDefault());
  win.on('focus', () => win.flashFrame(false));
  win.on('close', e => {
    if (busy && dialog.showMessageBoxSync(win, { type: 'question', message: busy === 1 ? 'One window is still busy. Quit anyway?' : `${busy} windows are still busy. Quit anyway?`, detail: 'Whatever is running in them stops.', buttons: ['Quit', 'Cancel'], defaultId: 1, cancelId: 1 }) !== 0) return e.preventDefault();
    quitting = true;
    for (const p of terms.values()) p.kill();
  });
  link = phoneLink({ file: path.join(app.getPath('userData'), 'phone.json'), onMessage: (p, m) => send('phonemsg', p, m), onState: s => {
    send('phonestate', s);
    if (s.on && awake == null) awake = powerSaveBlocker.start('prevent-app-suspension'); // a sleeping PC cannot be reached
    if (!s.on && awake != null) { powerSaveBlocker.stop(awake); awake = null; }
  } });
  powerMonitor.on('resume', () => link.retry());
  win.webContents.once('did-finish-load', () => link.start());
  win.loadFile(path.join(__dirname, 'index.html'));
});
app.on('will-quit', () => fs.rmSync(runDir, { recursive: true, force: true }));
app.on('window-all-closed', () => app.quit());
