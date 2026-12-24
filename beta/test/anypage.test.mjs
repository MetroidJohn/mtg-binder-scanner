// node --test test/anypage.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import * as R from '../js/recognize.js';
import { moved, brighten, turned, unturned } from '../js/anypage.js';

const near = (a, b, by, what) => assert.ok(Math.abs(a - b) <= by, `${what}: ${a} is not ${b}`);
const corners = (H, s, { dx, dy, k }) => { const [x, y] = R.slotCentre(s); return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => R.apply(H, x + dx + a * k * R.CARD_W / 2, y + dy + b * k * R.CARD_H / 2)); };

test('a card stays where it is in the photo when its page is laid differently', () => {
  R.setGrid([3, 3]);
  const A = R.cornersToMap([[60, 40], [890, 60], [910, 1210], [70, 1230]]), B = R.cornersToMap([[66, 52], [880, 55], [905, 1200], [80, 1220]]), pose = { dx: 2, dy: -3, k: .97 };
  for (const s of [0, 4, 8]) {
    const there = moved(s, pose, A, B), a = corners(A, s, pose), b = corners(B, s, there);
    const mid = q => [0, 1].map(j => q.reduce((t, p) => t + p[j], 0) / 4);
    mid(a).forEach((v, j) => near(mid(b)[j], v, .5, `pocket ${s}, middle`));
    a.forEach((p, i) => p.forEach((v, j) => near(b[i][j], v, 9, `pocket ${s}, corner ${i}`))); // 2 mm: a pose has no tilt of its own
    const same = moved(s, pose, A, A); near(same.dx, 2, 1e-6, 'dx'); near(same.dy, -3, 1e-6, 'dy'); near(same.k, .97, 1e-6, 'k');
  }
});

test('a shadow is lifted, and what was bright stays as it is', () => {
  const w = 400, h = 300, data = new Uint8ClampedArray(w * h * 4), at = (d, x, y) => d[(y * w + x) * 4];
  // Stripes of a card's print, 200 and 120, with a shadow over the right half that leaves a sixth of the light
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const v = (y >> 3) % 2 ? 200 : 120; data.fill(x < w / 2 ? v : v / 6, (y * w + x) * 4, (y * w + x) * 4 + 3); data[(y * w + x) * 4 + 3] = 255; }
  const { data: out, width, height } = brighten({ data, width: w, height: h });
  assert.deepEqual([width, height, out.length], [w, h, data.length]);
  for (const y of [100, 108]) assert.ok(at(out, 60, y) >= at(data, 60, y) && at(out, 60, y) < at(data, 60, y) * 1.25, `in the light: ${at(data, 60, y)} became ${at(out, 60, y)}`);
  assert.ok(at(out, 340, 100) > at(data, 340, 100) * 3.5, `in the shadow: ${at(data, 340, 100)} became ${at(out, 340, 100)}`);
  near(at(out, 340, 108) / at(out, 340, 100), at(data, 340, 108) / at(data, 340, 100), .25, 'the print keeps its contrast');
  assert.ok(out.every((v, i) => i % 4 !== 3 || v === 255), 'nothing is see-through');
});

test('an evenly lit photo stays nearly the same', () => {
  const w = 200, h = 200, data = new Uint8ClampedArray(w * h * 4).fill(255);
  for (let i = 0; i < w * h; i++) data.fill(90 + (i * 7919 % 60), i * 4, i * 4 + 3);
  const { data: out } = brighten({ data, width: w, height: h });
  let off = 0; for (let i = 0; i < out.length; i++) off = Math.max(off, Math.abs(out[i] - data[i]));
  assert.ok(off < 45, `changed by up to ${off}`);
});

test('a photo on its side', () => {
  R.setGrid([3, 3]);
  const w = 70, h = 90, data = new Uint8ClampedArray(w * h * 4).map((_, i) => (i * 2654435761) >>> 24), img = { data, width: w, height: h }, at = (p, x, y) => [...p.data.slice((y * p.width + x) * 4, (y * p.width + x) * 4 + 4)].join();
  for (const q of [1, 2, 3]) {
    const t = turned(img, q), H = R.cornersToMap([[4, 6], [t.width - 5, 3], [t.width - 8, t.height - 9], [7, t.height - 4]]), back = unturned(H, q, img);
    assert.deepEqual([t.width, t.height], q % 2 ? [h, w] : [w, h]);
    for (const [x, y] of [[20, 30], [150, 40], [100, 250], [60, 140]]) {
      const [a, b] = R.apply(H, x, y), [c, d] = R.apply(back, x, y);
      assert.equal(at(t, Math.floor(a), Math.floor(b)), at(img, Math.floor(c), Math.floor(d)), `${q} quarters: the same spot of the photo`);
    }
    // The way back is as many quarters as are missing to a full turn
    assert.deepEqual(turned(t, 4 - q).data, data);
  }
});
