// Sealed boxes and Commander decks at Canadian shops: which shops are read, and how their product titles are
// matched to a set's products.
//
// Shops listed here publish their product lists for other web pages to read, and their terms do not forbid
// automated reading (checked December 2026). Shops whose terms do forbid it only ever get a link.
// Lists are read when Box Search is opened, straight from the shop, and kept for a few hours. Most shops add a list for each new
// set, so tools/find_lists.mjs looks once a day for the ones that are needed. `lists` here is what is read without its answer.
//
// Delivery is to Ontario, from each shop's own shipping page: `free` is the order size that ships free,
// `fee` the flat price below that. Without a `fee` the shop works it out at checkout.
export const ASSUMED_FEE = 17; // top of L'Atelier's stated $8 to $17 for one box, used only to rank shops without a flat fee
export const SHOPS = [
  { name: "L'Atelier TCG", city: 'Laval', site: 'https://ateliertcg.com', html: ['/en/magic/booster-boxes/', '/en/magic/collector-booster-boxes/', '/en/magic/bundles/', '/en/magic/commander-decks/'] },
  { name: 'Rémi Card Trader', city: 'Saint-Hubert', site: 'https://remicardtrader.ca', lists: ['cartes-magic-the-gathering'], free: 175, fee: 15 },
  { name: 'Zone 151', city: 'Victoriaville', site: 'https://zone151.ca', lists: ['magic-booster-display', 'magic-collector-booster-box', 'magic-draft-booster', 'magic-commander-deck', 'magic-bundles', 'magic1'], free: 200 },
  { name: 'Taps Games', city: 'Alberta', site: 'https://tapsgames.com', lists: ['mtg-sealed-boxes', 'magic-the-gathering-commander-sealed-product', 'mtg-aetherdrift'], free: 75 },
  { name: 'Top Shelf', city: 'Oakville', site: 'https://topshelfco.ca', lists: ['magic-the-gathering-mtg'], free: 249 },
  { name: 'A & C Games', city: 'Toronto', site: 'https://acgamesonline.com', lists: ['magic-the-gathering-sealed-product', 'mtg-sealed-commander-decks'], free: 170 },
  { name: 'La Pioche', city: 'Québec City', site: 'https://boutiquelapioche.com', lists: ['magic-the-gathering-produits-scelles'], free: 150, fee: 16.99 },
  { name: 'Le Coin du Jeu', city: 'Quebec', site: 'https://www.lecoindujeu.ca', lists: ['booster-boxes-and-bundles', 'commander-decks', 'magic-the-gathering-sealed-canada'], free: 150, fee: 20 },
  { name: 'House of Cards', city: '', site: 'https://houseofcards.ca', lists: ['booster-boxes', 'bundles', 'commander-preconstructed-decks'] },
  { name: 'La Boîte Mystère', city: 'Laval', site: 'https://laboitemystere.com', lists: ['mtg-booster-box', 'mtg-pre-order', 'magic-single', 'mtg-commander-decks', 'mtg-star-trek', 'the-hobbit-mtg', 'mtg-marvel-super-heroes', 'magic-the-gathering-teenage-mutant-ninja-turtles', 'spiderman-mtg', 'avatar-mtg', 'final-fantasy-mtg', 'reality-fracture', 'lorwyn-eclipsed', 'secrets-of-strixhaven'], free: 450 }, // its site does not name provinces; a customer confirmed Ontario
];
export const FACE_TO_FACE = { name: 'Face to Face', city: 'Toronto, Montreal', site: 'https://facetofacegames.com', free: 200 };

// What one box costs with delivery to Ontario. `total` ranks shops; `text` says how it was worked out.
export function delivered(shop, price) {
  if (shop.free && price >= shop.free) return { total: price, text: 'free delivery' };
  if (shop.fee) return { total: price + shop.fee, text: `$${(price + shop.fee).toFixed(2)} with delivery` };
  return { total: price + ASSUMED_FEE, text: `about $${Math.round(price + ASSUMED_FEE)} with delivery` };
}

// ---------- reading a shop ----------
const unescape = s => s.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(n)).replace(/&#x([\da-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');

// Entries are [title, price, can be ordered, address, note]. The note says when it is not simply on the shelf. Shopify
// tags are no guide: some shops leave "pre-order" on products that came out long ago.
export function fromShopify(products, site) {
  return products.flatMap(p => (p.variants || []).map(v => [v.title && !/^(default title|new|neuf)$/i.test(v.title) ? `${p.title || ''} / ${v.title}` : p.title || '', +v.price, !!v.available,
    `${site}/products/${p.handle}`, /pre-?\s?order|pr[eé]-?\s?commande/i.test(p.title) ? 'pre-order' : '']));
}
export function fromAtelier(page, site) {
  return [...page.matchAll(/<a class="card" href="(\/en\/product\/[^"]+)"[\s\S]*?<\/a>/g)].flatMap(([card, href]) => {
    const name = /class="name">([^<]+)</.exec(card), price = /data-cad="([\d.]+)"/.exec(card), badge = /class="badge[^"]*">([^<]+)</.exec(card)?.[1] || '';
    return name && price ? [[unescape(name[1]).trim(), +price[1], !/sold out/i.test(badge), site + href, /pre-?order/i.test(badge) ? 'pre-order' : /warehouse/i.test(badge) ? 'ships in 3 to 7 business days' : '']] : [];
  });
}
const keep = list => list.filter(([title, price]) => title && price >= 20);

// Tries twice, unless the first try got no answer in 20 seconds.
async function get(url, again = true) {
  const r = await fetch(url, { signal: AbortSignal.timeout?.(2e4) }).catch(e => { if (!again || e.name === 'TimeoutError') throw e; });
  if (r?.ok || r?.status === 404) return r;
  if (!again) throw new Error(`${url} answered ${r.status}`);
  await new Promise(ok => setTimeout(ok, 1e3));
  return get(url, false);
}
export async function readShop(shop, lists = shop.lists || []) {
  const out = [];
  for (const path of shop.html || []) {
    for (let n = 1, more = true; more && n < 6; n++) {
      const page = await (await get(`${shop.site}${path}${n > 1 ? `?page=${n}` : ''}`)).text();
      out.push(...fromAtelier(page, shop.site));
      more = page.includes(`page=${n + 1}`);
    }
  }
  let next = 0;
  await Promise.all([0, 1, 2].map(async () => { // three lists at a time
    while (next < lists.length) {
      const list = lists[next++];
      for (let n = 1; n < 5; n++) {
        // country=CA matters: seen from another country, these shops answer in that currency and hide products.
        const r = await get(`${shop.site}/collections/${list}/products.json?limit=250&page=${n}&country=CA`);
        if (r.status === 404) break; // the shop took this list down
        const { products } = await r.json();
        out.push(...fromShopify(products, shop.site));
        if (products.length < 250) break;
      }
    }
  }));
  // An empty list means the shop is hiding something, not that it sells nothing.
  if (!out.length) throw new Error(`${shop.name} sent an empty list`);
  return keep(out);
}

// ---------- matching titles ----------
const plain = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/['’`]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const stem = w => /^\d+$/.test(w) || w.length < 4 ? w : w.replace(/ies$/, 'y').replace(/s$/, '');
const words = s => plain(s).replace(/\bdr who\b/, 'doctor who').split(' ').filter(Boolean).map(stem);

// Words that name the product rather than the set. Anything else left over names a special edition ("Pizza Bundle"),
// which must then be the same on both sides.
const STOP = new Set(words('the of and a an in at for from to magic gathering mtg universes beyond marvel marvels set'));
const PLAIN = new Set([...STOP, ...words(`booster boosters box boxes display displays pack packs boite boites presentoir paquet paquets cartes card cards bundle bundles fat
  english anglais anglaise en eng sealed scelle new neuf tcg ccg wotc edition ed play collector collectors draft jumpstart epilogue gift theme holiday special vip jeu de du des la le les un une
  pre order preorder precommande pr release reprint reimpression date per par with avec x ct count factory available now dungeon dungeons dragon dragons school mages`)]);
const KINDS = [['collector', /\bcollect(or|ors)\b/], ['play', /\bplay\b|\bboosters? de jeu\b/], ['set', /(?<!\bcore )\bset (boosters?|box|display)\b/], ['draft', /\bdraft\b/], ['jumpstart', /\bjump ?start\b/],
  ['epilogue', /\bepilogue\b/], ['beyond', /\bbeyond boosters?\b(?! box topper)/], ['theme', /\btheme\b/], ['vip', /\bvip\b/], ['bundle', /\bbundle\b|\bfat pack\b/], ['gift', /\bgift\b/], ['special', /\bholiday\b|\bspecial edition\b/]];
const kindOf = s => { const t = plain(s); return KINDS.filter(([, r]) => r.test(t)).map(([k]) => k).join('+'); };
const NOT = /\b(case|cases|caisse|caisses|topper|sample|omega|prerelease|avant premiere|commander decks?|decks? commander|event deck|theme decks?|planeswalker decks?|starter|beginner|scene box|deck box|draft night|set of|ensemble de|lot of|sleeves?|playmat|binder|empty|vide|opened|like new|usagee?)\b/;
const LANGUAGES = [['French', /\bfr\b|\bfrancai|\bfrench\b/], ['Japanese', /\bjp\b|\bjapon|\bjapanese\b/], ['German', /\ballemand|\bgerman\b/], ['Spanish', /\bespagnol|\bspanish\b/],
  ['Italian', /\bitalien|\bitalian\b/], ['Chinese', /\bchinois|\bchinese\b/], ['Korean', /\bcoreen|\bkorean\b/], ['Russian', /\brusse\b|\brussian\b/], ['Portuguese', /\bportug/]];
const languageOf = s => LANGUAGES.find(([, r]) => r.test(plain(s)))?.[0] || '';

// Same word, or a long word one typing slip away ("Mutan" for "Mutant", "Maelstorm" for "Maelstrom").
function near(a, b) {
  if (a === b) return true;
  if (Math.min(a.length, b.length) < 5 || Math.abs(a.length - b.length) > 1 || /\d/.test(a + b)) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  const [x, y] = [a.slice(i), b.slice(i)];
  return x.slice(1) === y.slice(1) || x === y.slice(1) || x.slice(1) === y || (x[0] === y[1] && x[1] === y[0] && x.slice(2) === y.slice(2));
}

// What is left of a title once the set, the product words, numbers and the language are taken out.
const spareWords = (has, s, lang) => [...new Set(has.filter(h => !PLAIN.has(h) && !/^\d+$/.test(h) && !(lang && languageOf(h)) && !s.all.some(w => near(h, w)) && !s.ways.some(way => way.includes(h))))];
const sameWords = (a, b) => a.length === b.length && a.every(x => b.some(y => near(x, y)));

// TCGplayer keeps "Commander: Star Trek" apart from "Star Trek". Here they are one set.
// groups: [{ set, date, boxes: [[id, name, lowest, market]], decks: [the same] }], the file tools/lowest_prices.py writes.
export function bySet(groups) {
  const out = new Map();
  for (const g of groups) {
    const extra = /^Commander: /.test(g.set), set = g.set.replace(/^Commander: /, '').replace(/^Universes Beyond: /, ''), s = out.get(set) || { set, date: g.date, boxes: [], decks: [] };
    s.boxes.push(...(g.boxes || [])); s.decks.push(...(g.decks || []));
    if (!extra) s.date = g.date;
    out.set(set, s);
  }
  return [...out.values()].filter(s => s.boxes.length || s.decks.length).sort((a, b) => b.date.localeCompare(a.date));
}

export function indexSets(sets) {
  const key = w => [...w].sort().join(' '), named = w => [...new Set(w.filter(x => !STOP.has(x)))];
  const list = sets.map(g => ({ g, all: named(words(g.set)), ways: [] }));
  const full = new Set(list.map(s => key(s.all)));
  for (const s of list) {
    if (s.all.length) s.ways.push(s.all);
    // "Duskmourn: House of Horror" is often sold as just "Duskmourn", unless that is a set of its own.
    const [head, ...tail] = s.g.set.replace(/^(universes beyond|magic: the gathering)\s*:\s*/i, '').split(':');
    for (const [part, least] of [[head, 1], [tail.join(' '), 2]]) {
      const w = named(words(part));
      if (tail.length && w.length >= least && !full.has(key(w))) s.ways.push(w);
    }
    const core = /^Magic (20\d\d)\b/.exec(s.g.set)?.[1]; // "Magic 2014 (M14)" is sold as "2014 Core Set"
    if (core) s.ways.push(['core', core]);
    s.boxes = s.g.boxes.map(([id, name, low, market]) => { const lang = languageOf(name); return { id, kind: kindOf(name), lang, extra: spareWords(words(name), s, lang), usd: market || low || null, sure: !!market }; });
    s.decks = (s.g.decks || []).map(([id, name, low, market]) => {
      const d = deckOf(name);
      // "FINAL FANTASY VI Revival Trance" is told apart by "revival trance".
      return { id, ...d, key: [...new Set(words(d.deck))].filter(w => !STOP.has(w) && !/^[ivx]+$/.test(w) && !s.all.includes(w)), usd: market || low || null, sure: !!market };
    });
  }
  // Every word that names a set or a deck, and which of them each title word means. Titles share most of their words.
  list.known = [...new Set(list.flatMap(s => [...s.ways.flat(), ...s.decks.flatMap(d => d.key)]))]; list.meant = new Map();
  return list;
}
function meaning(has, index) {
  const all = new Set();
  for (const h of has) {
    if (!index.meant.has(h)) index.meant.set(h, index.known.filter(w => near(h, w)));
    for (const w of index.meant.get(h)) all.add(w);
  }
  return all;
}

// Which box a shop's product is: { id, lang }, or null when it is not clearly one of them.
// "Modern Horizons 3" is not "Modern Horizons", nor is "Double Masters 2022" "Double Masters", even if the right set is
// missing from the list. A year that is the set's own is fine.
const otherNumber = (has, s) => has.some((w, i) => !s.all.includes(w) && ((/^\d$/.test(w) && i && !/^(count|ct)$/.test(has[i + 1]) && s.all.some(x => near(has[i - 1], x))) || (/^(19|20)\d\d$/.test(w) && !s.ways.some(way => way.includes(w)) && !s.g.date.startsWith(w))));
// The sets a title can name, best first: those with all their words in it, and the most of them.
function findSets(has, index, usable) {
  const named = meaning(has, index), fits = [];
  for (const s of index) {
    const ways = s.ways.filter(way => way.every(w => named.has(w)));
    if (ways.length && usable(s) && !otherNumber(has, s)) fits.push({ s, length: Math.max(...ways.map(w => w.length)), short: ways[0] === s.ways[0] ? 0 : 1 });
  }
  fits.sort((a, b) => b.length - a.length || a.short - b.short || b.s.g.date.localeCompare(a.s.g.date));
  return fits.filter(f => f.length === fits[0].length);
}
// "(Release Date: January 29)", "(Limit 2)", "(PRE-ORDER FOR 2/5/2027)" say nothing about which product it is.
const tidy = title => title.replace(/\([^)]*(\b(release|pre-?\s?order|pr[eé]-?\s?commande|sortie|disponible)\b|\blimite? \d)[^)]*\)?/gi, ' ');
// The price tells a box from a single pack or a case of six, whatever the title says.
const priceFits = (price, item, rate, most = 2.3) => { const x = price / (item.usd * rate); return item.sure ? x > .45 && x < most : x > .3 && x < Math.max(most, 3); };

// `why`, if given, is told the reason for a refusal (used when checking the matcher by hand).
export function matchBox([full, price], index, rate, why = () => {}) {
  const title = tidy(full), t = plain(title);
  if (NOT.test(t)) return why('another kind of product'), null;
  const has = words(title), sets = findSets(has, index, s => s.boxes.length);
  if (!sets.length) return why('set not recognised'), null;
  for (const { s } of sets) { const hit = boxIn(s, title, t, has, price, rate, why); if (hit) return hit; }
  return null;
}
function boxIn(s, title, t, has, price, rate, why) {
  const lang = languageOf(title), extra = spareWords(has, s, lang), kind = kindOf(title);
  // A few boxes are listed per language. Otherwise a foreign box is the English one with a label.
  const same = s.boxes.filter(b => sameWords(b.extra, extra)), own = lang ? same.filter(b => b.lang === lang) : [];
  const boxes = own.length ? own : same.filter(b => !b.lang), of = k => boxes.filter(b => b.kind === k);
  if (!boxes.length) return why(`extra words: ${extra} (${s.g.set})`), null;
  let hits = of(kind);
  if (!hits.length && kind.includes('+')) hits = of(kind.replace(/\bdraft\+|\+draft\b/, '')); // "Jumpstart 2022 Draft Booster Box"
  // Shops often leave out "play" or "draft", or add one where the set had a single kind of ordinary booster.
  if (!hits.length && ['', 'play', 'draft'].includes(kind)) {
    const ordinary = boxes.filter(b => /^(|play|draft|epilogue|beyond)$/.test(b.kind));
    if (ordinary.length === 1) hits = ordinary;
  }
  const fits = hits.filter(b => b.usd != null ? priceFits(price, b, rate)
    : /\b(box|display|boite|bundle)\b/.test(t) && !/\bpaquet de \d+ cartes\b/.test(t) && price >= (kind.includes('bundle') ? 30 : 70));
  if (fits.length !== 1) return why(!hits.length ? `no "${kind}" box in ${s.g.set}: ${boxes.map(b => b.kind)}` : `price: ${hits.map(b => (price / (b.usd * rate)).toFixed(2))}x (${s.g.set})`), null;
  return { id: fits[0].id, lang: own.length ? '' : lang };
}

// ---------- Commander decks ----------
// A TCGplayer name taken apart: the deck, its edition, and whether it is a sealed `box` (a case or display with several
// decks) or a `group` ("Set of 4", one of each).
export function deckOf(name) {
  const edition = /\(\s*(collector's|premium|game) edition\s*\)/i.exec(name)?.[1].toLowerCase().replace("'s", '') || '', n = name.replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
  const kind = /\bset of \d/i.test(n) ? 'group' : /\b(case|display)\b/i.test(n) ? 'box' : 'deck';
  const m = /^(.*?)\bCommander(?: 20\d\d)? Decks?\b\s*-?\s*(.*)$/i.exec(n) || /^(Commander 20\d\d) - ()(.*)$/i.exec(n);
  const deck = (m ? m[2] || m[3] || (m[1].includes(' - ') ? m[1].split(' - ').pop() : '') : n).replace(/\b(case|display|decks?)\b|\[?\bset of \d+\]?/gi, ' ').replace(/\s+/g, ' ').trim();
  return { deck, edition, kind, count: +/\bset of (\d+)/i.exec(n)?.[1] || 0 };
}
// How a deck product is headed on the page, and where it goes in the list: sealed boxes, then sets, then single decks.
export function deckTitle(name) {
  const d = deckOf(name), edition = d.edition ? ` (${d.edition === 'collector' ? "Collector's" : d.edition[0].toUpperCase() + d.edition.slice(1)} Edition)` : '';
  const what = d.kind === 'group' ? `Set of ${d.count} decks` : d.kind === 'box' ? (d.deck ? `Sealed box of ${d.deck}` : 'Sealed box of decks') : d.deck;
  return { text: what + edition, order: ['box', 'group', 'deck'].indexOf(d.kind) * 2 + (d.edition ? 1 : 0), ...d };
}
const NOT_DECK = /\b(boosters?|sleeves?|deck box|playmat|binder|oversized|near mint|lightly played|theme decks?|event decks?|planeswalker decks?|intro|kit|bundle|scene box|minimal packaging|challenger|brawl decks?|empty|vide|custom|tapis|protege|album|portfolio|wall scroll|omnihive|ug|ultimate guard|gamegenic|ultra pro|dragon shield|opened|like new|usagee?)\b/;
export function matchDeck([full, price, stock = true], index, rate, why = () => {}) {
  const title = tidy(full), t = plain(title);
  const says = /\bcommander\b|\bdecks?\b/.test(t); // some shops only write "Tarkir: Dragonstorm - Mardu Surge"
  // "Precon" without "Commander" is the 60-card kind.
  if (NOT_DECK.test(t) || (/\bprecons?\b/.test(t) && !/\bcommander\b/.test(t))) return why('not a Commander deck'), null;
  const has = words(title), named = meaning(has, index), found = w => named.has(w), lang = languageOf(title);
  // The 2011 set called just "Commander" is named by nearly every title, so it cannot be told from one.
  const hasDecks = s => s.decks.length && s.all.some(w => w !== 'commander' && w !== 'deck');
  const edition = /\bcollect(or|ors)\b/.test(t) ? 'collector' : /\bpremium\b/.test(t) ? 'premium' : /\bgame edition\b/.test(t) ? 'game' : '';
  // Some sets call the dearer version "Premium", and shops still say "Collector's".
  const sameEdition = (d, s) => d.edition === edition || (edition === 'collector' && d.edition === 'premium' && !s.decks.some(x => x.edition === 'collector'));
  const several = /\b(set|ensemble|lot) (of|de) \d|\b\d decks\b|\bsets? of\b/.test(t) ? 'group' : /\b(case|cases|caisse|display|presentoir)\b/.test(t) ? 'box' : '';
  const count = +/\b(?:set|ensemble|lot|display|caisse|case) (?:of|de) (\d)\b/.exec(t)?.[1] || +/\b(\d) (?:decks|count)\b/.exec(t)?.[1] || 0;
  const set = findSets(has, index, hasDecks)[0];
  // A deck is known by its name. One-word names ("Science!") also need the set.
  let best = [];
  for (const s of index) for (const d of s.decks) {
    if (d.kind !== 'deck' || !d.key.length || !d.key.every(found) || ((d.key.length === 1 || !says) && set?.s !== s)) continue;
    const score = d.key.length + (set?.s === s ? 10 : 0);
    if (!best.length || score > best[0].score) best = [{ s, d, score }]; else if (score === best[0].score) best.push({ s, d, score });
  }
  let hits;
  if (several) {
    if (!says) return why('not a Commander deck'), null;
    const s = set?.s || best[0]?.s;
    if (!s) return why('set not recognised'), null;
    // A sealed box holds at least four decks, so "Set of 2" is never one, and "Set of 4" is not TCGplayer's "Set of 2".
    const boxes = s.decks.filter(d => d.kind !== 'deck' && sameEdition(d, s) && (!count || (d.kind === 'group' ? d.count === count : count >= 4))), same = boxes.filter(d => d.kind === several);
    hits = [same, boxes].map(l => l.filter(d => d.usd != null && priceFits(price, d, rate))).find(l => l.length) || [];
    // Something long sold out keeps an old price. Nobody can buy it, so its name is enough if only one product fits.
    if (!hits.length && !stock && same.length === 1) hits = same;
  } else {
    if (!best.length) {
      // No deck named: fine when the set only has one. At over twice the price of any one of them, it is the box with all of them.
      const only = set?.s.decks.filter(d => d.kind === 'deck' && sameEdition(d, set.s)) || [], dearest = Math.max(...only.map(d => d.usd ?? Infinity)) * rate;
      const whole = only.length > 1 && /\bcommander decks?\b/.test(t) && price > 2.2 * dearest ? set.s.decks.filter(d => d.kind === 'box' && sameEdition(d, set.s) && d.sure && price / (d.usd * rate) > .6 && price / (d.usd * rate) < 1.6) : [];
      if (whole.length === 1) return { id: whole[0].id, lang, note: 'check that it is the whole box' };
      if (only.length !== 1 || !/\bcommander\b/.test(t)) return why(set ? 'deck not recognised' : 'set not recognised'), null;
      best = [{ s: set.s, d: only[0] }];
    }
    const name = best[0].d.deck;
    hits = best.filter(b => sameEdition(b.d, b.s) && b.d.deck === name).map(b => b.d);
    if (best.some(b => b.d.deck !== name)) return why('several decks fit'), null;
    hits = hits.filter(d => d.usd == null ? price < 400 : priceFits(price, d, rate, d.edition ? 3.5 : 2.3));
  }
  if (hits.length !== 1) return why(`${several || 'deck'} ${edition}: ${hits.length} fit at that price`), null;
  return { id: hits[0].id, lang };
}

// A shop's best offer for each product: { product id: { price, stock, url, lang, title, note } }. English first, then in stock, then price.
// Where the English one is sold out but another language is in stock, that one is there too, as `other`.
export function matchShop(entries, index, rate) {
  const out = {}, other = {}, rank = o => [o.lang ? 1 : 0, !o.stock ? 2 : /pre-order/.test(o.note) ? 1 : 0, o.price];
  const keep = (list, id, offer) => { const [a, b] = [rank(offer), list[id] && rank(list[id])], d = b ? a.findIndex((v, k) => v !== b[k]) : 0; if (!b || (d >= 0 && a[d] < b[d])) list[id] = offer; };
  for (const entry of entries) {
    const m = matchBox(entry, index, rate) || matchDeck(entry, index, rate);
    if (!m) continue;
    const [title, price, stock, url, note] = entry, offer = { price, stock, url, lang: m.lang, title, note: [note, m.note, /\breprint\b|r[eé]impression/i.test(title) && 'reprint'].filter(Boolean).join(', ') };
    keep(out, m.id, offer); if (offer.lang && offer.stock) keep(other, m.id, offer);
  }
  for (const id in other) if (!out[id].stock) out[id].other = other[id];
  return out;
}
