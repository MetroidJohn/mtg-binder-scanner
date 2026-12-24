// Straightens the map of a binder page by the straight edges of its cards.
//
// The page finder knows where single cards are, but a page seen at a slant, or with its corner pockets empty, can still be laid a few
// mm wrong. Here the page is flattened with the map we have, and every place where a card's edge should be is compared with what is
// there: long straight lines count, print and shadows mostly cancel out. One map is then fitted to all edges, to the cards the page
// finder saw, and to what a camera can do at all. Units and maps are those of rec.mjs: page mm, and a homography H from page mm to photo pixels.
import * as R from './recognize.js';

const MARGIN = 30, PPM = 2;                           // border around the flattened page in mm, and its pixels per mm
const TILT = .024, TILTS = 4;                         // lines are tried at slopes of -4 to 4 times this
const REACH = 12, WINDOW = 14;                        // how far an edge may be from where it should be, and how much around it is looked at, in mm
const TRUST = { edges: .3, card: 1.5, cap: 4, page: 12 };   // weight of the edges; how far off a seen card may be (mm), and its largest say; how far the map may bend (mm)

// How a card's edge looks from outside (first number) to inside, one number per mm: first for the step from dark to light, then for its size.
// Learned from drawn pages. The right side is the left one seen in a mirror.
const LOOK = {
  side: [0.3, 0.2, 0, 0, -0.2, 0.1, -0.1, 0, 0.3, 0.5, 0.1, 1.6, -0.1, -1.3, 0, -0.3, -0.1, 0.1, 0, 0.3, 0.5, 0, 0.3, 0.1, 0.3, 0.2, 0.1, 0, 0.3, -0.8, -0.6, -0.5, -0.2, 0, 1.1, 1.2, 1.7, 1.6, 0.9, -0.4, 3.9, 0.1, 3.6, 0.3, 2.7, 2.6, 2.9, 1.9, 1.3, 0.2, 0.2, -0.3, -1.1, -1.5, -1.3, -1.6, -1.2, -0.8],
  top: [-0.6, -0.3, -0.6, -0.2, -0.3, -0.4, 0, 0.1, 0.4, 0.7, 0.9, 1.2, 0.2, -0.5, 0.3, 0.2, 0.5, 0.3, 0.6, 0.2, 0.5, 0.1, -0.1, -0.4, -0.2, -0.1, 0, 0.1, 0.4, 0.1, -0.6, 0.2, 0.8, 0.1, 0.6, 0.8, 1, 1.4, 1, -0.2, 3, -0.3, 2.6, 0.6, 1.7, 1.8, 2.2, 2.5, 1.6, 1.1, 1.1, 1, 1, 0.9, 0.5, -0.1, -0.9, -1.7],
  bottom: [-0.2, -0.3, -0.5, -0.7, -0.8, -0.7, -0.9, -0.9, -1, -0.9, -0.7, -0.3, 0, 0.5, 0.5, 1.2, 0.1, -0.7, -0.1, -0.2, 0.1, -0.1, 0.1, -0.1, 0, -0.3, -0.6, -0.4, -0.2, 0.2, -0.2, 0, -0.1, 0.1, 0.2, 0.4, 1.2, 0.6, 0.7, 1.2, 1.5, 1.5, 1, -0.3, 2.8, -0.2, 2.6, 0.7, 1.7, 1.6, 1.6, 2.2, 1.4, 0.7, 0.4, -0.2, -0.1, 0.5],
};

const log = Float32Array.from({ length: 1024 }, (_, i) => Math.log(i / 4 + 14)), root = v => v < 0 ? -Math.sqrt(-v) : Math.sqrt(v);
const mul = (A, B) => [0, 1, 2].flatMap(i => [0, 1, 2].map(j => A[3 * i] * B[j] + A[3 * i + 1] * B[3 + j] + A[3 * i + 2] * B[6 + j]));

// ---------- pixels ----------
// The page laid flat, as the log of its brightness: shade then only adds something. Outside the photo its border is repeated, which has no edges.
function flatten(img, H) {
  const w = (R.PAGE_W + 2 * MARGIN) * PPM, h = (R.PAGE_H + 2 * MARGIN) * PPM, out = new Float32Array(w * h), d = img.data, W = img.width, mx = W - 1.01, my = img.height - 1.01;
  const at = p => log[(1.2 * d[p] + 2.36 * d[p + 1] + .44 * d[p + 2]) | 0];
  for (let j = 0; j < h; j++) {
    const y = (j + .5) / PPM - MARGIN, a = H[1] * y + H[2], b = H[4] * y + H[5], c = H[7] * y + H[8];
    for (let i = 0; i < w; i++) {
      const x = (i + .5) / PPM - MARGIN, k = 1 / (H[6] * x + c), u = Math.min(mx, Math.max(0, (H[0] * x + a) * k - .5)), v = Math.min(my, Math.max(0, (H[3] * x + b) * k - .5));
      const s = u | 0, t = v | 0, p = (t * W + s) * 4, e = u - s, f = v - t;
      out[j * w + i] = (at(p) * (1 - e) + at(p + 4) * e) * (1 - f) + (at(p + W * 4) * (1 - e) + at(p + W * 4 + 4) * e) * f;
    }
  }
  return { L: out, w, h };
}
// Mean over a square of 2r+1 pixels a side.
function blur(a, w, h, r) {
  const t = new Float32Array(a.length), o = new Float32Array(a.length), k = 1 / (2 * r + 1);
  const line = (src, dst, from, step, n) => { let s = src[from] * r; for (let i = 0; i <= r; i++) s += src[from + i * step]; for (let i = 0; i < n; i++) { dst[from + i * step] = s * k; s += src[from + Math.min(n - 1, i + r + 1) * step] - src[from + Math.max(0, i - r) * step]; } };
  for (let j = 0; j < h; j++) line(a, t, j * w, 1, w);
  for (let i = 0; i < w; i++) line(t, o, i, w, h);
  return o;
}
// Steps in brightness across upright (level = false) or level lines, measured against how busy the picture is around: a faint edge on
// empty plastic says as much as a strong one in a picture.
function steps({ L, w, h }, level) {
  const g = new Float32Array(w * h), a = new Float32Array(w * h), d = level ? w : 1;
  for (let j = 1; j < h - 1; j++) for (let i = 1; i < w - 1; i++) { const p = j * w + i, v = L[p + d] - L[p - d]; g[p] = v; a[p] = Math.abs(v); }
  const m = blur(a, w, h, 16);
  for (let p = 0; p < g.length; p++) g[p] /= a[p] + m[p] + .03;
  return g;
}

// ---------- edges ----------
// Mean step along a line, for every row (or column) of pockets, slope and place. In print the steps go both ways and cancel out.
function profiles(g, w, h, level) {
  const n = level ? h : w, out = [];
  for (let b = 0; b < (level ? R.COLS : R.ROWS); b++) {
    const mid = ((b + .5) * (level ? R.PITCH_X : R.PITCH_Y) + MARGIN) * PPM, half = ((level ? R.CARD_W : R.CARD_H) / 2 - 3) * PPM, rows = [];
    for (let t = -TILTS; t <= TILTS; t++) {
      const v = new Float32Array(n); let count = 0;
      for (let s = Math.round(mid - half); s < mid + half; s += 2, count++) {
        const by = Math.round((s + .5 - mid) * t * TILT), lo = Math.max(0, -by), hi = Math.min(n, n - by);
        if (level) for (let i = lo; i < hi; i++) v[i] += g[(i + by) * w + s]; else for (let i = lo, q = s * w + by; i < hi; i++) v[i] += g[q + i];
      }
      rows.push(v.map(x => x / count));
    }
    out.push(rows);
  }
  return out;
}
// How well each place of a profile fits the look of an edge; z = -1: seen in a mirror.
function compare(v, look, z) {
  const n = v.length, a = new Float32Array(n), out = new Float32Array(n), size = 2 * WINDOW + 1;
  for (let i = 1; i < n; i++) a[i] = root((v[i] + v[i - 1]) / 2) * z;
  for (let i = 0; i < n; i++) { let t = 0; for (let k = 0; k < size; k++) { const x = a[i + z * PPM * (k - WINDOW)] || 0; t += x * look[k] + Math.abs(x) * look[size + k]; } out[i] = t; }
  return out;
}
// Per card edge a table over slope and shift (half mm): log of how much likelier the edge is there than anywhere in reach. No single
// edge can say more than "certainly not here" (log .05), so a wrong one does little harm.
function edgeTables(flat) {
  const out = [], n = 4 * REACH + 1;
  for (const level of [false, true]) {
    const prof = profiles(steps(flat, level), flat.w, flat.h, level);
    for (const side of [-1, 1]) {
      const fit = prof.map(rows => rows.map(v => compare(v, level ? side < 0 ? LOOK.top : LOOK.bottom : LOOK.side, level ? 1 : -side)));
      for (let s = 0; s < R.POCKETS; s++) {
        const [cx, cy] = R.slotCentre(s), x = level ? cx : cx + side * R.CARD_W / 2, y = level ? cy + side * R.CARD_H / 2 : cy;
        const rows = fit[level ? s % R.COLS : Math.floor(s / R.COLS)], from = Math.round(((level ? y : x) + MARGIN - REACH) * PPM), T = new Float32Array((2 * TILTS + 1) * n); let top = -1e9, sum = 0;
        rows.forEach((v, t) => { for (let i = 0; i < n; i++) top = Math.max(top, T[t * n + i] = v[from + i]); });
        for (let i = 0; i < T.length; i++) sum += T[i] = Math.exp(T[i] - top);
        for (let i = 0; i < T.length; i++) T[i] *= .95 * T.length / sum;
        // Sharp and blurred view together: the sharp one is exact, the blurred one leads to it from further off.
        const S = new Float32Array(T.length);
        for (let t = 0; t <= 2 * TILTS; t++) for (let i = 0; i < n; i++) {
          const mean = (r, q) => { let a = 0, c = 0; for (let j = Math.max(0, t - q); j <= Math.min(2 * TILTS, t + q); j++) for (let k = Math.max(0, i - r); k <= Math.min(n - 1, i + r); k++, c++) a += T[j * n + k]; return a / c; };
          S[t * n + i] = (Math.log(mean(1, 0) + .05) + Math.log(mean(3, 1) + .05)) / 2;
        }
        out.push({ level, x: x - R.PAGE_W / 2, y: y - R.PAGE_H / 2, S });
      }
    }
  }
  return out;
}

// ---------- one map for all ----------
// The correction is eight numbers, each the mm it moves the rim of the page: shift, stretch and lean in x, the same in y, and the two of
// perspective. As a map C it takes a pocket, counted from the middle of the page, to where it is on the page as laid out now.
const correction = p => { const X = R.PAGE_W / 2, Y = R.PAGE_H / 2; return [1 + p[1] / X, p[2] / Y, p[0], p[4] / X, 1 + p[5] / Y, p[3], p[6] / X / X, p[7] / Y / Y, 1]; };
const onPage = (H, C) => { const X = R.PAGE_W / 2, Y = R.PAGE_H / 2, M = mul(mul(H, [1, 0, X, 0, 1, Y, 0, 0, 1]), mul(C, [1, 0, -X, 0, 1, -Y, 0, 0, 1])); return M.map(v => v / M[8]); };

function edgeScore(tables, C) {
  const n = 4 * REACH + 1; let sum = 0;
  for (const { level, x, y, S } of tables) {
    const h = level ? R.CARD_W / 2 - 3 : R.CARD_H / 2 - 3, ax = level ? x - h : x, ay = level ? y : y - h, bx = level ? x + h : x, by = level ? y : y + h;
    const v = 1 / (C[6] * ax + C[7] * ay + 1), w = 1 / (C[6] * bx + C[7] * by + 1), x1 = (C[0] * ax + C[1] * ay + C[2]) * v, y1 = (C[3] * ax + C[4] * ay + C[5]) * v, x2 = (C[0] * bx + C[1] * by + C[2]) * w, y2 = (C[3] * bx + C[4] * by + C[5]) * w;
    const slope = level ? (y2 - y1) / (x2 - x1) : (x2 - x1) / (y2 - y1), off = level ? y1 + slope * (x - x1) - y : x1 + slope * (y - y1) - x, u = (off + REACH) * 2;
    if (!(u >= 0 && u < n - 1.001)) { sum -= 3; continue; }
    const t = Math.min(2 * TILTS - .001, Math.max(0, slope / TILT + TILTS)), i = u | 0, j = t | 0, f = u - i, q = t - j, o = j * n + i;
    sum += (S[o] * (1 - f) + S[o + 1] * f) * (1 - q) + (S[o + n] * (1 - f) + S[o + n + 1] * f) * q;
  }
  return sum;
}
// Cards the page finder saw should lie in their pockets. One that sticks out of its pocket soon stops pulling.
function cardScore(cards, C) {
  let sum = 0;
  for (const { x, y, dx, dy, p } of cards) {
    const w = 1 / (C[6] * x + C[7] * y + 1), a = (C[0] * x + C[1] * y + C[2]) * w - x - dx, b = (C[3] * x + C[4] * y + C[5]) * w - y - dy;
    sum -= p * TRUST.cap * (1 - Math.exp(-(a * a + b * b) / 2 / TRUST.card ** 2 / TRUST.cap));
  }
  return sum;
}
// In a photo of a flat page the two directions of the page are square to each other and of one scale. Whatever the focal length, that rules out
// most wrong perspectives. 0 for a perfect view, less for others; bounded, as a cropped photo follows other rules.
const FOCAL = [.65, .72, .8, .9, 1, 1.1];             // focal length as a share of the photo's longer side
function cameraScore(H, w, h) {
  const g = H[6], k = H[7], a = H[0] - w / 2 * g, b = H[3] - h / 2 * g, c = H[1] - w / 2 * k, d = H[4] - h / 2 * k; let best = 1e9;
  for (const f of FOCAL) {
    const F = 1 / (f * Math.max(w, h)) ** 2, A = (a * a + b * b) * F + g * g, B = (c * c + d * d) * F + k * k, scale = Math.log(A / B) / 2 / .03, square = ((a * c + b * d) * F + g * k) / Math.sqrt(A * B) / .015;
    best = Math.min(best, (scale * scale + square * square) / 2);
  }
  return best < 9 ? -best : -9 - Math.log(best - 8);
}
// Climbs from "no correction" by one or two of the numbers at a time, in ever smaller steps.
const MOVES = [...Array.from({ length: 8 }, (_, i) => [[i, 1]]), [[2, 1], [4, -1]], [[2, 1], [4, 1]], [[1, 1], [5, 1]], [[0, 1], [6, 1]], [[0, -1], [6, 1]], [[3, 1], [7, 1]], [[3, -1], [7, 1]]];
function climb(value) {
  let p = Array(8).fill(0), best = value(p);
  for (const step of [2, 1, .5, .25]) for (let turn = 0, any = true; any && turn < 20; turn++) {
    any = false;
    for (const m of MOVES) for (const z of [step, -step]) { const q = [...p]; for (const [i, k] of m) q[i] += z * k; const v = value(q); if (v > best + 1e-4) { best = v; p = q; any = true; } }
  }
  return p;
}

// img: { data: RGBA, width, height }, 1280 pixels on the longest side. H: the map we have. grid: [pockets across, pockets down].
// pockets: what findPockets says of each pocket on that map: p, how sure a card is there, and dx, dy, its place off the pocket's centre in mm.
// map: the better map, or H itself when the edges do not clearly ask for another one. score: how well the edges fit H or the new map (log, 0: no
// better than anywhere; pages usually get 1 to 2.5). moved: the largest shift of a pocket's centre, in mm. sure: whether map is a new one.
export const GAIN = .03, LEAST = .5;                  // by how much the score must rise, and to what at least
export function refineByEdges(img, H, grid = [3, 3], pockets = []) {
  R.setGrid(grid);
  const tables = edgeTables(flatten(img, H)), X = R.PAGE_W / 2, Y = R.PAGE_H / 2, still = Array(8).fill(0), centres = Array.from({ length: R.POCKETS }, (_, s) => { const [x, y] = R.slotCentre(s); return [x - X, y - Y]; });
  const cards = pockets.flatMap((c, s) => c.p < .3 ? [] : [{ ...c, x: centres[s][0], y: centres[s][1] }]), edges = p => edgeScore(tables, correction(p)) / tables.length;
  const p = climb(q => { const C = correction(q); return TRUST.edges * edgeScore(tables, C) + cardScore(cards, C) + cameraScore(onPage(H, C), img.width, img.height) - q.reduce((t, v) => t + (v / TRUST.page) ** 2 / 2, 0); });
  // The camera and the cards alone may not move the page: without better edges it stays as it was.
  const before = edges(still), score = edges(p), sure = score > LEAST && score > before + GAIN;
  if (!sure) return { map: H, score: before, moved: 0, sure };
  const C = correction(p);
  return { map: onPage(H, C), score, moved: Math.max(...centres.map(([x, y]) => { const [a, b] = R.apply(C, x, y); return Math.hypot(a - x, b - y); })), sure };
}
