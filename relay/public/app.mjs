import { Terminal } from './xterm.mjs';
import { FitAddon } from './fit.mjs';
import { setUpVoice } from './voice.mjs';

const $ = s => document.querySelector(s), el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const store = { get token() { return localStorage.getItem('token'); }, set token(v) { v ? localStorage.setItem('token', v) : localStorage.removeItem('token'); },
  get pc() { return localStorage.getItem('pc'); }, set pc(v) { v ? localStorage.setItem('pc', v) : localStorage.removeItem('pc'); } };
let ws = null, code = '', tries = 0, retry, heard = 0, pcOn = false, welcome = false, list = [], skew = 0, now = null, term = null, fit = null, mine = true;
// now: the id of the open session, or null on the list

// The QR code carries the pairing code after the #, which browsers never send to the server.
function codeFromLink() { const c = decodeURIComponent(location.hash.slice(1)); if (c) { code = c; history.replaceState(null, '', location.pathname); } return !!c; }
codeFromLink();
addEventListener('hashchange', () => { if (codeFromLink()) { tries = 0; connect(); } });

// ---- connection ----
const say = m => { if (ws?.readyState === 1) ws.send(JSON.stringify(m)); };
function connect() {
  clearTimeout(retry);
  if (ws) { ws.onclose = ws.onmessage = null; ws.close(); ws = null; }
  welcome = pcOn = false;
  if (!store.token && !code) return draw();
  const s = ws = new WebSocket(location.origin.replace(/^http/, 'ws') + '/phone'); heard = Date.now();
  const hello = s.hello = () => say({ t: 'hello', name: device(), ...(code ? { code } : { pc: store.pc, token: store.token }) });
  s.onopen = () => { pcOn = true; hello(); draw(); };
  s.onmessage = e => { heard = Date.now(); on(JSON.parse(e.data)); };
  s.onclose = e => {
    ws = null; welcome = pcOn = false;
    if (e.code === 4003) { // the PC said no
      if (code) $('#pairerror').textContent = 'That code did not work. Make a new one on your PC.'; else { store.token = store.pc = ''; list = []; $('#pairerror').textContent = 'This phone was removed on the PC. Pair it again.'; }
      const hadCode = !!code; code = ''; if (!hadCode || !store.token) leave();
      return store.token ? connect() : draw();
    }
    retry = setTimeout(connect, Math.min(15000, 1000 * 2 ** tries++)); draw();
  };
  draw();
}
setInterval(() => { if (!ws || ws.readyState !== 1) return; if (Date.now() - heard > 30000) { tries = 0; connect(); } else say({ t: 'ping' }); }, 10000);
const wake = () => { if (document.hidden) return; if (!ws || ws.readyState > 1 || Date.now() - heard > 15000) { tries = 0; connect(); } };
document.addEventListener('visibilitychange', () => { if (document.hidden) { voice?.stop(); if (now) say({ t: 'leave' }); } else if (ws?.readyState === 1 && Date.now() - heard < 15000) { if (now && welcome) ask(); } else wake(); });
addEventListener('online', wake); addEventListener('pageshow', wake);

const device = () => /iPad/.test(navigator.userAgent) ? 'iPad' : /iPhone/.test(navigator.userAgent) ? 'iPhone' : navigator.userAgent.match(/Android [\d.]+; ([^;)]+)/)?.[1].replace(/ Build.*/, '').replace(/^K$/, 'Android phone') || (/Android/.test(navigator.userAgent) ? 'Android phone' : 'Browser');
function on(m) {
  if (m.t === 'pc') { pcOn = m.on; welcome = false; if (pcOn) ws.hello(); return draw(); }
  if (m.t === 'welcome') { if (m.token) { store.token = m.token; store.pc = m.pc; } code = ''; tries = 0; welcome = true; $('#pairerror').textContent = ''; draw(); if (now) ask(); return; }
  if (m.t === 'sessions') { list = m.list; skew = m.now - Date.now(); if (now && !list.some(s => s.id === now)) leave(); return draw(); }
  if (m.t === 'opened') return enter(m.id);
  if (m.t === 'error') return toast(m.text);
  if (m.id !== now || !term) return;
  if (m.t === 'screen') { term.reset(); term.resize(m.cols, m.rows); term.write(m.d); mine = m.mine; draw(); }
  if (m.t === 'out') term.write(m.d);
  if (m.t === 'size') { term.resize(m.cols, m.rows); mine = m.mine; draw(); }
}
let toastText = '', toastTimer;
function toast(t) { toastText = t; clearTimeout(toastTimer); toastTimer = setTimeout(() => { toastText = ''; draw(); }, 5000); draw(); }

// ---- drawing ----
const clock = ms => { const s = Math.max(0, Math.floor(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, p = n => String(n).padStart(2, '0'); return h ? `${h}:${p(m)}:${p(s % 60)}` : `${m}:${p(s % 60)}`; };
const says = s => s.state === 'idle' ? 'idle' : s.state === 'working' ? 'working ' + clock(Date.now() + skew - s.since) : s.state === 'done' ? `finished ${clock(Date.now() + skew - s.since)} ago` : s.label;
const RANK = { waiting: 0, error: 1, done: 2, working: 3, idle: 4 }, rows = new Map();
function draw() {
  const paired = store.token || (code && ws);
  $('#pair').hidden = !!paired; $('#list').hidden = !paired || !!now; $('#view').hidden = !paired || !now;
  const note = toastText || (!paired ? '' : !ws || ws.readyState !== 1 ? 'Connecting…' : !pcOn ? 'Your PC is offline' : !welcome ? 'Connecting to your PC…' : '');
  $('#note').hidden = !note; if ($('#note').textContent !== note) $('#note').textContent = note;
  $('#new').disabled = !welcome;
  if (!now) {
    for (const [id, r] of rows) if (!list.some(s => s.id === id)) { r.remove(); rows.delete(id); }
    const order = [...list].sort((a, b) => RANK[a.state] - RANK[b.state]); // equal ones keep the order they have on the PC
    order.forEach((s, i) => {
      let r = rows.get(s.id);
      if (!r) { r = el('li'); const b = el('button'), l = el('div', 'line'); l.append(el('span'), el('span')); b.append(el('b'), l); b.onclick = () => enter(s.id); r.append(b); rows.set(s.id, r); }
      const b = r.firstChild; b.dataset.state = s.state; b.firstChild.textContent = s.name;
      b.lastChild.firstChild.textContent = s.folder; b.lastChild.lastChild.textContent = (s.ctx >= 80 ? `ctx ${s.ctx}% · ` : '') + says(s);
      if ($('#sessions').children[i] !== r) $('#sessions').insertBefore(r, $('#sessions').children[i] || null);
    });
  } else {
    const s = list.find(s => s.id === now);
    if (s) { $('#view').dataset.state = s.state; $('#name').textContent = s.name; $('#state').textContent = says(s); keys(s.state === 'waiting'); }
    $('#fit').hidden = mine;
  }
  const n = list.filter(s => RANK[s.state] < 3).length; document.title = (n ? `(${n}) ` : '') + 'Multi Claude';
}
setInterval(draw, 1000);

// ---- one session ----
const size = () => { const d = fit?.proposeDimensions(); return { cols: Math.max(20, d?.cols || 50), rows: Math.max(8, d?.rows || 30) }; };
const ask = () => say({ t: 'open', id: now, ...size() });
function enter(id) {
  if (now === id) return;
  if (!history.state?.view) history.pushState({ view: 1 }, ''); // so the phone's back button returns to the list
  now = id; mine = true; $('#text').value = ''; draw(); grow(); // hidden things have no height, so draw first
  term?.dispose();
  term = new Terminal({ fontFamily: 'ui-monospace,Menlo,"Roboto Mono","DejaVu Sans Mono",monospace', fontSize: 12, scrollback: 2000, disableStdin: true, minimumContrastRatio: 7, cursorInactiveStyle: 'block', linkHandler: { activate: (_e, url) => { if (/^https?:/.test(url)) open(url, '_blank', 'noopener'); } },
    theme: { background: '#15181d', foreground: '#c6ccd5', cursor: '#c6ccd5', cursorAccent: '#15181d', black: '#2a3038', red: '#ef7f78', green: '#79c08f', yellow: '#e0bd55', blue: '#8fb4e8', magenta: '#c9a0e0', cyan: '#6cc5d1', white: '#c6ccd5', brightBlack: '#2a3038', brightRed: '#ff9a92', brightGreen: '#94d6a8', brightYellow: '#f0d27a', brightBlue: '#aecbf5', brightMagenta: '#dcb9f0', brightCyan: '#8bdbe6', brightWhite: '#f1f4f7' } });
  fit = new FitAddon(); term.loadAddon(fit); term.open($('#term'));
  term.onRender(align); width = innerWidth; ask();
}
// When the terminal is taller than the space for it, show the end that has the cursor.
function align() { if (!term) return; const box = $('#term'), h = term.element.querySelector('.xterm-screen').clientHeight; box.style.justifyContent = (term.buffer.active.cursorY + 2) * h / term.rows <= box.clientHeight ? 'flex-start' : 'flex-end'; }
function leave() {
  if (!now) return;
  voice?.cancel(); say({ t: 'leave' }); now = null; term?.dispose(); term = fit = null; $('#term').replaceChildren(); draw();
}
const goBack = () => history.state?.view ? history.back() : leave();
addEventListener('popstate', leave);
$('#back').onclick = goBack;
$('#fit').onclick = () => say({ t: 'fit', ...size() });

// The keyboard covers the page on iPhones and shrinks it on Android. Either way the terminal keeps its size and shows its bottom part; only turning the phone changes it.
let width = innerWidth;
const view = window.visualViewport;
function sized() {
  if (view) { document.body.style.setProperty('--h', view.height + 'px'); scrollTo(0, 0); }
  align();
  if (now && mine && innerWidth !== width) { width = innerWidth; say({ t: 'fit', ...size() }); }
}
(view || window).addEventListener('resize', sized); sized();

// Touch: up and down scrolls the session, sideways moves over a screen that is wider than the phone.
let touch = null, rest = 0;
$('#term').addEventListener('touchstart', e => { touch = e.touches[0]; rest = 0; }, { passive: true });
$('#term').addEventListener('touchmove', e => {
  if (!touch || !term) return;
  const t = e.touches[0], line = (term.element?.querySelector('.xterm-screen')?.clientHeight || 1) / term.rows;
  $('#term').scrollLeft += touch.clientX - t.clientX; rest += touch.clientY - t.clientY; touch = t;
  const n = Math.trunc(rest / line); if (!n) return; rest -= n * line;
  if (term.buffer.active.type === 'normal') term.scrollLines(n);
  else if (term.modes.mouseTrackingMode !== 'none') say({ t: 'input', d: `\x1b[<${n > 0 ? 65 : 64};${term.cols >> 1};${term.rows >> 1}M`.repeat(Math.min(10, Math.ceil(Math.abs(n) / 2))) });
  else say({ t: 'input', d: arrow(n > 0 ? 'B' : 'A').repeat(Math.min(10, Math.abs(n))) });
}, { passive: true });

const arrow = c => (term?.modes.applicationCursorKeysMode ? '\x1bO' : '\x1b[') + c;
const KEYS = [['Esc', () => '\x1b'], ['↑', () => arrow('A')], ['↓', () => arrow('B')], ['Enter', () => '\r'], ['⇧Tab', () => '\x1b[Z'], ['Tab', () => '\t'], ['Ctrl+C', () => '\x03'], ['←', () => arrow('D')], ['→', () => arrow('C')], ['Space', () => ' '], ['⌫', () => '\x7f']];
let drawn = null;
function keys(waiting) { // 1 2 3 come first while it waits for an answer
  if (drawn === waiting) return; drawn = waiting;
  const all = [...(waiting ? ['1', '2', '3', '4'].map(n => [n, () => n, 'answer']) : []), ...KEYS];
  $('#keys').replaceChildren(...all.map(([text, make, cls]) => { const b = el('button', cls, text); b.type = 'button'; b.onpointerdown = e => e.preventDefault(); b.onclick = () => press(make()); return b; }));
  $('#keys').scrollLeft = 0;
}
const press = d => { if (!welcome) return toast('Not connected, nothing was sent'); term?.scrollToBottom(); say({ t: 'input', d }); };
function grow() { const t = $('#text'); t.style.height = 'auto'; t.style.height = t.scrollHeight + 'px'; }
$('#text').oninput = grow;
$('#compose').onsubmit = async e => {
  e.preventDefault(); await voice?.stop(); const text = $('#text').value;
  if (!welcome) return toast('Not connected, nothing was sent');
  if (!text) return press('\r');
  term?.scrollToBottom(); say({ t: 'prompt', d: text }); $('#text').value = ''; grow();
};

// ---- new session, pairing ----
$('#new').onclick = () => {
  const dirs = [...new Set(list.map(s => s.folder))];
  $('#folder').value = dirs[0] || '~';
  const mark = () => { for (const b of $('#folders').children) b.setAttribute('aria-pressed', b.textContent === $('#folder').value); };
  $('#folders').replaceChildren(...dirs.map(d => { const b = el('button', '', d); b.type = 'button'; b.onclick = () => { $('#folder').value = d; mark(); }; return b; }));
  $('#folder').oninput = mark; mark(); $('#newbox').returnValue = ''; $('#newbox').showModal();
};
$('#folder').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); $('#newbox').close('ok'); } }; // Enter would press Cancel, the first button
$('#newbox').onclose = () => { if ($('#newbox').returnValue === 'ok') say({ t: 'new', folder: $('#folder').value.trim() || '~' }); };
$('#other').onclick = () => { if (!confirm('Disconnect this phone from this PC? You need a new code to connect again.')) return; store.token = store.pc = ''; code = ''; list = []; $('#pairerror').textContent = ''; connect(); };
$('#pairform').onsubmit = e => { e.preventDefault(); code = $('#code').value.trim(); if (!code) return; $('#pairerror').textContent = ''; $('#code').value = ''; tries = 0; connect(); };

let voice;
setUpVoice({ button: $('#mic'), bar: $('#voice'), box: $('#text'), toast, grow, about: () => `Claude Code, ${list.find(s => s.id === now)?.name || ''}` }).then(v => { voice = v; });

if (history.state?.view) history.replaceState(null, ''); // after a reload we are on the list
connect();
