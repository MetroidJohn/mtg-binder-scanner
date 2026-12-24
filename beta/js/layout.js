// Where the pockets of a page are, going by the cards that are known. On a slanted photo a straight-line guess from a few cards is soon
// some mm off, and a free map worse. But any view of a flat page follows from nine numbers: where its middle is in the photo (x, y), pixels
// per mm there (logarithm), how it leans back, sideways and is turned, the focal length (logarithm), and how much farther apart than on the
// map the pockets are, across and down. Fitted to a few cards they say well where the others are, also a row beyond.
// Units and maps are those of recognize.js: page mm, and a homography from page mm to photo pixels.
import * as R from './recognize.js';

const STEPS = [.5, .5, .001, .001, .001, .001, .001, .001, .001], APART = 1.036;
// How far things usually are off, in mm: a card from the middle of its pocket, its corners from where place and slant put them if the
// slant of the card is known (and if not), and a pocket of the map we have.
const LIES = 1.6, CORNER = [.8, 2.4], ROUGH = 6;
const BOX = [[-R.CARD_W / 2, -R.CARD_H / 2], [R.CARD_W / 2, -R.CARD_H / 2], [R.CARD_W / 2, R.CARD_H / 2], [-R.CARD_W / 2, R.CARD_H / 2]];
const focal = img => Math.log(.82 * Math.max(img.width, img.height));
const inverse = ([a, b, c, d, e, f, g, h, i]) => [e * i - f * h, c * h - b * i, b * f - c * e, f * g - d * i, a * i - c * g, c * d - a * f, d * h - e * g, b * g - a * h, a * e - b * d];

// The map from mm around the middle of the page to the photo.
function view([x, y, size, lean, side, turn, zoom], img) {
  const f = Math.exp(zoom), z = f / Math.exp(size), w = img.width / 2, h = img.height / 2;
  const sa = Math.sin(lean), ca = Math.cos(lean), sb = Math.sin(side), cb = Math.cos(side), sc = Math.sin(turn), cc = Math.cos(turn);
  const a = [cb * cc - sb * sa * sc, cb * sc + sb * sa * cc, -sb * ca], b = [-ca * sc, ca * cc, sa];
  return [f * a[0] + w * a[2], f * b[0] + w * b[2], x * z, f * a[1] + h * a[2], f * b[1] + h * b[2], y * z, a[2], b[2], z].map(v => v / z);
}
const middle = (p, [c, r]) => [(c - (R.COLS - 1) / 2) * R.PITCH_X * p[7], (r - (R.ROWS - 1) / 2) * R.PITCH_Y * p[8]];
const spot = s => [s % R.COLS, Math.floor(s / R.COLS)];

// The nine numbers of any map, roughly.
function numbers(H, img) {
  const f = Math.exp(focal(img)), mx = R.PAGE_W / 2, my = R.PAGE_H / 2, [x, y] = R.apply(H, mx, my), z = (H[6] * mx + H[7] * my + H[8]) * f, lim = v => Math.max(-.9, Math.min(.9, v));
  const [a, b] = [0, 1].map(i => [(H[i] - img.width / 2 * H[6 + i]) / z, (H[3 + i] - img.height / 2 * H[6 + i]) / z, H[6 + i] * f / z]), la = Math.hypot(...a), lb = Math.hypot(...b);
  return [x, y, Math.log(Math.max(la, lb) * f / APART), Math.asin(lim(b[2] / lb)), Math.asin(lim(-a[2] / la)), Math.atan2(-b[0], b[1]), focal(img), APART, APART];
}

// Everything that does not fit, each in units of how far off it usually is. Things far off count less and less.
const soft = v => 3 * Math.asinh(v / 3);
function misfit(p, { img, known, rough }) {
  const V = view(p, img), out = [];
  for (const { s, quad, size, corner } of known) {
    const [mx, my] = middle(p, spot(s)), e = BOX.map(([a, b], i) => { const [u, v] = R.apply(V, mx + a, my + b); return [(quad[i][0] - u) / size, (quad[i][1] - v) / size]; });
    const [ex, ey] = [0, 1].map(i => (e[0][i] + e[1][i] + e[2][i] + e[3][i]) / 4);
    out.push(soft(ex / LIES), soft(ey / LIES)); for (const [a, b] of e) out.push((a - ex) / corner, (b - ey) / corner);
  }
  rough.forEach(({ x, y, size }, s) => { const [u, v] = R.apply(V, ...middle(p, spot(s))); out.push(soft((u - x) / size / ROUGH), soft((v - y) / size / ROUGH)); });
  out.push((p[6] - focal(img)) / .2, (p[7] - APART) / .03, (p[8] - APART) / .03, p[3] / .6, p[4] / .25);     // cameras, binders and people are much alike
  return out;
}
const dot = (a, b) => { let t = 0; for (let i = 0; i < a.length; i++) t += a[i] * b[i]; return t; };
function solve(A, b) {
  const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) if (j !== i) { const f = M[j][i] / M[i][i]; for (let c = i; c <= n; c++) M[j][c] -= f * M[i][c]; }
  return M.map((r, i) => r[n] / r[i]);
}
// The nine numbers that fit best, by least squares downhill from p, with slopes found by trying.
function settle(p, facts) {
  let at = misfit(p, facts), cost = dot(at, at), damp = .01;
  for (let turn = 0, go = true; go && turn < 12; turn++) {
    const J = STEPS.map((h, i) => { const q = [...p]; q[i] += h; return misfit(q, facts).map((v, j) => (v - at[j]) / h); }), g = J.map(a => dot(a, at)), A = J.map(a => J.map(b => dot(a, b)));
    go = false;
    for (let n = 0; n < 6; n++, damp *= 8) {
      const d = solve(A.map((r, i) => r.map((v, j) => i === j ? v * (1 + damp) : v)), g), q = p.map((v, i) => v - d[i]), next = misfit(q, facts), c = dot(next, next);
      if (c < cost) { go = cost - c > 1e-4 * cost; p = q; at = next; cost = c; damp /= 40; break; }
    }
  }
  return { p, cost };
}

// The corners in the photo of the card of pocket s that lies at a pose on this map. Turn t, uneven size e and skew s are used if they are given.
export function outline(map, s, { dx, dy, k, t = 0, e = 0, s: skew = 0 }) {
  const [cx, cy] = R.slotCentre(s), w = R.CARD_W * k * (1 + e) / 2, h = R.CARD_H * k * (1 - e) / 2, x = cx + dx, y = cy + dy;
  const ax = w * Math.cos(t), ay = w * Math.sin(t), bx = -h * Math.sin(t + skew), by = h * Math.cos(t + skew);
  return [[x - ax - bx, y - ay - by], [x + ax - bx, y + ay - by], [x + ax + bx, y + ay + by], [x - ax + bx, y - ay + by]].map(c => R.apply(map, ...c));
}
// Photo pixels per mm of a card with these corners.
const scale = q => Math.sqrt(Math.abs(q.reduce((t, [x, y], i) => { const [u, v] = q[(i + 1) % 4]; return t + x * v - y * u; }, 0)) / 2 / R.CARD_W / R.CARD_H);

// Where the card with these corners in the photo lies in pocket s of a map: dx, dy mm from the pocket's middle, its size k, turn, uneven size, skew.
export function lies(map, s, corners) {
  const back = inverse(map), [cx, cy] = R.slotCentre(s), q = corners.map(c => R.apply(back, ...c)), across = i => (q[1][i] - q[0][i] + q[2][i] - q[3][i]) / 2, down = i => (q[3][i] - q[0][i] + q[2][i] - q[1][i]) / 2;
  const w = Math.hypot(across(0), across(1)) / R.CARD_W, h = Math.hypot(down(0), down(1)) / R.CARD_H, t = Math.atan2(across(1), across(0)), mid = i => (q[0][i] + q[1][i] + q[2][i] + q[3][i]) / 4;
  return { dx: mid(0) - cx, dy: mid(1) - cy, k: (w + h) / 2, t, e: (w - h) / (w + h), s: Math.atan2(-down(0), down(1)) - t };
}

// map: the map we have. known: [{ s, pose }], the cards that are sure, as they lie on it. Returns
// map(over): the page as these cards say it lies, or, with over = [across, down], the page that begins so many pockets further.
// card: the pose on these maps of a card right in the middle of its pocket. at(s): the pose on the old map at which that of pocket s should lie.
export function layPage(img, map, known) {
  const rough = Array.from({ length: R.POCKETS }, (_, s) => { const [x, y] = R.apply(map, ...R.slotCentre(s)); return { x, y, size: scale(outline(map, s, { dx: 0, dy: 0, k: 1 / APART })) }; });
  const facts = { img, rough, known: known.map(({ s, pose }) => { const quad = outline(map, s, pose); return { s, quad, size: scale(quad), corner: CORNER['t' in pose ? 0 : 1] }; }) };
  // With few cards known, a tilt one way looks much like the same tilt the other way.
  const start = numbers(map, img), flip = start.map((v, i) => i === 3 || i === 4 ? -v : v), { p } = [start, flip].map(q => settle(q, facts)).sort((a, b) => a.cost - b.cost)[0], V = view(p, img);
  return {
    map: (over = [0, 0]) => {
      const [x, y] = middle(p, over), mx = x - R.PITCH_X / 2 * p[7], my = y - R.PITCH_Y / 2 * p[8], H = [0, 3, 6].flatMap(i => [V[i] * p[7], V[i + 1] * p[8], V[i] * mx + V[i + 1] * my + V[i + 2]]);
      return H.map(v => v / H[8]);
    },
    card: { dx: 0, dy: 0, k: (1 / p[7] + 1 / p[8]) / 2, t: 0, e: (p[8] - p[7]) / (p[8] + p[7]), s: 0 },
    at: s => { const [mx, my] = middle(p, spot(s)); return lies(map, s, BOX.map(([a, b]) => R.apply(V, mx + a, my + b))); },
  };
}
