// Reads a page without being told what set it is from: finds its pockets, and looks up what is in each among all cards there are.
import * as R from './recognize.js';
import { findPockets } from './pockets.js';
import { refineByEdges } from './edges.js';
import { searchPage } from './search.js';
import { bySet } from './byset.js';

const inverse = ([a, b, c, d, e, f, g, h, i]) => [e * i - f * h, c * h - b * i, b * f - c * e, f * g - d * i, a * i - c * g, c * d - a * f, d * h - e * g, b * g - a * h, a * e - b * d];   // up to a factor, which a map ignores
// Where a card that lies at a pose on one map lies on another.
export function moved(s, { dx, dy, k }, from, to) {
  const [cx, cy] = R.slotCentre(s), w = R.CARD_W / 2 * k, h = R.CARD_H / 2 * k, back = inverse(to);
  const q = [[-w, -h], [w, -h], [w, h], [-w, h]].map(([x, y]) => R.apply(back, ...R.apply(from, cx + dx + x, cy + dy + y))), mid = i => q.reduce((t, p) => t + p[i], 0) / 4, side = (a, b) => Math.hypot(q[a][0] - q[b][0], q[a][1] - q[b][1]);
  return { dx: mid(0) - cx, dy: mid(1) - cy, k: (side(0, 1) + side(2, 3)) / 4 / R.CARD_W + (side(1, 2) + side(3, 0)) / 4 / R.CARD_H };
}

// Lifts what is darker than most of the photo: every spot by how dark its surroundings are, but not across a clear edge, so that the
// edge of a shadow stays where it is and what is next to it gets no halo.
const CELL = 4, REACH = 6, EDGE = .12, MOST = 8, BRIGHT = .8;   // pixels in a cell, cells around, what counts as an edge, largest gain, and which part of the photo is dark
export function brighten({ data: d, width: w, height: h }) {
  const W = Math.ceil(w / CELL), H = Math.ceil(h / CELL), sum = new Float32Array(W * H), n = new Float32Array(W * H), out = new Uint8ClampedArray(d.length);
  for (let y = 0, p = 0; y < h; y++) for (let x = 0; x < w; x++, p += 4) { const c = (y / CELL | 0) * W + (x / CELL | 0); sum[c] += Math.max(d[p], d[p + 1], d[p + 2]); n[c]++; }
  const row = (A, n, m, sx, sy) => { const O = new Float32Array(A.length); for (let j = 0; j < m; j++) for (let i = -REACH, s = 0, c = 0; i < n; i++) { if (i + REACH < n) { s += A[(i + REACH) * sx + j * sy]; c++; } if (i > REACH) { s -= A[(i - REACH - 1) * sx + j * sy]; c--; } if (i >= 0) O[i * sx + j * sy] = s / c; } return O; };
  const blur = A => row(row(A, W, H, 1, W), H, W, W, 1), log = sum.map((v, i) => Math.log(v / n[i] + 3)), mean = blur(log), spread = blur(log.map(v => v * v)).map((v, i) => v - mean[i] ** 2);
  const keep = spread.map(v => v / (v + EDGE)), a = blur(keep), b = blur(mean.map((v, i) => v * (1 - keep[i]))), light = log.map((v, i) => Math.exp(a[i] * v + b[i])), goal = Float32Array.from(light).sort()[Math.floor(light.length * BRIGHT)];
  for (let y = 0, p = 0; y < h; y++) {
    const v = Math.min(H - 1.001, Math.max(0, (y + .5) / CELL - .5)), r = v | 0, f = v - r;
    for (let x = 0; x < w; x++, p += 4) {
      const u = Math.min(W - 1.001, Math.max(0, (x + .5) / CELL - .5)), c = u | 0, e = u - c, q = r * W + c, l = (light[q] * (1 - e) + light[q + 1] * e) * (1 - f) + (light[q + W] * (1 - e) + light[q + W + 1] * e) * f, gain = Math.min(MOST, Math.max(1, goal / l));
      out[p] = d[p] * gain; out[p + 1] = d[p + 1] * gain; out[p + 2] = d[p + 2] * gain; out[p + 3] = 255;
    }
  }
  return { data: out, width: w, height: h };
}

// A single card fills most of the photo, but findPockets knows cards the size they have on a page of nine. So it looks at a small copy
// with room around it, in which the photo's edges go on.
const SMALLER = 3;
export function findSingle({ data: d, width: w, height: h }, kinds) {
  const small = new Uint8ClampedArray(d.length).fill(255), cx = w / 2, cy = h / 2, near = (v, c, n) => Math.min(n - 1, Math.max(0, Math.round((v - c) * SMALLER + c)));
  for (let y = 0, o = 0; y < h; y++) for (let x = 0; x < w; x++, o += 4) for (let c = 0; c < 3; c++) {
    let t = 0;
    for (let j = 0; j < SMALLER; j++) for (let i = 0; i < SMALLER; i++) t += d[(near(y + j / SMALLER, cy, h) * w + near(x + i / SMALLER, cx, w)) * 4 + c];
    small[o + c] = t / SMALLER ** 2;
  }
  const f = findPockets({ data: small, width: w, height: h }, kinds, [1, 1]), [a, b, c, e, g, i, j, k, l] = f.map, X = cx * (1 - SMALLER), Y = cy * (1 - SMALLER);
  return { ...f, other: null, map: [SMALLER * a + X * j, SMALLER * b + X * k, SMALLER * c + X * l, SMALLER * e + Y * j, SMALLER * g + Y * k, SMALLER * i + Y * l, j, k, l] };
}

// img: { data: RGBA, width, height }. kinds: as readKinds of pockets.js gives them. grid: [pockets across, down]. lib: the open library.
// Returns { map, slots }: a map from page mm to photo pixels, and an entry per pocket as searchPage of search.js gives them.
export function readPage(img, kinds, grid, lib) {
  const found = grid[0] * grid[1] === 1 ? findSingle(img, kinds) : findPockets(img, kinds, grid), sure = l => l.filter(x => x.status === 'sure').length;
  let page = { map: found.map, slots: searchPage(img, found.map, grid, lib, undefined, found.pockets) };
  // Hardly any card known: the page may lie the other way that findPockets thought possible.
  if (found.other && sure(page.slots) <= page.slots.length / 3) {
    const other = { map: found.other.map, slots: searchPage(img, found.other.map, grid, lib) };
    if (sure(other.slots) > sure(page.slots)) page = other;
  }
  // The pockets that are still open get another look: with the page laid along the straight edges of its cards, then in brighter light,
  // and last among the cards of the set that the page seems to be from.
  const starts = page.map === found.map ? found.pockets : [], again = (img, map, starts) => {
    const open = page.slots.flatMap((x, s) => x.status === 'sure' ? [] : [s]);
    if (open.length) searchPage(img, map, grid, lib, open, starts).forEach((x, s) => { if (x && (x.status === 'sure' || x.score > page.slots[s].score + .05)) page.slots[s] = { ...x, pose: moved(s, x.pose, map, page.map) }; });
    return sure(page.slots) < page.slots.length;
  };
  if (sure(page.slots) < page.slots.length) {
    const edges = refineByEdges(img, page.map, grid, starts);
    if (!edges.sure || again(img, edges.map)) { const light = brighten(img); if (again(light, page.map, starts) && (!edges.sure || again(light, edges.map))) bySet(page, [img, light], lib); }
  }
  // Where nothing at all of the best guess is to be seen, there is no card. Even on a card in deep shadow there is something.
  for (const x of page.slots) if (x.status === 'check' && x.contrast < .05) Object.assign(x, { status: 'empty', look: null });
  // Where hardly anything else on the page is known, a narrow match is more likely chance.
  if (page.slots.length > 1 && sure(page.slots) < 3) for (const x of page.slots) if (x.status === 'sure' && x.margin < .15) x.status = 'check';
  return page;
}
