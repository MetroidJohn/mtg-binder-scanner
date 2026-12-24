// Reads pages off the main thread: with the cards of one set, with the library of all cards, or both.
import { buildIndex, recognizePage, cornersToMap } from './recognize.js';
import { readKinds } from './pockets.js';
import { readFinder } from './single.js';
import { readPage } from './anypage.js';
import { openLibrary, searchPage, printsOf, byName } from './search.js';
import { libraryFile } from './catalog.js';
import { whichPrint } from './which.js';
let index = null, code = null, lib = null, kinds = null; // kinds: what pockets.js knows of what cards look like

// A printing as the app wants it (see anyset.js).
const NORMAL = new Set(['expansion', 'core', 'masters', 'draft_innovation', 'commander', 'starter', 'eternal', 'funny']);
// The List and Mystery Booster copy cards of other sets exactly, so they are only the answer if nothing else is.
const COPIES = new Set(['plst', 'mb1', 'mb2', 'cmb1', 'fmb1']);
const shown = p => {
  const s = lib.sets[p.set] || {};
  return { id: p.id, set: p.set, sn: s.name || p.set.toUpperCase(), num: p.num, name: p.name, lang: p.lang, finishes: p.finishes, rarity: p.rarity, img: `https://cards.scryfall.io/small/front/${p.id[0]}/${p.id[1]}/${p.id}.jpg`, normal: NORMAL.has(s.type) && !p.promo && !COPIES.has(p.set), rel: s.released };
};
// What the library says about a pocket, with the printings that show its pictures.
const told = x => x && { status: x.status, score: x.score, margin: x.margin, pose: x.pose, contrast: x.contrast, prints: x.look == null ? [] : printsOf(lib, x.look).map(shown),
  candidates: x.candidates.map(c => ({ score: c.score, prints: printsOf(lib, c.look).slice(0, 12).map(shown) })) };

function read(m) {
  const img = { data: new Uint8ClampedArray(m.pixels), width: m.width, height: m.height }, single = m.grid?.[0] * m.grid?.[1] === 1;
  const all = () => { const { map, slots } = readPage(img, kinds, m.grid, lib); return { map, any: slots.map(told) }; };
  if (m.code === 'any') { if (!lib) throw new Error('The card library could not be opened. Close the app, open it again, and try once more.'); return all(); }
  if (m.code !== code) throw new Error('That page was dropped because the set changed. Scan it again.');
  const r = recognizePage(img, index, { start: m.start ?? undefined, next: m.next, grid: m.grid, map: m.corners && cornersToMap(m.corners) });
  if (!lib) return r;
  // Pockets that this set does not explain may hold a card of another. If hardly any is explained, the page is not of this set.
  const open = r.slots.map((x, i) => x.status === 'check' || x.status === 'empty' ? i : -1).filter(i => i >= 0), known = r.slots.length - open.length;
  if (r.aligned < 2 || known < (single ? 1 : 2)) {
    const a = all(), sure = l => l.filter(x => x.status === 'sure'), theirs = sure(a.any);
    if (single) return a.any.some(x => x.prints.length) ? a : r;
    if (theirs.filter(x => x.prints.some(p => p.set === code)).length < theirs.length / 2) return theirs.length > known ? a : r;
    // It is of this set after all, but its pockets were not found. Now they are.
    const again = recognizePage(img, index, { start: m.start ?? undefined, next: m.next, grid: m.grid, map: a.map });
    return sure(again.slots).length > sure(r.slots).length ? again : r;
  }
  if (open.length) r.found = Object.fromEntries(searchPage(img, r.map, m.grid, lib, open).map((x, i) => [i, told(x)]).filter(([, x]) => x?.status === 'sure'));
  return r;
}

// Which of several printings with the same picture is in a pocket? photo: the sharp one that is kept. map: onto its copy of 1280 pixels.
// pockets: [{ slot, pose, pictures: official pictures of the printings }]. Returns for each { best, sure }: the number of the likeliest, or -1 if
// nothing speaks for any.
const pixels = async blob => { const b = await createImageBitmap(blob), g = new OffscreenCanvas(b.width, b.height).getContext('2d', { willReadFrequently: true }); g.drawImage(b, 0, 0); return g.getImageData(0, 0, b.width, b.height); };
async function tell({ photo, map, cols, pockets }) {
  const img = await pixels(photo), k = Math.max(1, Math.max(img.width, img.height) / 1280), H = map.map((v, i) => i < 6 ? v * k : v), out = [];
  for (const { slot, pose, pictures } of pockets) { const { best, sure, lead } = whichPrint(img, H, slot, await Promise.all(pictures.map(pixels)), { cols, pose }); out.push({ best: lead > 0 ? best : -1, sure }); }
  return out;
}

const front = s => s.split(' // ')[0];
async function answer(m) {
  if (m.entries) { index = buildIndex(m.entries); code = m.code; return; }
  try {
    let result;
    if (m.library) {
      kinds ||= await Promise.all(['pockets', 'single'].map(async f => (await fetch(new URL(`./${f}.bin`, import.meta.url))).arrayBuffer())).then(([page, card]) => Object.assign(readKinds(page), { card: readFinder(card) }));
      lib = await openLibrary(libraryFile); result = Object.keys(lib.sets).length;
    }
    else if (m.tell) result = await tell(m.tell);
    else if (m.find != null) result = lib ? byName(lib, m.find, 30).map(shown) : [];
    else if (m.versions) { // every printing of the same card, those that look the same first
      const same = lib ? byName(lib, front(m.name), 400).filter(p => front(p.name) === front(m.name)) : [], look = same.find(p => p.id === m.versions)?.look;
      result = same.sort((a, b) => (b.id === m.versions) - (a.id === m.versions) || (b.look === look) - (a.look === look)).slice(0, 60).map(shown);
    } else result = read(m);
    postMessage({ id: m.id, result });
  } catch (e) { postMessage({ id: m.id, error: e.message }); }
}
// One after the other, as they were asked.
let line = Promise.resolve();
onmessage = ({ data }) => { line = line.then(() => answer(data)); };
