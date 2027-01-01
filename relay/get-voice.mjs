// Downloads the files for voice input into relay/voice: TinyASR (github.com/dkaraush/tinyasr, Apache 2.0) with its English model, and Silero VAD (MIT).
// The Docker build runs this. Without Docker: node relay/get-voice.mjs. Versions are fixed and checked; a broken download continues where it stopped.
import fs from 'node:fs'; import path from 'node:path'; import { createHash } from 'node:crypto';
const code = 'https://raw.githubusercontent.com/dkaraush/tinyasr/82df8aaa266baacd80f54f80459028dd24e55b31', models = 'https://huggingface.co/TelegramMessenger/TinyASR/resolve/688bb321efd4609a4ff1378647faba0a6ce4e48e/models';
export const FILES = [
  ['tinyasr.wasm', code + '/web/tinyasr.wasm', 'feaf674f85b66ff80243397f3c10f103d5eef92ffae277490601ea45af2eb0e7'],
  ['tinyasr-relaxed.wasm', code + '/web/tinyasr-relaxed.wasm', '02f5b68c069a71596817992adfdfeb1657e979b39fdb9463c48ecbef7acf1e1d'],
  ['vad.gz', models + '/silero_vad.onnx.gz', '4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13'],
  ['english.gz', models + '/en-ru-uk.tzf.gz', '5215d4e6c90b9c119f1267862d83833ba5b6ea9c28c5df4ebefe4265e26f2f53'],
  ['LICENSE', code + '/LICENSE', 'cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30'],
];
export const DIR = path.join(import.meta.dirname, 'voice');
const sum = f => createHash('sha256').update(fs.readFileSync(f)).digest('hex');
async function get([name, url, want]) {
  const to = path.join(DIR, name), part = to + '.part';
  if (fs.existsSync(to) && sum(to) === want) return;
  for (let i = 1; ; i++) {
    try {
      const have = fs.existsSync(part) ? fs.statSync(part).size : 0, stop = new AbortController(); let timer = setTimeout(() => stop.abort(), 30000);
      const r = await fetch(url, { headers: have ? { range: `bytes=${have}-` } : {}, signal: stop.signal });
      if (!r.ok && r.status !== 416) throw new Error('HTTP ' + r.status);
      if (r.ok) { const out = fs.openSync(part, r.status === 206 ? 'a' : 'w'); try { for await (const b of r.body) { clearTimeout(timer); timer = setTimeout(() => stop.abort(), 30000); fs.writeSync(out, b); } } finally { fs.closeSync(out); } }
      clearTimeout(timer);
      if (sum(part) !== want) { fs.rmSync(part); throw new Error('the file is not the expected one'); }
      fs.renameSync(part, to); return console.log('got', name);
    } catch (e) { if (i === 8) throw new Error(`${name}: ${e.message}`); console.log(`${name}: ${e.message}, trying again`); await new Promise(r => setTimeout(r, 1000 * i)); }
  }
}
if (process.argv[1] && fs.realpathSync(process.argv[1]) === import.meta.filename) { fs.mkdirSync(DIR, { recursive: true }); await Promise.all(FILES.map(get)); console.log('Voice files are ready.'); }
