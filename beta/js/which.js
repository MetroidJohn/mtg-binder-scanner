// Which printing is it? The same picture in the same frame often came out in several sets. What differs is small: the set symbol,
// the number and set code, the year, now and then the wording. This lays the official pictures of the printings over the photo of
// the card, softens them as much as the photo is soft, and compares only the places where the printings are not the same.
// No dependencies. Works on brightness only, on small planes { a: Float32Array, w, h }.
//
// The frame: every card is looked at as a picture of W by H pixels. A map (nine numbers) takes frame points to pixels.
const W = 244, H = 340, CARD_W = 63, CARD_H = 88, PITCH_X = 67, PITCH_Y = 92;
const ONE = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const mul = (A, B) => [0, 1, 2].flatMap(i => [0, 1, 2].map(j => A[3 * i] * B[j] + A[3 * i + 1] * B[3 + j] + A[3 * i + 2] * B[6 + j]));
const apply = (M, x, y) => { const w = M[6] * x + M[7] * y + M[8]; return [(M[0] * x + M[1] * y + M[2]) / w, (M[3] * x + M[4] * y + M[5]) / w]; };
const median = a => { const b = [...a].sort((x, y) => x - y); return b.length ? b[b.length >> 1] : 0; };

// ---------- planes ----------
function grey(img, x0 = 0, y0 = 0, x1 = img.width, y1 = img.height) {
  const w = x1 - x0, h = y1 - y0, a = new Float32Array(w * h), d = img.data;
  for (let y = 0, o = 0; y < h; y++) for (let x = 0, p = ((y + y0) * img.width + x0) * 4; x < w; x++, p += 4) a[o++] = .3 * d[p] + .59 * d[p + 1] + .11 * d[p + 2];
  return { a, w, h };
}
const half = ({ a, w, h }) => { const W2 = w >> 1, H2 = h >> 1, o = new Float32Array(W2 * H2); for (let y = 0; y < H2; y++) for (let x = 0, p = y * 2 * w; x < W2; x++, p += 2) o[y * W2 + x] = (a[p] + a[p + 1] + a[p + w] + a[p + w + 1]) / 4; return { a: o, w: W2, h: H2 }; };
// The same picture at full, half, quarter... size, so that it can be looked at from any distance.
const levels = p => { const l = [p]; while (Math.min(l.at(-1).w, l.at(-1).h) > 24) l.push(half(l.at(-1))); return l; };

// How far points move before the map, because the card is curved: two polynomials of the third degree.
const TERMS = [[0, 0], [1, 0], [0, 1], [2, 0], [1, 1], [0, 2], [3, 0], [2, 1], [1, 2], [0, 3]];
const bent = (B, x, y) => { const X = 2 * x / W - 1, Y = 2 * y / H - 1; let u = 0, v = 0; TERMS.forEach(([a, b], i) => { const t = X ** a * Y ** b; u += B[0][i] * t; v += B[1][i] * t; }); return [u, v]; };

// w by h samples of a picture, `step` frame pixels apart, starting at (x0, y0). Outside the picture its edge goes on.
function look(pic, M, w, h, step = 1, x0 = 0, y0 = 0, bend = null) {
  const mx = x0 + w * step / 2, my = y0 + h * step / 2, [u0, v0] = apply(M, mx, my), [u1, v1] = apply(M, mx + step, my), size = Math.hypot(u1 - u0, v1 - v0);
  const l = Math.max(0, Math.min(pic.length - 1, Math.floor(Math.log2(size) + .35))), { a, w: pw, h: ph } = pic[l], k = 1 / 2 ** l, n = Math.max(1, Math.round(size * k)), o = new Float32Array(w * h), X = pw - 1.001, Y = ph - 1.001;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) for (let y = 0, q = 0; y < h; y++) {
    const fy = y0 + (y + (j + .5) / n) * step, cu = [0, 0, 0, 0], cv = [0, 0, 0, 0];
    if (bend) { const t = 2 * fy / H - 1; TERMS.forEach(([a, b], i) => { cu[a] += bend[0][i] * t ** b; cv[a] += bend[1][i] * t ** b; }); }
    const [a0, a1, a2, a3] = cu, [b0, b1, b2, b3] = cv;
    for (let x = 0; x < w; x++, q++) {
      let fx = x0 + (x + (i + .5) / n) * step, gy = fy; if (bend) { const t = 2 * fx / W - 1; fx += ((a3 * t + a2) * t + a1) * t + a0; gy += ((b3 * t + b2) * t + b1) * t + b0; }
      const z = k / (M[6] * fx + M[7] * gy + M[8]); let u = (M[0] * fx + M[1] * gy + M[2]) * z - .5, v = (M[3] * fx + M[4] * gy + M[5]) * z - .5;
      u = u > 0 ? u > X ? X : u : 0; v = v > 0 ? v > Y ? Y : v : 0;
      const c = u | 0, d = v | 0, s = u - c, t = v - d, p = d * pw + c;
      o[q] += (a[p] * (1 - s) + a[p + 1] * s) * (1 - t) + (a[p + pw] * (1 - s) + a[p + pw + 1] * s) * t;
    }
  }
  if (n > 1) for (let q = 0; q < o.length; q++) o[q] /= n * n;
  return { a: o, w, h };
}
function blur({ a, w, h }, s) {
  if (s < .2) return { a, w, h };
  const r = Math.ceil(s * 2.6), k = Float32Array.from({ length: r + 1 }, (_, i) => Math.exp(-i * i / (2 * s * s))), m = new Float32Array(w * h), o = new Float32Array(w * h), line = new Float32Array(w + 2 * r);
  let t = k[0]; for (let i = 1; i <= r; i++) t += 2 * k[i]; for (let i = 0; i <= r; i++) k[i] /= t;
  for (let y = 0; y < h; y++) { const p = y * w; for (let x = -r; x < w + r; x++) line[x + r] = a[p + (x < 0 ? 0 : x >= w ? w - 1 : x)]; for (let x = 0; x < w; x++) { let v = k[0] * line[x + r]; for (let i = 1; i <= r; i++) v += k[i] * (line[x + r - i] + line[x + r + i]); m[p + x] = v; } }
  for (let y = 0; y < h; y++) { const p = y * w; for (let x = 0; x < w; x++) o[p + x] = k[0] * m[p + x]; for (let i = 1; i <= r; i++) { const c = k[i], u = Math.max(0, y - i) * w, d = Math.min(h - 1, y + i) * w; for (let x = 0; x < w; x++) o[p + x] += c * (m[u + x] + m[d + x]); } }
  return { a: o, w, h };
}
// Without the light: logs, minus the average around, over the spread around.
function even({ a, w, h }, r) {
  const V = w + 1, I = new Float64Array(V * (h + 1)), J = new Float64Array(V * (h + 1)), L = Float32Array.from(a, v => Math.log(v + 14)), o = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0, s = 0, t = 0; x < w; x++) { const v = L[y * w + x]; s += v; t += v * v; I[(y + 1) * V + x + 1] = I[y * V + x + 1] + s; J[(y + 1) * V + x + 1] = J[y * V + x + 1] + t; }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const c = Math.max(0, x - r), d = Math.min(w, x + r + 1), e = Math.max(0, y - r) * V, f = Math.min(h, y + r + 1) * V, n = (d - c) * (f - e) / V, S = K => K[f + d] - K[e + d] - K[f + c] + K[e + c], m = S(I) / n; o[y * w + x] = (L[y * w + x] - m) / (Math.sqrt(Math.max(0, S(J) / n - m * m)) + .12); }
  return { a: o, w, h };
}

// ---------- fitting ----------
function solve(A, b) {
  const n = b.length;
  for (let i = 0; i < n; i++) {
    let p = i; for (let r = i + 1; r < n; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r;
    if (Math.abs(A[p][i]) < 1e-12) return null;
    [A[i], A[p]] = [A[p], A[i]]; [b[i], b[p]] = [b[p], b[i]];
    for (let r = i + 1; r < n; r++) { const f = A[r][i] / A[i][i]; if (!f) continue; for (let c = i; c < n; c++) A[r][c] -= f * A[i][c]; b[r] -= f * b[i]; }
  }
  for (let i = n - 1; i >= 0; i--) { for (let c = i + 1; c < n; c++) b[i] -= A[i][c] * b[c]; b[i] /= A[i][i]; }
  return b;
}
// The map that takes [x, y] to [u, v] for pts [x, y, u, v]: affine for n = 6, with perspective for n = 8.
function fit(pts, w, n) {
  const S = 1 / H, A = Array.from({ length: n }, () => new Float64Array(n)), b = new Float64Array(n); let t = 0;
  const add = (r, v, k) => { for (let i = 0; i < n; i++) { const a = r[i] * k; if (!a) continue; b[i] += a * v; for (let j = 0; j < n; j++) A[i][j] += a * r[j]; } };
  pts.forEach((p, i) => { const [x, y, u, v] = p.map(c => c * S); t += w[i]; add([x, y, 1, 0, 0, 0, -u * x, -u * y], u, w[i]); add([0, 0, 0, x, y, 1, -v * x, -v * y], v, w[i]); });
  if (n === 8) { A[6][6] += t * 1e-5; A[7][7] += t * 1e-5; }
  const h = solve(A, b);
  return h && [h[0], h[1], h[2] / S, h[3], h[4], h[5] / S, n === 8 ? h[6] * S : 0, n === 8 ? h[7] * S : 0, 1];
}
// The polynomials that move [x, y] by [u, v].
function fitBend(pts, w) {
  const n = TERMS.length, A = Array.from({ length: n }, () => new Float64Array(n)), bu = new Float64Array(n), bv = new Float64Array(n); let t = 0;
  pts.forEach(([x, y, u, v], i) => { const X = 2 * x / W - 1, Y = 2 * y / H - 1, q = TERMS.map(([a, b]) => X ** a * Y ** b); t += w[i]; for (let a = 0; a < n; a++) { const c = q[a] * w[i]; bu[a] += c * u; bv[a] += c * v; for (let b = 0; b < n; b++) A[a][b] += c * q[b]; } });
  for (let a = 0; a < n; a++) A[a][a] += t * (a > 5 ? 3e-3 : 1e-4);
  const u = solve(A.map(r => r.slice()), bu), v = solve(A, bv);
  return u && v && [u, v];
}
// Fit again and again; points that disagree with the rest count less and less. miss: how far off a point is.
function robust(pts, w, make, miss, unit) {
  let k = w, F = null, rest = 0;
  for (let r = 0; r < 6; r++) {
    F = make(pts, k) || F; if (!F) return null;
    const e = pts.map(p => miss(F, p)); rest = median(e); const s = 2.5 * Math.max(unit, 1.5 * rest);
    k = w.map((v, i) => { const t = e[i] / s; return t < 1 ? v * (1 - t * t) ** 2 : 0; });
  }
  return { F, w: k, rest };
}

// ---------- laying one picture over another ----------
const LW = 30, LH = 42, PAD = 7, ROOM = 5;               // the rough search: about 2 mm a sample, up to 14 mm away
function find(pic, M, ref, scales = [.86, .9, .94, .98, 1.02, 1.06, 1.1], turns = [-.05, 0, .05]) {
  const st = W / LW, w = LW + 2 * PAD, h = LH + 2 * PAD, a = even(look(pic, M, w, h, st, -PAD * st, -PAD * st), 3).a, r = even(look(ref, ONE, LW, LH, st), 3).a;
  const V = w + 2 * ROOM, B = new Float32Array(V * (h + 2 * ROOM)), Q = new Float32Array(B.length); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const v = a[y * w + x], p = (y + ROOM) * V + x + ROOM; B[p] = v; Q[p] = v * v; }
  let best = { s: -9 }; const at = new Int32Array(LW * LH), val = new Float32Array(LW * LH);
  for (const k of scales) for (const t of turns) {
    const c = Math.cos(t) * k, s = Math.sin(t) * k; let n = 0, rr = 0;
    for (let y = 1; y < LH - 1; y++) for (let x = 1; x < LW - 1; x++) { const u = x + .5 - LW / 2, v = y + .5 - LH / 2; at[n] = Math.floor(u * s + v * c + LH / 2 + PAD + ROOM) * V + Math.floor(u * c - v * s + LW / 2 + PAD + ROOM); val[n] = r[y * LW + x]; rr += val[n] ** 2; n++; }
    for (let dy = -PAD; dy <= PAD; dy++) for (let dx = -PAD; dx <= PAD; dx++) { const o = dy * V + dx; let u = 0, v = 0; for (let i = 0; i < n; i++) { const p = at[i] + o; u += B[p] * val[i]; v += Q[p]; } const q = u / Math.sqrt((v + n * .1) * rr); if (q > best.s) best = { s: q, c, n: s, dx: dx * st, dy: dy * st }; }
  }
  const { c, n: s, dx, dy } = best, x = W / 2, y = H / 2;
  return { s: best.s, M: mul(M, [c, -s, x + dx - c * x + s * y, s, c, y + dy - s * x - c * y, 0, 0, 1]) };
}
// Sums over any rectangle of a plane, and of its squares.
function sums({ a, w, h }) {
  const V = w + 1, I = new Float64Array(V * (h + 1)), J = new Float64Array(V * (h + 1));
  for (let y = 0, i = 0; y < h; y++) for (let x = 0, s = 0, t = 0, o = (y + 1) * V + 1; x < w; x++, i++, o++) { const v = a[i]; s += v; t += v * v; I[o] = I[o - V] + s; J[o] = J[o - V] + t; }
  return (x0, y0, x1, y1) => { const p = y0 * V, q = y1 * V, n = (x1 - x0) * (y1 - y0), m = (I[q + x1] - I[p + x1] - I[q + x0] + I[p + x0]) / n; return [m, (J[q + x1] - J[p + x1] - J[q + x0] + J[p + x0]) / n - m * m]; };
}
// Where each of nx by ny blocks of `ref` is found in `pho`, up to r pixels away: { x, y, dx, dy, s: likeness }.
function blocks(ref, pho, nx, ny, r) {
  const { w, h } = ref, R = ref.a, P = pho.a, side = 2 * r + 1, bw = w * .96 / nx, bh = h * .96 / ny, out = [], score = new Float32Array(side * side), E = 5, ofRef = sums(ref), ofPho = sums(pho);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const x0 = Math.max(E, Math.round(w * .02 + i * bw)), x1 = Math.min(w - E, Math.round(w * .02 + (i + 1) * bw)), y0 = Math.max(E, Math.round(h * .02 + j * bh)), y1 = Math.min(h - E, Math.round(h * .02 + (j + 1) * bh)), n = (x1 - x0) * (y1 - y0), [m, v] = ofRef(x0, y0, x1, y1);
    if (v < 9) continue;
    let best = -2, bx = 0, by = 0;
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      let c = 0; for (let y = y0; y < y1; y++) for (let p = y * w + x0, e = y * w + x1, q = (y + dy) * w + x0 + dx; p < e; p++, q++) c += R[p] * P[q];
      const [t, u] = ofPho(x0 + dx, y0 + dy, x1 + dx, y1 + dy), s = (c / n - m * t) / Math.sqrt((u + 4) * (v + 4)); score[(dy + r) * side + dx + r] = s; if (s > best) { best = s; bx = dx; by = dy; }
    }
    if (best < .2) continue;
    const S = (x, y) => score[(y + r) * side + x + r], peak = (a, b, c) => { const d = a - 2 * b + c; return d < -1e-6 ? Math.max(-.5, Math.min(.5, .5 * (a - c) / d)) : 0; }, inside = Math.abs(bx) < r && Math.abs(by) < r;
    out.push({ x: (x0 + x1) / 2, y: (y0 + y1) / 2, dx: bx + (inside ? peak(S(bx - 1, by), best, S(bx + 1, by)) : 0), dy: by + (inside ? peak(S(bx, by - 1), best, S(bx, by + 1)) : 0), s: best });
  }
  return out;
}
const SOFT = 1.2;
// Follow what is printed from coarse to fine. plan: [step, blocks across, blocks down, reach, numbers in the map]
function follow(pic, M, ref, plan) {
  for (const [step, nx, ny, r, n] of plan) {
    const w = Math.round(W / step), h = Math.round(H / step), b = blocks(blur(look(ref, ONE, w, h, step), SOFT), look(pic, M, w, h, step), nx, ny, r); if (b.length < 8) return null;
    const f = robust(b.map(o => [o.x * step, o.y * step, (o.x + o.dx) * step, (o.y + o.dy) * step]), b.map(o => o.s ** 2), (p, w) => fit(p, w, n), (F, p) => { const q = apply(F, p[0], p[1]); return Math.hypot(q[0] - p[2], q[1] - p[3]); }, .12 * step); if (!f) return null;
    M = mul(M, f.F);
  }
  return M;
}
// The card is curved in its sleeve: let it bend a little to fit this picture. soft: the picture, softened.
function settle(pic, M, soft, bend, reaches) {
  let rest = 9, like = 0;
  for (const r of reaches) {
    const b = blocks(soft, look(pic, M, W, H, 1, 0, 0, bend), 9, 12, r); if (b.length < 20) break;
    const f = robust(b.map(o => { const p = bend ? bent(bend, o.x + o.dx, o.y + o.dy) : [0, 0]; return [o.x, o.y, o.dx + p[0], o.dy + p[1]]; }), b.map(o => o.s ** 2), fitBend, (F, p) => { const q = bent(F, p[0], p[1]); return Math.hypot(q[0] - p[2], q[1] - p[3]); }, .12); if (!f) break;
    bend = f.F; rest = f.rest; like = median(b.map(o => o.s));
  }
  return { bend, rest, like };
}

// ---------- comparing ----------
const TW = 22, TH = 17, SX = 11, SY = 9, NOISE = 16;     // the places that are compared: 5.7 by 4.4 mm, half over each other
// Mean and variance of one tile, and the share of the variance that is more than noise.
const stat = (a, x0, y0) => { let s = 0, u = 0; for (let y = y0; y < y0 + TH; y++) for (let x = 0, p = y * W + x0; x < TW; x++, p++) { const v = a[p]; s += v; u += v * v; } const n = TW * TH, m = s / n, v = u / n - m * m; return [m, v, v / (v + NOISE)]; };
// How different two tiles are, whatever the light: 0 the same, 1 nothing in common, 2 opposite.
const apart = (a, b, x0, y0, dx, dy, [ma, va, fa], [mb, vb, fb]) => { let z = 0; for (let y = y0; y < y0 + TH; y++) for (let x = 0, p = y * W + x0, q = (y + dy) * W + x0 + dx; x < TW; x++, p++, q++) z += a[p] * b[q]; return (fa + fb) / 2 - (z / (TW * TH) - ma * mb) / Math.sqrt((va + NOISE) * (vb + NOISE)); };
// The least difference when b may lie up to r pixels away.
function near(a, b, x, y, sa, r) { let m = 9; for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) { const v = apart(a, b, x, y, dx, dy, sa, stat(b, x + dx, y + dy)); if (v < m) m = v; } return m; }

const SIGMAS = [.25, .4, .55, .75, 1, 1.25, 1.5, 1.8, 2.15, 2.6, 3.25];
export const TUNE = { least: .06, floor: .04, wander: 2, slip: 1 };

// The official pictures as planes, each laid over the first.
export function prepare(candidates) {
  const pics = candidates.map(c => levels(grey(c))), whole = c => [c.width / W, 0, 0, 0, c.height / H, 0, 0, 0, 1], first = look(pics[0], whole(candidates[0]), W, H), ref = levels(first);
  return pics.map((p, k) => k ? look(p, follow(p, whole(candidates[k]), ref, [[2, 6, 8, 5, 6], [1, 8, 10, 2, 6], [1, 8, 10, 2, 6]]) || whole(candidates[k]), W, H) : first);
}

// Everything there is to know before deciding. at: map from the frame to the photo, roughly.
export function measure(photo, at, plain) {
  const K = plain.length, q = [[-.25, -.2], [1.25, -.2], [1.25, 1.2], [-.25, 1.2]].map(([x, y]) => apply(at, x * W, y * H)), xs = q.map(p => p[0]), ys = q.map(p => p[1]);
  const x0 = Math.max(0, Math.floor(Math.min(...xs))), y0 = Math.max(0, Math.floor(Math.min(...ys))), x1 = Math.min(photo.width, Math.ceil(Math.max(...xs))), y1 = Math.min(photo.height, Math.ceil(Math.max(...ys)));
  if (!(x1 - x0 > 40 && y1 - y0 > 40)) return null;
  const pic = levels(grey(photo, x0, y0, x1, y1)), ref = levels(plain[0]), rough = find(pic, mul([1, 0, -x0, 0, 1, -y0, 0, 0, 1], at), ref);
  const M = follow(pic, rough.M, ref, [[2, 6, 8, 5, 6], [2, 6, 8, 3, 6], [1, 8, 10, 3, 8]]); if (!M) return null;
  const easy = plain.map(p => blur(p, SOFT)), start = settle(pic, M, easy[0], null, [3, 2]), fits = easy.map(p => settle(pic, M, p, start.bend, [2, 1])), seen = fits.map(f => look(pic, M, W, H, 1, 0, 0, f.bend).a);
  // Tiles, and where all printings are alike: there the photo shows how soft it is.
  const all = []; for (let y = 4; y + TH + 4 <= H; y += SY) for (let x = 4; x + TW + 4 <= W; x += SX) all.push([x, y]);
  const s15 = easy.map(p => p.a), calm = all.map(t => { const [x, y] = t, s = stat(s15[0], x, y); let d = 0; for (let k = 1; k < K && d < .05; k++) d = Math.max(d, near(s15[0], s15[k], x, y, s, 1)); return [d < .05 ? s[1] : 0, t]; }).filter(a => a[0] > 60).sort((a, b) => b[0] - a[0]).slice(0, 60).map(a => a[1]);
  const kept = {}, soften = (k, s) => (kept[`${k},${s}`] ||= blur(plain[k], s).a), how = (k, s) => { const b = soften(k, s); return median(calm.map(([x, y]) => apart(b, seen[k], x, y, 0, 0, stat(b, x, y), stat(seen[k], x, y)))); };
  const sigma = plain.map(() => SIGMAS[4]); if (calm.length > 8) plain.forEach((_, k) => { let i = k ? SIGMAS.indexOf(sigma[0]) : 4, v = how(k, SIGMAS[i]); for (const d of [1, -1]) for (;;) { const w = SIGMAS[i + d] ? how(k, SIGMAS[i + d]) : 9; if (w >= v) break; v = w; i += d; } sigma[k] = SIGMAS[i]; });
  const soft = plain.map((_, k) => soften(k, sigma[k])), tiles = [];
  for (const [x, y] of all) {
    const S = soft.map(p => stat(p, x, y)), apartness = []; let most = 0;       // how far the printings are from each other here
    for (let i = 0; i < K; i++) for (let j = 0; j < i; j++) { let d = apart(soft[i], soft[j], x, y, 0, 0, S[i], S[j]); if (d > TUNE.least) d = near(soft[i], soft[j], x, y, S[i], TUNE.wander); apartness.push(d); if (d > most) most = d; }
    if (most < TUNE.least) continue;
    tiles.push({ x, y, D: apartness, S: soft.map((p, k) => near(p, seen[k], x, y, S[k], TUNE.slip)) });       // and how far the photo is from each
  }
  const O = [1, 0, x0, 0, 1, y0, 0, 0, 1], map = mul(O, M), [a, b] = [apply(map, 0, H / 2), apply(map, W, H / 2)];
  return { K, tiles, sigma, calm: calm.length, found: rough.s, rest: fits.map(f => f.rest), like: fits.map(f => f.like), width: Math.hypot(a[0] - b[0], a[1] - b[1]), map };
}
// Adds up, for every two printings, how much more the photo is like the one than like the other over the places where they differ.
export function decide({ K, tiles }) {
  const table = () => Array.from({ length: K }, () => new Float64Array(K)), E = table(), T = table(), SUM = table(), N = table();
  for (const t of tiles) {
    const k = 1 / (Math.min(...t.S) + TUNE.floor);                                     // a place where the photo fits nothing, as under glare, says little
    for (let i = 0, n = 0; i < K; i++) for (let j = 0; j < i; j++, n++) if (t.D[n] >= TUNE.least) {
      const e = k * (t.S[j] - t.S[i]); E[i][j] += e; E[j][i] -= e; T[j][i] = T[i][j] += k * t.D[n]; SUM[j][i] = SUM[i][j] += t.D[n]; N[j][i] = ++N[i][j];
    }
  }
  let best = 0, lead = -1e9, part = 1, differ = 9; const rivals = i => Array.from({ length: K }, (_, j) => j).filter(j => j !== i);
  for (let i = 0; i < K; i++) { const v = Math.min(...rivals(i).map(j => E[i][j])); if (v > lead) { lead = v; best = i; } }
  for (const j of rivals(best)) { part = Math.min(part, T[best][j] ? E[best][j] / T[best][j] : 0); differ = Math.min(differ, N[best][j] > 1 ? SUM[best][j] : 0); }
  return { best, lead, part, differ, E, T };
}

// When to be sure. `lead`: how much more the photo is like the best printing than like the next, added up over the places where these
// two differ, each place counting more the better the photo fits there. `part`: what share that is of the difference between the two
// pictures themselves: near 1 for the true printing, near 0 when the photo is as far from the one as from the other, as when the true
// printing is not among the candidates. `differ`: how much the two pictures differ in all, 0 if only in one place: two scans of the same
// print can do that. On 287 real cards with 5 rivals each, and on 14 that really exist in several sets, no sure answer was wrong.
export const SURE = { lead: 2, part: .5, differ: .15 };
export const isSure = d => d.lead > SURE.lead && d.part > SURE.part && d.differ >= SURE.differ;

// photo: { data: RGBA, width, height }, the page photo at full size. H: page mm to pixels of this very photo (a map found on a smaller
// copy needs its first six numbers multiplied by the ratio of the sizes). slot: the pocket, counted from 0 by rows. candidates:
// [{ data: RGBA, width, height }], the official pictures of the printings that look like this card, any size, in any order.
// cols: pockets across. pose: where the card lies in its pocket, as recognition found it; without it, up to 14 mm around are searched.
// Returns { best: index into candidates, sure, lead, part }. Not sure means: guess as before.
export function whichPrint(photo, H_, slot, candidates, { cols = 3, pose } = {}) {
  const { dx, dy, k } = pose || { dx: 0, dy: 0, k: .97 }, w = CARD_W * k, h = CARD_H * k, x = (slot % cols + .5) * PITCH_X + dx - w / 2, y = (Math.floor(slot / cols) + .5) * PITCH_Y + dy - h / 2;
  const m = candidates.length > 1 && measure(photo, mul(H_, [w / W, 0, x, 0, h / H, y, 0, 0, 1]), prepare(candidates)); if (!m) return { best: 0, sure: false, lead: 0, part: 0 };
  const d = decide(m);
  return { best: d.best, sure: isSure(d), lead: d.lead, part: d.part };
}
export const FRAME = [W, H];
