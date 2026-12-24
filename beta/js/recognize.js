// Recognition engine. Pure functions on raw pixels, shared by the browser worker and the Node tests.
//
// Units: "page mm" puts (0,0) at the top-left of the pocket grid. A homography H maps page mm
// to photo pixels. Cards are matched on artwork, never on the tiny collector number.

export const CARD_W = 63, CARD_H = 88;
export const PITCH_X = 67, PITCH_Y = 92;            // distance between pocket centres
// Pockets on a page: 3 across and 3 down unless setGrid says otherwise.
export let COLS = 3, ROWS = 3, POCKETS = 9, PAGE_W = PITCH_X * 3, PAGE_H = PITCH_Y * 3;
export function setGrid([cols, rows] = [3, 3]) {
  COLS = cols; ROWS = rows; POCKETS = cols * rows; PAGE_W = PITCH_X * cols; PAGE_H = PITCH_Y * rows;
}
const MARGIN = 26, PPM = 2;                         // border around the page, and working pixels per mm
const FX = 16, FY = 22, CX = 8, CY = 11;            // fine and coarse descriptor grids
export const FINE = FX * FY * 3, COARSE = CX * CY * 3;

export const slotCentre = (s, cols = COLS) => [(s % cols + .5) * PITCH_X, (Math.floor(s / cols) + .5) * PITCH_Y];

// ---------- geometry ----------
export const apply = (H, x, y) => {
  const w = H[6] * x + H[7] * y + H[8];
  return [(H[0] * x + H[1] * y + H[2]) / w, (H[3] * x + H[4] * y + H[5]) / w];
};

function solve(A, b) {
  const n = b.length;
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r;
    if (Math.abs(A[p][i]) < 1e-12) return null;
    [A[i], A[p]] = [A[p], A[i]]; [b[i], b[p]] = [b[p], b[i]];
    for (let r = i + 1; r < n; r++) {
      const f = A[r][i] / A[i][i];
      if (!f) continue;
      for (let c = i; c < n; c++) A[r][c] -= f * A[i][c];
      b[r] -= f * b[i];
    }
  }
  for (let i = n - 1; i >= 0; i--) {
    for (let c = i + 1; c < n; c++) b[i] -= A[i][c] * b[c];
    b[i] /= A[i][i];
  }
  return b;
}

// Least-squares map from page-mm points to photo points; affine unless `projective`.
export function fitMap(src, dst, projective) {
  const n = projective ? 8 : 6, S = 1 / PAGE_H;
  const D = 1 / Math.max(1, ...dst.flat().map(Math.abs));
  const A = Array.from({ length: n }, () => new Float64Array(n)), b = new Float64Array(n);
  const add = (row, v) => { for (let i = 0; i < n; i++) { b[i] += row[i] * v; for (let j = 0; j < n; j++) A[i][j] += row[i] * row[j]; } };
  src.forEach(([x0, y0], i) => {
    const x = x0 * S, y = y0 * S, u = dst[i][0] * D, v = dst[i][1] * D;
    add([x, y, 1, 0, 0, 0, -u * x, -u * y], u);
    add([0, 0, 0, x, y, 1, -v * x, -v * y], v);
  });
  const h = solve(A, b);
  if (!h) return null;
  const g = projective ? h[6] : 0, k = projective ? h[7] : 0;
  return [h[0] * S / D, h[1] * S / D, h[2] / D, h[3] * S / D, h[4] * S / D, h[5] / D, g * S, k * S, 1];
}

export const cornersToMap = q => fitMap([[0, 0], [PAGE_W, 0], [PAGE_W, PAGE_H], [0, PAGE_H]], q, true);

// Page centred in the photo, filling `fill` of whichever dimension is tighter.
export function defaultMap(w, h, fill = .94) {
  const s = fill * Math.min(w / PAGE_W, h / PAGE_H);
  return [s, 0, (w - s * PAGE_W) / 2, 0, s, (h - s * PAGE_H) / 2, 0, 0, 1];
}

// ---------- pixels ----------
// Integral image, so the average colour of any box costs four lookups.
export function integral(px, w, h, ch = 4) {
  const W = w + 1, I = new Float64Array(W * (h + 1) * 3);
  for (let y = 0; y < h; y++) {
    let r = 0, g = 0, b = 0;
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * ch, o = ((y + 1) * W + x + 1) * 3, u = o - W * 3;
      r += px[p]; g += px[p + 1]; b += px[p + 2];
      I[o] = I[u] + r; I[o + 1] = I[u + 1] + g; I[o + 2] = I[u + 2] + b;
    }
  }
  return { I, w, h };
}

function warpPage(img, H) {
  const w = Math.round((PAGE_W + 2 * MARGIN) * PPM), h = Math.round((PAGE_H + 2 * MARGIN) * PPM);
  const out = new Float32Array(w * h * 3), d = img.data;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const [u, v] = apply(H, (x + .5) / PPM - MARGIN, (y + .5) / PPM - MARGIN);
    const o = (y * w + x) * 3, fx = u - .5, fy = v - .5;
    if (!(fx >= 0 && fy >= 0 && fx < img.width - 1 && fy < img.height - 1)) continue;
    const x0 = fx | 0, y0 = fy | 0, a = fx - x0, b = fy - y0;
    const p = (y0 * img.width + x0) * 4, q = p + img.width * 4;
    for (let c = 0; c < 3; c++)
      out[o + c] = (d[p + c] * (1 - a) + d[p + 4 + c] * a) * (1 - b) + (d[q + c] * (1 - a) + d[q + 4 + c] * a) * b;
  }
  return integral(out, w, h, 3);
}

// Average colour of a gx by gy grid of cells.
export function cells(int, x0, y0, bw, bh, gx, gy, out) {
  const { I, w, h } = int, W = w + 1;
  const clamp = (v, m) => v < 0 ? 0 : v > m ? m : v;
  for (let j = 0; j < gy; j++) {
    const ya = clamp(Math.round(y0 + bh * j / gy), h - 1), yb = Math.max(ya + 1, clamp(Math.round(y0 + bh * (j + 1) / gy), h));
    for (let i = 0; i < gx; i++) {
      const xa = clamp(Math.round(x0 + bw * i / gx), w - 1), xb = Math.max(xa + 1, clamp(Math.round(x0 + bw * (i + 1) / gx), w));
      const n = (xb - xa) * (yb - ya), o = (j * gx + i) * 3;
      const A = (ya * W + xa) * 3, B = (ya * W + xb) * 3, C = (yb * W + xa) * 3, E = (yb * W + xb) * 3;
      for (let c = 0; c < 3; c++) out[o + c] = (I[E + c] - I[B + c] - I[C + c] + I[A + c]) / n;
    }
  }
  return out;
}

// Lighting-proof descriptor of a grid of cell colours. Working in logs turns shading and colour casts
// into offsets; taking away most of the local average then removes shadows and soft glare.
const tmpA = new Float32Array(1024), tmpB = new Float32Array(1024);
export function describe(raw, gx, gy, weight, out) {
  const n = gx * gy, R = gx > 10 ? 3 : 2, L = v => Math.log(v + 14), W = gx + 1;
  for (let i = 0; i < n; i++) {
    const r = L(raw[i * 3]), g = L(raw[i * 3 + 1]), b = L(raw[i * 3 + 2]);
    out[i * 3] = .3 * r + .59 * g + .11 * b; out[i * 3 + 1] = r - g; out[i * 3 + 2] = b - g;
  }
  for (let c = 0; c < 3; c++) {
    tmpA.fill(0, 0, W * (gy + 1));
    for (let y = 0; y < gy; y++) for (let x = 0, t = 0; x < gx; x++) { t += out[(y * gx + x) * 3 + c]; tmpA[(y + 1) * W + x + 1] = tmpA[y * W + x + 1] + t; }
    let m = 0, v = 0;
    for (let y = 0; y < gy; y++) for (let x = 0; x < gx; x++) {
      const a = Math.max(0, x - R), b = Math.min(gx, x + R + 1), d = Math.max(0, y - R), e = Math.min(gy, y + R + 1);
      const mean = (tmpA[e * W + b] - tmpA[d * W + b] - tmpA[e * W + a] + tmpA[d * W + a]) / ((b - a) * (e - d));
      m += tmpB[y * gx + x] = out[(y * gx + x) * 3 + c] - .8 * mean;
    }
    m /= n;
    for (let i = 0; i < n; i++) v += (tmpB[i] - m) ** 2;
    const k = (c ? .6 : 1) / (Math.sqrt(v / n) + .04);
    for (let i = 0; i < n; i++) out[i * 3 + c] = Math.max(-2.5, Math.min(2.5, (tmpB[i] - m) * k));
  }
  if (weight) weigh(out, weight);
  return out;
}
function weigh(v, weight) {
  let l = 0;
  for (let i = 0; i < v.length; i++) { v[i] *= weight[i]; l += v[i] * v[i]; }
  l = 1 / Math.sqrt(l || 1);
  for (let i = 0; i < v.length; i++) v[i] *= l;
}

// ---------- reference index ----------
// Fingerprint of one reference image: 1056 bytes, cached on the phone in place of the picture.
export function fingerprint(img) {
  return Uint8Array.from(cells(integral(img.data, img.width, img.height), 0, 0, img.width, img.height, FX, FY, new Float32Array(FINE)), Math.round);
}

// entries: [{ card: position in set order, fp }]. A double-faced card has one entry per face.
export function buildIndex(entries) {
  const n = entries.length, fine = new Float32Array(n * FINE), coarse = new Float32Array(n * COARSE), small = new Float32Array(COARSE);
  entries.forEach(({ fp }, k) => {
    for (let j = 0; j < CY; j++) for (let i = 0; i < CX; i++) for (let c = 0; c < 3; c++) {
      const p = (2 * j * FX + 2 * i) * 3 + c;
      small[(j * CX + i) * 3 + c] = (fp[p] + fp[p + 3] + fp[p + FX * 3] + fp[p + FX * 3 + 3]) / 4;
    }
    describe(fp, FX, FY, null, fine.subarray(k * FINE, (k + 1) * FINE));
    describe(small, CX, CY, null, coarse.subarray(k * COARSE, (k + 1) * COARSE));
  });
  // Cells that look alike on every card (borders, text box) say little, so weight by spread across the set.
  const spread = (a, d) => {
    const m = new Float64Array(d), v = new Float64Array(d);
    for (let i = 0; i < a.length; i++) m[i % d] += a[i] / n;
    for (let i = 0; i < a.length; i++) v[i % d] += (a[i] - m[i % d]) ** 2 / n;
    const w = Float32Array.from(v, Math.sqrt);
    for (let k = 0; k < n; k++) weigh(a.subarray(k * d, (k + 1) * d), w);
    return w;
  };
  return { n, card: Int32Array.from(entries, e => e.card), wF: spread(fine, FINE), wC: spread(coarse, COARSE), fine, coarse };
}

const dot = (a, b, o, d) => {
  let s0 = 0, s1 = 0, s2 = 0, s3 = 0;
  for (let i = 0; i < d; i += 4) { s0 += a[i] * b[o + i]; s1 += a[i + 1] * b[o + i + 1]; s2 += a[i + 2] * b[o + i + 2]; s3 += a[i + 3] * b[o + i + 3]; }
  return s0 + s1 + s2 + s3;
};

// ---------- matching ----------
const range = (r, step) => { const a = []; for (let v = -r; v <= r + 1e-6; v += step) a.push(v); return a; };

// Try small shifts and sizes around a pocket; keep each reference's best score and pose.
function search(page, index, s, level, shifts, scales, only, ox = 0, oy = 0) {
  const coarse = level === 'coarse', gx = coarse ? CX : FX, gy = coarse ? CY : FY, d = coarse ? COARSE : FINE;
  const ref = coarse ? index.coarse : index.fine, weight = coarse ? index.wC : index.wF;
  const raw = new Float32Array(d), q = new Float32Array(d), [cx, cy] = slotCentre(s);
  const score = new Float32Array(index.n).fill(-1), pose = new Array(index.n);
  const list = only || Array.from({ length: index.n }, (_, i) => i);
  for (const k of scales) for (const sy of shifts) for (const sx of shifts) {
    const dx = ox + sx, dy = oy + sy;
    const w = CARD_W * k, h = CARD_H * k;
    cells(page, (cx + dx - w / 2 + MARGIN) * PPM, (cy + dy - h / 2 + MARGIN) * PPM, w * PPM, h * PPM, gx, gy, raw);
    describe(raw, gx, gy, weight, q);
    const p = { dx, dy, k };
    for (const r of list) { const v = dot(q, ref, r * d, d); if (v > score[r]) { score[r] = v; pose[r] = p; } }
  }
  return { score, pose };
}

function rank(index, { score, pose }, list) {
  const best = new Map();
  for (const r of list || score.keys()) {
    const c = index.card[r], b = best.get(c);
    if (!b || score[r] > b.score) best.set(c, { card: c, ref: r, score: score[r], pose: pose[r] });
  }
  return [...best.values()].sort((a, b) => b.score - a.score);
}

const box = (s, { dx, dy, k }) => {
  const [cx, cy] = slotCentre(s), w = CARD_W * k / 2, h = CARD_H * k / 2;
  return [[cx + dx - w, cy + dy - h], [cx + dx + w, cy + dy - h], [cx + dx + w, cy + dy + h], [cx + dx - w, cy + dy + h]];
};
const IDEAL = { dx: 0, dy: 0, k: 1 };

// The largest group of slots whose matches agree on one placement of the grid.
export function consensus(hits, tol) {
  let best = [], bestW = 0;
  for (const a of hits) {
    const [ax, ay] = slotCentre(a.s);
    const group = hits.filter(b => {
      const [bx, by] = slotCentre(b.s);
      const ex = a.pose.dx + (a.pose.k - 1) * (bx - ax), ey = a.pose.dy + (a.pose.k - 1) * (by - ay);
      const reach = 1 + Math.hypot(bx - ax, by - ay) / 90;
      return Math.hypot(b.pose.dx - ex, b.pose.dy - ey) < tol * reach && Math.abs(b.pose.k - a.pose.k) < .13;
    });
    const w = group.reduce((t, g) => t + g.score, 0);
    if (w > bestW) { best = group; bestW = w; }
  }
  return best;
}

function align(img, index, H, rounds) {
  let group = [];
  for (const r of rounds) {
    const page = warpPage(img, H), hits = [];
    for (let s = 0; s < POCKETS; s++) {
      const top = rank(index, search(page, index, s, 'coarse', range(r.reach, r.step), r.scales));
      if (top[0].score > .4) hits.push({ s, ...top[0] });
    }
    group = consensus(hits, r.tol);
    if (!group.length) return { H, group };
    const src = [], dst = [];
    for (const g of group) box(g.s, IDEAL).forEach((p, i) => { src.push(p); dst.push(apply(H, ...box(g.s, g.pose)[i])); });
    const rows = new Set(group.map(g => Math.floor(g.s / COLS))), cols = new Set(group.map(g => g.s % COLS));
    const next = group.length > 1 && fitMap(src, dst, group.length >= 5 && rows.size > 1 && cols.size > 1);
    if (next) H = next;
    else {
      const { dx, dy, k } = group[0].pose, [cx, cy] = slotCentre(group[0].s);
      const M = [k, 0, cx + dx - k * cx, 0, k, cy + dy - k * cy];
      H = [0, 1, 2].flatMap(i => [H[3 * i] * k, H[3 * i + 1] * k, H[3 * i] * M[2] + H[3 * i + 1] * M[5] + H[3 * i + 2]]);
    }
  }
  return { H, group };
}

// Slide a card-shaped window over the whole photo to find cards wherever the page happens to be.
function findCards(img, index) {
  const int = integral(img.data, img.width, img.height), raw = new Float32Array(COARSE), q = new Float32Array(COARSE), hits = [];
  const side = Math.min(img.width, img.height);
  for (let w = side * (POCKETS > 9 ? .115 : .15); w < side * .33; w *= 1.16) {
    const h = w * CARD_H / CARD_W, st = w * .115;
    for (let y = -h * .1; y + h * .9 < img.height; y += st) for (let x = -w * .1; x + w * .9 < img.width; x += st) {
      cells(int, x, y, w, h, CX, CY, raw);
      describe(raw, CX, CY, index.wC, q);
      let best = 0;
      for (let r = 0; r < index.n; r++) { const v = dot(q, index.coarse, r * COARSE, COARSE); if (v > best) best = v; }
      if (best > .4) hits.push({ x: x + w / 2, y: y + h / 2, w, score: best });
    }
  }
  hits.sort((a, b) => b.score - a.score);
  const keep = [];
  for (const t of hits) if (keep.length < 24 && keep.every(k => Math.abs(k.x - t.x) > .5 * k.w || Math.abs(k.y - t.y) > .7 * k.w)) keep.push(t);
  return keep;
}

// Placements of the pocket grid that best explain the cards found, best first.
function placeGrid(hits) {
  const out = [];
  for (const a of hits.slice(0, 12)) for (let s = 0; s < POCKETS; s++) {
    const k = a.w / CARD_W, [ax, ay] = slotCentre(s), src = [], dst = [];
    let total = 0;
    for (let t = 0; t < POCKETS; t++) {
      const [bx, by] = slotCentre(t), x = a.x + (bx - ax) * k, y = a.y + (by - ay) * k, reach = (t === s ? .1 : .35) * a.w;
      const m = hits.filter(b => Math.hypot(b.x - x, b.y - y) < reach && Math.abs(Math.log(b.w / a.w)) < .3).sort((p, r) => r.score - p.score)[0];
      if (!m) continue;
      total += m.score; src.push([bx, by]); dst.push([m.x, m.y]);
    }
    const H = [k, 0, a.x - ax * k, 0, k, a.y - ay * k, 0, 0, 1];
    const cols = new Set(src.map(p => p[0])).size, rows = new Set(src.map(p => p[1])).size;
    out.push({ total, H: (src.length >= 4 && cols > 1 && rows > 1 && fitMap(src, dst, src.length >= 7)) || H });
  }
  // Keep a few that differ by at least half a pocket.
  const keep = [], mid = H => apply(H, PAGE_W / 2, PAGE_H / 2);
  for (const g of out.sort((a, b) => b.total - a.total)) {
    const [x, y] = mid(g.H);
    if (keep.length < 4 && keep.every(k => Math.hypot(mid(k.H)[0] - x, mid(k.H)[1] - y) > 30 * (g.H[0] / g.H[8]))) keep.push(g);
  }
  return keep;
}

const NEAR = [
  { reach: 12, step: 4, scales: [.88, .96, 1.04, 1.12], tol: 9 },
  { reach: 8, step: 4, scales: [.94, 1, 1.06], tol: 7 },
];

export const LIMITS = { sure: .6, margin: .1, inOrder: .5, orderMargin: .11, maybe: .4, bonus: .1, layers: 8 };

// Which card belongs in the first pocket? Every recognised card votes with its score. Empty pockets
// are see-through, so a card one or more whole pages later (9, 18, 27... places) is the matching pocket of a page further back,
// and supports the same answer at slightly less weight. Pages usually start at 1, 10, 19..., and
// `next` is the page after the one scanned last. `sure` is false when another answer is nearly as good,
// which happens when a set prints the same art under two numbers.
function findStart(ranked, next) {
  const votes = ranked.map((r, s) => new Map(r[0].score < .42 ? [] : r.filter(t => t.score > r[0].score - .06).slice(0, 4).map(t => [t.card - s, t.score])));
  const found = [];
  for (const o of new Set(votes.flatMap(v => [...v.keys()]))) {
    if (o < 0) continue;
    let total = 0;
    for (const v of votes) for (let k = 0; k <= LIMITS.layers; k++) if (v.has(o + POCKETS * k)) { total += v.get(o + POCKETS * k) * (k ? .9 : 1); break; }
    if (total > 1.7) found.push({ start: o, total: total + (o % POCKETS ? 0 : .3) + (o === next ? .5 : 0) });
  }
  found.sort((a, b) => b.total - a.total);
  return { start: found[0]?.start ?? null, sure: found.length < 2 || found[0].total - found[1].total > .4 };
}

// img: { data: RGBA, width, height }.
// opts.grid: [pockets across, pockets down]. opts.map: known page position as a homography. opts.start: set position of the first pocket, if known.
// opts.next: the first pocket we would expect if pages are scanned in order.
export function recognizePage(img, index, opts = {}) {
  setGrid(opts.grid);
  const starts = opts.map ? [opts.map] : placeGrid(findCards(img, index)).map(g => g.H);
  if (!starts.length) starts.push(defaultMap(img.width, img.height));
  const look = H => {
    const page = warpPage(img, H);
    const all = [...Array(POCKETS).keys()].map(s => rank(index, search(page, index, s, 'coarse', range(10, 10 / 3), [.94, 1, 1.06])));
    return { H, page, all, total: all.reduce((t, r) => t + Math.max(0, r[0].score - .4), 0) };
  };
  let best = null, view = null;
  for (const H of starts) {
    const a = align(img, index, H, NEAR), v = look(a.H);
    if (!view || v.total > view.total) { best = a; view = v; }
    if (view.all.filter(r => r[0].score > .5).length >= POCKETS * 2 / 3) break;
  }
  // A steep photo can lock on one row or column off. Slide the grid by a pocket and keep the better fit,
  // leaning towards a page that starts at 1, 10, 19...
  const fit = v => { const { start } = findStart(v.all, opts.next); return v.total + (start !== null && start % POCKETS === 0 ? .4 : 0); };
  const line = (n, f) => Array.from({ length: n }, (_, i) => f(i));
  if (!opts.map) for (let turn = 0; turn < 2; turn++) {
    const weak = [[0, -1, line(COLS, i => (ROWS - 1) * COLS + i)], [0, 1, line(COLS, i => i)], [-1, 0, line(ROWS, i => i * COLS + COLS - 1)], [1, 0, line(ROWS, i => i * COLS)]].filter(([, , edge]) => edge.filter(s => view.all[s][0].score < .65).length >= edge.length - 1);
    const moved = weak.map(([i, j]) => {
      const H = view.H, x = i * PITCH_X, y = j * PITCH_Y, c = [0, 3, 6].map(o => H[o] * x + H[o + 1] * y + H[o + 2]);
      return look([H[0], H[1], c[0], H[3], H[4], c[1], H[6], H[7], c[2]].map(v => v / c[2]));
    }).sort((a, b) => fit(b) - fit(a))[0];
    if (!moved || fit(moved) <= fit(view) + .1) break;
    best = align(img, index, moved.H, NEAR.slice(1));
    view = look(best.H);
  }
  const { page, all } = view, near = all.map(r => r.slice(0, 24));
  const around = (s, list, { dx, dy, k }) => rank(index, search(page, index, s, 'fine', range(3, 1), [k * .97, k, k * 1.03], list, dx, dy), list);
  let ranked = near.map((n, s) => around(s, n.map(t => t.ref), n[0].pose));
  const { start, sure } = opts.start != null ? { start: opts.start, sure: true } : findStart(ranked, opts.next);
  if (start !== null) ranked = ranked.map((r, s) => {
    // Compare this pocket's own card, and those directly behind it, at the position each fits best.
    const line = new Set(Array.from({ length: LIMITS.layers + 1 }, (_, k) => start + s + POCKETS * k)), byCard = new Map(r.map(t => [t.card, t]));
    for (const t of all[s]) if (line.has(t.card)) {
      const refs = [...index.card.keys()].filter(k => index.card[k] === t.card), [u] = around(s, refs, t.pose);
      if (!byCard.has(t.card) || byCard.get(t.card).score < u.score) byCard.set(t.card, u);
    }
    return [...byCard.values()].sort((a, b) => b.score - a.score);
  });
  return { map: best.H, aligned: best.group.length, start, startSure: sure, slots: ranked.map((r, s) => {
    const d = decide(r, start === null ? null : start + s);
    return !sure && (d.status === 'sure' || d.status === 'behind') ? { ...d, status: 'check', card: d.card ?? d.behind, behind: null } : d;
  }) };
}

// sure: record it. check: ask. behind: pocket is empty and shows a later page through it. empty: nothing there.
function decide(r, want) {
  const L = LIMITS, layer = c => want === null || c < want || (c - want) % POCKETS ? -1 : (c - want) / POCKETS;
  const c = r.map(t => { const k = layer(t.card), ok = k >= 0 && k <= L.layers; return { ...t, k: ok ? k : -1, rank: t.score + (ok ? L.bonus - .02 * k : 0) }; }).sort((a, b) => b.rank - a.rank);
  const top = c[0], margin = top.rank - (c[1]?.rank ?? 0);
  const fits = top.k >= 0 && top.score >= L.inOrder && margin >= L.orderMargin;
  let status = 'empty';
  if (fits) status = top.k ? 'behind' : 'sure';
  else if (top.score >= L.sure && margin >= L.margin) status = want === null ? 'sure' : 'check';
  else if (top.score >= L.maybe) status = 'check';
  return { status, card: status === 'sure' || status === 'check' ? top.card : null, behind: status === 'behind' ? top.card : null,
    expected: want, score: top.score, margin, pose: top.pose, candidates: c.slice(0, 6).map(t => ({ card: t.card, score: t.score })) };
}
