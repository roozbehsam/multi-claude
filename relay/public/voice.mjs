// The microphone button: speech becomes text in the message box. It all happens on the phone; the sound is not sent anywhere.
// The recognizer is about 35 MB. It is downloaded from the relay the first time and then kept on the phone.
const LONGEST = 5 * 60000, STORE = 'voice';
// A tiny program that uses "relaxed SIMD": browsers that accept it get the faster build.
const FAST = Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 15, 1, 13, 0, 65, 1, 253, 15, 65, 2, 253, 15, 253, 128, 2, 11);
const wait = ms => new Promise(r => setTimeout(r, ms)), mb = n => Math.round(n / 1e6);

export async function setUpVoice({ button, bar, box, toast, grow, about }) {
  const files = await fetch('/voice.json').then(r => r.ok ? r.json() : null, () => null); if (!files) return { stop: async () => {}, cancel() {} };
  button.hidden = false;
  const [label, progress, cancelButton] = ['span', 'progress', 'button'].map(t => bar.querySelector(t));
  let state = 'off', worker = null, mic = null, before = '', started = 0, timer, hide, loading = null, finished = null;
  const partly = new Map(); // what has arrived so far, so a lost connection does not start over

  function show(text, done = null, canCancel = false) { clearTimeout(hide); bar.hidden = !text; label.textContent = text; progress.hidden = done == null; if (done != null) progress.value = done; cancelButton.hidden = !canCancel; }
  function set(s) { state = s; button.dataset.voice = s; button.setAttribute('aria-pressed', s === 'listening'); button.setAttribute('aria-label', s === 'listening' ? 'Stop listening' : 'Speak'); box.readOnly = s === 'listening' || s === 'finishing'; }
  const write = text => { box.value = before + (before && text && !/\s$/.test(before) ? ' ' : '') + text; grow(); box.scrollTop = box.scrollHeight; };

  // ---- getting it ----
  async function download(f, signal, moved) {
    const got = partly.get(f.url) || []; partly.set(f.url, got); const size = () => got.reduce((n, b) => n + b.length, 0);
    for (let i = 0; size() < f.size; i++) {
      try {
        const have = size(), r = await fetch(f.url, { headers: have ? { range: `bytes=${have}-` } : {}, signal });
        if (!r.ok) throw new Error('HTTP ' + r.status); if (have && r.status !== 206) got.length = 0;
        const from = r.body.getReader(); for (let p; !(p = await from.read()).done;) { got.push(p.value); i = 0; moved(); }
        if (size() > f.size) { got.length = 0; throw new Error('wrong size'); }
      } catch (e) { if (signal.aborted || i >= 4) throw e; await wait(1000 * (i + 1)); }
    }
    return new Blob(got);
  }
  async function load() {
    const store = await caches.open(STORE), fast = WebAssembly.validate(FAST), need = files.filter(f => f.name !== (fast ? 'tinyasr.wasm' : 'tinyasr-relaxed.wasm'));
    const saved = await Promise.all(need.map(f => store.match(f.url))), missing = need.filter((_, i) => !saved[i]), stop = new AbortController();
    if (missing.length) {
      const all = missing.reduce((n, f) => n + f.size, 0);
      const moved = () => { const n = missing.reduce((n, f) => n + (partly.get(f.url) || []).reduce((n, b) => n + b.length, 0), 0); show(`Downloading voice recognition, ${mb(n)} of ${mb(all)} MB. Only needed once.`, n / all, true); };
      cancelButton.onclick = () => stop.abort(); moved();
      for (const k of await store.keys()) if (!files.some(f => new URL(f.url, location).href === k.url)) await store.delete(k); // older versions
      await Promise.all(missing.map(async f => { const b = await download(f, stop.signal, moved); await store.put(f.url, new Response(b)).catch(() => {}); saved[need.indexOf(f)] = new Response(b); partly.delete(f.url); })).catch(e => { stop.abort(); throw e; });
    }
    show('Getting voice recognition ready…');
    const data = Object.fromEntries(await Promise.all(need.map(async (f, i) => [f.name, await saved[i].arrayBuffer()])));
    const w = new Worker('voice-worker.mjs', { type: 'module' });
    await new Promise((ok, no) => {
      w.onmessage = ({ data: m }) => m.t === 'ready' ? ok() : no(new Error(m.text)); w.onerror = () => no(new Error('this browser cannot run it'));
      w.postMessage({ t: 'load', wasm: data[fast ? 'tinyasr-relaxed.wasm' : 'tinyasr.wasm'], model: data['english.gz'], vad: data['vad.gz'] });
    }).catch(e => { w.terminate(); throw e; });
    worker = w; worker.onmessage = heard; worker.onerror = () => { worker = null; fail('Voice recognition stopped.'); };
    return missing.length > 0;
  }

  // ---- using it ----
  function heard({ data: m }) {
    if (state !== 'listening' && state !== 'finishing') return;
    if (m.t === 'text') write(m.text);
    if (m.t === 'error') fail('Voice recognition stopped: ' + m.text);
    if (m.t === 'done') { set('off'); show(''); if (m.text) write(m.text); else toast('No speech was heard'); finished?.(); }
  }
  function closeMic() { clearInterval(timer); if (mic) { for (const t of mic.stream.getTracks()) t.stop(); mic.ctx.close(); mic = null; } }
  function fail(text) { closeMic(); set('off'); show(''); toast(text); finished?.(); }
  async function press() {
    if (state === 'listening') return stop();
    if (state !== 'off') return;
    if (!isSecureContext || !navigator.mediaDevices) return toast('Voice needs an https address');
    set('loading');
    try {
      if (!worker && await (loading ||= load().finally(() => { loading = null; }))) { set('off'); show('Voice is ready. Tap the microphone and speak.'); hide = setTimeout(show, 8000, ''); return; }
    } catch (e) { set('off'); show(''); return toast(e.name === 'AbortError' ? 'Download stopped. Tap the microphone to continue it.' : `Voice recognition did not load (${e.message}). Tap the microphone to try again.`); }
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (state !== 'loading') { for (const t of stream.getTracks()) t.stop(); return; } // the session was left meanwhile
      const ctx = new AudioContext(); mic = { stream, ctx }; await ctx.audioWorklet.addModule('voice-mic.mjs');
      const node = mic.node = new AudioWorkletNode(ctx, 'mic', { numberOfOutputs: 0 });
      if (ctx.state === 'suspended') await ctx.resume();
      if (state !== 'loading') return closeMic();
      before = box.value; worker.postMessage({ t: 'start', about: about() });
      node.port.onmessage = ({ data: a }) => { if (a) worker?.postMessage({ t: 'sound', a }, [a.buffer]); else mic?.flushed?.(); };
      ctx.createMediaStreamSource(stream).connect(node);
    } catch (e) { for (const t of stream?.getTracks() || []) t.stop(); return fail(e.name === 'NotAllowedError' ? 'Allow the microphone in your browser settings to speak' : 'The microphone did not start: ' + e.message); }
    set('listening'); started = Date.now();
    const tick = () => { const s = Math.floor((Date.now() - started) / 1000); show(`Listening ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}. Tap the microphone when you are done.`); if (Date.now() - started > LONGEST) stop(); };
    tick(); timer = setInterval(tick, 500);
  }
  async function stop() { // resolves when the text is complete
    if (state === 'listening') {
      set('finishing'); show('Writing it down…'); clearInterval(timer);
      await Promise.race([new Promise(r => { mic.flushed = r; mic.node.port.postMessage('end'); }), wait(500)]);
      closeMic(); if (state === 'finishing') worker.postMessage({ t: 'finish' });
    }
    if (state === 'finishing') await new Promise(r => { const was = finished; finished = () => { was?.(); finished = null; r(); }; });
  }
  function cancel() { if (state === 'listening' || state === 'finishing') { closeMic(); worker?.postMessage({ t: 'cancel' }); show(''); set('off'); finished?.(); } else if (state === 'loading' && !loading) set('off'); }
  button.onpointerdown = e => e.preventDefault(); button.onclick = press; set('off');
  return { stop, cancel };
}
