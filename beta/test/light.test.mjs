// node --test test/light.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { relight, poor } from '../js/light.js';

// A made-up card: a picture above a pale text box, with some detail in it.
const W = 126, H = 176, card = (x, y) => { const art = y < .55, v = art ? 70 + 60 * Math.sin(x * 19) * Math.cos(y * 23) : 190 + 25 * Math.sin(x * 31 + y * 17); return art ? [v * 1.3, v, v * .7] : [v, v, v * .95]; };
const cell = (i, j) => { const s = [0, 0, 0]; for (let a = 0; a < 4; a++) for (let b = 0; b < 4; b++) card((i + (a + .5) / 4) / 16, (j + (b + .5) / 4) / 22).forEach((v, c) => { s[c] += v / 16; }); return s; };
const print = Uint8Array.from(Array.from({ length: 22 }, (_, j) => Array.from({ length: 16 }, (_, i) => cell(i, j))).flat(2), Math.round);
const photo = light => { const px = new Uint8ClampedArray(W * H * 4); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const u = (x + .5) / W, v = (y + .5) / H, l = light(u, v), o = (y * W + x) * 4; card(u, v).forEach((p, c) => { px[o + c] = Array.isArray(l) ? p * l[0] + l[1] : p * l; }); px[o + 3] = 255; } return px; };
// Average distance from the evenly lit card
const off = px => { let t = 0; for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) card((x + .5) / W, (y + .5) / H).forEach((p, c) => { t += Math.abs(px[(y * W + x) * 4 + c] - Math.min(255, p)); }); return t / (W * H * 3); };

test('a shadow across the card goes away, and good light stays good', () => {
  const shade = photo((x, y) => .25 + .75 / (1 + Math.exp((x + y * .4 - .7) * 12))), before = off(shade), m = relight(shade, W, H, print);
  assert.ok(before > 40 && off(shade) < before / 3, `${before} to ${off(shade)}`); assert.ok(!poor(m, .8)); assert.ok(shade.every((v, i) => i % 4 < 3 || v === 255), 'nothing turns transparent');
  const fine = photo(() => 1); assert.ok(!poor(relight(fine, W, H, print), .8)); assert.ok(off(fine) < 12, String(off(fine)));
});

test('haze is cleared', () => {
  const haze = photo(() => [.45, 120]), before = off(haze), m = relight(haze, W, H, print);
  assert.ok(off(haze) < before / 2, `${before} to ${off(haze)}`); assert.ok(m.crisp < .9 && !poor(m, .8));
});

test('a black photo, or one of something else, is not shown', () => {
  assert.ok(poor(relight(photo(() => .06), W, H, print), .8), 'black');
  const other = photo(() => 1).map((v, i) => i % 4 === 3 ? 255 : 120 + 100 * Math.sin(i * .013) * Math.cos(i * .00071));
  assert.ok(poor(relight(other, W, H, print), .2), 'something else');
});
