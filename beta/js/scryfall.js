import { fingerprint } from './recognize.js';
const API = 'https://api.scryfall.com';
const wait = ms => new Promise(r => setTimeout(r, ms));

async function fetchOk(url, retries = 3, limit = 2e4, more = {}) {
  for (let n = 0; ; n++) {
    let r = null;
    const stop = new AbortController(), timer = setTimeout(() => stop.abort(), limit); // for an answer to begin, not to finish
    try { r = await fetch(url, { ...more, signal: stop.signal }); } catch { /* offline, dropped or silent: retry below */ } finally { clearTimeout(timer); }
    if (r?.ok) return r;
    if (n === retries || (r && r.status !== 429 && r.status < 500)) throw new Error(`Could not reach ${new URL(url).host}. Check your connection and try again.`);
    await wait(1000 * 2 ** n);
  }
}

export async function listSets() {
  const { data } = await (await fetchOk(`${API}/sets`)).json();
  return data.filter(s => s.card_count && !s.digital).map(s => ({ code: s.code, name: s.name, date: s.released_at || '', count: s.card_count }));
}

async function fetchCards(code) {
  const cards = [];
  let url = `${API}/cards/search?q=${encodeURIComponent('e:' + code)}&unique=prints&order=set&include_extras=true&include_variations=true`;
  while (url) {
    const page = await (await fetchOk(url)).json();
    cards.push(...page.data);
    url = page.has_more ? page.next_page : null;
    if (url) await wait(500);
  }
  return cards;
}

// TCGplayer market prices in US dollars, as { card id: [regular, foil, TCGplayer product id] }, with null where there is none.
const toPrices = cards => Object.fromEntries(cards.map(({ id, prices: p = {}, tcgplayer_id: tcg, tcgplayer_etched_id: etched }) =>
  [id, [...[p.usd, p.usd_foil ?? p.usd_etched].map(v => v == null ? null : +v), tcg ?? etched ?? null]]));
export const fetchPrices = async code => toPrices(await fetchCards(code));
// The same for single cards from any set, which Scryfall answers 75 at a time.
export async function fetchCardPrices(ids) {
  const out = {};
  for (let i = 0; i < ids.length; i += 75) {
    if (i) await wait(200);
    const body = JSON.stringify({ identifiers: ids.slice(i, i + 75).map(id => ({ id })) });
    Object.assign(out, toPrices((await (await fetchOk(`${API}/cards/collection`, 2, 2e4, { method: 'POST', headers: { 'content-type': 'application/json' }, body })).json()).data));
  }
  return out;
}
// The fingerprint of one official picture, to even out the light on a photo of that card.
export async function fetchPrint(src) {
  const bmp = await createImageBitmap(await (await fetchOk(src, 1)).blob()), canvas = Object.assign(document.createElement('canvas'), { width: bmp.width, height: bmp.height }), g = canvas.getContext('2d', { willReadFrequently: true });
  g.drawImage(bmp, 0, 0); bmp.close();
  return fingerprint(g.getImageData(0, 0, canvas.width, canvas.height));
}

// TCGplayer's lowest listings, as { TCGplayer id: [regular, foil] } in US dollars. tools/lowest_prices.py saves
// them to this repository's `prices` branch once a day, in files of 1000 ids.
export async function fetchLowest(ids) {
  const files = [...new Set(ids.map(i => Math.floor(i / 1000)))];
  const parts = await Promise.all(files.map(async n => {
    const r = await fetch(`https://raw.githubusercontent.com/MetroidJohn/mtg-binder-scanner/prices/low/${n}.json`);
    if (r.status === 404) return {};
    if (!r.ok) throw new Error('Could not load the lowest prices.');
    return r.json();
  }));
  const all = Object.assign({}, ...parts);
  return Object.fromEntries(ids.filter(i => all[i]).map(i => [i, all[i]]));
}

// Sealed boxes and Commander decks: [{ set, date, boxes: [[TCGplayer id, name, lowest, market]], decks: [the same] }].
export async function fetchBoxes(limit) {
  try {
    const list = await (await fetch('https://raw.githubusercontent.com/MetroidJohn/mtg-binder-scanner/prices/boxes.json', { signal: AbortSignal.timeout?.(limit) })).json();
    if (list.length && list[0].boxes) return list;
  } catch { /* offline, not found or damaged: same message below */ }
  throw new Error('Could not load the list of boxes. Check your connection.');
}

// Which of each shop's lists hold its boxes and decks, found once a day by tools/find_lists.mjs: { shop name: [list, ...] }.
export async function fetchLists() {
  const lists = await (await fetch('https://raw.githubusercontent.com/MetroidJohn/mtg-binder-scanner/lists/lists.json', { signal: AbortSignal.timeout?.(8e3) })).json();
  if (!goodLists(lists)) throw new Error('Damaged list');
  return lists;
}
export const goodLists = v => Object.values(v).every(l => l.length && l.every(h => /^[\w%.-]+$/.test(h)));

// Canadian dollars per US dollar, from the European Central Bank's daily rates.
export async function fetchRate() {
  const { rates, date } = await (await fetchOk('https://api.frankfurter.dev/v1/latest?base=USD&symbols=CAD', 1, 8e3)).json();
  if (!(rates?.CAD > 0)) throw new Error('No exchange rate');
  return { cad: rates.CAD, date };
}

// Downloads a set once: the card list in Scryfall's order, and a fingerprint of each picture.
export async function downloadSet({ code, name }, progress) {
  const cards = await fetchCards(code);
  const jobs = [];
  cards.forEach((c, card) => {
    for (const u of c.image_uris ? [c.image_uris] : (c.card_faces || []).map(f => f.image_uris).filter(Boolean)) jobs.push({ card, src: u.small });
  });
  const canvas = document.createElement('canvas'), g = canvas.getContext('2d', { willReadFrequently: true });
  const entries = new Array(jobs.length);
  let next = 0, done = 0;
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (next < jobs.length) {
      const i = next++, bmp = await createImageBitmap(await (await fetchOk(jobs[i].src)).blob());
      canvas.width = bmp.width; canvas.height = bmp.height; g.drawImage(bmp, 0, 0); bmp.close();
      entries[i] = { card: jobs[i].card, fp: fingerprint(g.getImageData(0, 0, canvas.width, canvas.height)) };
      progress(++done / jobs.length);
    }
  }));
  return { code, name, entries, prices: toPrices(cards), cards: cards.map(c => ({
    id: c.id, num: c.collector_number, name: c.name, rarity: c.rarity, lang: c.lang, finishes: c.finishes || [],
    img: (c.image_uris || c.card_faces?.[0]?.image_uris)?.small || '' })) };
}
