// Phone access, end to end: the real relay, the real app with Claude Code on a fake API, and Chrome as the phone.
// Four independent parts, run side by side: "gate" (who gets in), "work" (using a session), "links" (new sessions, lost connections), "voice" (needs: node relay/get-voice.mjs).
// Run: npm run e2e:phone, or node test/phone.mjs <part> [screenshot folder]   (needs Chrome; set CHROME if it is not google-chrome)
import { spawn } from 'node:child_process'; import { createRequire } from 'node:module'; import { createHash } from 'node:crypto';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const require = createRequire(import.meta.url), fake = require('./fake-api.js'), WS = require('ws');
const root = path.resolve(import.meta.dirname, '..'), part = process.argv[2], shots = process.argv[3], tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mc-phone-')), wait = ms => new Promise(r => setTimeout(r, ms));
const port = 20000 + process.pid % 3000 * 3, url = `http://127.0.0.1:${port}`, key = 'k'.repeat(40), pass = 'test password ü 1', kids = []; let failed = 0;
const check = (what, ok, got = '') => { if (!ok) failed++; console.log(ok ? 'ok   ' : 'FAIL ', what, ok ? '' : got); };
async function until(what, test, ms = 10000) { const t0 = Date.now(); let v; do { try { v = await test(); } catch (e) { v = e.message; } if (v === true) return check(what, true); await wait(150); } while (Date.now() - t0 < ms); check(what, false, v); }
function run(cmd, args, env) { const p = spawn(cmd, args, { env, stdio: ['ignore', 'pipe', 'pipe'] }); p.log = ''; for (const s of [p.stdout, p.stderr]) s.on('data', d => p.log += d); kids.push(p); return p; }
async function page(debug, name) { // a small DevTools client
  let t; for (let i = 0; i < 80 && !t; i++) { await wait(250); try { t = (await (await fetch(`http://127.0.0.1:${debug}/json`)).json()).find(p => p.type === 'page'); } catch { /* starting */ } }
  if (!t) throw new Error(name + ' did not start');
  const ws = new WebSocket(t.webSocketDebuggerUrl), calls = new Map(); let n = 0; await new Promise(r => { ws.onopen = r; });
  ws.onmessage = m => { const j = JSON.parse(m.data); if (j.id) calls.get(j.id)(j.result); else if (j.method === 'Runtime.exceptionThrown') check(name + ' has no errors', false, j.params.exceptionDetails.exception?.description); };
  const call = (method, params = {}) => new Promise(r => { calls.set(++n, r); ws.send(JSON.stringify({ id: n, method, params })); });
  await call('Runtime.enable'); await call('Page.enable');
  return { call, js: async e => (await call('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true })).result?.value,
    shot: async f => { if (shots) { await wait(500); fs.writeFileSync(path.join(shots, f), Buffer.from((await call('Page.captureScreenshot', { format: 'png' })).data, 'base64')); } } };
}
const sha = t => createHash('sha256').update(t).digest('hex');
const startRelay = () => run('node', [root + '/relay/server.mjs'], { ...process.env, PORT: port, HOST: '127.0.0.1', SERVER_PASSWORD: pass });
const talk = (where, headers) => new Promise(r => { const w = new WS(url.replace('http', 'ws') + where, { headers }), got = []; w.on('message', d => got.push(JSON.parse(d))); w.on('unexpected-response', (_q, s) => r({ status: s.statusCode })); w.on('error', () => {}); w.on('open', () => r({ w, got, send: m => w.send(JSON.stringify(m)), closed: new Promise(c => w.on('close', c)) })); });
const limit = setTimeout(() => { console.log('FAIL  took over 70 seconds'); for (const k of kids) k.kill(); process.exit(1); }, 70000);
let api;
try {
  let relay = startRelay(); await until('the relay starts', async () => (await fetch(url + '/health')).ok);
  if (part === 'gate') { // who gets in
  const asPc = (k, p = pass) => talk('/pc', { authorization: 'Bearer ' + k, 'x-server-password': encodeURIComponent(p) });
  check('a PC with a wrong password is refused', (await asPc(key, 'nope')).status === 401 && (await asPc(key, '')).status === 401);
  check('a PC without a real key is refused', (await asPc('')).status === 401);
  check('files outside the app are not served', (await fetch(url + '/../server.mjs')).status === 404 && (await fetch(url + '/server.mjs')).status === 404);
  const pc = await asPc(key), stranger = await talk('/phone'); await wait(100);
  stranger.send({ t: 'input', d: 'rm' }); stranger.send({ t: 'hello', pc: sha(key), token: 'x' }); pc.send({ t: 'msg', p: null, m: { secret: 1 } }); await wait(200);
  check('before the PC agrees, a phone can only say hello', pc.got.length === 1 && pc.got[0].t === 'hello' && !stranger.got.some(m => m.secret), JSON.stringify([pc.got, stranger.got]));
  pc.send({ t: 'no', p: pc.got[0].p }); check('a refused phone is disconnected', await stranger.closed === 4003);
  // two people on one server
  const pc2 = await asPc('b'.repeat(40)), last = c => c.got.filter(m => m.t === 'hello').at(-1)?.p; pc.send({ t: 'code', hash: sha('AAAABBBB') }); pc2.send({ t: 'code', hash: sha('CCCCDDDD') }); await wait(100);
  const ann = await talk('/phone'), bob = await talk('/phone'); ann.send({ t: 'hello', code: 'aaaa-bbbb' }); bob.send({ t: 'hello', code: 'CCCC-DDDD' }); await wait(150);
  check('a code leads to its own PC only', pc.got.filter(m => m.t === 'hello').map(m => m.code).join() === ',aaaa-bbbb' && pc2.got.length === 1 && pc2.got[0].code === 'CCCC-DDDD', JSON.stringify([pc.got, pc2.got]));
  const a = last(pc), b = last(pc2); pc2.send({ t: 'ok', p: a }); await wait(100); check('a PC cannot let in the phone of another', !ann.got.some(m => m.t === 'welcome'));
  pc.send({ t: 'ok', p: a, token: 'ta' }); pc2.send({ t: 'ok', p: b, token: 'tb' }); await wait(100);
  check('each phone learns which PC it has', ann.got.at(-1).pc === sha(key) && bob.got.at(-1).pc === sha('b'.repeat(40)));
  pc.send({ t: 'msg', p: null, m: { to: 'all of pc 1' } }); pc.send({ t: 'msg', p: b, m: { to: 'not mine' } }); pc.send({ t: 'no', p: b }); bob.send({ t: 'input', d: 'from bob' }); await wait(150);
  check('messages of a PC reach only its own phones', ann.got.at(-1).to === 'all of pc 1' && !bob.got.some(m => m.to) && bob.w.readyState === 1, JSON.stringify(bob.got));
  check('messages of a phone reach only its own PC', pc2.got.at(-1).m?.d === 'from bob' && !pc.got.some(m => m.t === 'msg'));
  pc.w.close(); await wait(150); check('one PC going offline does not disturb the other', ann.got.at(-1).on === false && !bob.got.some(m => m.t === 'pc'));
  const wrong = await talk('/phone'); wrong.send({ t: 'hello', code: 'AAAA-BBBB' }); check('the code of a PC that left is refused', await wrong.closed === 4003);
  const back = await asPc(key); await wait(100); ann.send({ t: 'hello', pc: sha('b'.repeat(40)), token: 'ta' }); await wait(150); check('a phone stays with its PC', back.got.at(-1)?.token === 'ta' && pc2.got.filter(m => m.t === 'hello').length === 1);
  } else {
  // the app
  const dirs = ['api', 'web'].map(n => path.join(tmp, 'work', n)); dirs.forEach(d => fs.mkdirSync(d, { recursive: true }));
  api = await fake.start(); const env = fake.env(tmp + '/cfg', dirs[0], api.port), cj = JSON.parse(fs.readFileSync(tmp + '/cfg/.claude.json')); cj.projects[dirs[1]] = cj.projects[dirs[0]]; fs.writeFileSync(tmp + '/cfg/.claude.json', JSON.stringify(cj));
  fs.writeFileSync(tmp + '/cfg/settings.json', JSON.stringify({ theme: 'dark', tui: 'fullscreen', permissions: { defaultMode: 'default' }, skipAutoPermissionPrompt: true }));
  fs.mkdirSync(tmp + '/data'); fs.writeFileSync(tmp + '/data/windows.json', JSON.stringify({ focus: 1, windows: dirs.map(cwd => ({ cwd })) })); fs.writeFileSync(tmp + '/data/phone.json', JSON.stringify({ key }));
  run(root + '/bin/multi-claude', ['--windowed', `--user-data-dir=${tmp}/data`, `--remote-debugging-port=${port + 1}`, '--ozone-platform=headless'], env);
  const app = await page(port + 1, 'the app'); await app.call('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false }); await wait(1500);
  if (part === 'links') check('phone access starts switched off', await app.js(`document.querySelector('#phone').dataset.on !== 'online'`));
  await app.js(`document.querySelector('#phone').click()`); await wait(300);
  await app.js(`document.querySelector('#phoneurl').value='http://example.com';document.querySelector('#phonego').click()`);
  await until('http to the internet is refused', () => app.js(`/Use https/.test(document.querySelector('#phonestatus').textContent)`));
  const connect = p => app.js(`document.querySelector('#phoneurl').value='127.0.0.1:${port}';document.querySelector('#phonepass').value=${JSON.stringify(p)};document.querySelector('#phonego').click()`);
  if (part === 'links') { await connect('wrong password'); await until('a wrong password is explained', () => app.js(`/did not accept the password/.test(document.querySelector('#phonestatus').textContent) && !document.querySelector('#phonepass').disabled`)); await app.shot('pc-wrong.png'); }
  await connect(pass);
  await until('the app connects and shows a QR code', () => app.js(`!!document.querySelector('#phoneqr svg') && /^.{4}-.{4}$/.test(document.querySelector('#phonecode').textContent)`));
  await app.shot('pc-box.png'); const code = await app.js(`document.querySelector('#phonecode').textContent`);

  // the phone
  run(process.env.CHROME || 'google-chrome', ['--headless=new', '--no-sandbox', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${root}/test/speech.wav%noloop`, `--remote-debugging-port=${port + 2}`, `--user-data-dir=${tmp}/chrome`, `${url}/#${code}`], process.env);
  const phone = await page(port + 2, 'the phone'); await phone.call('Emulation.setDeviceMetricsOverride', { width: 390, height: 800, deviceScaleFactor: 2, mobile: true }); await phone.call('Emulation.setTouchEmulationEnabled', { enabled: true });
  const rowsText = () => phone.js(`[...document.querySelectorAll('#sessions li')].map(r=>r.innerText).join('|')`), screen = () => phone.js(`document.querySelector('#term .xterm-rows')?.innerText.replace(/\\u00a0/g,' ')||''`);
  const tap = (sel, text) => phone.js(`[...document.querySelectorAll(${JSON.stringify(sel)})].find(e=>e.textContent.includes(${JSON.stringify(text)})).click()`);
  const send = t => phone.js(`document.querySelector('#text').value=${JSON.stringify(t)};document.querySelector('#compose').requestSubmit()`);
  const state = () => phone.js(`document.querySelector('#view').dataset.state+' '+document.querySelector('#state').textContent`);
  await until('scanning pairs the phone and lists the sessions', async () => { const t = await rowsText(); return /api/.test(t) && /web/.test(t) || t; });
  check('the code is gone from the address', await phone.js('location.hash') === '');
  await app.js(`document.querySelector('#phoneclose').click()`);
  const again = await talk('/phone'); await wait(100); again.send({ t: 'hello', code }); check('a code works only once', await again.closed === 4003);

  if (part === 'work') {
  await tap('#sessions button', 'api'); await until('opening shows the shell', async () => /[$#%❯➜]/.test(await screen()) || await screen());
  const size = s => `(()=>{const w=[...document.querySelectorAll('.win')].find(w=>w.querySelector('.name').textContent===${JSON.stringify(s)});return w.querySelector('.status').textContent})()`;
  check('the PC shows that the phone has it', /on your phone/.test(await app.js(size('api'))));
  await send('echo "cols=$(tput cols)"'); await until('typing works, at the width of the phone', async () => { const m = (await screen()).match(/cols=(\d+)/); return m && +m[1] > 30 && +m[1] < 70 || await screen(); });
  await send('claude'); await until('Claude Code runs', async () => /Claude Code/.test(await screen()) || await screen(), 30000); await wait(2500);
  if (/Make auto mode/.test(await screen())) { await tap('#keys button', 'Esc'); await until('Esc declines a question', async () => !/Make auto mode/.test(await screen()) || await screen()); await wait(500); }
  await send('first line\nlater'); await until('a prompt with two lines is sent', async () => /working/.test(await state()) || await state()); await phone.shot('phone-working.png');
  await until('the reply arrives', async () => /Reply from the fake API/.test(await screen()) || await screen());
  await until('looking at it on the phone counts as seen', async () => /^idle/.test(await state()) || await state());
  await send('tool'); await until('a question shows answer buttons', async () => (/needs an answer/.test(await state()) && await phone.js(`document.querySelectorAll('#keys .answer').length===4`)) || await state()); await phone.shot('phone-waiting.png');
  await phone.js(`document.querySelector('#back').click()`); await until('back to the list, the question is on top', async () => /^api[^|]*needs an answer/s.test(await rowsText()) || await rowsText()); await phone.shot('phone-list.png');
  await until('the PC gets its size back', async () => !/on your phone/.test(await app.js(size('api'))));
  await tap('#sessions button', 'api'); await until('open again, the question is there', async () => /1\. Yes/.test(await screen()) || await screen());
  await tap('#keys button', '1'); await until('answering works', async () => /working/.test(await state()) || await state(), 4000); await until('and it finishes', async () => /^idle/.test(await state()) || await state());

  } else if (part === 'voice') {
  await tap('#sessions button', 'api'); await until('opening shows the shell', async () => /[$#%❯➜]/.test(await screen()) || await screen());
  await until('there is a microphone button', () => phone.js(`!document.querySelector('#mic').hidden`));
  const bar = () => phone.js(`document.querySelector('#voice').hidden ? '' : document.querySelector('#voice').innerText`), mic = () => phone.js(`document.querySelector('#mic').click()`), box = () => phone.js(`document.querySelector('#text').value`);
  await phone.call('Network.enable'); const speed = n => phone.call('Network.emulateNetworkConditions', { offline: false, latency: 20, downloadThroughput: n, uploadThroughput: -1 });
  await speed(4e6); await mic(); await until('the first tap shows the download', async () => /Downloading voice recognition, ([2-9]|1\d) of 3\d MB/.test(await bar()) && await phone.js(`document.querySelector('#voice progress').value > 0.03`) || await bar()); await phone.shot('phone-download.png');
  await phone.js(`document.querySelector('#voice button').click()`); await until('it can be stopped', async () => await bar() === '' && /Download stopped/.test(await phone.js(`document.querySelector('#note').textContent`)));
  await mic(); await wait(150); check('and continues where it was', /, ([2-9]|1\d) of/.test(await bar()), await bar()); await speed(-1);
  await until('then it is ready', async () => /Voice is ready/.test(await bar()) || await bar(), 20000); await phone.shot('phone-ready.png');
  await phone.js(`document.querySelector('#text').value = 'Note:'`); await mic(); await until('it listens', async () => /Listening 0:0/.test(await bar()) || await bar()); await wait(12000); await phone.shot('phone-listening.png');
  await mic(); await until('speech becomes text after what was there', async () => /^Note: And so,? my fellow Americans.*ask what you can do for your country\.?$/i.test(await box()) || await box(), 20000); await phone.shot('phone-spoken.png');
  check('nothing was sent yet', !/fellow/.test(await screen())); check('the microphone is off', await bar() === '' && await phone.js(`!document.querySelector('#text').readOnly`));
  await phone.call('Page.reload'); await wait(1000); await until('after a reload the list is back', async () => /api/.test(await rowsText())); await tap('#sessions button', 'api'); await wait(500); await phone.js(`window.seen=[];new PerformanceObserver(l=>seen.push(...l.getEntries().map(e=>e.name))).observe({type:'resource'})`);
  await mic(); await until('the next time it starts at once', async () => /Listening/.test(await bar()) || await bar()); check('without downloading again', await phone.js(`!seen.some(u => u.includes('/voice/'))`));
  await phone.js(`document.querySelector('#back').click()`); await until('leaving the session turns the microphone off', async () => await phone.js(`document.querySelector('#mic').dataset.voice`) === 'off');
  } else {
  // taking turns
  await tap('#sessions button', 'api'); await until('opening shows the shell', async () => /[$#%❯➜]/.test(await screen()) || await screen());
  await app.js(`[...document.querySelectorAll('.win')].find(w=>w.querySelector('.name').textContent==='api').dispatchEvent(new MouseEvent('mousedown',{bubbles:true}))`);
  await until('clicking it on the PC takes it back', () => phone.js(`!document.querySelector('#fit').hidden`)); await phone.shot('phone-taken.png');
  await phone.js(`document.querySelector('#fit').click()`); await until('one tap fits it to the phone again', () => phone.js(`document.querySelector('#fit').hidden`));
  check('the message box has its full height', await phone.js(`document.querySelector('#text').offsetHeight >= 44 && document.querySelector('#text').scrollHeight <= document.querySelector('#text').clientHeight`));
  await phone.js(`document.querySelector('#back').click()`); await wait(300);

  // new session
  const start = f => phone.js(`document.querySelector('#new').click();document.querySelector('#folder').value=${JSON.stringify(f)};document.querySelector('#newbox .main').click()`);
  await start('/no/such'); await until('a wrong folder is explained', () => phone.js(`/There is no folder/.test(document.querySelector('#note').textContent)`));
  await start(dirs[1]); await until('a new session starts Claude Code', async () => /Claude Code/.test(await screen()) || await screen(), 30000); check('and is a window on the PC', await app.js(`document.querySelectorAll('.win').length`) === 3); await phone.shot('phone-new.png');

  // lost connections
  relay.kill(); await until('the phone says it lost the connection', () => phone.js(`/Connecting/.test(document.querySelector('#note').textContent)`));
  relay = startRelay(); await until('both come back by themselves', async () => await phone.js(`document.querySelector('#note').hidden`) === true && /Claude Code/.test(await screen()), 20000);
  await app.js(`document.querySelector('#phone').click()`); await wait(300); await app.js(`document.querySelector('#phonelist button').click()`);
  await until('a removed phone is out', () => phone.js(`!document.querySelector('#pair').hidden && localStorage.length===0`)); await phone.shot('phone-pair.png');
  check('the key file is private', (fs.statSync(tmp + '/data/phone.json').mode & 0o777) === 0o600);
  await app.js(`document.querySelector('#phonego').click()`); await until('switching off works', () => app.js(`document.querySelector('#phone').dataset.on==='off'`));
  } }
} catch (e) { failed++; console.log(e); } finally {
  clearTimeout(limit); for (const k of kids) { if (failed && k.log) console.log('---', k.spawnargs[0], k.log.slice(-600)); k.kill(); } api?.close(); await wait(800); fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
}
console.log(failed ? `${failed} failed` : 'all passed'); process.exit(failed ? 1 : 0);
