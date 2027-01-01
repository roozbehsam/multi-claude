// What a phone can do with the windows: see the list, open one, type into it, start a new one. Also the "Use your phone" box.
import { SerializeAddon } from '../node_modules/@xterm/addon-serialize/lib/addon-serialize.mjs';
import qrcode from '../node_modules/qrcode-generator/dist/qrcode.mjs';

const int = (n, min, max) => Math.max(min, Math.min(max, Math.round(+n) || min));
export function startPhone({ api, el, $, byId, nameOf, place, windows, home, refocus, looked, redraw, openIn }) {
  const phones = new Map(); // connection number -> the window it has open, or null
  const send = (p, m) => api.phonesend(p, m);

  // ---- the list ----
  let sent = '';
  const tidy = cwd => cwd === home() || cwd.startsWith(home() + '/') ? '~' + cwd.slice(home().length) : cwd;
  const list = () => windows().map(w => ({ id: w.id, name: nameOf(w), folder: tidy(w.cwd), state: w.s.state, label: w.s.label, since: w.s.since, ctx: Math.round(w.info.ctx ?? 0) }));
  function sendList(p = null) {
    const l = list(), text = JSON.stringify(l);
    if (p == null) { if (text === sent) return; sent = text; }
    send(p, { t: 'sessions', now: Date.now(), list: l });
  }
  setInterval(() => { if (phones.size) sendList(); }, 400);

  // ---- an open window ---- w.viewers: connection number -> { live, text not sent yet }. w.fitTo: the size a phone asked for.
  const sizeMsg = (w, p) => ({ cols: w.term.cols, rows: w.term.rows, mine: w.fitTo?.p === p });
  function fitTo(w, p, m) { w.fitTo = { p, cols: int(m.cols, 20, 300), rows: int(m.rows, 5, 200) }; place(); tellSize(w); redraw(w); }
  function tellSize(w) { for (const [p, v] of w.viewers || []) if (v.live) { flush(w); send(p, { t: 'size', id: w.id, ...sizeMsg(w, p) }); } }
  function takeBack(w) { if (!w.fitTo) return; w.fitTo = null; place(); tellSize(w); redraw(w); }
  function leave(p) {
    const w = phones.get(p); if (phones.has(p)) phones.set(p, null);
    if (!w?.viewers?.delete(p)) return;
    if (w.fitTo?.p === p && windows().includes(w)) takeBack(w);
  }
  function openFor(p, w, m) {
    leave(p); phones.set(p, w);
    const v = { live: false, text: '' }; (w.viewers ||= new Map()).set(p, v);
    fitTo(w, p, m); looked(w);
    if (!w.serialize) { w.serialize = new SerializeAddon(); w.term.loadAddon(w.serialize); }
    w.term.write('', () => { // runs when everything that arrived before is on the screen; later text waits in v.text
      if (w.viewers.get(p) !== v) return;
      send(p, { t: 'screen', id: w.id, ...sizeMsg(w, p), d: w.serialize.serialize({ scrollback: 1000 }) });
      v.live = true; flush(w);
    });
  }
  function flush(w) { clearTimeout(w.flushing); w.flushing = null; for (const [p, v] of w.viewers) if (v.live && v.text) { send(p, { t: 'out', id: w.id, d: v.text }); v.text = ''; } }
  function output(w, d) {
    if (w.startWith) { const c = w.startWith; w.startWith = null; setTimeout(() => api.input(w.id, c), 300); } // the shell printed its prompt
    if (!w.viewers?.size) return;
    for (const v of w.viewers.values()) v.text += d;
    w.flushing ||= setTimeout(flush, 30, w);
  }

  api.onphonemsg(async (p, m) => {
    if (m.t === 'joined') { phones.set(p, null); return sendList(p); }
    if (m.t === 'left') { leave(p); phones.delete(p); return; }
    if (!phones.has(p)) return;
    const w = phones.get(p);
    if (m.t === 'open') { const o = byId(m.id); if (o) openFor(p, o, m); else sendList(p); }
    if (m.t === 'leave') leave(p);
    if (m.t === 'fit' && w) fitTo(w, p, m);
    if (m.t === 'input' && w && typeof m.d === 'string') api.input(w.id, m.d);
    if (m.t === 'prompt' && w && typeof m.d === 'string') { // as a paste, so new lines do not send it early; then Enter
      const text = m.d.replace(/\x1b/g, '').replace(/\r?\n/g, '\r');
      api.input(w.id, w.term.modes.bracketedPasteMode ? `\x1b[200~${text}\x1b[201~` : text);
      setTimeout(() => api.input(w.id, '\r'), 120);
    }
    if (m.t === 'new') {
      const dir = await api.folder(String(m.folder || '~')); if (!dir) return send(p, { t: 'error', text: `There is no folder ${m.folder} on your PC.` });
      const n = openIn(dir); n.startWith = 'claude\r'; sendList(); send(p, { t: 'opened', id: n.id });
    }
  });

  // ---- the box ----
  const box = $('#phonebox'); let st = null, shown = '';
  const ago = t => { const m = Math.floor((Date.now() - t) / 60000); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.floor(m / 60)} h ago` : `${Math.floor(m / 1440)} d ago`; };
  function drawBox(s) {
    if (s) st = s; if (!st) return;
    $('#phone').dataset.on = !st.on ? (st.problem ? 'trouble' : 'off') : st.status === 'online' ? 'online' : 'trouble';
    if (!box.open) return;
    const online = st.on && st.status === 'online', c = st.code && st.code.until > Date.now() ? st.code : null;
    $('#phonego').textContent = st.on ? 'Disconnect' : 'Connect'; $('#phoneurl').disabled = $('#phonepass').disabled = st.on;
    $('#phonepass').placeholder = st.hasPassword ? 'Saved' : 'Ask the person who runs the server';
    $('#phonestatus').textContent = online ? 'Connected to your server.' : st.problem ? st.problem + (st.on ? ' Trying again…' : '') : st.on ? 'Connecting…' : 'Your phone reaches this PC through this server. Only use a server you trust: whoever controls it could control this PC.';
    $('#phonestatus').toggleAttribute('data-bad', !online && !!st.problem);
    $('#phonepair').hidden = !online;
    $('#phonelink').textContent = st.phoneUrl; $('#phonecode').textContent = c ? c.text : '—';
    const left = c ? Math.ceil((c.until - Date.now()) / 1000) : 0;
    $('#phoneleft').textContent = c ? `Works once, for ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : 'This code was used or ran out.';
    const link = c && online ? st.phoneUrl + '/#' + c.text : '';
    if (link !== shown) { shown = link; $('#phoneqr').replaceChildren(); if (link) { const q = qrcode(0, 'M'); q.addData(link); q.make(); $('#phoneqr').innerHTML = q.createSvgTag({ cellSize: 4, margin: 0, scalable: true }); } }
    $('#phonelist').replaceChildren(...st.phones.map(f => { const d = el('div'), b = el('button', '', 'Remove'); b.onclick = async () => drawBox(await api.phone('forget', f.id)); d.append(el('span', '', `${f.name} · ${f.here ? 'connected' : 'last used ' + ago(f.seen)}`), b); return d; }));
  }
  const freshCode = async () => drawBox(await api.phone('newCode'));
  api.onphonestate(s => { const was = st?.status; drawBox(s); if (box.open && s.status === 'online' && was !== 'online' && !s.code) freshCode(); });
  setInterval(() => { if (box.open && st?.code) drawBox(); }, 1000);
  $('#phone').onclick = async () => { box.showModal(); drawBox(await api.phone('state')); if (!st.on) $('#phoneurl').value ||= st.url; else { $('#phoneurl').value = st.url; if (st.status === 'online') freshCode(); } };
  $('#phoneform').onsubmit = async e => { e.preventDefault(); drawBox(await (st.on ? api.phone('off') : api.phone('on', { url: $('#phoneurl').value, password: $('#phonepass').value }))); if (st.on) $('#phonepass').value = ''; };
  $('#phonenew').onclick = freshCode; $('#phoneclose').onclick = () => box.close(); box.onclose = refocus;

  return { output, takeBack, resized: tellSize, sizeFor: w => w.fitTo, watching: w => !!w.viewers?.size,
    closed: w => { for (const p of w.viewers?.keys() || []) phones.set(p, null); } };
}
