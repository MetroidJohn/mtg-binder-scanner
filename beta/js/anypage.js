// Reads a page without being told what set it is from: finds its pockets, and looks up what is in each among all cards there are.
import * as R from './recognize.js';
import { findPockets } from './pockets.js';
import { findSingle } from './single.js';
import { refineByEdges } from './edges.js';
import { searchPage } from './search.js';
import { bySet } from './byset.js';
import { layPage, lies, outline } from './layout.js';

// Where a card that lies at a pose in pocket s of one map lies on another, in the same pocket or in another one.
export const moved = (s, pose, from, to, into = s) => lies(to, into, outline(from, s, pose));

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

// The page finder knows cards the size they have on a page of nine, but a single one fills most of the photo. So here it looks at a small
// copy with room around it, in which the photo's edges go on.
const SMALLER = 3;
export function findSmall({ data: d, width: w, height: h }, kinds) {
  const small = new Uint8ClampedArray(d.length).fill(255), cx = w / 2, cy = h / 2, near = (v, c, n) => Math.min(n - 1, Math.max(0, Math.round((v - c) * SMALLER + c)));
  for (let y = 0, o = 0; y < h; y++) for (let x = 0; x < w; x++, o += 4) for (let c = 0; c < 3; c++) {
    let t = 0;
    for (let j = 0; j < SMALLER; j++) for (let i = 0; i < SMALLER; i++) t += d[(near(y + j / SMALLER, cy, h) * w + near(x + i / SMALLER, cx, w)) * 4 + c];
    small[o + c] = t / SMALLER ** 2;
  }
  const f = findPockets({ data: small, width: w, height: h }, kinds, [1, 1]), [a, b, c, e, g, i, j, k, l] = f.map, X = cx * (1 - SMALLER), Y = cy * (1 - SMALLER);
  return { ...f, other: null, map: [SMALLER * a + X * j, SMALLER * b + X * k, SMALLER * c + X * l, SMALLER * e + Y * j, SMALLER * g + Y * k, SMALLER * i + Y * l, j, k, l] };
}

// img: { data: RGBA, width, height }. kinds: as readKinds of pockets.js gives them, and `card` in it, as readFinder of single.js does. grid: [pockets across, down]. lib: the open library.
// Returns { map, slots }: a map from page mm to photo pixels, and an entry per pocket as searchPage of search.js gives them.
export function readPage(img, kinds, grid, lib) {
  if (grid[0] * grid[1] === 1) return readSingle(img, kinds, lib);
  const page = firstLook(img, findPockets(img, kinds, grid), grid, lib);
  // Hardly any card known: perhaps the photo is on its side, or upside down.
  if (sure(page.slots) < 2) for (const quarters of [3, 1, 2]) {
    const other = turned(img, quarters), found = findPockets(other, kinds, grid);
    if (found.score < .5) continue; // no cards to be seen that way either
    const { map, starts, slots } = firstLook(other, found, grid, lib);
    if (sure(slots) >= 2) return closerLook(img, { map: unturned(map, quarters, img), starts, slots }, grid, lib);
  }
  return closerLook(img, page, grid, lib);
}
// A single card can lie any way round. single.js mostly finds that out by itself; if the card is not known then, it gets to see the photo
// turned, and last the page finder has a try.
function readSingle(img, kinds, lib) {
  let best = null;
  const look = (photo, map, quarters = 0) => {
    if (!map) return false;
    const [x] = searchPage(photo, map, [1, 1], lib);
    if (!best || x.status === 'sure' || x.score > best.slots[0].score) best = { map: quarters ? unturned(map, quarters, img) : map, starts: [], slots: [x] };
    return x.status === 'sure';
  };
  for (const quarters of [0, 3, 1, 2]) { const photo = quarters ? turned(img, quarters) : img; if (look(photo, findSingle(photo, kinds.card).map, quarters)) return best; }
  if (look(img, findSmall(img, kinds).map)) return best;
  return closerLook(img, best, [1, 1], lib);
}
const sure = l => l.filter(x => x.status === 'sure').length;

// A photo turned clockwise by a number of quarters, and a map onto it as a map onto the photo as it was.
export function turned({ data, width: w, height: h }, quarters) {
  const from = new Uint32Array(data.buffer, data.byteOffset, w * h), to = new Uint32Array(w * h), [W, H] = quarters % 2 ? [h, w] : [w, h];
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) to[quarters === 1 ? x * W + W - 1 - y : quarters === 2 ? w * h - 1 - i : (H - 1 - x) * W + y] = from[i];
  return { data: new Uint8ClampedArray(to.buffer), width: W, height: H };
}
export function unturned(m, quarters, { width: w, height: h }) {
  const [x, y, z] = [m.slice(0, 3), m.slice(3, 6), m.slice(6)], flip = (a, size) => a.map((v, i) => size * z[i] - v);
  return [...quarters === 1 ? [...y, ...flip(x, h)] : quarters === 2 ? [...flip(x, w), ...flip(y, h)] : [...flip(y, w), ...x], ...z];
}

function firstLook(img, found, grid, lib) {
  const page = { map: found.map, starts: found.pockets, slots: searchPage(img, found.map, grid, lib, undefined, found.pockets) };
  // The page may lie the other way that findPockets thought possible.
  if (found.other && sure(page.slots) <= page.slots.length / 3) {
    const other = { map: found.other.map, starts: [], slots: searchPage(img, found.other.map, grid, lib) };
    if (sure(other.slots) > sure(page.slots)) return other;
  }
  return page;
}

// Seen from the side, the far column of a page is easily missed, and the page then laid one column over. So if there is no sign of a card
// along one edge, the places just beyond the opposite edge are looked at, where the known cards say they are. page.starts says how sure
// findPockets is of a card in each pocket.
function further(img, page, grid, lib) {
  const [cols, rows] = grid, all = page.slots.map((_, s) => s), known = all.filter(s => page.slots[s].status === 'sure').map(s => ({ s, pose: page.slots[s].pose })); if (known.length < 2) return page;
  let lay = null;
  for (const [i, j] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
    const rim = (i, j) => all.filter(s => i ? s % cols === (i < 0 ? 0 : cols - 1) : Math.floor(s / cols) === (j < 0 ? 0 : rows - 1)), fresh = rim(i, j);
    if (rim(-i, -j).some(s => page.slots[s].status === 'sure' || page.starts[s]?.p > .3)) continue;
    const map = (lay ||= layPage(img, page.map, known)).map([i, j]), there = fresh.filter(s => { const [x, y] = R.apply(map, ...R.slotCentre(s)); return x > 0 && y > 0 && x < img.width && y < img.height; });
    const out = there.length ? searchPage(img, map, grid, lib, there, all.map(() => ({ ...lay.card, rough: true }))) : [];
    if (!out.some(x => x?.status === 'sure' && x.margin > CLEAR)) continue;
    // Every pocket is now called by the number of the one i across and j down from it
    return { map, starts: [], slots: all.map(s => { const old = s + i + j * cols, x = fresh.includes(s) ? out[s] : page.slots[old]; return !x ? { status: 'empty', look: null, score: 0, margin: 0, pose: { dx: 0, dy: 0, k: 1 }, contrast: 0, candidates: [] } : fresh.includes(s) ? x : { ...x, pose: moved(old, x.pose, page.map, map, s) }; }) };
  }
  return page;
}
const CLEAR = .15;                                    // a margin that chance hardly ever gives

function closerLook(img, seen, grid, lib) {
  const { map, starts, slots } = further(img, seen, grid, lib), page = { map, slots };
  // The pockets that are still open get another look: with the page laid along the straight edges of its cards, then in brighter light,
  // and last among the cards of the set that the page seems to be from.
  const again = (img, map, starts) => {
    const open = page.slots.flatMap((x, s) => x.status === 'sure' ? [] : [s]);
    if (open.length) searchPage(img, map, grid, lib, open, starts).forEach((x, s) => { if (x && (x.status === 'sure' || x.score > page.slots[s].score + .05)) page.slots[s] = { ...x, pose: moved(s, x.pose, map, page.map) }; });
    return sure(page.slots) < page.slots.length;
  };
  if (sure(page.slots) < page.slots.length) {
    const edges = refineByEdges(img, page.map, grid, starts);
    if (!edges.sure || again(img, edges.map)) if (sure(page.slots) || page.slots.length === 1) { const light = brighten(img); if (again(light, page.map, starts) && (!edges.sure || again(light, edges.map))) bySet(page, [img, light], lib); }
  }
  // Where nothing at all of the best guess is to be seen, there is no card. Even on a card in deep shadow there is something.
  for (const x of page.slots) if (x.status === 'check' && x.contrast < .05) Object.assign(x, { status: 'empty', look: null });
  // Where hardly anything else on the page is known, a narrow match is more likely chance.
  if (page.slots.length > 1 && sure(page.slots) < 3) for (const x of page.slots) if (x.status === 'sure' && x.margin < .15) x.status = 'check';
  return page;
}
