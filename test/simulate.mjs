// Accuracy test on simulated binder pages built from real card images.
//   node test/simulate.mjs <data dir> <set> [pages] [ordered|mixed] [guide|photo] [3x3|3x4|4x3]
// Data comes from test/fetch-cards.py. Needs `sharp`.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import * as R from '../js/recognize.js';
const sharp = createRequire(process.cwd() + '/')('sharp');
const [dir, set, pages = '12', order = 'ordered', aim = 'guide', shape = '3x3'] = process.argv.slice(2);
const grid = shape.split('x').map(Number); R.setGrid(grid); const N = R.POCKETS;
let seed = 7; const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
const U = (a, b) => a + (b - a) * rnd();
const load = async (f, w) => { let s = sharp(f); if (w) s = s.resize(w); const { data, info } = await s.ensureAlpha().raw().toBuffer({ resolveWithObject: true }); return { data, width: info.width, height: info.height }; };

const files = fs.readdirSync(`${dir}/${set}`).filter(f => f.endsWith('-s.jpg'));
const entries = await Promise.all(files.map(async f => ({ card: +f.split('-')[0], fp: R.fingerprint(await load(`${dir}/${set}/${f}`)) })));
const index = R.buildIndex(entries), cards = JSON.parse(fs.readFileSync(`${dir}/${set}.json`));
const starts = JSON.parse(fs.readFileSync(`${dir}/${set}-pages.json`)), pool = [...new Set(starts.flatMap(s => [...Array(9).keys()].map(k => s + k)))].filter(i => fs.existsSync(`${dir}/${set}/${i}-n.jpg`));

const tally = { sure: 0, sureWrong: 0, check: 0, checkTopRight: 0, missed: 0, emptyOk: 0, emptyFalseSure: 0, emptyCheck: 0 }; let ms = 0;
for (let p = 0; p < +pages; p++) {
  const W = 960, H = 1280, start = starts[p % starts.length];
  const truth = [...Array(N).keys()].map(s => rnd() < .15 ? null : order === 'ordered' ? start + s : pool[Math.floor(rnd() * pool.length)]);
  const imgs = await Promise.all(truth.map(t => t === null ? null : load(fs.existsSync(`${dir}/${set}/${t}-n.jpg`) ? `${dir}/${set}/${t}-n.jpg` : `${dir}/${set}/${t}-0-s.jpg`, 300)));
  // On odd pages, empty pockets are see-through and show the page behind.
  const behind = await Promise.all(truth.map((t, s) => t === null && order === 'ordered' && p % 2 && fs.existsSync(`${dir}/${set}/${start + s + N}-0-s.jpg`) ? load(`${dir}/${set}/${start + s + N}-0-s.jpg`, 300) : null));
  const j = aim === 'guide' ? 38 : 25, base = R.defaultMap(W, H, aim === 'guide' ? .9 : U(.58, .95));
  const quad = [[0, 0], [R.PAGE_W, 0], [R.PAGE_W, R.PAGE_H], [0, R.PAGE_H]].map(c => R.apply(base, ...c).map(v => v + U(-j, j)));
  const inv = R.cornersToMap(quad); // page mm to px; inverted numerically below
  const [a, b, c, d, e, f, g, h] = inv, i = 1;
  const V = [e * i - f * h, c * h - b * i, b * f - c * e, f * g - d * i, a * i - c * g, c * d - a * f, d * h - e * g, b * g - a * h, a * e - b * d];
  const place = truth.map((_, s) => { const [x, y] = R.slotCentre(s), t = U(-.02, .02); return { x: x + U(-1.5, 1.5), y: y + U(-2, 2), c: Math.cos(t), s: Math.sin(t) }; });
  const glare = [...Array(1 + Math.floor(U(0, 3)))].map(() => ({ x: U(0, W), y: U(0, H), rx: U(30, 90), ry: U(60, 260), a: U(.5, 1) }));
  const bg = U(15, 90), gain = [U(.7, 1.1), U(.7, 1.05), U(.6, 1.05)], haze = U(0, 30), px = Buffer.alloc(W * H * 3);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const [mx, my] = R.apply(V, x + .5, y + .5), s = Math.floor(my / R.PITCH_Y) * R.COLS + Math.floor(mx / R.PITCH_X);
    let col = [bg, bg, bg];
    if (mx >= 0 && my >= 0 && mx < R.PAGE_W && my < R.PAGE_H) {
      const q = place[s], dx = mx - q.x, dy = my - q.y, u = (dx * q.c + dy * q.s) / R.CARD_W + .5, v = (-dx * q.s + dy * q.c) / R.CARD_H + .5;
      if (u >= 0 && v >= 0 && u < 1 && v < 1) {
        const m = imgs[s] || behind[s];
        if (m) { const o = (Math.floor(v * m.height) * m.width + Math.floor(u * m.width)) * 4; col = [m.data[o], m.data[o + 1], m.data[o + 2]]; if (!imgs[s]) col = col.map(v => v * .55 + 45); }
        else if (p % 4 === 2) { const r = Math.hypot((u - .5) / .4, (v - .5) / .42); col = r < 1 ? [150, 100, 60] : [95, 55, 30]; } // back of the card behind
      }
    }
    let w = 0; for (const k of glare) w = Math.max(w, k.a * Math.exp(-3 * (((x - k.x) / k.rx) ** 2 + ((y - k.y) / k.ry) ** 2)));
    const shade = 1 - .35 * (x / W) * (p % 3) / 2, n = U(-9, 9);
    for (let k = 0; k < 3; k++) px[(y * W + x) * 3 + k] = Math.max(0, Math.min(255, ((col[k] * gain[k] + haze) * shade) * (1 - w) + 255 * w + n));
  }
  let s = sharp(px, { raw: { width: W, height: H, channels: 3 } }).blur(U(.5, 1.6)).jpeg({ quality: 80 });
  const jpg = await s.toBuffer(); if (process.env.OUT) fs.writeFileSync(`${process.env.OUT}/${set}-${order}-${aim}-${p}.jpg`, jpg);
  const img = await load(jpg), t0 = performance.now();
  const res = R.recognizePage(img, index, { grid, next: process.env.NEXT ? start : undefined }); ms += performance.now() - t0;
  if (order === 'ordered' && res.start !== start && res.startSure) console.log(`  page ${p}: first card ${res.start}, should be ${start}`);
  const line = res.slots.map((r, k) => {
    const t = truth[k], ok = r.card === t;
    if (t === null) { tally[r.status === 'empty' || r.status === 'behind' ? 'emptyOk' : r.status === 'sure' ? 'emptyFalseSure' : 'emptyCheck']++; }
    else if (r.status === 'sure') tally[ok ? 'sure' : 'sureWrong']++;
    else if (r.status === 'check') { tally.check++; if (ok) tally.checkTopRight++; }
    else tally.missed++;
    if (r.status === 'sure' && !ok) console.log(`  WRONG page ${p} pocket ${k + 1}: said ${cards[r.card]?.collector_number} ${cards[r.card]?.name}, was ${t === null ? 'empty' : cards[t].collector_number + ' ' + cards[t].name}  ${r.score.toFixed(2)}/${r.margin.toFixed(2)}`);
    return `${t === null ? '-' : ok ? '' : '!'}${r.status[0]}${r.score.toFixed(2)}`;
  });
  if (process.env.V) console.log(p, 'aligned', res.aligned, 'start', res.start === start, line.join(' '));
}
console.log(set, order, aim, JSON.stringify(tally), Math.round(ms / +pages) + 'ms/page');
if (tally.sureWrong || tally.emptyFalseSure) process.exitCode = 1;
