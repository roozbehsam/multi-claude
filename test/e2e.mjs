// Drives the real app: plain shells where the test types `claude`, talking to a fake API. Run: npm run e2e [screenshot folder]
// Two independent parts, run side by side: "states" and "restart".
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const fake = createRequire(import.meta.url)('./fake-api.js');
const root = path.resolve(import.meta.dirname, '..'), part = process.argv[2], shots = process.argv[3], tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mc-e2e-'));
const wait = ms => new Promise(r => setTimeout(r, ms));
const names = ['api auth', 'checkout bug', 'landing page', 'db migration', 'docs', 'search', 'mobile app', 'ci pipeline', 'email templates', 'refactor billing'].slice(0, part === 'restart' ? 2 : 10);
const dirs = names.map(n => path.join(tmp, 'work', n.replace(/ /g, '-')));
dirs.forEach(d => fs.mkdirSync(d, { recursive: true }));
const api = await fake.start(), cfg = path.join(tmp, 'cfg'), env = fake.env(cfg, dirs[0], api.port), data = path.join(tmp, 'data');
const cj = JSON.parse(fs.readFileSync(cfg + '/.claude.json')); dirs.forEach(d => { cj.projects[d] = cj.projects[dirs[0]]; });
fs.writeFileSync(cfg + '/.claude.json', JSON.stringify(cj));
fs.writeFileSync(cfg + '/settings.json', JSON.stringify({ theme: 'dark', tui: 'fullscreen', permissions: { defaultMode: 'default' }, skipAutoPermissionPrompt: true, statusLine: { type: 'command', command: `jq -c '. + {rate_limits:{five_hour:{used_percentage:38,resets_at:4000000000},seven_day:{used_percentage:54,resets_at:4000000000}}}' | sh "${root}/scripts/statusline.sh"` } }));
fs.mkdirSync(data); fs.writeFileSync(data + '/windows.json', JSON.stringify({ mode: 'inplace', focus: 0, windows: names.map((name, i) => ({ name, cwd: dirs[i] })) }));

let app, call, js, port = 9300 + (process.pid % 500) * 2, failed = 0;
async function launch() {
  let log = ''; port++;
  app = spawn(root + '/bin/multi-claude', ['--windowed', `--user-data-dir=${data}`, `--remote-debugging-port=${port}`, '--ozone-platform=headless'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  app.stdout.on('data', d => log += d); app.stderr.on('data', d => log += d);
  let page; for (let i = 0; i < 60 && !page; i++) { await wait(250); try { page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(p => p.type === 'page'); } catch { /* starting */ } }
  if (!page) { console.log(log); throw new Error('app did not start'); }
  const ws = new WebSocket(page.webSocketDebuggerUrl), waitFor = new Map(); let n = 0;
  await new Promise(r => { ws.onopen = r; });
  ws.onmessage = m => { const j = JSON.parse(m.data); if (j.id) waitFor.get(j.id)(j); else if (j.method === 'Runtime.exceptionThrown') { failed++; console.log('PAGE ERROR', j.params.exceptionDetails.exception?.description); } };
  call = (method, params = {}) => new Promise(r => { waitFor.set(++n, j => r(j.result)); ws.send(JSON.stringify({ id: n, method, params })); });
  js = async expression => (await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result.value;
  await call('Runtime.enable'); await call('Emulation.setFocusEmulationEnabled', { enabled: true });
  await call('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
}
const tiles = () => js(`[...document.querySelectorAll('.win')].map(w=>({name:w.querySelector('.name').textContent,state:w.dataset.state,label:w.querySelector('.status').textContent,focus:w.classList.contains('focus'),text:w.querySelector('.xterm-rows').innerText.replace(/\\u00a0/g,' ')}))`);
const KEYS = { Enter: 13, Escape: 27, F2: 113, F3: 114 };
async function key(k) { const c = KEYS[k], p = { key: k, code: c ? k : 'Digit' + k, windowsVirtualKeyCode: c || k.charCodeAt(0) }; await call('Input.dispatchKeyEvent', { type: 'keyDown', ...p, text: k === 'Enter' ? '\r' : c ? undefined : k }); await call('Input.dispatchKeyEvent', { type: 'keyUp', ...p }); }
async function click(name, times = 1) {
  const p = await js(`(()=>{const r=[...document.querySelectorAll('.name')].find(n=>n.textContent===${JSON.stringify(name)}).getBoundingClientRect();return{x:r.x+5,y:r.y+5}})()`);
  for (let i = 1; i <= times; i++) for (const type of ['mousePressed', 'mouseReleased']) await call('Input.dispatchMouseEvent', { type, ...p, button: 'left', clickCount: i });
  await wait(300);
}
async function type(name, text) { await click(name); await call('Input.insertText', { text }); await wait(300); await key('Enter'); await wait(200); }
async function until(what, name, test, ms = 12000) {
  const t0 = Date.now(); let t;
  do { t = (await tiles()).find(x => x.name === name); if (t && test(t)) return console.log('ok   ', what); await wait(200); } while (Date.now() - t0 < ms);
  failed++; console.log('FAIL ', what, '->', t && { state: t.state, label: t.label, focus: t.focus }, '\n' + (t?.text || '').slice(-900));
}
async function quit() { // the page goes away before it can answer, so do not wait for a reply
  const gone = new Promise(r => app.once('exit', () => r('ok')));
  js('window.app.quit()');
  const r = await Promise.race([gone, wait(6000).then(() => 'stuck')]);
  if (r !== 'ok') { failed++; console.log('FAIL  the app did not quit'); app.kill(); } else console.log('ok    quits');
  await wait(500);
}
const shot = async f => { if (shots) { await wait(1200); fs.writeFileSync(path.join(shots, f), Buffer.from((await call('Page.captureScreenshot', { format: 'png' })).data, 'base64')); } };

const limit = setTimeout(() => { console.log('FAIL  took over 80 seconds'); app?.kill(); process.exit(1); }, 80000);
try {
  await launch();
  await wait(1500);
  for (const n of names) await until(`plain shell: ${n}`, n, t => t.state === 'idle' && !t.text.includes('Claude Code') && /[$#%❯➜]/.test(t.text));
  if (part === 'states') {
    for (const n of names) await type(n, 'claude');
    for (const n of names) await until(`claude runs: ${n}`, n, t => t.state === 'idle' && t.text.includes('Claude Code v'), 30000);
  }
  await wait(1500);
  if (part === 'restart') {
    await type('api auth', 'sleep 5'); await click('checkout bug'); await until('a running command is light', 'api auth', t => t.state === 'working');
    await until('and turns green when it ends', 'api auth', t => t.state === 'done');
    await type('api auth', 'python3 -c "import getpass; getpass.getpass()"'); await until('a password prompt is amber', 'api auth', t => t.label === 'needs a password'); await key('Enter');
    await until('and clears', 'api auth', t => t.state === 'idle');
    await type('api auth', 'python3 -q'); await wait(2500); await until('an interactive program is idle', 'api auth', t => t.state === 'idle' && t.text.includes('>>>')); await type('api auth', 'exit()');
    await click('api auth', 2); await call('Input.insertText', { text: 'auth v2' }); await key('Enter');
    await type('checkout bug', 'cd ..'); await wait(1500);
    const size = () => js(`[getComputedStyle(document.querySelector('.focus .xterm-rows')).fontSize, getComputedStyle(document.querySelector('.focus .head')).fontSize, document.querySelector('#bar').offsetHeight].join()`);
    const sized = async (what, want) => { const got = await size(), ok = got === want; if (!ok) failed++; console.log(ok ? 'ok   ' : 'FAIL ', what, got); };
    const ctrl = async (k, code, vk) => { for (const type of ['rawKeyDown', 'keyUp']) await call('Input.dispatchKeyEvent', { type, key: k, code, windowsVirtualKeyCode: vk, modifiers: 2 }); await wait(300); };
    await sized('normal text size', '15.5px,13px,28');
    await js(`document.querySelector('#bigger').click()`); await ctrl('=', 'Equal', 187); await sized('A+ and Ctrl+= make text bigger', '18.6px,15.6px,34');
    await ctrl('0', 'Digit0', 48); await sized('Ctrl+0 resets it', '15.5px,13px,28');
    await js(`document.querySelector('#smaller').click()`); await ctrl('-', 'Minus', 189); await sized('A− and Ctrl+- make text smaller', '12.4px,10.4px,22');
    await ctrl('0', 'Digit0', 48); for (let i = 0; i < 5; i++) await ctrl('=', 'Equal', 187); await shot('bigger.png');
    await type('auth v2', 'claude'); await until('claude runs', 'auth v2', t => t.text.includes('Claude Code v'), 20000); await wait(1500);
    if ((await tiles()).find(t => t.name === 'auth v2').text.includes('Make auto mode')) await key('Escape');
    await type('auth v2', 'hello'); await until('claude replies', 'auth v2', t => t.text.includes('Reply from')); await wait(2000);
    await quit(); await launch(); await wait(1500);
    await sized('keeps the text size', '23.25px,19.5px,42');
    await until('keeps the name', 'auth v2', t => t.state === 'idle');
    await until('shows the last session and types nothing', 'auth v2', t => /Last session[^\n]*\n\s*[0-9a-f]{8}-[0-9a-f-]{27}\s*\n/.test(t.text) && /[$#%❯➜]\s*$/.test(t.text) && !/--resume|Claude Code v/.test(t.text) && t.state === 'idle');
    await shot('resume.png'); const id = (await tiles()).find(t => t.name === 'auth v2').text.match(/[0-9a-f]{8}-[0-9a-f-]{27}/)[0];
    await type('auth v2', 'claude --resume ' + id); await until('that ID brings the conversation back', 'auth v2', t => t.text.includes('Claude Code v') && t.text.includes('Reply from'), 20000);
    await until('a window without a session stays plain', 'checkout bug', t => !/Last session/.test(t.text));
    await type('checkout bug', 'pwd'); await until('keeps the folder', 'checkout bug', t => /\/work\n/.test(t.text));
    const ok = (what, good, got = '') => { if (!good) failed++; console.log(good ? 'ok   ' : 'FAIL ', what, good ? '' : got); };
    const fill = (name, value) => js(`(()=>{document.querySelector('#envadd').click();const i=document.querySelectorAll('#envlist .env:last-child input');i[0].value=${JSON.stringify(name)};i[1].value=${JSON.stringify(value)}})()`), save = () => js(`document.querySelector('#setform').requestSubmit()`), openSet = async () => { await js(`document.querySelector('#settings').click()`); await wait(300); };
    await openSet(); ok('settings start without variables', await js(`document.querySelector('#setbox').open && !document.querySelector('.env')`));
    await fill('MC TEST', 'x'); await save(); await wait(200); ok('a bad name is explained', await js(`document.querySelector('#setbox').open && /not a valid name/.test(document.querySelector('#envproblem').textContent)`));
    await js(`document.querySelector('.env button:last-child').click()`); await fill('MC_TEST', "it's $HOME"); await fill('MC_TWO', '2'); await shot('settings.png'); await save(); await wait(300);
    ok('saved, readable only by you', await js(`!document.querySelector('#setbox').open`) && (fs.statSync(data + '/env.json').mode & 0o777) === 0o600);
    await js(`document.querySelector('#add').click()`); await until('+ opens a shell in the same folder', 'work', t => t.focus);
    await type('work', 'echo "[$MC_TEST|$MC_TWO]"'); await until('a new window has the variables', 'work', t => t.text.includes("[it's $HOME|2]"));
    await type('checkout bug', 'echo "[$MC_TWO]"'); await until('an open window keeps what it had', 'checkout bug', t => /^\[\]/m.test(t.text));
    await openSet(); ok('the variables are kept', await js(`[...document.querySelectorAll('.env input:first-child')].map(i=>i.value).join()`) === 'MC_TEST,MC_TWO');
    await js(`document.querySelector('.env button:last-child').click()`); await save(); await wait(300); ok('and can be removed', fs.readFileSync(data + '/env.json', 'utf8').replace(/\s/g, '') === '{"MC_TWO":"2"}');
    await quit();
  } else {
  await type('checkout bug', 'later'); await type('db migration', 'tool'); await type('search', 'slow');
  await type('landing page', 'bad'); await type('email templates', 'drop'); await type('ci pipeline', 'slow'); await click('api auth');
  await until('finished turns green', 'checkout bug', t => t.state === 'done' && /^finished/.test(t.label));
  await until('permission turns amber', 'db migration', t => t.state === 'waiting' && t.label === 'needs an answer');
  await until('work is light', 'search', t => t.state === 'working' && /^working \d/.test(t.label));
  await until('API failure turns red', 'landing page', t => t.state === 'error' && t.label === 'API error');
  await until('a lost connection turns red with a count', 'email templates', t => t.state === 'error' && /^disconnected, retry \d+ of 10/.test(t.label));
  await shot('inplace.png');
  await key('F3'); await until('F3 goes to the amber window first', 'db migration', t => t.focus);
  await shot('amber.png');
  await key('1'); await until('answering turns it light', 'db migration', t => t.state === 'working', 1500);
  await until('and it finishes', 'db migration', t => t.state === 'idle' && t.text.includes('Reply from'));
  await click('search'); await key('Escape'); await until('Esc stops the work', 'search', t => t.state === 'idle');
  await click('ci pipeline'); await key('Escape'); await until('Esc stops the work (2)', 'ci pipeline', t => t.state === 'idle');
  await click('email templates'); await key('Escape'); await until('Esc stops retrying', 'email templates', t => t.state === 'idle');
  await click('docs', 2); await call('Input.insertText', { text: 'docs v2' }); await key('Enter'); await until('double-click renames', 'docs v2', t => t.focus);
  await js(`document.querySelector('[data-mode=rail]').click()`); await click('checkout bug'); await until('looking clears green', 'checkout bug', t => t.focus && t.state === 'idle');
  await wait(1200);
  const bar = await js(`document.querySelector('#bar').innerText`); const okBar = /checkout-bug\]/.test(bar) && /ctx.*\d%/.test(bar) && /Opus 5.6 ◊ \w+/.test(bar) && /5h.*38%.*7d.*54%/s.test(bar); if (!okBar) failed++; console.log(okBar ? 'ok   ' : 'FAIL ', 'status line:', bar.replace(/\s+/g, ' '));
  const leaks = (await tiles()).filter(t => /\[(ctx|5h|7d) |Opus 5.6 ◊/.test(t.text)).length; if (leaks) failed++; console.log(leaks ? 'FAIL ' : 'ok   ', 'no status line inside the windows');
  await shot('rail.png');
  await quit();
  }
} catch (e) { failed++; console.log(e); } finally {
  clearTimeout(limit); app?.kill(); api.close(); fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
}
console.log(failed ? `${failed} failed` : 'all passed'); process.exit(failed ? 1 : 0);
