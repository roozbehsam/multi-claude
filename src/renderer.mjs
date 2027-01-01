import { Terminal } from '../node_modules/@xterm/xterm/lib/xterm.mjs';
import { FitAddon } from '../node_modules/@xterm/addon-fit/lib/addon-fit.mjs';
import { initial, next, onSeen, titleSays, readScreen, newerLimit, limitNow, needsYou, nextIndex, sessionNote } from './state.mjs';
import { layout } from './layout.mjs';
import { startPhone } from './phone.mjs';
import { startSettings } from './settings.mjs';

const $ = s => document.querySelector(s), wall = $('#wall'), api = window.app;
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const BIG = 15.5, SMALL = 9, GAP = 2, SETTLE = 400; // ms for the screen to catch up after the title says it stopped
const nameOf = w => w.name || (w.cwd === home ? '~' : w.cwd.split('/').pop() || '/');

const palette = (background, foreground, c) => {
  const k = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white'], t = { background, foreground, cursor: foreground, cursorAccent: background, selectionBackground: foreground + '40' };
  c.forEach((v, i) => { t[i < 8 ? k[i] : 'bright' + k[i - 8][0].toUpperCase() + k[i - 8].slice(1)] = v; });
  return t;
};
// Bright black is also the bar behind your prompts, so it stays close to the background; xterm lifts any text that uses it.
const THEMES = {
  idle: palette('#15181d', '#c6ccd5', ['#2a3038', '#ef7f78', '#79c08f', '#e0bd55', '#8fb4e8', '#c9a0e0', '#6cc5d1', '#c6ccd5', '#2a3038', '#ff9a92', '#94d6a8', '#f0d27a', '#aecbf5', '#dcb9f0', '#8bdbe6', '#f1f4f7']),
  working: palette('#e8eef3', '#1f2830', ['#cfd8e0', '#a8201a', '#1c6b3a', '#7a5200', '#1f56a3', '#7a3596', '#0b6370', '#2a333d', '#cfd8e0', '#b3261e', '#17733a', '#855a00', '#1a5fb8', '#8a3aa8', '#0a6c7a', '#0b1016']),
  done: palette('#0f4a39', '#d6ede3', ['#1b5e4a', '#ffb0a8', '#8fe3b4', '#f0d27a', '#b5dcf5', '#e2c4f2', '#9ee6ee', '#d6ede3', '#1b5e4a', '#ffc2bc', '#a9f0c8', '#f7e09a', '#cbe7f9', '#ecd5f7', '#b8eff5', '#ffffff']),
  waiting: palette('#f0ac2b', '#2a1b06', ['#dc9a1e', '#7d120d', '#1f4a1c', '#4f3300', '#173e78', '#5a1f70', '#0a4650', '#35230a', '#dc9a1e', '#8a1610', '#1f4a1c', '#5b3d0c', '#173e78', '#5a1f70', '#0a4650', '#1a1003']),
  error: palette('#a8201a', '#ffe9e6', ['#8c1712', '#ffd0ca', '#d5f5df', '#ffe5a3', '#dbe9ff', '#f5dcff', '#d3f5f9', '#ffe9e6', '#8c1712', '#ffdcd8', '#e4fbeb', '#ffeebf', '#e8f1ff', '#faeaff', '#e4fafd', '#ffffff']),
};

let wins = [], focus = null, mode = 'inplace', font = 100, home = '', limits = {}, ready = false;
const clock = ms => { const s = Math.max(0, Math.floor(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, p = n => String(n).padStart(2, '0'); return h ? `${h}:${p(m)}:${p(s % 60)}` : `${m}:${p(s % 60)}`; };

// ---- windows ----
// name: null until you rename it; until then the label follows the folder
function open({ name, cwd, session }, at = wins.length) {
  const w = { id: crypto.randomUUID(), name: name || null, cwd, session: session || null, s: { ...initial }, info: {}, proc: { running: false }, title: null, titleAt: 0 };
  w.el = el('section', 'win'); w.head = el('div', 'head'); w.label = el('span', 'name'); w.stat = el('span', 'status'); w.x = el('button', 'close', '×'); w.body = el('div', 'term');
  w.head.append(w.label, w.stat, w.x); w.el.append(w.head, w.body); wall.append(w.el);
  w.label.title = 'Double-click to rename'; w.x.title = 'Close (Ctrl+Shift+W)'; w.x.tabIndex = -1;
  w.term = new Terminal({ fontFamily: '"JetBrains Mono","Ubuntu Mono","DejaVu Sans Mono",monospace', fontSize: SMALL, theme: THEMES.idle, minimumContrastRatio: 7, scrollback: 5000, macOptionIsMeta: true,
    linkHandler: { activate: (_e, url) => api.open(url) } });
  w.fit = new FitAddon(); w.term.loadAddon(w.fit); w.term.open(w.body);
  w.term.onData(d => api.input(w.id, d));
  w.term.onTitleChange(t => { const k = titleSays(t); if (k === w.title) return; w.title = k; w.titleAt = Date.now(); setTimeout(look, k === 'ready' ? SETTLE + 20 : 0, w); });
  w.term.attachCustomKeyEventHandler(e => keys(e, w));
  w.term.parser.registerOscHandler(52, d => { // programs may copy, but never read the clipboard
    const b = d.slice(d.indexOf(';') + 1);
    if (b && b !== '?') try { api.copy(new TextDecoder().decode(Uint8Array.from(atob(b), c => c.charCodeAt(0)))); } catch { /* bad data */ }
    return true;
  });
  // The first click on a small window only makes it big; it is not passed on.
  w.el.addEventListener('mousedown', e => {
    if (e.target === w.x || e.target.closest('.rename')) return;
    const hit = labelHit; labelHit = e.target === w.label ? { w, at: e.timeStamp } : null;
    if (hit && e.timeStamp - hit.at < 450 && wins.includes(hit.w)) { stop(e); labelHit = null; return rename(hit.w); }
    phone.takeBack(w);
    if (w !== focus) { stop(e); setFocus(w); } else if (w.head.contains(e.target)) { e.preventDefault(); w.term.focus(); }
  }, true);
  w.x.onclick = () => close(w);
  wins.splice(at, 0, w);
  return w;
}
let labelHit = null; // the window moves on the first click, so the second may land elsewhere
const stop = e => { e.preventDefault(); e.stopPropagation(); };

function start(w) {
  for (const line of sessionNote(w.session, w.cwd)) w.term.write(`\x1b[2m${line}\x1b[0m\r\n`);
  api.create({ id: w.id, cwd: w.cwd, cols: w.term.cols, rows: w.term.rows }); w.started = true; }
const openNew = () => setFocus(open({ cwd: focus?.cwd || home }, focus ? wins.indexOf(focus) + 1 : undefined));
async function close(w) {
  if (['working', 'waiting'].includes(w.s.state) && !await api.confirm(`Close “${nameOf(w)}”?`, 'Something is still running in this window. It will stop.', 'Close')) return;
  api.kill(w.id); remove(w);
}
function remove(w) {
  const i = wins.indexOf(w); if (i < 0) return;
  wins.splice(i, 1); phone.closed(w); w.term.dispose(); w.el.remove();
  if (!wins.length) { save(); return api.quit(); } // like any terminal: the last one closes the app
  if (w === focus) { focus = null; if (wins.length) setFocus(wins[Math.min(i, wins.length - 1)]); }
  place(); drawBar(); report(); save();
}
function setFocus(w) {
  const old = focus; focus = w; w.s = onSeen(w.s, Date.now());
  if (old && old !== w) draw(old);
  draw(w); place(); w.term.focus(); drawBar(); git(); report(); save();
}
function rename(w) {
  if (w.head.querySelector('.rename')) return;
  const i = el('input', 'rename'); i.value = nameOf(w); i.setAttribute('aria-label', 'Window name');
  w.label.style.display = 'none'; w.head.prepend(i); i.focus(); i.select();
  let over = false;
  const end = keep => { if (over) return; over = true; if (keep && i.value.trim() !== nameOf(w)) w.name = i.value.trim() || null; i.remove(); w.label.style.display = ''; draw(w); save(); focus?.term.focus(); };
  i.onblur = () => end(true);
  i.onkeydown = e => { e.stopPropagation(); if (e.key === 'Enter') end(true); if (e.key === 'Escape') end(false); };
}
const save = () => ready && api.save({ mode, font, focus: wins.indexOf(focus), windows: wins.map(w => ({ name: w.name, cwd: w.cwd, session: w.session })) });

// ---- drawing ----
function set(w, s) {
  if (s === w.s) return;
  const before = w.s; w.s = s; draw(w); report(needsYou(s) && !needsYou(before));
}
function draw(w) {
  const { state, label, since } = w.s, t = Date.now() - since, ctx = w.info.ctx;
  if (w.el.dataset.state !== state) { w.el.dataset.state = state; w.term.options.theme = THEMES[state]; }
  w.el.classList.toggle('focus', w === focus);
  w.label.textContent = nameOf(w);
  w.stat.textContent = (phone.sizeFor(w) ? 'on your phone · ' : '') + (w !== focus && ctx >= 80 ? `ctx ${Math.round(ctx)}% · ` : '') + (state === 'idle' ? 'idle' : state === 'working' ? 'working ' + clock(t) : state === 'done' ? `finished ${clock(t)} ago` : label);
}
function place() {
  const W = wall.clientWidth + GAP, H = wall.clientHeight + GAP;
  layout(mode, wins.length, wins.indexOf(focus), W, H).forEach((r, i) => {
    const w = wins[i], x = Math.round(r.x), y = Math.round(r.y), size = (w === focus ? BIG : SMALL) * font / 100;
    Object.assign(w.el.style, { left: x + 'px', top: y + 'px', width: Math.round(r.x + r.w) - x - GAP + 'px', height: Math.round(r.y + r.h) - y - GAP + 'px' });
    if (w.term.options.fontSize !== size) { w.term.options.fontSize = size; w.term.options.lineHeight = w === focus ? 1.15 : 1; }
    const { cols, rows } = w.term, f = phone.sizeFor(w); // a phone that has this window open decides its size
    if (f) w.term.resize(f.cols, f.rows); else w.fit.fit();
    if (!w.started) start(w); else if (cols !== w.term.cols || rows !== w.term.rows) { api.resize(w.id, w.term.cols, w.term.rows); phone.resized(w); }
  });
}
function report(flash = false) { api.attention(wins.filter(w => needsYou(w.s)).length, wins.filter(w => ['working', 'waiting'].includes(w.s.state) || w.s.retrying).length, flash); }

// The shared status line: one bar for all windows, fed by scripts/statusline.sh
const cells = p => { const n = Math.max(0, Math.min(10, Math.floor(p / 10 + .5))); return '█'.repeat(n) + '░'.repeat(10 - n); };
function drawBar() {
  const here = [], acct = [];
  if (focus) {
    const { info, git: g } = focus, cwd = info.cwd || focus.cwd, c = info.ctx, m = info.model;
    if (g) { const b = el('span', 'g', '['); b.append(el('span', 'rd', g.dirty ? '*' : ''), g.branch + ']'); here.push(b); }
    here.push(el('span', 'c', `[${cwd === home || cwd.startsWith(home + '/') ? '~' + cwd.slice(home.length) : cwd}]`));
    if (c != null) { const n = Math.round(c); here.push(el('span', n < 40 ? 'g' : n <= 65 ? 'y' : n < 80 ? 'rd' : 'hot', `[ctx ${cells(n)} ${n}%${n >= 80 ? ' COMPACT!' : ''}]`)); }
    if (m) here.push(el('span', 'o', `[${m}]`));
  }
  for (const [k, l] of [['five_hour', '5h'], ['seven_day', '7d']]) {
    const p = limitNow(limits[k], Date.now()); if (p == null) continue;
    const n = Math.round(p); acct.push(el('span', n < 50 ? 'g' : n <= 80 ? 'y' : 'rd', `[${l} ${cells(n)} ${n}%]`));
  }
  $('#here').replaceChildren(...here); $('#acct').replaceChildren(...acct);
}
async function git() { const w = focus; if (!w) return; w.git = await api.git(w.info.cwd || w.cwd); if (w === focus) drawBar(); }

// ---- events ----
const byId = id => wins.find(w => w.id === id);
api.ondata((id, d) => { const w = byId(id); if (w) { w.term.write(d); phone.output(w, d); } });
api.onexit(id => { const w = byId(id); if (w) remove(w); });
api.onpoll((id, p) => {
  const w = byId(id); if (!w) return;
  if (p.cwd !== w.cwd) { w.cwd = p.cwd; save(); if (w === focus) { drawBar(); git(); } }
  w.proc = p; if (!p.running) { w.title = null; w.info = {}; }
  look(w);
});
api.onstatus((id, j) => {
  const w = byId(id); if (!w) return;
  const model = j.model?.display_name, effort = j.effort?.level;
  w.info = { cwd: j.cwd, ctx: j.context_window?.used_percentage, model: model && effort ? `${model} ◊ ${effort}` : model };
  if (j.resumable && (j.session_id !== w.session?.id || (j.session_name || '') !== w.session.name)) { w.session = { id: j.session_id, name: j.session_name || '', dir: j.workspace?.project_dir || j.cwd }; save(); }
  for (const k of ['five_hour', 'seven_day']) limits[k] = newerLimit(limits[k], j.rate_limits?.[k]);
  draw(w); drawBar(); if (w === focus) git();
});
function screen(w) { const b = w.term.buffer.active, out = []; for (let i = b.baseY; i < b.baseY + w.term.rows; i++) out.push(b.getLine(i)?.translateToString(true) ?? ''); while (out.length && !out.at(-1).trim()) out.pop(); return out; }
const seen = w => w === focus && document.hasFocus() || phone.watching(w);
function look(w) {
  if (!wins.includes(w)) return;
  const now = Date.now();
  if (w.title && w.proc.running) {
    if (w.title === 'busy' || now - w.titleAt >= SETTLE) set(w, next(w.s, { ...w.proc, title: w.title, ...readScreen(screen(w)) }, seen(w), now));
  } else set(w, next(w.s, { ...w.proc, title: null }, seen(w), now));
  draw(w); if (w === focus) drawBar();
}
setInterval(git, 5000);
addEventListener('focus', () => { if (focus) set(focus, onSeen(focus.s, Date.now())); });

// ---- keys ---- (returns false when the key is ours, so the terminal ignores it)
function keys(e, w) {
  const k = e.key.toLowerCase(), cs = e.ctrlKey && e.shiftKey && !e.altKey, down = e.type === 'keydown';
  if (down) phone.takeBack(w);
  const act = fn => { e.preventDefault(); if (down) fn(); return false; };
  if (e.key === 'F2') return act(() => rename(w));
  if (e.key === 'F3') return act(() => { const i = nextIndex(wins.map(x => x.s), wins.indexOf(focus)); if (i >= 0) setFocus(wins[i]); });
  if (e.key === 'F11') return act(() => api.fullscreen());
  if (e.ctrlKey && e.key === 'Tab') return act(() => setFocus(wins[(wins.indexOf(focus) + (e.shiftKey ? -1 : 1) + wins.length) % wins.length]));
  if (e.ctrlKey && !e.altKey) { // Ctrl+Shift+- stays with the terminal: it is undo in shells and Claude
    if (e.key === '+' || e.key === '=') return act(() => setFont(font + 10));
    if (e.key === '-') return act(() => setFont(font - 10));
    if (e.key === '0') return act(() => setFont(100));
  }
  if (e.altKey && !e.ctrlKey && /^[0-9]$/.test(e.key)) return act(() => { const t = wins[(+e.key + 9) % 10]; if (t) setFocus(t); });
  if (e.key === 'Enter' && e.shiftKey && !e.ctrlKey) { e.preventDefault(); if (down) api.input(w.id, '\x1b\r'); return false; } // new line in prompts that support it, such as Claude's
  if (cs && k === 't') return act(openNew);
  if (cs && k === 'w') return act(() => close(w));
  if (cs && k === 'q') return act(() => api.quit());
  if (cs && k === 'c') return act(() => { const t = w.term.getSelection(); if (t) api.copy(t); });
  if (cs && k === 'v') return act(async () => w.term.paste(await api.paste()));
  return true;
}

function setMode(m) { mode = m; document.querySelectorAll('[data-mode]').forEach(b => b.setAttribute('aria-pressed', b.dataset.mode === m)); if (focus) { place(); focus.term.focus(); } save(); }
document.querySelectorAll('[data-mode]').forEach(b => { b.onclick = () => setMode(b.dataset.mode); });
// Text size in percent, for the terminals, the window names and the bottom bar
function setFont(p) {
  font = Math.max(60, Math.min(200, Math.round(p) || 100));
  document.documentElement.style.setProperty('--zoom', font / 100);
  $('#smaller').title = `Smaller text (Ctrl+-), now ${font}%`; $('#bigger').title = `Bigger text (Ctrl++), now ${font}%`;
  if (focus) { place(); focus.term.focus(); } save();
}
$('#smaller').onclick = () => setFont(font - 10);
$('#bigger').onclick = () => setFont(font + 10);
$('#add').onclick = openNew;

const phone = startPhone({ api, el, $, byId, nameOf, place, windows: () => wins, home: () => home, refocus: () => focus?.term.focus(),
  looked: w => set(w, onSeen(w.s, Date.now())), redraw: draw,
  openIn: cwd => { const w = open({ cwd }); place(); save(); return w; } });

startSettings({ api, el, $, refocus: () => focus?.term.focus() });

const { saved, home: h } = await api.load();
home = h; await document.fonts.ready;
setMode(saved.mode === 'rail' ? 'rail' : 'inplace'); setFont(saved.font ?? 100);
for (const w of saved.windows || []) open(w);
ready = true;
if (!wins.length) open({ cwd: home });
setFocus(wins[saved.focus] || wins[0]);
new ResizeObserver(place).observe(wall);
