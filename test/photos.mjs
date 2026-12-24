// Runs recognition on real photos: node test/photos.mjs <data dir> <set> <photo>...
import fs from 'node:fs';
import { createRequire } from 'node:module';
import * as R from '../js/recognize.js';
const sharp = createRequire(process.cwd() + '/')('sharp');
const [dir, set, ...photos] = process.argv.slice(2);
const load = async (f, max) => { const { data, info } = await sharp(f).rotate().resize(max, max, { fit: 'inside', withoutEnlargement: true }).ensureAlpha().raw().toBuffer({ resolveWithObject: true }); return { data, width: info.width, height: info.height }; };
const entries = await Promise.all(fs.readdirSync(`${dir}/${set}`).filter(f => f.endsWith('-s.jpg')).map(async f => ({ card: +f.split('-')[0], fp: R.fingerprint(await load(`${dir}/${set}/${f}`, 400)) })));
const index = R.buildIndex(entries), cards = JSON.parse(fs.readFileSync(`${dir}/${set}.json`));
for (const f of photos) {
  const img = await load(f, 1280), t = performance.now(), r = R.recognizePage(img, index);
  console.log(`${f.split('/').pop()}  aligned ${r.aligned}  first card ${r.start === null ? '?' : cards[r.start]?.collector_number}  ${Math.round(performance.now() - t)}ms`);
  r.slots.forEach((s, i) => console.log(`  ${i + 1} ${s.status.padEnd(7)} ${s.score.toFixed(2)}/${s.margin.toFixed(2)}  ${s.candidates.slice(0, 3).map(c => `#${cards[c.card]?.collector_number} ${cards[c.card]?.name} ${c.score.toFixed(2)}`).join(' | ')}`));
}
