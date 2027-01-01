// Sits on a server both sides can reach. PCs and phones connect to it, and it passes messages between each PC and its own phones.
// It stores nothing. PCs need the server password; each PC checks its phones, and until it says yes a phone can only say hello.
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
import { createHash, timingSafeEqual } from 'node:crypto';
import { WebSocketServer } from 'ws';
import { FILES, DIR } from './get-voice.mjs';

const PASSWORD = (process.env.SERVER_PASSWORD || '').trim(), PORT = +(process.env.PORT || 8787), HOST = process.env.HOST || '0.0.0.0';
if (PASSWORD.length < 12) { console.error('Set SERVER_PASSWORD to at least 12 characters. People type it in Multi Claude to use this server.'); process.exit(1); }
const MAX_PCS = 200, MAX_PHONES = 1000, HELLO_MS = 15000, PING_MS = 25000, MAX_WAITING = 4 << 20; // bytes a slow phone may fall behind

// ---- the phone app ----
const here = import.meta.dirname, type = { html: 'text/html; charset=utf-8', css: 'text/css', mjs: 'text/javascript', png: 'image/png', webmanifest: 'application/manifest+json' };
const files = new Map(fs.readdirSync(path.join(here, 'public')).map(f => ['/' + f, path.join(here, 'public', f)]));
files.set('/', files.get('/index.html'));
for (const [url, f] of [['/xterm.mjs', 'xterm/lib/xterm.mjs'], ['/xterm.css', 'xterm/css/xterm.css'], ['/fit.mjs', 'addon-fit/lib/addon-fit.mjs']]) files.set(url, path.join(here, 'node_modules/@xterm', f));
// Voice input, if its files were downloaded. The address of a file contains its checksum, so a new version gets a new address.
const voice = FILES.filter(([n]) => n !== 'LICENSE').map(([name, , sum]) => ({ name, url: `/voice/${sum.slice(0, 12)}/${name}`, file: path.join(DIR, name) })).filter(v => fs.existsSync(v.file)).map(v => ({ ...v, size: fs.statSync(v.file).size }));
const hasVoice = voice.length === FILES.length - 1; if (!hasVoice) console.log('No voice input: run get-voice.mjs to add it.');
function sendVoice(req, res, v) { // a phone that lost the connection asks for the rest only
  const from = +(req.headers.range?.match(/^bytes=(\d+)-$/)?.[1] ?? 0);
  if (from >= v.size) return res.writeHead(416, { 'content-range': `bytes */${v.size}` }).end();
  res.writeHead(from ? 206 : 200, { 'content-type': 'application/octet-stream', 'content-length': v.size - from, 'accept-ranges': 'bytes', 'cache-control': 'no-store', ...(from && { 'content-range': `bytes ${from}-${v.size - 1}/${v.size}` }) }); // no-store: the app keeps its own copy
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(v.file, { start: from }).on('error', () => res.destroy()).pipe(res);
}
const server = http.createServer((req, res) => {
  const url = req.url.split('?')[0];
  if (url === '/health') return res.writeHead(200).end('ok');
  if (hasVoice && req.method !== 'POST') {
    if (url === '/voice.json') return res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-cache' }).end(JSON.stringify(voice.map(({ name, url, size }) => ({ name, url, size }))));
    const v = voice.find(v => v.url === url); if (v) return sendVoice(req, res, v);
  }
  const f = files.get(url);
  if (!f || !['GET', 'HEAD'].includes(req.method)) return res.writeHead(404).end('Not found');
  res.writeHead(200, { 'content-type': type[f.split('.').pop()], 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer',
    'content-security-policy': "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'" });
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(f).on('error', () => res.destroy()).pipe(res);
});

// ---- connections ----
// Every PC has its own secret key; its id is the hash of that key. A phone belongs to one PC and can only reach that one.
const sha = t => createHash('sha256').update(t).digest('hex');
const same = (a, b) => timingSafeEqual(Buffer.from(sha(a)), Buffer.from(sha(b)));
const pcSockets = new WebSocketServer({ noServer: true, maxPayload: 16 << 20 });
const phoneSockets = new WebSocketServer({ noServer: true, maxPayload: 1 << 20, perMessageDeflate: { threshold: 1024 } });
const pcs = new Map(); // id -> { ws, at, code: hash of its pairing code, or null }
const phones = new Map(); // number -> { ws, at, pc: id or null, ok: the PC said yes, asked: the PC knows about it }
let count = 0;
const say = (ws, m) => { if (ws?.readyState === 1) ws.send(JSON.stringify(m)); };
const read = d => { try { const m = JSON.parse(d); return m && typeof m === 'object' ? m : null; } catch { return null; } };
const phonesOf = id => [...phones].filter(([, f]) => f.pc === id);

server.on('upgrade', (req, socket, head) => {
  const no = line => socket.end(`HTTP/1.1 ${line}\r\nConnection: close\r\n\r\n`);
  socket.on('error', () => {});
  if (req.url === '/pc') {
    const key = (req.headers.authorization || '').replace(/^Bearer /, ''), id = sha(key);
    let given = ''; try { given = decodeURIComponent(req.headers['x-server-password'] || ''); } catch { /* not ours */ }
    if (key.length < 32 || !same(given, PASSWORD)) return setTimeout(no, 1000, '401 Unauthorized'); // slow, against guessing
    if (pcs.size >= MAX_PCS && !pcs.has(id)) return no('503 Service Unavailable');
    return pcSockets.handleUpgrade(req, socket, head, ws => onPc(ws, id));
  }
  if (req.url === '/phone') {
    if (phones.size >= MAX_PHONES) { const idle = [...phones.values()].find(f => !f.ok); if (!idle) return no('503 Service Unavailable'); idle.ws.terminate(); }
    return phoneSockets.handleUpgrade(req, socket, head, onPhone);
  }
  no('404 Not Found');
});
const alive = ws => { ws.alive = true; ws.on('pong', () => { ws.alive = true; }); ws.on('error', () => {}); };

function onPc(ws, id) {
  alive(ws);
  const old = pcs.get(id), me = { ws, at: Date.now(), code: null }; pcs.set(id, me);
  old?.ws.close(4001, 'connected again');
  for (const [, f] of phonesOf(id)) { f.ok = f.asked = false; say(f.ws, { t: 'pc', on: true }); } // they say hello again
  console.log(`PC ${id.slice(0, 8)} connected, ${pcs.size} online`);
  ws.on('message', d => {
    const j = read(d); if (!j || pcs.get(id) !== me) return;
    if (j.t === 'code') { me.code = typeof j.hash === 'string' ? j.hash : null; return; }
    const f = phones.get(j.p), mine = f?.pc === id; // never another PC's phone
    if (j.t === 'msg') {
      const text = JSON.stringify(j.m);
      for (const g of j.p == null ? phonesOf(id).map(([, g]) => g) : mine ? [f] : []) {
        if (!g.ok || g.ws.readyState !== 1) continue;
        if (g.ws.bufferedAmount > MAX_WAITING) g.ws.terminate(); // it reconnects and gets a fresh screen
        else g.ws.send(text);
      }
      return;
    }
    if (!mine) return;
    if (j.t === 'ok') { f.ok = true; say(f.ws, { t: 'welcome', pc: id, token: j.token }); }
    if (j.t === 'no') { f.ok = false; f.ws.close(4003, 'not paired'); }
  });
  ws.on('close', () => {
    if (pcs.get(id) !== me) return;
    pcs.delete(id); console.log(`PC ${id.slice(0, 8)} gone, ${pcs.size} online`);
    for (const [, f] of phonesOf(id)) { f.ok = f.asked = false; say(f.ws, { t: 'pc', on: false }); }
  });
}
function onPhone(ws) {
  alive(ws);
  const p = ++count, f = { ws, at: Date.now(), pc: null, ok: false, asked: false };
  phones.set(p, f);
  ws.on('message', d => {
    const m = read(d); if (!m) return;
    if (m.t === 'ping') return say(ws, { t: 'pong' });
    if (f.ok) return say(pcs.get(f.pc)?.ws, { t: 'msg', p, m });
    if (m.t !== 'hello' || f.asked) return;
    if (typeof m.code === 'string') { // the code says which PC; that PC checks it again
      const h = sha(m.code.toUpperCase().replace(/[^A-Z0-9]/g, '')); f.pc = [...pcs].find(([, c]) => c.code === h)?.[0] ?? null;
      if (!f.pc) return ws.close(4003, 'not paired');
    } else if (!f.pc) { if (!/^[0-9a-f]{64}$/.test(m.pc)) return ws.close(4003, 'not paired'); f.pc = m.pc; }
    const pc = pcs.get(f.pc); if (!pc) return say(ws, { t: 'pc', on: false }); // it waits here until the PC is back
    f.asked = true; f.at = Date.now(); say(pc.ws, { t: 'hello', p, token: m.token, code: m.code, name: m.name });
  });
  ws.on('close', () => { phones.delete(p); if (f.asked) say(pcs.get(f.pc)?.ws, { t: 'left', p }); });
}
setInterval(() => {
  for (const { ws } of [...pcs.values(), ...phones.values()]) { if (!ws.alive) ws.terminate(); else { ws.alive = false; ws.ping(); } }
}, PING_MS);
setInterval(() => { for (const f of phones.values()) if (!f.ok && (!f.pc || pcs.has(f.pc)) && Date.now() - Math.max(f.at, pcs.get(f.pc)?.at || 0) > HELLO_MS) f.ws.terminate(); }, 3000);

server.listen(PORT, HOST, () => console.log(`Relay ready on port ${PORT}`));
for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => process.exit(0));
