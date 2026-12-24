// Finds which card is in each pocket among every paper card there is, without knowing the set.
//
// The library keeps two fingerprints of each look (an art in a kind of frame). The first look is short: colours of the whole card,
// good for finding the few hundred looks it could be. The closer look has a byte for each of 96 pieces of the card and compares
// those one by one, so that a piece under glare, shadow or a finger is one vote lost and not a wrong card.
//
// Units are those of recognize.js: H maps page mm to photo pixels, and a pose { dx, dy, k } says how far a card lies from the
// middle of its pocket, in mm, and how large it is next to a card's proper size.
//
// How far off H may be: a card is found if it lies within 5 to 6 mm of where H puts its pocket; from 6 to 9 mm about half are, beyond
// that hardly any. (First version; wider reach is being worked on. The exported functions stay as they are.)
import * as R from './recognize.js';

const GX = 32, GY = 48, PX = 8, PY = 12, PIECES = PX * PY; // cells of a card, and pieces of 4 by 4 cells
const OFF = 14, AROUND = 6, WINDOW = 8, EPS = .5;          // as in tools/library.py
const EDGE = 16;                                           // mm around the card that a straightened pocket shows

// Points are how much likelier the photo is with this look than with a similar other one, as a logarithm: some 70 for a clear photo of
// the right card, far below zero for a wrong one. What is given out is a score from 0 to about 1.
const FULL = 90, RANGE = 330, share = points => Math.max(0, 1 + (points - FULL) / RANGE);
// looks: how many are compared closely. margin: a card is sure if its score is this far ahead of the best look with other art.
// empty: a score below this, with nothing standing out, means that there is no card.
export const LIMITS = { looks: 300, margin: .075, empty: .27 };
const SURE = LIMITS.margin * RANGE;

// ---------- the photo ----------
// A straightened pocket, as sums of its colours and brightness so that the average of any box costs four lookups.
function straighten(img, H, s, ppm) {
  const [cx, cy] = R.slotCentre(s), w = Math.round((R.CARD_W + 2 * EDGE) * ppm), h = Math.round((R.CARD_H + 2 * EDGE) * ppm);
  const C = new Float64Array((w + 1) * (h + 1) * 3), L = new Float64Array((w + 1) * (h + 1)), d = img.data, W = img.width;
  const mx = W - 1.001, my = img.height - 1.001, x0 = cx - w / ppm / 2, y0 = cy - h / ppm / 2;
  for (let y = 0; y < h; y++) {
    const Y = y0 + (y + .5) / ppm, X = x0 + .5 / ppm;
    let u = H[0] * X + H[1] * Y + H[2], v = H[3] * X + H[4] * Y + H[5], z = H[6] * X + H[7] * Y + H[8], r = 0, g = 0, b = 0;
    const du = H[0] / ppm, dv = H[3] / ppm, dz = H[6] / ppm;
    for (let x = 0; x < w; x++, u += du, v += dv, z += dz) {
      // Beyond the edge of the photo, its last pixels stand in.
      const fx = Math.min(mx, Math.max(0, u / z - .5)), fy = Math.min(my, Math.max(0, v / z - .5)), xi = fx | 0, yi = fy | 0, a = fx - xi, e = fy - yi;
      const p = (yi * W + xi) * 4, q = p + W * 4, k00 = (1 - a) * (1 - e), k10 = a * (1 - e), k01 = (1 - a) * e, k11 = a * e;
      r += d[p] * k00 + d[p + 4] * k10 + d[q] * k01 + d[q + 4] * k11;
      g += d[p + 1] * k00 + d[p + 5] * k10 + d[q + 1] * k01 + d[q + 5] * k11;
      b += d[p + 2] * k00 + d[p + 6] * k10 + d[q + 2] * k01 + d[q + 6] * k11;
      const o = (y + 1) * (w + 1) + x + 1, up = o - w - 1;
      C[o * 3] = C[up * 3] + r; C[o * 3 + 1] = C[up * 3 + 1] + g; C[o * 3 + 2] = C[up * 3 + 2] + b;
      L[o] = L[up] + .3 * r + .59 * g + .11 * b;
    }
  }
  return { C, L, w, h, ppm };
}

// Where a card lies: middle x, y in mm from the middle of the pocket, size k, turn t, uneven size e and skew s (small numbers).
const UPRIGHT = { x: 0, y: 0, k: 1, t: 0, e: 0, s: 0 };

// Averages over the cells of a card lying at p.
function sample(P, p, gx, gy, colour, out) {
  const { w, h, ppm } = P, I = colour ? P.C : P.L, W = w + 1, wide = R.CARD_W * p.k * (1 + p.e) * ppm, tall = R.CARD_H * p.k * (1 - p.e) * ppm;
  const ax = wide * Math.cos(p.t) / gx, ay = wide * Math.sin(p.t) / gx, bx = -tall * Math.sin(p.t + p.s) / gy, by = tall * Math.cos(p.t + p.s) / gy;
  const hx = wide / gx / 2, hy = tall / gy / 2, x0 = w / 2 + p.x * ppm - (gx - 1) / 2 * ax - (gy - 1) / 2 * bx + .5, y0 = h / 2 + p.y * ppm - (gx - 1) / 2 * ay - (gy - 1) / 2 * by + .5;
  for (let j = 0, o = 0; j < gy; j++) for (let i = 0; i < gx; i++) {
    const x = x0 + i * ax + j * bx, y = y0 + i * ay + j * by;
    let xa = Math.floor(x - hx), xb = Math.floor(x + hx), ya = Math.floor(y - hy), yb = Math.floor(y + hy);
    if (xa < 0) xa = 0; else if (xa > w - 1) xa = w - 1;
    if (ya < 0) ya = 0; else if (ya > h - 1) ya = h - 1;
    if (xb > w) xb = w; if (xb <= xa) xb = xa + 1;
    if (yb > h) yb = h; if (yb <= ya) yb = ya + 1;
    const n = (xb - xa) * (yb - ya), A = ya * W + xa, B = ya * W + xb, C = yb * W + xa, D = yb * W + xb;
    if (colour) for (let c = 0; c < 3; c++) out[o++] = (I[D * 3 + c] - I[B * 3 + c] - I[C * 3 + c] + I[A * 3 + c]) / n;
    else out[o++] = (I[D] - I[B] - I[C] + I[A]) / n;
  }
  return out;
}

// ---------- fingerprints of the photo ----------
const raw16 = new Float32Array(16 * 24 * 3), seen16 = new Float32Array(16 * 24 * 3);
const look16 = (P, p) => R.describe(sample(P, p, 16, 24, true, raw16), 16, 24, null, seen16);

// From roughly the right place to the right one, by what cards in general look like. Says nothing about which card it is.
function settle(P, p, steps) {
  for (let n = 0; n < steps.length; n += 1153 * 3) {
    const x = look16(P, p), e = [0, 0, 0];
    for (let i = 0; i < 1152; i++) for (let c = 0; c < 3; c++) e[c] += x[i] * steps[n + i * 3 + c];
    for (let c = 0; c < 3; c++) e[c] += steps[n + 1152 * 3 + c];
    const lim = (v, m) => Math.max(-m, Math.min(m, v));
    p = { ...p, x: lim(p.x + lim(e[0], 7), EDGE), y: lim(p.y + lim(e[1], 7), EDGE), k: Math.max(.75, Math.min(1.2, p.k * (1 + lim(e[2], .06)))) };
  }
  return p;
}

const cells48 = new Float32Array(GX * GY), sums = new Float32Array((GX + 1) * (GY + 1)), win = new Float32Array(WINDOW * WINDOW);
// Which cells each piece looks at: its own 4 by 4 and two more on every side, the edge standing in for what is beyond it.
const VIEW = Int16Array.from({ length: PIECES * WINDOW * WINDOW }, (_, n) => {
  const p = n / (WINDOW * WINDOW) | 0, i = n % (WINDOW * WINDOW), clamp = (v, m) => Math.max(0, Math.min(m - 1, v));
  return clamp((p / PX | 0) * 4 - 2 + (i / WINDOW | 0), GY) * GX + clamp(p % PX * 4 - 2 + i % WINDOW, GX);
});

// The pattern of every piece of a card lying at p: K numbers each, about equally long, in u; how strong it was in `strong`; and
// the same before anything was made equal in `bare`.
function look48(P, p, lib, out) {
  const v = sample(P, p, GX, GY, false, cells48), { pattern, faint, K } = lib, W = GX + 1, { u, strong, bare } = out, N = WINDOW * WINDOW;
  for (let y = 0, i = 0; y < GY; y++) for (let x = 0, t = 0; x < GX; x++, i++) { t += v[i] = Math.log(v[i] + OFF); sums[(y + 1) * W + x + 1] = sums[y * W + x + 1] + t; }
  for (let y = 0, i = 0; y < GY; y++) {
    const ya = Math.max(0, y - AROUND) * W, yb = Math.min(GY, y + AROUND + 1) * W;
    for (let x = 0; x < GX; x++, i++) { const xa = Math.max(0, x - AROUND), xb = Math.min(GX, x + AROUND + 1); v[i] -= (sums[yb + xb] - sums[ya + xb] - sums[yb + xa] + sums[ya + xa]) / ((yb - ya) / W * (xb - xa)); }
  }
  for (let q = 0; q < PIECES; q++) {
    let l = 0, s = 0;
    for (let i = 0; i < N; i++) { const a = win[i] = v[VIEW[q * N + i]]; l += a * a; }
    l = 1 / (Math.sqrt(l) + EPS);
    for (let k = 0; k < K; k++) { let t = 0; for (let i = 0; i < N; i++) t += win[i] * pattern[i * K + k]; bare[q * K + k] = t; t *= l; u[q * K + k] = t; s += t * t; }
    s = Math.sqrt(s); strong[q] = s; s = 1 / (s + faint);
    for (let k = 0; k < K; k++) u[q * K + k] *= s;
  }
  return out;
}
const numbers = K => ({ u: new Float32Array(PIECES * K), strong: new Float32Array(PIECES), bare: new Float32Array(PIECES * K) });

// What each of the 256 typical pieces would say in each place of this photo, so that a look costs 96 lookups.
function votes(a, lib, out) {
  const { typical, kind, worth, K, photoSteps } = lib, C = lib.contexts;
  for (let q = 0, o = 0; q < PIECES; q++) {
    let c = 0; while (c < C - 1 && a.strong[q] >= photoSteps[c]) c++;
    const base = c * C * 40;
    for (let t = 0; t < 256; t++, o++) {
      let r = 0; for (let k = 0; k < K; k++) r += a.u[q * K + k] * typical[t * K + k];
      let b = (r + 1) * 20 | 0; if (b < 0) b = 0; else if (b > 39) b = 39;
      out[o] = worth[base + kind[t] * 40 + b];
    }
  }
  return out;
}
const tally = (v, close, look) => { let t = 0; for (let q = 0, o = look * PIECES; q < PIECES; q++, o++) t += v[q * 256 + close[o]]; return t; };


// How well one look fits, and which of its pieces do.
function agreement(a, lib, look, r) {
  const { typical, kind, worth, K, photoSteps, close, contexts: C } = lib;
  let t = 0;
  for (let q = 0, o = look * PIECES; q < PIECES; q++, o++) {
    const c = close[o]; let v = 0, z = 0;
    for (let k = 0; k < K; k++) v += a.u[q * K + k] * typical[c * K + k];
    while (z < C - 1 && a.strong[q] >= photoSteps[z]) z++;
    let b = (v + 1) * 20 | 0; if (b < 0) b = 0; else if (b > 39) b = 39;
    t += worth[(z * C + kind[c]) * 40 + b]; r[q] = v;
  }
  return t;
}

// ---------- the first look ----------
function shortPrint(P, p, lib, out) {
  const x = look16(P, p), { W, base, D } = lib, v = new Float64Array(D);
  for (let i = 0; i < 1152; i++) { const a = x[i] - base[i]; for (let d = 0; d < D; d++) v[d] += a * W[i * D + d]; }
  let l = 0; for (const a of v) l += a * a;
  l = 127 / Math.sqrt(l);
  for (let d = 0; d < D; d++) out[d] = Math.round(v[d] * l);
  return out;
}

// The looks most like any of these prints. The first numbers tell most, so only the better part is looked at in full.
function candidates(prints, lib, want) {
  const { n, first, D } = lib, half = Math.min(32, D), some = new Int32Array(n), best = lib.room.fill(-1e9);
  for (const q of prints) {
    some.fill(0); columns(first, n, q, 0, half, some);
    for (let i = 0; i < n; i++) if (some[i] > best[i]) best[i] = some[i];
  }
  const few = top(best, null, Math.min(n, want * 12)), score = new Int32Array(few.length).fill(-1e9), from = new Uint8Array(few.length);
  prints.forEach((q, w) => {
    const t = new Int32Array(few.length);
    for (let d = 0; d < D; d++) { const a = q[d], o = d * n; for (let i = 0; i < few.length; i++) t[i] += a * first[o + few[i]]; }
    for (let i = 0; i < few.length; i++) if (t[i] > score[i]) { score[i] = t[i]; from[i] = w; }
  });
  return Array.from(top(score, null, Math.min(want, few.length)), i => ({ look: few[i], first: score[i], from: from[i] })).sort((a, b) => b.first - a.first);
}
function columns(first, n, q, a, b, out) {
  for (let d = a; d < b; d += 4) {
    const q0 = q[d], q1 = q[d + 1], q2 = q[d + 2], q3 = q[d + 3], A = d * n, B = A + n, C = B + n, E = C + n;
    for (let i = 0; i < n; i++) out[i] = out[i] + Math.imul(q0, first[A + i]) + Math.imul(q1, first[B + i]) + Math.imul(q2, first[C + i]) + Math.imul(q3, first[E + i]) | 0;
  }
}
// Positions of the `want` highest numbers, in no order.
function top(v, _, want) {
  let lo = Infinity, hi = -Infinity;
  for (const a of v) { if (a < lo) lo = a; if (a > hi) hi = a; }
  const N = 4096, f = (N - 1) / (hi - lo || 1), count = new Uint32Array(N);
  for (let i = 0; i < v.length; i++) count[(v[i] - lo) * f | 0]++;
  let b = N - 1, total = 0; while (b > 0 && total + count[b] < want) total += count[b--];
  const out = [], edge = [];
  for (let i = 0; i < v.length; i++) { const c = (v[i] - lo) * f | 0; if (c > b) out.push(i); else if (c === b) edge.push(i); }
  if (out.length + edge.length > want) edge.sort((x, y) => v[y] - v[x]);
  return Uint32Array.from(out.concat(edge.slice(0, want - out.length)));
}

// ---------- the closer look ----------
const STEP = [['x', .5], ['y', .5], ['k', .012], ['t', .012], ['e', .01], ['s', .014]];
// Moves, sizes, turns and skews the card's outline a little so that it fits this look better: one step of least squares, in which
// pieces that do not agree count for little. `turns` holds what the photo looks like a little to every side of p.
function around(P, p, lib) {
  const at = look48(P, p, lib, numbers(lib.K)), J = STEP.map(([n, h]) => {
    const a = look48(P, { ...p, [n]: p[n] + h }, lib, lib.spare[0]).u, b = look48(P, { ...p, [n]: p[n] - h }, lib, lib.spare[1]).u, d = new Float32Array(a.length);
    for (let i = 0; i < d.length; i++) d[i] = (a[i] - b[i]) / 2;
    return d;
  });
  return { p, at, J };
}
function closer({ p, at, J }, lib, look) {
  const { typical, K, close } = lib, r = lib.r, m = J.length, A = Array.from({ length: m }, () => new Float64Array(m + 1));
  agreement(at, lib, look, r);
  for (let q = 0; q < PIECES; q++) {
    const w = Math.max(0, r[q]) ** 2, c = close[look * PIECES + q] * K, o = q * K;
    if (w < .01) continue;
    for (let k = 0; k < K; k++) {
      const e = (typical[c + k] - at.u[o + k]) * w;
      for (let i = 0; i < m; i++) { const g = J[i][o + k], gw = g * w; A[i][m] += g * e; for (let j = i; j < m; j++) A[i][j] += gw * J[j][o + k]; }
    }
  }
  let trace = 0; for (let i = 0; i < m; i++) { trace += A[i][i]; for (let j = 0; j < i; j++) A[i][j] = A[j][i]; }
  for (let i = 0; i < m; i++) A[i][i] += trace / m * .05 + 1e-6;
  for (let i = 0; i < m; i++) for (let j = 0; j < m; j++) if (j !== i) { const f = A[j][i] / A[i][i]; for (let c = i; c <= m; c++) A[j][c] -= f * A[i][c]; }
  const out = { ...p };
  STEP.forEach(([n, h], i) => { out[n] += Math.max(-2, Math.min(2, A[i][m] / A[i][i])) * h; });
  return out;
}

// Compares the photo with each candidate, first in a few places around where the card should be, then the best ones in their own best place.
function compare(P, starts, list, lib, keep = 6, rounds = 2) {
  const { close, spare, K } = lib, v = lib.votes, score = new Float32Array(list.length).fill(-1e9), pose = new Array(list.length), a = spare[0];
  for (const p0 of starts) for (const k of [0, -.022, .022]) for (const y of [0, -1.1, 1.1]) for (const x of [0, -1.1, 1.1]) {
    const p = { ...p0, x: p0.x + x, y: p0.y + y, k: p0.k + k };
    votes(look48(P, p, lib, a), lib, v);
    for (let i = 0; i < list.length; i++) { const t = tally(v, close, list[i].look); if (t > score[i]) { score[i] = t; pose[i] = p; } }
  }
  const order = [...list.keys()].sort((a, b) => score[b] - score[a]).slice(0, keep * 4), views = new Map(), own = numbers(K);
  const found = order.map(i => ({ ...list[i], score: score[i], p: pose[i] }));
  for (let n = 0; n < rounds; n++) {
    for (const f of found.slice(0, n ? keep : keep * 2)) {
      if (!views.has(f.p)) views.set(f.p, around(P, f.p, lib));
      const p = closer(views.get(f.p), lib, f.look), s = agreement(look48(P, p, lib, own), lib, f.look, lib.r);
      if (s > f.score) { f.score = s; f.p = p; }
    }
    found.sort((a, b) => b.score - a.score);
  }
  return found;
}

// ---------- the page ----------
// The outline of a card that lies at p in pocket s, in page mm, and back.
function outline(s, p) {
  const [cx, cy] = R.slotCentre(s), w = R.CARD_W * p.k * (1 + p.e) / 2, h = R.CARD_H * p.k * (1 - p.e) / 2;
  const ax = w * Math.cos(p.t), ay = w * Math.sin(p.t), bx = -h * Math.sin(p.t + p.s), by = h * Math.cos(p.t + p.s), x = cx + p.x, y = cy + p.y;
  return [[x - ax - bx, y - ay - by], [x + ax - bx, y + ay - by], [x + ax + bx, y + ay + by], [x - ax + bx, y - ay + by]];
}
function lies(s, [a, b, c, d]) {
  const [cx, cy] = R.slotCentre(s), half = i => [(b[i] - a[i] + c[i] - d[i]) / 2, (d[i] - a[i] + c[i] - b[i]) / 2], [wx, hx] = half(0), [wy, hy] = half(1);
  const w = Math.hypot(wx, wy) / R.CARD_W, h = Math.hypot(hx, hy) / R.CARD_H, t = Math.atan2(wy, wx), k = (w + h) / 2;
  return { x: (a[0] + b[0] + c[0] + d[0]) / 4 - cx, y: (a[1] + b[1] + c[1] + d[1]) / 4 - cy, k, t, e: (w - h) / 2 / k, s: Math.atan2(-hx, hy) - t };
}

// Where each pocket's card should be, judging by the cards already placed. found: [{ s, p, score }].
function grid(found) {
  const group = R.consensus(found.map(f => ({ ...f, pose: { dx: f.p.x, dy: f.p.y, k: f.p.k } })), 3), n = f => new Set(group.map(f)).size;
  if (group.length < 3) return null;
  const src = group.flatMap(g => outline(g.s, UPRIGHT)), dst = group.flatMap(g => outline(g.s, g.p));
  const G = R.fitMap(src, dst, group.length >= 5 && n(g => g.s % R.COLS) > 1 && n(g => Math.floor(g.s / R.COLS)) > 1);
  return G && { has: new Set(group.map(g => g.s)), at: s => lies(s, outline(s, UPRIGHT).map(c => R.apply(G, ...c))) };
}
const apart = (a, b) => Math.hypot(a.x - b.x, a.y - b.y) + 40 * Math.abs(a.k - b.k);

// img: { data: RGBA, width, height }. H: the map from page mm to photo pixels, right to within some 5 mm. shape: [across, down].
// only: the pockets to look at, all of them if left out. starts: per pocket where its card really lies on that map, { dx, dy, k } and, if
// known, its slant { t, e, s }, or null; findPockets in pockets.js says so. The first look then trusts it, or with rough: true begins there.
// Returns an entry per pocket, null for pockets that were not asked for.
export function searchPage(img, H, shape, lib, only, starts) {
  R.setGrid(shape);
  const [mx, my] = [R.PAGE_W / 2, R.PAGE_H / 2], [ax, ay] = R.apply(H, mx - 5, my), [bx, by] = R.apply(H, mx + 5, my), ppm = Math.hypot(bx - ax, by - ay) > 60 ? 8 : 4;
  const all = Array.from({ length: R.POCKETS }, (_, s) => s), P = all.map(s => straighten(img, H, s, ppm)), log = lib.log;
  // 1. Place the cards, first by themselves and then where the others say
  const own = all.map(s => settle(P[s], UPRIGHT, lib.steps)), G = starts ? null : grid(all.map(s => ({ s, p: own[s], score: 1 })));
  const places = all.map(s => {
    if (starts?.[s]) { const { dx, dy, k = 1, t = 0, e = 0, s: skew = 0, rough } = starts[s], p = { x: dx, y: dy, k, t, e, s: skew }; return [rough ? settle(P[s], p, lib.steps) : p]; }
    if (!G) return [own[s]];
    const g = G.at(s), p = settle(P[s], { ...UPRIGHT, x: g.x, y: g.y, k: g.k }, lib.steps), near = apart(p, g) < 4 ? p : { ...UPRIGHT, x: g.x, y: g.y, k: g.k };
    return apart(near, own[s]) > 1.5 && !G.has.has(s) ? [near, own[s]] : [near];
  });
  // 2. Look at each
  const out = all.map(() => null), wanted = only || all;
  const look = (s, places) => compare(P[s], places, candidates(places.map(p => shortPrint(P[s], p, lib, new Int8Array(lib.D))), lib, LIMITS.looks), lib);
  for (const s of wanted) out[s] = verdict(look(s, places[s]), lib);
  // 3. The sure ones show exactly how the page lies. Look again from there at the others.
  const sure = grid(wanted.filter(s => out[s].lead >= SURE).map(s => ({ s, p: out[s].p, score: 1 })));
  if (sure) for (const s of wanted) if (out[s].lead < SURE) {
    const again = verdict(look(s, [sure.at(s)]), lib);
    if (again.points > out[s].points) out[s] = again;
  }
  return out.map((v, s) => v && entry(v, P[s], lib));
}

// The best look, and how many points it is ahead of the best one with other art.
function verdict(found, lib) {
  const [best] = found, other = found.find(f => lib.art[f.look] !== lib.art[best.look]);
  return { look: best.look, points: best.score, lead: best.score - (other ? other.score : best.score - 99), p: best.p, found };
}
// Sure: far ahead, or ahead and a good match. On 300 drawn pages, dark, steep, cut off and with gaps, this named none of 2345 cards wrong;
// margin alone, as above for placing the page, named 8.
function entry({ look, points, lead, p, found }, P, lib) {
  const margin = lead / RANGE, score = share(points), status = margin >= .15 || (margin >= .1 && score >= .6) ? 'sure' : score < LIMITS.empty ? 'empty' : 'check', arts = new Set(), first = [], more = [];
  for (const f of found) { const a = lib.art[f.look]; (arts.has(a) ? more : first).push({ look: f.look, score: share(f.score) }); arts.add(a); }
  return { status, look: status === 'empty' ? null : look, score: share(points), margin: lead / RANGE, pose: { dx: p.x, dy: p.y, k: p.k, t: p.t, e: p.e, s: p.s }, contrast: contrast(P, p, lib, look), candidates: first.concat(more).slice(0, 6) };
}
// How strongly the photo shows the patterns of this look, next to how strongly its print does.
function contrast(P, p, lib, look) {
  const { bare } = look48(P, p, lib, lib.spare[0]), { typical, K, close } = lib;
  let t = 0;
  for (let q = 0; q < PIECES; q++) {
    const c = close[look * PIECES + q] * K;
    let a = 0, l = 0; for (let k = 0; k < K; k++) { a += bare[q * K + k] * typical[c + k]; l += typical[c + k] ** 2; }
    t += a / Math.sqrt(l || 1);
  }
  return Math.max(0, t / PIECES / (lib.strong[look] / 8));
}

// ---------- the library ----------
// A file is the length of a table of contents, the table, and then plain arrays of numbers.
async function unpack(bytes) {
  const buf = await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  const n = new Uint32Array(buf, 0, 1)[0], { arrays, ...out } = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, n)));
  const kinds = { i1: Int8Array, u1: Uint8Array, i2: Int16Array, u2: Uint16Array, i4: Int32Array, u4: Uint32Array, u8: BigUint64Array };
  for (const [k, [kind, at, size, scale]] of Object.entries(arrays)) { const v = new kinds[kind](buf, 4 + n + at, size); out[k] = scale === 1 ? v : Float32Array.from(v, a => a * scale); }
  return out;
}

// files: what is in library.json's list, as they were downloaded: { 'library.json': ..., 'basis.gz': ..., 'part-000.gz': ..., ... }, or a
// function from a file's name to it (or to a promise of it), so that they need not all be in memory at once.
export async function openLibrary(files) {
  const get = async f => await (typeof files === 'function' ? files(f) : files[f]), json = await get('library.json');
  const index = typeof json === 'string' ? JSON.parse(json) : json instanceof ArrayBuffer || ArrayBuffer.isView(json) ? JSON.parse(new TextDecoder().decode(json)) : json;
  const b = await unpack(await get(index.basis.file)), n = index.looks, m = index.prints, D = b.W.length / 1152, K = b.pattern.length / (WINDOW * WINDOW);
  const len = Array.from({ length: 256 }, (_, t) => Math.hypot(...b.typical.subarray(t * K, t * K + K)));
  const lib = {
    version: index.version, date: index.date, n, m, D, K, contexts: b.photo_steps.length + 1, W: b.W, base: b.mean.map((v, i) => v + b.shift[i]), steps: b.steps, pattern: b.pattern, faint: b.faint[0], typical: b.typical,
    kind: Uint8Array.from(len, l => b.print_steps.reduce((c, s) => c + (l >= s), 0)), worth: b.worth, photoSteps: b.photo_steps,
    first: new Int8Array(n * D), close: new Uint8Array(n * PIECES), strong: new Uint8Array(n), art: new Uint32Array(n),
    id: new Uint8Array(m * 16), set: new Uint16Array(m), name: new Uint32Array(m), lang: new Uint8Array(m), kindOf: new Uint8Array(m), day: new Uint16Array(m), front: new Uint32Array(m), back: new Map(),
    codes: [], names: [], langs: [], nums: [], sets: Object.fromEntries(Object.entries(index.sets).map(([c, [name, type, released]]) => [c, { name, type, released }])),
    room: new Int32Array(n), votes: new Float32Array(PIECES * 256), r: new Float32Array(PIECES), spare: [numbers(K), numbers(K)],
  };
  const shared = list => { const at = new Map(list.map((v, i) => [v, i])); return v => { if (!at.has(v)) { at.set(v, list.length); list.push(v); } return at.get(v); }; };
  const set = shared(lib.codes), name = shared(lib.names), lang = shared(lib.langs);
  let a = 0, z = 0;
  for (const { file } of index.parts) {
    const p = await unpack(await get(file)), s = p.sets.map(set), t = p.names.map(name), l = p.langs.map(lang), c = p.looks;
    for (let d = 0; d < D; d++) lib.first.set(p.first.subarray(d * c, d * c + c), d * n + a);
    lib.close.set(p.close, a * PIECES); lib.strong.set(p.strong, a); lib.art.set(p.art, a);
    lib.id.set(p.id, z * 16); lib.kindOf.set(p.kind, z); lib.day.set(p.day, z); lib.front.set(p.look, z);
    for (let i = 0; i < p.prints; i++) { lib.set[z + i] = s[p.set[i]]; lib.name[z + i] = t[p.name[i]]; lib.lang[z + i] = l[p.lang[i]]; }
    for (let i = 0; i < p.back.length; i += 2) lib.back.set(z + p.back[i], p.back[i + 1]);
    if (p.prints) lib.nums.push(...p.nums.split('\n'));
    a += c; z += p.prints;
  }
  return lib;
}

// ---------- prints ----------
const FINISHES = ['nonfoil', 'foil', 'etched'], RARITIES = ['common', 'uncommon', 'rare', 'mythic', 'special', 'bonus'];
const PLAIN = new Set(['expansion', 'core', 'masters', 'draft_innovation', 'commander', 'starter']), LISTS = new Set(['plst', 'mb1', 'mb2', 'fmb1', 'cmb1', 'cmb2', 'ulst']);
const HEX = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'));

function print(lib, i, face = 0) {
  const h = Array.from(lib.id.subarray(i * 16, i * 16 + 16), b => HEX[b]).join(''), k = lib.kindOf[i];
  return { id: [h.slice(0, 8), h.slice(8, 12), h.slice(12, 16), h.slice(16, 20), h.slice(20)].join('-'), set: lib.codes[lib.set[i]], num: lib.nums[i], name: lib.names[lib.name[i]], lang: lib.langs[lib.lang[i]],
    finishes: FINISHES.filter((_, f) => k >> f & 1), rarity: RARITIES[k >> 3 & 7], promo: !!(k >> 6), face };
}
// From an ordinary set, and not a promo, a box or a list of reprints.
const ordinary = (lib, i) => { const c = lib.codes[lib.set[i]]; return PLAIN.has(lib.sets[c]?.type) && !LISTS.has(c) && !(lib.kindOf[i] >> 6); };

// Every print that shows this look, likeliest first: ordinary sets before the rest, English first, newest first.
export function printsOf(lib, look) {
  const out = [], en = lib.langs.indexOf('en');
  for (let i = 0; i < lib.m; i++) if (lib.front[i] === look) out.push([i, 0]);
  for (const [i, l] of lib.back) if (l === look && lib.front[i] !== look) out.push([i, 1]);
  const rank = ([i]) => ordinary(lib, i) * 2e5 + (lib.lang[i] === en) * 1e5 + lib.day[i];
  return out.sort((a, b) => rank(b) - rank(a)).map(([i, face]) => print(lib, i, face));
}

// As people type names: without case, accents and punctuation.
const plain = s => s.normalize('NFD').toLowerCase().replace(/æ/g, 'ae').replace(/[^a-z0-9 /-]/g, '').replace(/[\s/-]+/g, ' ').trim();
const number = s => s.toLowerCase().replace(/^0+(?=.)/, '');

// Prints by name, for choosing a card by hand: names that start with the text before those that only contain it, newest first.
// "#33" finds by number and "tdm 33" by set and number. As in printsOf, and with the look of the card's front.
export function byName(lib, text, limit = 60) {
  const by = lib.search ??= index(lib), out = [], add = i => out.push({ ...print(lib, i), look: lib.front[i] });
  const n = /^\s*(?:([a-z0-9]{2,6})\s+)?(#?)\s*(\d\S*)\s*$/i.exec(text), code = n?.[1]?.toLowerCase();
  if (n && (n[2] || !code || lib.sets[code])) {
    const want = number(n[3]), set = code ? lib.codes.indexOf(code) : -1;
    for (const i of by.newest) if (out.length < limit && number(lib.nums[i]) === want && (!code || lib.set[i] === set)) add(i);
    if (out.length || n[2]) return out;
  }
  const want = plain(text);
  if (!want) return out;
  const fits = Uint8Array.from(by.names, s => s.startsWith(want) ? 2 : +s.includes(want));
  for (const how of [2, 1]) for (const i of by.newest) { if (out.length >= limit) return out; if (fits[lib.name[i]] === how) add(i); }
  return out;
}
function index(lib) {
  const key = Float64Array.from(lib.day, (d, i) => (d * 2 + ordinary(lib, i)) * 2 ** 20 + lib.m - i).sort().reverse();
  return { names: lib.names.map(plain), newest: Uint32Array.from(key, k => lib.m - k % 2 ** 20) };
}

export const inside = { verdict, entry, outline, lies, grid, straighten, sample, settle, look16, look48, numbers, votes, tally, agreement, shortPrint, candidates, around, closer, compare, UPRIGHT, EDGE, PIECES, STEP };
