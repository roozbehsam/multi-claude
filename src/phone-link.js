// The PC's side of phone access: one outgoing connection to the relay (see relay/), and the list of phones that may use it.
const WebSocket = require('ws');
const crypto = require('crypto'), fs = require('fs'), os = require('os');
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const LETTERS = 'ABCDEFGHJKMNPQRSTVWXYZ23456789', CODE_MS = 5 * 60000, CODE_TRIES = 10, QUIET_MS = 60000; // the relay pings every 25 s
const MAX_WAITING = 8 << 20;

const isHome = h => /^(localhost|127(\.\d+){3}|10(\.\d+){3}|192\.168(\.\d+){2}|172\.(1[6-9]|2\d|3[01])(\.\d+){2})(:\d+)?\/?$/.test(h);
// "remote.example.com" -> "https://remote.example.com". Plain http only inside your own network.
function address(text) {
  let s = String(text || '').trim(); if (!s) throw new Error('Type the address of your server.');
  if (!/^\w+:\/\//.test(s)) s = (isHome(s) ? 'http://' : 'https://') + s;
  let u; try { u = new URL(s); } catch { throw new Error('That address is not valid.'); }
  if (!/^https?:$/.test(u.protocol)) throw new Error('The address should start with https://');
  if (u.protocol === 'http:' && !isHome(u.hostname)) throw new Error('Use https for a server on the internet.');
  return u.origin;
}
// A phone cannot open "localhost", so show it this PC's address in the home network.
function forPhone(url) {
  const u = new URL(url); if (!/^(localhost|127\.)/.test(u.hostname)) return url;
  const all = Object.entries(os.networkInterfaces()).filter(([n]) => !/^(lo|docker|br-|veth|virbr|tun|tap|wg|pm)/.test(n)).sort(([a], [b]) => /^(wl|en|eth)/.test(b) - /^(wl|en|eth)/.test(a));
  const ip = all.flatMap(([, l]) => l).find(a => a.family === 'IPv4' && !a.internal)?.address;
  if (ip) u.hostname = ip; return u.origin;
}

module.exports = ({ file, onMessage, onState }) => {
  let cfg = { on: false, url: '', password: '', key: '', phones: [] };
  try { cfg = { ...cfg, ...JSON.parse(fs.readFileSync(file, 'utf8')) }; } catch { /* first time */ }
  const save = () => { fs.writeFileSync(file + '.tmp', JSON.stringify(cfg, null, 2), { mode: 0o600 }); fs.renameSync(file + '.tmp', file); };
  if (!cfg.key) { cfg.key = crypto.randomBytes(32).toString('base64url'); save(); }
  let ws = null, status = 'off', problem = '', tries = 0, timer, quiet, code = null;
  const here = new Map(); // connection number -> phone id

  const state = () => ({ on: cfg.on, url: cfg.url, status, problem, hasPassword: !!cfg.password, phoneUrl: cfg.url && forPhone(cfg.url),
    code: code && code.until > Date.now() ? { text: code.text, until: code.until } : null,
    phones: cfg.phones.map(f => ({ id: f.id, name: f.name, seen: f.seen, here: [...here.values()].includes(f.id) })) });
  const tell = () => onState(state());
  const raw = m => { if (ws?.readyState === 1) ws.send(JSON.stringify(m)); };
  const tellCode = () => raw({ t: 'code', hash: code ? sha(code.text.replace('-', '')) : null }); // so the relay knows the code is for this PC
  const gone = () => { for (const p of here.keys()) onMessage(p, { t: 'left' }); here.clear(); };
  const drop = () => { clearTimeout(timer); clearTimeout(quiet); if (ws) { const s = ws; ws = null; s.removeAllListeners(); s.on('error', () => {}); s.terminate(); } gone(); };

  function connect() {
    drop(); if (!cfg.on) { status = 'off'; return tell(); }
    status = 'connecting'; tell();
    const s = ws = new WebSocket(cfg.url.replace(/^http/, 'ws') + '/pc', { headers: { authorization: 'Bearer ' + cfg.key, 'x-server-password': encodeURIComponent(cfg.password) }, handshakeTimeout: 10000, maxPayload: 2 << 20 });
    const hear = () => { clearTimeout(quiet); quiet = setTimeout(() => s.terminate(), QUIET_MS); };
    s.on('open', () => { status = 'online'; problem = ''; tries = 0; hear(); tellCode(); tell(); });
    s.on('ping', hear);
    s.on('message', d => { hear(); try { got(JSON.parse(d)); } catch (e) { console.error('phone message:', e); } });
    s.on('unexpected-response', (_q, r) => {
      if (r.statusCode === 401) { drop(); cfg.on = false; save(); status = 'off'; problem = 'The server did not accept the password.'; return tell(); } // trying again would not help
      problem = `The server answered with an error (${r.statusCode}).`; s.terminate();
    });
    s.on('error', e => { problem ||= `Cannot reach the server (${e.code || e.message}).`; });
    s.on('close', c => {
      if (s !== ws) return; ws = null; clearTimeout(quiet); gone();
      if (c === 4001) { cfg.on = false; save(); status = 'off'; problem = 'Another Multi Claude connected with the same settings file, so this one stopped.'; return tell(); }
      status = 'connecting'; problem ||= 'The connection was lost.'; timer = setTimeout(connect, Math.min(30000, 1000 * 2 ** tries++)); tell();
    });
  }
  function got(j) {
    const { p } = j;
    if (j.t === 'left') { if (here.delete(p)) { onMessage(p, { t: 'left' }); tell(); } return; }
    if (j.t === 'msg') { if (here.has(p) && j.m && typeof j.m === 'object') onMessage(p, j.m); return; }
    if (j.t !== 'hello') return;
    let phone, token;
    if (typeof j.token === 'string') { const h = sha(j.token); phone = cfg.phones.find(f => f.hash === h); }
    else if (typeof j.code === 'string' && code && code.until > Date.now()) {
      if (j.code.toUpperCase().replace(/[^A-Z0-9]/g, '') === code.text.replace('-', '')) {
        code = null; tellCode(); token = crypto.randomBytes(32).toString('base64url');
        phone = { id: crypto.randomUUID(), name: String(j.name || 'Phone').slice(0, 40), hash: sha(token), added: Date.now() }; cfg.phones.push(phone);
      } else if (++code.tries >= CODE_TRIES) { code = null; tellCode(); }
    }
    if (!phone) { raw({ t: 'no', p }); return tell(); }
    phone.seen = Date.now(); save(); here.set(p, phone.id);
    raw({ t: 'ok', p, token }); onMessage(p, { t: 'joined' }); tell();
  }
  return {
    state,
    start: connect,
    retry: () => { if (cfg.on) { tries = 0; connect(); } },
    on: ({ url, password }) => {
      problem = ''; let to; try { to = address(url); } catch (e) { problem = e.message; return state(); }
      const pass = String(password || '').trim() || (to === cfg.url ? cfg.password : ''); // a saved password only goes to the server it was typed for
      if (!pass) { problem = 'Type the password of the server.'; return state(); }
      cfg.url = to; cfg.password = pass; cfg.on = true; save(); tries = 0; connect(); return state(); },
    off: () => { cfg.on = false; problem = ''; code = null; save(); connect(); return state(); },
    newCode: () => { const c = Array.from({ length: 8 }, () => LETTERS[crypto.randomInt(LETTERS.length)]).join(''); code = { text: c.slice(0, 4) + '-' + c.slice(4), until: Date.now() + CODE_MS, tries: 0 }; tellCode(); return state(); },
    forget: id => { cfg.phones = cfg.phones.filter(f => f.id !== id); save(); for (const [p, f] of here) if (f === id) { raw({ t: 'no', p }); here.delete(p); onMessage(p, { t: 'left' }); } tell(); return state(); },
    send: (p, m) => { if (ws?.bufferedAmount > MAX_WAITING) return ws.terminate(); raw({ t: 'msg', p, m }); }, // p null: every phone
  };
};
module.exports.address = address;
