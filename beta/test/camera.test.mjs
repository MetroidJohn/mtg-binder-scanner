// node --test test/camera.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { enlarge, cut } from '../js/camera.js';

const PAGE = { '3 x 3': [201, 276], '4 x 3': [268, 276], single: [67, 92] }, near = (a, b, by, what) => assert.ok(Math.abs(a - b) <= by, `${what}: ${a} is not ${b}`);
// What a photo shows of the table, in mm, when the page fills the grid (96% of the view)
const photo = (W, H, [w, h]) => { const zoom = enlarge(W, H, w, h), c = cut(W, H, 360, 360 * h / w, zoom), mm = c.k * 360 * .96 / w; return { ...c, zoom, mm, high: Math.max(W, H) / mm / 1.44 }; };

test('the whole page is in the photo, and little else', () => {
  for (const [W, H] of [[1920, 2560], [2560, 1920], [1440, 1920], [1440, 2560], [2560, 1440], [2160, 3840]]) for (const name in PAGE) {
    const [w, h] = PAGE[name], c = photo(W, H, PAGE[name]), what = `${name}, ${W}x${H}`;
    assert.ok(c.w >= w * c.mm && c.h >= h * c.mm, `${what}: page cut off`);
    assert.ok(c.w <= w * c.mm / .96 * 1.081 && c.h <= h * c.mm / .96 * 1.081, `${what}: too much around it`);
    assert.ok(c.x >= 0 && c.y >= 0 && c.x + c.w <= W + 1e-6 && c.y + c.h <= H + 1e-6, `${what}: outside the picture`);
    near(c.x * 2 + c.w, W, 1e-6, what); near(c.y * 2 + c.h, H, 1e-6, what);
  }
});
test('the phone stays about 25 cm above every shape, and never has to go lower', () => {
  for (const [W, H] of [[1920, 2560], [2560, 1920]]) for (const name in PAGE) near(photo(W, H, PAGE[name]).high, 257, 10, `${name}, ${W}x${H}, mm above the page`);
  assert.ok(photo(1920, 2560, PAGE.single).zoom > 3.7, 'a single card is enlarged');
});
test('a card gets as many pixels in every shape', () => { for (const name in PAGE) near(photo(1920, 2560, PAGE[name]).mm * 63, 440, 10, name); });
