// Finds the pockets of a binder page in a photo without knowing which cards are in them.
//
// Two small nets, trained on simulated pages with cards of all kinds, know what a Magic card looks like. The first is run over the
// whole photo and says where a card might be. The second looks at one card-sized window and says how sure it is that a card is there
// and how far off its four corners are, so a window can be moved onto the card. Cards that lie a pocket apart then give the page.
// Units and maps are those of recognize.js: page mm, and a homography H from page mm to photo pixels.
import * as R from './recognize.js';

const { CARD_W, CARD_H, PITCH_X, PITCH_Y, apply } = R;
const BOX = [[-CARD_W / 2, -CARD_H / 2], [CARD_W / 2, -CARD_H / 2], [CARD_W / 2, CARD_H / 2], [-CARD_W / 2, CARD_H / 2]];   // a card about its centre
const SIZE = .965;                                    // pockets of real pages are about 69 by 96 mm apart, so on a map with 67 by 92 a card is this much smaller

// ---------- maps ----------
const mul = (A, B) => [0, 1, 2].flatMap(i => [0, 1, 2].map(j => A[3 * i] * B[j] + A[3 * i + 1] * B[3 + j] + A[3 * i + 2] * B[6 + j]));
const inv = ([a, b, c, d, e, f, g, h, i]) => [e * i - f * h, c * h - b * i, b * f - c * e, f * g - d * i, a * i - c * g, c * d - a * f, d * h - e * g, b * g - a * h, a * e - b * d];   // up to a factor, which a map ignores
const move = (x, y, k = 1) => [k, 0, x, 0, k, y, 0, 0, 1];
const dist = ([a, b], [c, d]) => Math.hypot(a - c, b - d);

// Least-squares map with a weight per point. `ridge` holds back the two perspective terms, which few cards say little about; none: affine.
function fit(src, dst, w, ridge) {
  const n = ridge ? 8 : 6, S = 1 / 276, D = 1 / Math.max(1, ...dst.flat().map(Math.abs)), A = Array.from({ length: n }, () => new Float64Array(n + 1));
  const add = (r, v, k) => { for (let i = 0; i < n; i++) { const a = r[i] * k; for (let j = 0; j < n; j++) A[i][j] += a * r[j]; A[i][n] += a * v; } };
  src.forEach(([x0, y0], i) => {
    const x = x0 * S, y = y0 * S, u = dst[i][0] * D, v = dst[i][1] * D;
    add([x, y, 1, 0, 0, 0, -u * x, -u * y], u, w[i]); add([0, 0, 0, x, y, 1, -v * x, -v * y], v, w[i]);
  });
  if (ridge) { A[6][6] += ridge[0]; A[7][7] += ridge[1]; }
  for (let i = 0; i < n; i++) {
    let p = i; for (let r = i + 1; r < n; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r;
    if (Math.abs(A[p][i]) < 1e-10) return null;
    [A[i], A[p]] = [A[p], A[i]];
    for (let r = 0; r < n; r++) if (r !== i) { const f = A[r][i] / A[i][i]; for (let c = i; c <= n; c++) A[r][c] -= f * A[i][c]; }
  }
  const h = A.map((r, i) => r[n] / r[i]), g = ridge ? h[6] : 0, k = ridge ? h[7] : 0;
  return [h[0] * S / D, h[1] * S / D, h[2] / D, h[3] * S / D, h[4] * S / D, h[5] / D, g * S, k * S, 1];
}

// ---------- pixels ----------
// The photo at a quarter of its size, in logs, as brightness and two colour differences: shade then only adds something. And once more at half that size.
function shrink(img) {
  const k = Math.max(1, Math.round(Math.max(img.width, img.height) / 320)), w = Math.floor(img.width / k), h = Math.floor(img.height / k), P = new Float32Array(w * h * 3), d = img.data, n = k * k;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let r = 0, g = 0, b = 0;
    for (let j = 0; j < k; j++) for (let i = 0, p = ((y * k + j) * img.width + x * k) * 4; i < k; i++, p += 4) { r += d[p]; g += d[p + 1]; b += d[p + 2]; }
    r = Math.log(r / n + 14); g = Math.log(g / n + 14); b = Math.log(b / n + 14);
    const o = (y * w + x) * 3; P[o] = .3 * r + .59 * g + .11 * b; P[o + 1] = r - g; P[o + 2] = b - g;
  }
  const w2 = w >> 1, h2 = h >> 1, Q = new Float32Array(w2 * h2 * 3);
  for (let y = 0; y < h2; y++) for (let x = 0; x < w2; x++) for (let c = 0; c < 3; c++) { const p = (2 * y * w + 2 * x) * 3 + c; Q[(y * w2 + x) * 3 + c] = (P[p] + P[p + 3] + P[p + w * 3] + P[p + w * 3 + 3]) / 4; }
  return { width: w * k, height: h * k, levels: [{ P, w, h, k }, { P: Q, w: w2, h: h2, k: 2 * k }] };
}
// The copy in which a cell of c photo pixels is about two pixels wide, so that reading one point per cell is enough.
const level = (S, c) => S.levels[c > 3 * S.levels[0].k ? 1 : 0];

// Local contrast only: takes the mean of the cells around away and divides by their spread. c holds nx by ny cells of 3 values.
const REACH = 3, FLOOR = [.12, .06, .06]; let sums = new Float64Array(0);
function flatten(c, nx, ny, ch) {
  const W = nx + 1, B = W * (ny + 1), out = new Float32Array(nx * ny); if (sums.length < 2 * B) sums = new Float64Array(2 * B);
  const A = sums; for (let x = 0; x <= nx; x++) A[x] = A[B + x] = 0;
  for (let y = 0, i = ch; y < ny; y++) { let s = 0, q = 0, o = (y + 1) * W; A[o] = A[B + o] = 0; for (let x = 0; x < nx; x++, i += 3) { const v = c[i]; s += v; q += v * v; o++; A[o] = A[o - W] + s; A[B + o] = A[B + o - W] + q; } }
  for (let y = 0, i = ch, t = 0; y < ny; y++) {
    const y0 = Math.max(0, y - REACH), y1 = Math.min(ny, y + REACH + 1), d = y0 * W, e = y1 * W;
    for (let x = 0; x < nx; x++, i += 3, t++) {
      const a = x < REACH ? 0 : x - REACH, b = x + REACH + 1 > nx ? nx : x + REACH + 1, n = 1 / ((b - a) * (y1 - y0)), m = (A[e + b] - A[d + b] - A[e + a] + A[d + a]) * n, q = (A[B + e + b] - A[B + d + b] - A[B + e + a] + A[B + d + a]) * n - m * m;
      const v = (c[i] - m) / (Math.sqrt(q > 0 ? q : 0) + FLOOR[ch]); out[t] = v < -3 ? -3 : v > 3 ? 3 : v;
    }
  }
  return out;
}
// Mean of two by two cells, from (x0, y0) on.
function pair(f, nx, x0, y0, w, h, out = new Float32Array(w * h), o = 0) {
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const p = (2 * y + y0) * nx + 2 * x + x0; out[o++] = (f[p] + f[p + 1] + f[p + nx] + f[p + nx + 1]) / 4; }
  return out;
}

// A window: the card in 16 by 22 cells and one more all around; the cells beyond that only help to flatten.
const FX = 18, FY = 24, PAD = 3, GX = FX + 2 * PAD, GY = FY + 2 * PAD, HX = FX / 2, HY = FY / 2, CELL_X = CARD_W / 16, CELL_Y = CARD_H / 22;
const cells = new Float32Array(GX * GY * 3);
// What the window under map G (card mm about the card's centre, to photo pixels) looks like. Beyond the photo its edge goes on.
function look(S, G) {
  const [a, b, c, d, e, f, g, h, z0] = G, det = Math.abs((a - c * g / z0) * (e - f * h / z0) - (b - c * h / z0) * (d - f * g / z0)) / (z0 * z0);
  const { P, w, h: H, k } = level(S, Math.sqrt(det) * CELL_Y), X = w - 1.001, Y = H - 1.001, W = w * 3, x0 = -CARD_W / 2 + (.5 - PAD - 1) * CELL_X;
  for (let j = 0, o = 0; j < GY; j++) {
    const y = -CARD_H / 2 + (j + .5 - PAD - 1) * CELL_Y; let u = a * x0 + b * y + c, v = d * x0 + e * y + f, z = (g * x0 + h * y + z0) * k;
    for (let i = 0; i < GX; i++, o += 3) {
      let s = u / z - .5, t = v / z - .5; s = s > 0 ? s < X ? s : X : 0; t = t > 0 ? t < Y ? t : Y : 0;
      const m = s | 0, n = t | 0, p = n * W + m * 3, q = p + W, x1 = s - m, y1 = t - n, A = (1 - x1) * (1 - y1), B = x1 * (1 - y1), C = (1 - x1) * y1, D = x1 * y1;
      for (let r = 0; r < 3; r++) cells[o + r] = P[p + r] * A + P[p + 3 + r] * B + P[q + r] * C + P[q + 3 + r] * D;
      u += a * CELL_X; v += d * CELL_X; z += g * CELL_X * k;
    }
  }
  const out = new Float32Array(FX * FY * 1.5), l = flatten(cells, GX, GY, 0);
  for (let y = 0; y < FY; y++) for (let x = 0; x < FX; x++) out[y * FX + x] = l[(y + PAD) * GX + x + PAD];
  for (let r = 1; r < 3; r++) pair(flatten(cells, GX, GY, r), GX, PAD, PAD, HX, HY, out, FX * FY + (r - 1) * HX * HY);   // colour at half the detail
  return out;
}
// The same for the whole photo at once, for upright cards w pixels wide and at half the detail.
function sweep(S, w) {
  const cw = w / 16, ch = cw * CELL_Y / CELL_X, m = 4, { P, w: W, h: H, k } = level(S, cw);                                 // m: cells beyond the photo
  const nx = 2 * Math.ceil((S.width / cw + 2 * m) / 2), ny = 2 * Math.ceil((S.height / ch + 2 * m) / 2), c = new Float32Array(nx * ny * 3);
  const along = (n, size, max) => Float32Array.from({ length: n }, (_, i) => Math.max(0, Math.min(max - 1.001, (i + .5 - m) * size / k - .5))), xs = along(nx, cw, W), ys = along(ny, ch, H);
  for (let j = 0, o = 0; j < ny; j++) for (let i = 0; i < nx; i++, o += 3) {
    const x = xs[i] | 0, y = ys[j] | 0, f = xs[i] - x, g = ys[j] - y, p = (y * W + x) * 3, q = p + W * 3, A = (1 - f) * (1 - g), B = f * (1 - g), C = (1 - f) * g, D = f * g;
    for (let r = 0; r < 3; r++) c[o + r] = P[p + r] * A + P[p + 3 + r] * B + P[q + r] * C + P[q + 3 + r] * D;
  }
  return { X: nx / 2, Y: ny / 2, maps: [0, 1, 2].map(r => pair(flatten(c, nx, ny, r), nx, 0, 0, nx / 2, ny / 2)), centre: (x, y) => [(2 * x - m + HX) * cw, (2 * y - m + HY) * ch] };
}

// ---------- the two nets ----------
// The data file: number of layers, inputs and outputs of each, their offsets and scales, then all weights in one byte each.
export function readKinds(buffer) {
  const n = new Float32Array(buffer, 0, 1)[0], sizes = new Float32Array(buffer, 4, 2 * n), layers = []; let f = 4 + 8 * n, o = f;
  for (let l = 0; l < n; l++) o += 8 * sizes[2 * l + 1];
  for (let l = 0; l < n; l++) {
    const a = sizes[2 * l], b = sizes[2 * l + 1], B = new Float32Array(buffer, f, b), k = new Float32Array(buffer, f + 4 * b, b), I = new Int8Array(buffer, o, a * b);
    layers.push({ a, b, B, W: Float32Array.from(I, (v, i) => v * k[i % b]) }); f += 8 * b; o += a * b;
  }
  return { find: layers.slice(0, 3), aim: layers.slice(3) };
}
const LEAK = .05, sig = v => 1 / (1 + Math.exp(-v));
function run(net, x) {
  net.forEach(({ a, b, W, B }, l) => {
    const y = Float32Array.from(B);
    for (let i = 0, k = 0; i < a; i++) { const v = x[i]; for (let j = 0; j < b; j++, k++) y[j] += v * W[k]; }
    if (l < net.length - 1) for (let j = 0; j < b; j++) if (y[j] < 0) y[j] *= LEAK;
    x = y;
  });
  return x;
}

// Places where a card might be, best first. The first layer (3 by 3 cells, the same everywhere) is worked out once for the whole photo.
const WIDTHS = [122, 146, 176, 211, 253, 304];         // in a photo of 1280 pixels
function findSpots(S, [A, B, C]) {
  const found = [], c = A.b, px = HX - 2, py = HY - 2;
  for (const w0 of WIDTHS) {
    const w = w0 * Math.max(S.width, S.height) / 1280, m = sweep(S, w), X = m.X - 2, Y = m.Y - 2, nx = X - px + 1, ny = Y - py + 1, sum = new Float32Array(nx * ny).fill(C.B[0]);
    const maps = Array.from({ length: c }, (_, u) => {
      const o = new Float32Array(X * Y).fill(A.B[u]);
      for (let z = 0, i = u; z < 3; z++) for (let q = 0; q < 9; q++, i += c) { const k = A.W[i], M = m.maps[z]; for (let y = 0, t = 0; y < Y; y++) for (let x = 0, p = (y + (q / 3 | 0)) * m.X + q % 3; x < X; x++, t++, p++) o[t] += k * M[p]; }
      return o.map(v => v < 0 ? v * LEAK : v);
    });
    for (let h = 0; h < B.b; h++) {
      const acc = new Float32Array(nx * ny).fill(B.B[h]), k = C.W[h];
      for (let j = 0, i = h; j < py; j++) for (let q = 0; q < px; q++) for (let u = 0; u < c; u++, i += B.b) { const k = B.W[i], M = maps[u]; for (let y = 0, t = 0; y < ny; y++) for (let x = 0, p = (y + j) * X + q; x < nx; x++, t++, p++) acc[t] += k * M[p]; }
      for (let i = 0; i < acc.length; i++) sum[i] += k * (acc[i] < 0 ? acc[i] * LEAK : acc[i]);
    }
    for (let y = 0, t = 0; y < ny; y++) for (let x = 0; x < nx; x++, t++) if (sum[t] > -2.2) { const [cx, cy] = m.centre(x, y); if (cx > 0 && cy > 0 && cx < S.width && cy < S.height) found.push({ x: cx, y: cy, w, v: sum[t] }); }
  }
  const keep = [];
  for (const t of found.sort((a, b) => b.v - a.v)) if (keep.length < 40 && keep.every(k => Math.abs(k.x - t.x) > .3 * k.w || Math.abs(k.y - t.y) > .35 * k.w || Math.abs(Math.log(k.w / t.w)) > .4)) keep.push(t);
  return keep;
}

// How sure it is that this window is on a card, and where the card's corners are in the window's own mm.
function aim(S, net, G) { const o = run(net, look(S, G)); return { p: sig(o[0]), q: BOX.map(([x, y], i) => [x + 8 * o[1 + 2 * i], y + 8 * o[2 + 2 * i]]) }; }
// Move a window onto the card, in a few looks.
function settle(S, net, G) {
  let p = 0;
  for (let k = 0; k < 3; k++) {
    const a = aim(S, net, G); p = a.p; if (p < .05) return null;
    const N = fit(BOX, a.q.map(c => apply(G, ...c)), [1, 1, 1, 1]); if (!N) return null; G = N;
  }
  return p < .3 ? null : { p, G, c: apply(G, 0, 0), w: dist(apply(G, CARD_W / 2, 0), apply(G, -CARD_W / 2, 0)) };
}

// ---------- the grid ----------
// The map that puts cards at their places (i, j) on a grid. Centres are known best; corners only help while there are few cards.
function fitCards(cards) {
  const src = [], dst = [], w = [];
  for (const { c, i, j, trust = 1 } of cards) {
    const k = c.p * trust; src.push([i * PITCH_X, j * PITCH_Y]); dst.push(c.c); w.push(k);
    for (const [x, y] of BOX) { src.push([i * PITCH_X + x * SIZE, j * PITCH_Y + y * SIZE]); dst.push(apply(c.G, x, y)); w.push(.08 * k); }
  }
  const spread = new Set(cards.map(m => m.i)).size > 1 && new Set(cards.map(m => m.j)).size > 1;
  return fit(src, dst, w, spread && cards.length > 3 ? [1e-5, 1e-5] : null);
}

// Groups of cards that lie whole pockets apart. Seen from one card, a neighbour under a slanting camera seems too near or too far;
// seen back from that neighbour it is the other way round, so the mean of the two is taken.
function lattices(cards) {
  const n = cards.length, back = cards.map(c => inv(c.G)), links = cards.map(() => []), LX = PITCH_X / SIZE, LY = PITCH_Y / SIZE;
  for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) {
    const [x, y] = apply(back[a], ...cards[b].c), [u, v] = apply(back[b], ...cards[a].c), dx = (x - u) / 2 / LX, dy = (y - v) / 2 / LY, i = Math.round(dx), j = Math.round(dy);
    if (Math.max(Math.abs(i), Math.abs(j)) !== 1) continue;
    const M = mul(back[a], cards[b].G).map((v, _, m) => v / m[8]), area = Math.abs(Math.log(Math.abs(M[0] * M[4] - M[1] * M[3]) || 1e-9)), e = Math.hypot(dx - i, dy - j) + .15 * Math.abs(M[1] - M[3]) + .06 * area + (i && j ? .08 : 0);
    if (e < .36 && area < 1.4) { links[a].push({ from: a, to: b, i, j, e }); links[b].push({ from: b, to: a, i: -i, j: -j, e }); }
  }
  const out = [], used = new Set();
  for (let a = 0; a < n; a++) {
    if (used.has(a)) continue;
    // Spread from card a, over the best links first.
    const at = new Map([[a, [0, 0]]]), taken = new Set(['0,0']), open = [...links[a]];
    while (open.length) {
      const l = open.splice(open.reduce((b, o, k) => o.e < open[b].e ? k : b, 0), 1)[0], [i, j] = at.get(l.from), place = [i + l.i, j + l.j];
      if (at.has(l.to) || taken.has(place.join())) continue;
      at.set(l.to, place); taken.add(place.join()); open.push(...links[l.to]);
    }
    let group = [...at].map(([k, [i, j]]) => ({ c: cards[k], i, j })), H = null;
    for (let turn = 0; turn < 5; turn++) {
      const N = fitCards(group); if (!N) break; H = N;
      // Leave out what does not fit the map, take in what does.
      const I = inv(H), places = new Map();
      for (const c of cards) {
        const [x, y] = apply(I, ...c.c), i = Math.round(x / PITCH_X), j = Math.round(y / PITCH_Y), e = Math.hypot(x - i * PITCH_X, y - j * PITCH_Y), size = dist(apply(I, ...apply(c.G, CARD_W / 2, 0)), [x, y]) / (CARD_W / 2 * SIZE);
        if (e > (turn ? 13 : 22) || !(Math.abs(Math.log(size)) < .35) || Math.max(Math.abs(i), Math.abs(j)) > 3) continue;
        const s = c.p - e / 26, o = places.get(i + ',' + j); if (!o || o.s < s) places.set(i + ',' + j, { c, i, j, s, trust: 1 / (1 + (e / 5) ** 2) });
      }
      if (places.size < group.length * .6) break;
      group = [...places.values()];
    }
    used.add(a); if (!H) continue;
    cards.forEach((c, k) => { if (group.some(m => m.c === c)) used.add(k); });
    out.push({ H, group, total: group.reduce((t, m) => t + m.c.p * (m.trust ?? 1), 0) });
  }
  return out.sort((a, b) => b.total - a.total);
}

// The ways to lay a page over such a group, best first.
function layPage({ H, group }) {
  const { COLS, ROWS } = R, is = group.map(m => m.i), js = group.map(m => m.j), out = [];
  for (let j = Math.min(...js) - ROWS + 1; j <= Math.max(...js); j++) for (let i = Math.min(...is) - COLS + 1; i <= Math.max(...is); i++) {
    const total = group.reduce((t, m) => t + (m.i >= i && m.i < i + COLS && m.j >= j && m.j < j + ROWS ? m.c.p : 0), 0);
    if (total) out.push({ total, H: mul(H, move((i - .5) * PITCH_X, (j - .5) * PITCH_Y)) });
  }
  return out.sort((a, b) => b.total - a.total);
}

// Look at every pocket where the map says it is, and move the map to where the cards really are. A card that sticks out of its
// pocket counts less; a pocket with nothing to see only holds the map where it was. A look catches a card up to about 1 cm away, so at
// first, while the map may be bent, a pocket that seems empty is also looked at a little to each side.
const AROUND = [[0, 0], [-12, 0], [12, 0], [0, -14], [0, 14], [-12, -14], [12, -14], [-12, 14], [12, 14]];
function refine(S, net, H) {
  const all = [...Array(R.POCKETS).keys()], k = SIZE; let seen;
  for (let round = 0; ; round++) {
    seen = all.map(s => {
      const [cx, cy] = R.slotCentre(s); let best = { p: -1 };
      for (const [dx, dy] of round < 2 ? AROUND : AROUND.slice(0, 1)) { const a = aim(S, net, mul(H, move(cx + dx, cy + dy, k))); if (a.p > best.p) best = { p: a.p, q: a.q.map(([x, y]) => [cx + dx + x * k, cy + dy + y * k]) }; if (best.p > .5) break; }
      const { p, q } = best, m = [0, 1].map(d => (q[0][d] + q[1][d] + q[2][d] + q[3][d]) / 4); return { p, q, m, off: dist(m, [cx, cy]) };
    });
    if (round === 3) break;
    const src = [], dst = [], own = []; let trust = seen.map(() => 1), N = H;
    seen.forEach(({ p, q, m }, s) => {
      const [cx, cy] = R.slotCentre(s), put = (from, to, w, hold) => { src.push(from); dst.push(apply(H, ...to)); own.push({ s, w, hold }); };
      put([cx, cy], m, p); put([cx, cy], [cx, cy], .05, true); BOX.forEach(([x, y], i) => put([cx + x * k, cy + y * k], q[i], p));
    });
    for (let turn = 0; turn < 4; turn++) {
      N = fit(src, dst, own.map(({ s, w, hold }) => hold ? w : w * trust[s]), [1e-3, 3e-4]) || N;
      const I = inv(N); trust = seen.map(({ m }, s) => 1 / (1 + (dist(apply(I, ...apply(H, ...m)), R.slotCentre(s)) / 3) ** 2));
    }
    H = N;
  }
  return { H, seen, total: seen.reduce((t, a) => t + a.p / (1 + (a.off / 10) ** 2), 0) };        // a card counts as far as it is in its pocket
}

// ---------- the answer ----------
export const SURE = { share: .5, lead: .9 };            // pockets with a card in sight, and how many cards the best placement must be ahead
// img: { data: RGBA, width, height }, 1280 pixels on the longest side. kinds: readKinds(the bytes of pockets.bin). grid: [pockets across, pockets down].
// map: page mm to photo pixels. score: share of the pockets with a card in sight, 0 to 1. sure: false when too little was seen or when
// another placement, a row or column further, is nearly as good; that one is then in `other`.
// pockets: per pocket how sure a card is there (p) and where it lies, as a pose of recognize.js: dx, dy mm from the pocket's centre, k its size.
export function findPockets(img, kinds, grid = [3, 3]) {
  R.setGrid(grid);
  const S = shrink(img), cards = [], n = R.POCKETS;
  for (const s of findSpots(S, kinds.find)) { const c = settle(S, kinds.aim, move(s.x, s.y, s.w / CARD_W)); if (c && cards.every(o => dist(o.c, c.c) > .4 * c.w)) cards.push(c); }
  cards.sort((a, b) => b.p - a.p);
  // A page has all its pockets in the photo, but for 1 cm at the edge. Between equals, the one with its empty pockets last is likelier.
  const cut = (H, s) => { const [cx, cy] = R.slotCentre(s); return BOX.some(([x, y]) => { const [u, v] = apply(H, cx + .7 * x, cy + .78 * y); return !(u > 0 && v > 0 && u < img.width && v < img.height); }); };
  const rank = ({ H, seen, total }) => seen.reduce((t, { p }, s) => t - (cut(H, s) ? .5 : 0) + (1 - p) * s / n / n, total);
  const tries = lattices(cards).slice(0, 2).flatMap(l => layPage(l).slice(0, 4)).sort((a, b) => b.total - a.total).slice(0, 5).map(t => refine(S, kinds.aim, t.H)).map(t => ({ ...t, rank: rank(t) })).sort((a, b) => b.rank - a.rank);
  if (!tries.length) return { map: R.defaultMap(img.width, img.height), score: 0, sure: false, other: null, pockets: [] };
  const [best] = tries, mid = H => apply(H, R.PAGE_W / 2, R.PAGE_H / 2), step = dist(mid(best.H), apply(best.H, R.PAGE_W / 2 + PITCH_X, R.PAGE_H / 2));
  const next = tries.find(t => dist(mid(t.H), mid(best.H)) > .5 * step), close = !!next && best.rank - next.rank < SURE.lead;
  return {
    map: best.H, score: best.total / n, sure: best.total >= SURE.share * n && !close, other: close ? { map: next.H, score: next.total / n } : null,
    pockets: best.seen.map(({ p, q, m }, s) => { const [cx, cy] = R.slotCentre(s); return { p, dx: m[0] - cx, dy: m[1] - cy, k: (dist(q[0], q[1]) + dist(q[3], q[2])) / 4 / CARD_W + (dist(q[0], q[3]) + dist(q[1], q[2])) / 4 / CARD_H, ...slant(q) }; }),
  };
}
// The turn of a card with these corners, its uneven size and its skew, as search.js uses them.
function slant([a, b, c, d]) {
  const half = i => [(b[i] - a[i] + c[i] - d[i]) / 2, (d[i] - a[i] + c[i] - b[i]) / 2], [wx, hx] = half(0), [wy, hy] = half(1), w = Math.hypot(wx, wy) / CARD_W, h = Math.hypot(hx, hy) / CARD_H, t = Math.atan2(wy, wx);
  return { t, e: (w - h) / (w + h), s: Math.atan2(-hx, hy) - t };
}
