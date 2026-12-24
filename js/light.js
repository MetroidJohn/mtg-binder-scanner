// Evens out the light on a photo of a card: takes away the phone's shadow, lamps and colour casts. The print is known, so
// photo divided by print, smoothed, is the light that fell on it. What is in the photo stays the photo's own.

const luma = (r, g, b) => .3 * r + .59 * g + .11 * b;

// Average colour of a grid of cells, as [r, g, b, r, g, b, ...]. px has `step` numbers per pixel.
function average(px, step, w, h, gx, gy) {
  const sum = new Float64Array(gx * gy * 3), n = new Float64Array(gx * gy), column = Uint8Array.from({ length: w }, (_, x) => Math.floor(x * gx / w));
  for (let y = 0, p = 0; y < h; y++) {
    const row = Math.floor(y * gy / h) * gx;
    for (let x = 0; x < w; x++, p += step) { const c = row + column[x], o = c * 3; n[c]++; sum[o] += px[p]; sum[o + 1] += px[p + 1]; sum[o + 2] += px[p + 2]; }
  }
  return sum.map((v, i) => v / n[(i / 3) | 0]);
}

// The grid's values at every pixel, blended smoothly between the centres of the cells.
function spread(map, gx, gy, parts, w, h) {
  const out = new Float32Array(w * h * parts), at = (v, n, size) => { const u = Math.max(0, Math.min(n - 1, (v + .5) * n / size - .5)), i = Math.min(n - 2, Math.floor(u)); return [i, u - i]; };
  const xs = Array.from({ length: w }, (_, x) => at(x, gx, w));
  for (let y = 0, o = 0; y < h; y++) {
    const [y0, b] = at(y, gy, h), line = new Float64Array(gx * parts);
    for (let i = 0; i < line.length; i++) line[i] = map[y0 * gx * parts + i] * (1 - b) + map[(y0 + 1) * gx * parts + i] * b;
    for (let x = 0; x < w; x++) { const [x0, a] = xs[x], i = x0 * parts; for (let k = 0; k < parts; k++) out[o++] = line[i + k] * (1 - a) + line[i + parts + k] * a; }
  }
  return out;
}

// px: RGBA pixels, changed in place. print: the card's fingerprint, 16 by 22 cells of its average colour.
// Returns how good the photo was: `dark`, how many times too dark it was; `same`, how well what neighbouring cells differ in
// agrees with the print, up to 1; `crisp`, how strongly they differ next to the print, 1 being as strongly.
export function relight(px, w, h, print) {
  const GX = 8, GY = 11, N = w * h, seen = average(px, 4, w, h, GX, GY), gain = new Float64Array(GX * GY), ratio = [];
  for (let c = 0; c < gain.length; c++) {
    const l = luma(seen[c * 3], seen[c * 3 + 1], seen[c * 3 + 2]), first = (Math.floor(c / GX) * 32 + c % GX * 2) * 3;
    let want = 0;
    for (const p of [first, first + 3, first + 48, first + 51]) want += luma(print[p], print[p + 1], print[p + 2]) / 4;
    ratio.push((want + 4) / (l + 4));
    gain[c] = Math.log(Math.max(.45, Math.min(9, (Math.max(want, 12) + 6) / (Math.max(l, 1.5) + 3)))) * .9;
  }
  const g = spread(gain, GX, GY, 1, w, h), lit = new Float32Array(N * 3), mean = [0, 0, 0], printed = [0, 0, 0];
  for (let i = 0, p = 0, o = 0; i < N; i++, p += 4, o += 3) { const k = Math.exp(g[i]); mean[0] += lit[o] = px[p] * k; mean[1] += lit[o + 1] = px[p + 1] * k; mean[2] += lit[o + 2] = px[p + 2] * k; }
  for (let i = 0; i < print.length; i++) printed[i % 3] += print[i] * 3 / print.length;
  const tint = printed.map((v, c) => ((v + 4) / (mean[c] / N + 4)) ** .7);
  for (let i = 0; i < lit.length; i++) lit[i] = Math.min(400, lit[i] * tint[i % 3]);

  // Haze lowers contrast. Compare how much neighbouring cells differ with how much they do in print, and make up for it.
  const logs = m => Array.from({ length: 352 }, (_, i) => Math.log(luma(m[i * 3], m[i * 3 + 1], m[i * 3 + 2]) + 14)), A = logs(average(lit, 3, w, h, 16, 22)), B = logs(print);
  const edge = (m, i) => m[i] - (m[i - 1] + m[i + 1] + m[i - 16] + m[i + 16]) / 4;
  let best = { same: 0, crisp: 0 };
  for (const move of [0, -1, 1, -16, 16, -17, -15, 15, 17]) {
    let ab = 0, aa = 1e-6, bb = 1e-6;
    for (let y = 2; y < 20; y++) for (let x = 2; x < 14; x++) { const i = y * 16 + x, a = edge(A, i + move), b = edge(B, i); ab += a * b; aa += a * a; bb += b * b; }
    const same = ab / Math.sqrt(aa * bb);
    if (same > best.same) best = { same, crisp: ab / bb };
  }
  const k = Math.max(1, Math.min(2, .75 / Math.max(.01, best.crisp))), soft = spread(average(lit, 3, w, h, 13, 18), 13, 18, 3, w, h);
  for (let i = 0, p = 0, o = 0; i < N; i++, p += 4, o += 3) for (let c = 0; c < 3; c++) px[p + c] = soft[o + c] + (lit[o + c] - soft[o + c]) * k;
  return { dark: ratio.sort((a, b) => a - b)[ratio.length >> 1], ...best };
}

// Not worth showing: nearly black, not the card's picture any more, mostly haze, or hazy and hard to recognise besides. `likeness` is how
// sure the reading of the page was, 0 to 1. The limits come from looking at 341 real photos.
export const poor = ({ dark, same, crisp }, likeness) => dark > 5 || same < .3 || crisp < .2 || (likeness < .5 && (same < .55 || crisp < .3));
