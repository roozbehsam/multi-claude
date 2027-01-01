// Returns one {x,y,w,h} per window. The focused one is big; the order never changes.
function split(n, r) { // spread n over r rows, extras to the middle first
  const out = Array(r).fill(Math.floor(n / r)), mid = (r - 1) / 2;
  [...out.keys()].sort((a, b) => Math.abs(a - mid) - Math.abs(b - mid)).slice(0, n % r).forEach(i => out[i]++);
  return out;
}
export function layout(mode, n, focus, W, H) {
  const out = [];
  if (mode === 'rail' && n > 1) {
    const bw = W * .62, rest = n - 1, cols = rest > 4 ? 2 : 1, rows = Math.ceil(rest / cols);
    for (let i = 0, j = 0; i < n; i++) {
      if (i === focus) { out.push({ x: 0, y: 0, w: bw, h: H }); continue; }
      const row = Math.floor(j / cols), k = Math.min(cols, rest - row * cols), w = (W - bw) / k;
      out.push({ x: bw + (j % cols) * w, y: row * H / rows, w, h: H / rows }); j++;
    }
    return out;
  }
  const r = n <= 2 ? 1 : n <= 6 ? 2 : n <= 12 ? 3 : Math.ceil(n / 5), big = r === 1 ? 1 : Math.max(.5, .76 - .08 * (r - 1));
  let i = 0, y = 0;
  for (const k of split(n, r)) {
    const has = focus >= i && focus < i + k, h = H * (r === 1 ? 1 : has ? big : (1 - big) / (r - 1));
    const wide = k === 1 ? 1 : Math.max(.5, 1 - (k - 1) * .17);
    let x = 0;
    for (let j = 0; j < k; j++) { const w = W * (!has ? 1 / k : i + j === focus ? wide : (1 - wide) / (k - 1)); out.push({ x, y, w, h }); x += w; }
    i += k; y += h;
  }
  return out;
}
