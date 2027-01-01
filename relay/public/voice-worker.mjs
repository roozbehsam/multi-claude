// Runs TinyASR, away from the page so the page stays smooth. In: the files, then start, sound, finish. Out: ready, text, done.
let x, models, job = 0, sound, text, tail = [];
const mem = () => new Uint8Array(x.memory.buffer), EVERY = 80000; // give it 5 seconds at a time
const put = b => { const p = x.tinyasr_alloc(b.length); mem().set(b, p); return p; };
const str = p => { if (!p) return null; const m = mem(); return new TextDecoder().decode(m.slice(p, m.indexOf(0, p))); };
const withBytes = (b, use) => { const p = put(b); try { return use(p, b.length); } finally { x.tinyasr_dealloc(p, b.length); } };
const withText = (t, use) => withBytes(new TextEncoder().encode(t + '\0'), use);
const unzip = async b => new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
const orWhy = make => withBytes(new Uint8Array(512), (err, n) => { const r = make(err, n); if (!r) throw new Error(str(err) || 'the recognizer did not start'); return r; });

function hear(samples) {
  withBytes(new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength), p => x.tinyasr_file_push(job, p, samples.length)); read();
}
function read() {
  for (let r; (r = str(x.tinyasr_file_next(job)));) { for (const w of JSON.parse(r)) text += (text && !w.join ? ' ' : '') + w.text; postMessage({ t: 'text', text }); }
}
function push(all) { // whole 5 second pieces, or everything at the end
  let n = tail.reduce((s, c) => s + c.length, 0); if (!n || (!all && n < EVERY)) return;
  const joined = new Float32Array(n); n = 0; for (const c of tail) { joined.set(c, n); n += c.length; }
  tail = []; for (let i = 0; i < joined.length; i += EVERY) hear(joined.subarray(i, i + EVERY));
}
const end = () => { if (job) x.tinyasr_file_free(job); job = 0; tail = []; };
onmessage = async ({ data: m }) => {
  try {
    if (m.t === 'load') {
      x = (await WebAssembly.instantiate(m.wasm, { env: { now: () => performance.now() / 1000 } })).instance.exports;
      const [model, vad] = await Promise.all([unzip(m.model), unzip(m.vad)]);
      models = withBytes(model, (a, an) => withBytes(vad, (v, vn) => orWhy((e, en) => x.tinyasr_load(a, an, v, vn, e, en))));
      postMessage({ t: 'ready' });
    }
    if (m.t === 'start') {
      end(); text = '';
      job = withText('en', l => orWhy((e, en) => x.tinyasr_file_new(models, l, 1, e, en)));
      withText(m.about, a => x.tinyasr_file_set_context(job, a, 0, 0, 0)); // names it is likely to hear
    }
    if (m.t === 'sound' && job) { tail.push(m.a); push(false); }
    if (m.t === 'finish' && job) { push(true); x.tinyasr_file_finish(job); read(); end(); postMessage({ t: 'done', text }); }
    if (m.t === 'cancel') end();
  } catch (e) { end(); postMessage({ t: 'error', text: e.message }); }
};
