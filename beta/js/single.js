// Finds ONE card in a photo without knowing which card it is.
//
// Two small nets look at the photo through a card-shaped window. They see where straight lines run along and across the
// window and roughly which colours are where, and answer how the window's corners should move to sit on the card, and how
// much the window looks like a card in its place. "far" looks at a wide window coarsely, to come near from anywhere;
// "near" looks at every mm, again and again, until the outline sits still.
//
// Units: card mm, (0,0) at the card's own top-left corner. A homography H maps them to pixels.
import { apply, CARD_W, CARD_H, PITCH_X, PITCH_Y } from './recognize.js';

const LONG = 320;                                   // the photo is shrunk to this many px; a card is then 90 to 300 px wide
const CORNERS = [[0, 0], [CARD_W, 0], [CARD_W, CARD_H], [0, CARD_H]];
// How a net looks: a sample every `step` mm, nx by ny of them about the card's middle, averaged in bands of `band`.
// `reach` turns the net's answers into mm.
const LOOKS = {
  far: { step: 3, nx: 36, ny: 44, band: 4, reach: 10 },
  near: { step: 1, nx: 84, ny: 108, band: 12, reach: 3 },
};

// ---------- the nets ----------
// single.bin: how many floats; for each net its three sizes, scales and offsets as floats; then all weights as bytes.
export function readFinder(buffer) {
  const n = new Uint32Array(buffer, 0, 1)[0], floats = new Float32Array(buffer, 4, n), bytes = new Int8Array(buffer, 4 + 4 * n), nets = {};
  let f = 0, b = 0;
  const some = n => floats.subarray(f, f += n);
  const table = (rows, cols) => { const scale = some(rows), w = new Float32Array(rows * cols); for (let i = 0; i < w.length; i++) w[i] = bytes[b++] * scale[i / cols | 0]; return w; };
  for (const name of ['far', 'near']) {
    const L = LOOKS[name], cols = L.nx / L.band, rows = L.ny / L.band, [k, h1, h2] = some(3), wide = (rows + cols) * k + rows * cols * 4;
    nets[name] = { ...L, cols, rows, k, h1, h2, wide, size: rows * (L.nx - 1) + cols * (L.ny - 1) + rows * cols * 4,
      U: table(k, L.nx - 1), uB: some(rows * k), F: table(k, L.ny - 1), fB: some(cols * k), A: table(h1, wide), aB: some(h1), B: table(h2, h1), bB: some(h2), C: table(9, h2), cB: some(9) };
  }
  return nets;
}

const dot = (a, i, b, j, n) => {
  let s0 = 0, s1 = 0, s2 = 0, s3 = 0, k = 0;
  for (; k + 3 < n; k += 4) { s0 += a[i + k] * b[j + k]; s1 += a[i + k + 1] * b[j + k + 1]; s2 += a[i + k + 2] * b[j + k + 2]; s3 += a[i + k + 3] * b[j + k + 3]; }
  for (; k < n; k++) s0 += a[i + k] * b[j + k];
  return s0 + s1 + s2 + s3;
};
const layer = (x, W, off, n) => off.map((o, i) => Math.max(0, o + dot(x, 0, W, i * n, n)));

// Every band is read with the same few line patterns; ordinary layers then weigh them together.
function think(net, x) {
  const { nx, ny, cols, rows, k, h1, h2 } = net, f = new Float32Array(net.wide);
  let o = 0, p = 0;
  for (let r = 0; r < rows; r++, p += nx - 1) for (let i = 0; i < k; i++) f[o++] = Math.max(0, net.uB[r * k + i] + dot(x, p, net.U, i * (nx - 1), nx - 1));
  for (let c = 0; c < cols; c++, p += ny - 1) for (let i = 0; i < k; i++) f[o++] = Math.max(0, net.fB[c * k + i] + dot(x, p, net.F, i * (ny - 1), ny - 1));
  f.set(x.subarray(p), o);
  const y = layer(layer(f, net.A, net.aB, net.wide), net.B, net.bB, h1);
  return net.cB.map((v, i) => v + dot(y, 0, net.C, i * h2, h2));
}

// ---------- what they see ----------
const LOG = Float32Array.from({ length: 256 * 8 + 9 }, (_, i) => Math.log(i / 8 + 14));

// The photo at LONG px, as lightness and two colour differences in logs, so that shade and colour casts become
// offsets; then halved again and again.
function shrink({ width, height, data }) {
  const f = Math.max(1, Math.max(width, height) / LONG), w = Math.floor(width / f + 1e-6), h = Math.floor(height / f + 1e-6);
  const d = new Float32Array(w * h * 3), sum = new Float32Array(w * 3), per = new Float32Array(w), col = Int32Array.from({ length: width }, (_, x) => Math.min(w - 1, x / f | 0));
  for (const c of col) per[c]++;
  for (let y = 0, j = 0, lines = 0; y < height; y++) {
    for (let x = 0, p = y * width * 4; x < width; x++, p += 4) { const o = col[x] * 3; sum[o] += data[p]; sum[o + 1] += data[p + 1]; sum[o + 2] += data[p + 2]; }
    lines++;
    if (y + 1 < height && Math.min(h - 1, (y + 1) / f | 0) === j) continue;
    for (let x = 0, o = j * w * 3, s = 0; x < w; x++, o += 3, s += 3) {
      const k = 8 / (lines * per[x]), r = LOG[sum[s] * k + .5 | 0], g = LOG[sum[s + 1] * k + .5 | 0], b = LOG[sum[s + 2] * k + .5 | 0];
      d[o] = .3 * r + .59 * g + .11 * b; d[o + 1] = r - g; d[o + 2] = b - g;
    }
    sum.fill(0); lines = 0; j++;
  }
  const levels = [{ d, w, h }];
  while (levels.length < 5) {
    const a = levels[levels.length - 1], w = a.w >> 1, h = a.h >> 1, d = new Float32Array(w * h * 3), W = a.w * 3;
    for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++, i++) { const p = 2 * y * W + 6 * x + c; d[i] = (a.d[p] + a.d[p + 3] + a.d[p + W] + a.d[p + W + 3]) / 4; }
    levels.push({ d, w, h });
  }
  return { levels, f, w, h, short: Math.min(w, h) };
}

// What the photo shows in and around window H, as net.size numbers between about -1 and 1: for each band of rows how much
// changes from one column to the next (upright lines become peaks), the same for bands of columns, and for each block its
// average colour and how much of it lies outside the photo.
function view(photo, H, net) {
  const { step, nx, ny, band, cols, rows } = net, scale = Math.sqrt(Math.abs(H[0] * H[4] - H[1] * H[3])) / Math.abs(H[6] * CARD_W / 2 + H[7] * CARD_H / 2 + H[8]);
  let l = 0, k = 1;                                 // use the level where a step is about a pixel
  while (l < 4 && scale * step * k > 1.5) { l++; k /= 2; }
  const { d, w, h } = photo.levels[l], w1 = w - 1.001, h1 = h - 1.001, W = w * 3, n = rows * cols, full = band * band;
  const out = new Float32Array(net.size), across = new Float32Array(rows * nx * 3), down = new Float32Array(cols * ny * 3), blocks = new Float32Array(n * 4);
  const x0 = CARD_W / 2 - (nx - 1) / 2 * step, y0 = CARD_H / 2 - (ny - 1) / 2 * step;
  for (let j = 0; j < ny; j++) {
    const y = y0 + j * step, r = j / band | 0;
    let u = H[0] * x0 + H[1] * y + H[2], v = H[3] * x0 + H[4] * y + H[5], q = H[6] * x0 + H[7] * y + H[8];
    for (let i = 0, a = r * nx * 3; i < nx; i++, a += 3, u += H[0] * step, v += H[3] * step, q += H[6] * step) {
      const c = i / band | 0, b = (c * ny + j) * 3, e = (r * cols + c) * 4;
      let fx = u * k / q - .5, fy = v * k / q - .5, inside = 1;          // beyond the photo its edge goes on
      if (fx < 0) { if (fx <= -.5) inside = 0; fx = 0; } else if (fx > w1) { if (fx >= w1 + .5) inside = 0; fx = w1; }
      if (fy < 0) { if (fy <= -.5) inside = 0; fy = 0; } else if (fy > h1) { if (fy >= h1 + .5) inside = 0; fy = h1; }
      const xi = fx | 0, yi = fy | 0, s = fx - xi, t = fy - yi, p = yi * W + xi * 3, z = p + W, k0 = (1 - s) * (1 - t), k1 = s * (1 - t), k2 = (1 - s) * t, k3 = s * t;
      const A = d[p] * k0 + d[p + 3] * k1 + d[z] * k2 + d[z + 3] * k3, B = d[p + 1] * k0 + d[p + 4] * k1 + d[z + 1] * k2 + d[z + 4] * k3, C = d[p + 2] * k0 + d[p + 5] * k1 + d[z + 2] * k2 + d[z + 5] * k3;
      across[a] += A; across[a + 1] += B; across[a + 2] += C; down[b] += A; down[b + 1] += B; down[b + 2] += C;
      blocks[e] += A; blocks[e + 1] += B; blocks[e + 2] += C; blocks[e + 3] += inside;
    }
  }
  let o = 0, sum = 0;
  const changes = (a, lines, n) => { for (let i = 0, p = 0; i < lines; i++, p += 3) for (let j = 0; j < n - 1; j++, p += 3) { const x = a[p + 3] - a[p], y = a[p + 4] - a[p + 1], z = a[p + 5] - a[p + 2]; sum += out[o++] = Math.sqrt(x * x + .5 * (y * y + z * z)) / band; } };
  changes(across, rows, nx); changes(down, cols, ny);
  const g = 1 / (sum / o + .004);                   // in units of the average, so that contrast does not matter
  for (let i = 0; i < o; i++) { const v = out[i] * g; out[i] = v / (v + 1.5); }
  for (let c = 0; c < 3; c++) {
    let m = 0, s = 0;
    for (let i = 0; i < n; i++) m += blocks[i * 4 + c] / full / n;
    for (let i = 0; i < n; i++) s += (blocks[i * 4 + c] / full - m) ** 2 / n;
    s = (c ? .3 : .5) / (Math.sqrt(s) + .06);
    for (let i = 0; i < n; i++) out[o + i * 4 + c] = Math.max(-1.2, Math.min(1.2, (blocks[i * 4 + c] / full - m) * s));
  }
  for (let i = 0; i < n; i++) out[o + i * 4 + 3] = 1 - blocks[i * 4 + 3] / full;
  return out;
}

// ---------- outlines: four corners in px, clockwise from the card's own top left ----------
// The exact map from the card's corners to four points.
function toMap([[x0, y0], [x1, y1], [x2, y2], [x3, y3]]) {
  const sx = x0 - x1 + x2 - x3, sy = y0 - y1 + y2 - y3, ax = x1 - x2, ay = y1 - y2, bx = x3 - x2, by = y3 - y2, det = ax * by - bx * ay, g = (sx * by - bx * sy) / det, h = (ax * sy - sx * ay) / det;
  return [(x1 - x0 + g * x1) / CARD_W, (x3 - x0 + h * x3) / CARD_H, x0, (y1 - y0 + g * y1) / CARD_W, (y3 - y0 + h * y3) / CARD_H, y0, g / CARD_W, h / CARD_H, 1];
}
const area = q => q.reduce((t, [x, y], i) => t + x * q[(i + 1) % 4][1] - y * q[(i + 1) % 4][0], 0) / 2;
const gap = (p, q) => Math.max(...p.map(([x, y], i) => Math.hypot(x - q[i][0], y - q[i][1])));

// Could this be a card? Four right-hand turns, a sensible size, taller than wide.
function possible(q, short) {
  const next = i => q[(i + 1) % 4], side = q.map(([x, y], i) => Math.hypot(x - next(i)[0], y - next(i)[1])), tall = (side[1] + side[3]) / (side[0] + side[2]), size = Math.sqrt(area(q) / 1.4) / short;
  return q.every(([x, y], i) => { const [u, v] = next(i), [s, t] = next(i + 1); return (u - x) * (t - v) > (v - y) * (s - u); }) && size > .25 && size < 1.25 && tall > 1.05 && tall < 1.9;
}

// A card is flat and 63 by 88 mm, so of an outline's 8 numbers only 6 are free: where the card is and how it is turned in
// space. Finds the outline nearest to q that a camera could see. Phones differ in focal length, but it hardly matters.
function real(q, { w, h }) {
  const f = .85 * Math.max(w, h), want = q.flat().map((v, i) => v - (i % 2 ? h : w) / 2), sum = j => (want[j] + want[j + 2] + want[j + 4] + want[j + 6]) / 4;
  let p = [0, 0, Math.atan2(q[1][1] - q[0][1] + q[2][1] - q[3][1], q[1][0] - q[0][0] + q[2][0] - q[3][0]), sum(0), sum(1), Math.sqrt(area(q) / CARD_W / CARD_H)];     // two tilts, turn, middle, px per mm
  const see = ([a, b, t, x, y, k]) => CORNERS.flatMap(([u, v]) => {
    const c = u - CARD_W / 2, d = v - CARD_H / 2, X = c * Math.cos(t) - d * Math.sin(t), Y = c * Math.sin(t) + d * Math.cos(t), Z = -X * Math.sin(b), m = f / (f / k + Y * Math.sin(a) + Z * Math.cos(a));
    return [(X * Math.cos(b) + x / k) * m, (Y * Math.cos(a) - Z * Math.sin(a) + y / k) * m];
  });
  for (let n = 0; n < 8; n++) {                     // least squares, a step at a time; `hold` prefers small tilts a little
    const now = see(p), D = p.map((_, j) => { const e = [1e-3, 1e-3, 1e-3, .01, .01, 1e-3 * p[5]][j]; return see(p.map((v, i) => i === j ? v + e : v)).map((v, i) => (v - now[i]) / e); }), hold = i => i < 2 ? .01 * p[5] ** 2 : 0;
    const A = D.map((a, i) => [...D.map((b, j) => a.reduce((t, v, k) => t + v * b[k], i === j ? hold(i) : 0)), a.reduce((t, v, k) => t + v * (want[k] - now[k]), -hold(i) * p[i])]);
    for (let i = 0; i < 6; i++) for (let r = 0; r < 6; r++) if (r !== i) { const m = A[r][i] / A[i][i]; for (let c = i; c < 7; c++) A[r][c] -= m * A[i][c]; }
    p = p.map((v, i) => v + Math.max(i < 3 ? -.3 : -1e9, Math.min(i < 3 ? .3 : 1e9, A[i][6] / A[i][i])));
  }
  const o = see(p);
  return [0, 2, 4, 6].map(i => [o[i] + w / 2, o[i + 1] + h / 2]);
}

// One look through window q: where the card is according to it, and how good that seems.
function look(photo, net, q) {
  const H = toMap(q), o = think(net, view(photo, H, net));
  return { quad: CORNERS.map(([x, y], i) => apply(H, x + o[2 * i] * net.reach, y + o[2 * i + 1] * net.reach)), score: o[8] };
}
// A careful look: straight and in a mirror, which the net does not see quite alike; then the nearest outline that can be.
function careful(photo, net, { quad: [a, b, c, d] }) {
  const s = look(photo, net, [a, b, c, d]), m = look(photo, net, [b, a, d, c]), back = [1, 0, 3, 2].map(i => m.quad[i]);
  return { quad: real(s.quad.map((p, i) => p.map((v, j) => (v + back[i][j]) / 2)), photo), score: (s.score + m.score) / 2 };
}
const looks = (photo, net, list) => list.map(t => look(photo, net, t.quad)).filter(t => possible(t.quad, photo.short));
// The best few that differ.
function best(list, n, tol) {
  const keep = [];
  for (const t of list.sort((a, b) => b.score - a.score)) if (keep.length < n && keep.every(k => gap(k.quad, t.quad) > tol * Math.sqrt(area(k.quad)))) keep.push(t);
  return keep;
}

// Windows to begin with: four sizes, two turns, all over the middle of the photo. quarter: 0 for an upright card, else
// turned clockwise by that many quarters.
function starts({ w, h, short }, quarter) {
  const list = [], [bw, bh] = quarter % 2 ? [CARD_H, CARD_W] : [CARD_W, CARD_H];
  for (const size of [.4, .55, .75, 1]) for (const turn of [-8, 8]) {
    const k = size * short / CARD_W, a = turn / 57.3 + quarter * Math.PI / 2, c = Math.cos(a) * k, s = Math.sin(a) * k;
    if (bw * k > 1.24 * w || bh * k > 1.24 * h) continue;
    // The user fills the frame with the card, so its middle is not far from the photo's.
    const line = (side, card) => { const m = Math.max(0, Math.min(.28 * side, side / 2 - .375 * card)), n = Math.ceil(2 * m / (.4 * size * short) - .3); return n < 1 ? [0] : Array.from({ length: n + 1 }, (_, i) => (i / n * 2 - 1) * m); };
    for (const y of line(h, bh * k)) for (const x of line(w, bw * k)) list.push({ quad: CORNERS.map(([u, v]) => { const X = u - CARD_W / 2, Y = v - CARD_H / 2; return [w / 2 + x + c * X - s * Y, h / 2 + y + s * X + c * Y]; }) });
  }
  return list;
}

const ROUNDS = [2, 3];                              // looks with near: quick ones, then careful ones for the best few
function search(photo, nets, quarters) {
  let list = best(looks(photo, nets.far, quarters.flatMap(q => starts(photo, q))), 32, .1);
  list = best(looks(photo, nets.far, list), 10, .07);
  for (let i = 0; i < ROUNDS[0]; i++) list = looks(photo, nets.near, list);
  list = best(list, 5, .03);
  for (let i = 0; i < ROUNDS[1]; i++) list = list.map(t => careful(photo, nets.near, t)).filter(t => possible(t.quad, photo.short));
  // Of several cards, the large one near the middle is meant.
  for (const t of list) { const [x, y] = apply(toMap(t.quad), CARD_W / 2, CARD_H / 2); t.total = t.score + 1.5 * Math.log(Math.sqrt(area(t.quad)) / photo.short) - 20 * ((x / photo.w - .5) ** 2 + (y / photo.h - .5) ** 2); }
  return list.sort((a, b) => b.total - a.total)[0];
}

export const LIMITS = { sure: .85, turned: 1.5 };  // score (before it is squeezed to 0..1) from which the outline is trusted; how much better a turned card must look than an upright one
// img: { data: RGBA, width, height }. finder: what readFinder makes of the bytes of single.bin.
// Returns { map, score, sure }. map: page mm of a page with one pocket (setGrid([1, 1]), the card's middle at 33.5, 46) to photo pixels;
// null when nothing looks like a card. score: 0 to 1. A turned card gives a turned map: its own top left is always at (2, 2).
export function findSingle(img, finder) {
  const photo = shrink(img);
  let found = search(photo, finder, [0]);
  // Cards are mostly upright, so the photo is searched for turned ones only when no upright one convinces.
  if (!found || found.score < LIMITS.sure) { const t = search(photo, finder, [1, 2, 3]); if (t && (!found || t.total > found.total + LIMITS.turned)) found = t; }
  if (!found) return { map: null, score: 0, sure: false };
  const H = toMap(found.quad.map(p => p.map(v => v * photo.f))), x = (PITCH_X - CARD_W) / 2, y = (PITCH_Y - CARD_H) / 2;
  const map = [0, 3, 6].flatMap(i => [H[i], H[i + 1], H[i + 2] - H[i] * x - H[i + 1] * y]);
  return { map: map.map(v => v / map[8]), score: 1 / (1 + Math.exp(-found.score)), sure: found.score > LIMITS.sure };
}
