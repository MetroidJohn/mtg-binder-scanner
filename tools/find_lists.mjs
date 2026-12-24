// Which of each shop's product lists hold its Magic boxes and decks. Shops add a list per set and move products between
// lists, so .github/workflows/lists.yml looks once a day and saves the answer for the app.
//
//   node tools/find_lists.mjs boxes.json yesterday.json > lists.json      { shop name: [list, ...] }
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { SHOPS, bySet, indexSets, fromShopify, matchBox, matchDeck } from '../js/boxshops.js';

const MAGIC = /mtg|magic|commander|booster|sealed|scell|bundle|display|pre-?order|pr[eé]-?commande|collector|draft|precon/i;
const OTHER = /pok[eé]mon|yu-?gi|lorcana|one[- ]?piece|digimon|weiss|dragon ?ball|flesh|star ?wars|riftbound|union arena|gundam|keyforge|vanguard|sorcery|altered|warhammer 40|board ?game|jeux? de soci|puzzle|paint|dice|figur|funko|manga|hockey|baseball|basketball|topps|panini|sport/i;
const NOT_SEALED = /singl|unit[eé]|sleeve|playmat|tapis|binder|cartable|accessor|deck ?box|token|foil|rare|uncommon|common|creature|planeswalker|land|artifact|enchant|instant|sorcer|graded|psa|event|tournoi|gift card|carte-?cadeau/i;
const MOST = 14; // lists per shop, so that the app stays quick

const wait = ms => new Promise(ok => setTimeout(ok, ms));
async function ask(url) {
  for (let n = 1; ; n++) {
    const r = await fetch(url, { headers: { 'User-Agent': 'mtg-binder-scanner/0.1' }, signal: AbortSignal.timeout(25e3) }).catch(() => null);
    await wait(300);
    if (r?.ok) { const text = await r.text(); return { size: text.length, ...JSON.parse(text) }; }
    if (r?.status === 404) return { size: 0 };
    if (n === 3) throw new Error(`${url} answered ${r?.status ?? 'nothing'}`);
    await wait(5e3 * n);
  }
}

// lists: [{ handle, cost, hits: [{ key, stock, recent }] }]. The shop's usual lists, then the cheapest to read of those that add
// something: first whatever is in stock, then recent products that are sold out and may come back, if that takes little data.
export function choose(usual, lists) {
  const pick = usual.map(h => lists.find(l => l.handle === h)).filter(l => l?.hits.length), got = new Set(pick.flatMap(l => l.hits.map(h => h.key)));
  for (const [needed, least] of [[h => h.stock, 0], [h => h.recent, .1]]) {
    while (pick.length < MOST) {
      const gain = l => l.hits.filter(h => needed(h) && !got.has(h.key)).length;
      const best = lists.filter(l => !pick.includes(l) && gain(l) / l.cost > least).sort((a, b) => gain(b) / b.cost - gain(a) / a.cost)[0];
      if (!best) break;
      pick.push(best);
      for (const h of best.hits) got.add(h.key);
    }
  }
  return pick.map(l => l.handle);
}

// Words for comparing names: "Duskmourn: House of Horror" gives "duskmourn house of horror" and "duskmourn".
const plain = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
// Some shops call a list just by the set: "Reality Fracture". Sets of the last two years and those to come, unless the name is
// one other games could use too.
export const setNames = (sets, since) => [...new Set(sets.filter(s => s.date > since && !/^(universes|magic|secret lair|promo)/i.test(s.set)).flatMap(s => [plain(s.set), plain(s.set.split(':')[0])]))].filter(n => n.length > 7 && n !== 'commander');

async function survey(shop, index, released, sets) {
  const lately = new Date(Date.now() - 400 * 864e5).toISOString().slice(0, 10);
  const found = [], lists = [];
  for (let page = 1; page < 9; page++) {
    const { collections = [] } = await ask(`${shop.site}/collections.json?limit=250&page=${page}&country=CA`);
    found.push(...collections);
    if (collections.length < 200) break;
  }
  const bySet = setNames(sets, new Date(Date.now() - 730 * 864e5).toISOString().slice(0, 10));
  const named = c => `${c.title} ${c.handle}`, may = c => (MAGIC.test(named(c)) || bySet.some(n => ` ${plain(c.title)} `.includes(` ${n} `))) && !OTHER.test(named(c)) && !NOT_SEALED.test(named(c)) && (c.products_count ?? 1) > 0 && (c.products_count ?? 1) <= 700;
  for (const { handle } of found.filter(c => shop.lists.includes(c.handle) || may(c))) {
    const hits = [];
    let cost = 0;
    for (let page = 1; page < 4; page++) {
      const { products = [], size } = await ask(`${shop.site}/collections/${handle}/products.json?limit=250&page=${page}&country=CA`);
      cost += 8 + size / 6e3; // a request, and what its answer weighs
      for (const e of fromShopify(products, shop.site)) {
        const m = e[0] && e[1] >= 20 && (matchBox(e, index, 1.4) || matchDeck(e, index, 1.4));
        if (m) hits.push({ key: e[3] + e[0], stock: e[2], recent: released.get(m.id) > lately });
      }
      if (products.length < 250) break;
    }
    lists.push({ handle, cost, hits });
  }
  const pick = choose(shop.lists, lists), all = l => new Set(l.flatMap(x => x.hits.map(h => h.key))), live = l => new Set(l.flatMap(x => x.hits.filter(h => h.stock).map(h => h.key))), read = lists.filter(l => pick.includes(l.handle));
  console.error(`${shop.name}: ${pick.length} of ${lists.length} lists hold ${live(read).size} of ${live(lists).size} products in stock, ${all(read).size} of ${all(lists).size} in all`);
  return pick;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const json = f => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return null; } };
  const sets = bySet(json(process.argv[2])), index = indexSets(sets), released = new Map(sets.flatMap(s => [...s.boxes, ...s.decks].map(b => [b[0], s.date]))), out = json(process.argv[3]) || {};
  let answers = 0;
  await Promise.all(SHOPS.filter(s => s.lists).map(async shop => {
    // A shop that does not answer today keeps yesterday's lists.
    try { const pick = await survey(shop, index, released, sets); if (pick.length) { out[shop.name] = pick; answers++; } } catch (e) { console.error(`${shop.name}: ${e.message}`); }
  }));
  if (!answers) { console.error('No shop answered.'); process.exit(1); }
  console.log(JSON.stringify(out));
}
