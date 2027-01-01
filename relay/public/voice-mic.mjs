// Turns the microphone's sound into what the recognizer wants: 16000 numbers per second. Each one is the average of the samples it covers.
registerProcessor('mic', class extends AudioWorkletProcessor {
  constructor() { super(); this.step = sampleRate / 16000; this.need = this.step; this.sum = 0; this.out = []; this.port.onmessage = () => { this.send(); this.port.postMessage(null); this.over = true; }; }
  send() { if (this.out.length) { const a = Float32Array.from(this.out); this.out = []; this.port.postMessage(a, [a.buffer]); } }
  process([[samples]]) {
    for (const s of samples || []) for (let left = 1; left > 1e-9;) {
      const take = Math.min(left, this.need); this.sum += s * take; this.need -= take; left -= take;
      if (this.need <= 1e-9) { this.out.push(this.sum / this.step); this.sum = 0; this.need = this.step; }
    }
    if (this.out.length >= 1600) this.send();
    return !this.over;
  }
});
