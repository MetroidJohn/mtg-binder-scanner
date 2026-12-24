// node --test test/boxshops.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { bySet, indexSets, matchBox, matchDeck, deckOf, deckTitle, matchShop, delivered, fromShopify, fromAtelier, readShop } from '../js/boxshops.js';
import { choose, setNames } from '../tools/find_lists.mjs';

// [TCGplayer id, name, lowest, market] in US dollars. Prices are made up but in proportion.
const SETS = [
  { set: 'Reality Fracture', date: '2026-10-02', boxes: [[1, 'Reality Fracture - Play Booster Display', 110, 118], [2, 'Reality Fracture - Collector Booster Display', 340, 349], [3, 'Reality Fracture - Bundle', 45, 50], [4, 'Reality Fracture - Secret Lair Bundle', 80, 90]] },
  { set: 'Star Trek', date: '2026-11-13', boxes: [[10, 'Star Trek - Play Booster Display', 108, 113], [11, 'Star Trek - Bundle', 40, 43], [12, 'Star Trek - Beam Me Up Bundle', 110, 122]] },
  { set: 'Innistrad', date: '2011-09-30', boxes: [[20, 'Innistrad - Booster Box', 700, 750]] },
  { set: 'Innistrad: Crimson Vow', date: '2021-11-19', boxes: [[21, 'Innistrad: Crimson Vow - Draft Booster Display', 120, 130], [22, 'Innistrad: Crimson Vow - Set Booster Display', 130, 140], [23, 'Innistrad: Crimson Vow - Collector Booster Display', 220, 240]] },
  { set: 'Dominaria', date: '2018-04-27', boxes: [[30, 'Dominaria - Booster Box', 180, 190]] },
  { set: 'Dominaria United', date: '2022-09-09', boxes: [[31, 'Dominaria United - Set Booster Box', 270, 279], [32, 'Dominaria United - Draft Booster Box', 180, 189]] },
  { set: 'Duskmourn: House of Horror', date: '2024-09-27', boxes: [[40, 'Duskmourn: House of Horror - Play Booster Display', 120, 125]] },
  { set: "Marvel's Spider-Man", date: '2025-09-26', boxes: [[50, "Marvel's Spider-Man - Play Booster Display", 110, 116]] },
  { set: 'Teenage Mutant Ninja Turtles', date: '2026-03-06', boxes: [[60, 'Teenage Mutant Ninja Turtles - Play Booster Display', 105, 109], [61, 'Teenage Mutant Ninja Turtles - Pizza Bundle', 85, 91]] },
  { set: 'Magic 2014 (M14)', date: '2013-07-19', boxes: [[70, 'Magic 2014 (M14) - Booster Box', 300, 312]] },
  { set: 'Nauctis: The Sunken Realm', date: '2027-02-05', boxes: [[80, 'Nauctis: The Sunken Realm - Booster Display', null, null]] },
];
const index = indexSets(SETS), id = (title, price) => matchBox([title, price], index, 1.44)?.id ?? null;

test('the same box under different shops\' names', () => {
  for (const [title, price] of [['MTG - Reality Fracture - English Play Booster Box / Boîte de 30 paquets', 189.95], ['Magic: The Gathering - Reality Fracture play booster', 168.99],
    ['MTG Reality Fracture Play Booster Box', 159.5], ['Reality Fracture - Play Booster Box (anglais)', 209.99], ['MTG Reality Fracture - Play Booster Box (Limit 2) (Release Date: October 2)', 174.95]]) assert.equal(id(title, price), 1, title);
  assert.equal(id('Magic: The Gathering - Star Trek - Boîte de Play Boosters (30 paquets)', 204.95), 10);
  assert.equal(id('Magic: The Gathering - Marvel Spider Man - Play booster', 219.99), 50);
  assert.equal(id('MTG Duskmourn Play Booster Box', 199.99), 40);
  assert.equal(id('MTG - 2014 Core Set - English Booster Box', 274.95), 70);
});

test('typing slips and missing words', () => {
  assert.equal(id('Magic: The Gathering - Teenage Mutan Ninja Turtles - Play booster', 229.99), 60);
  assert.equal(id('REALITY FRACTURE Booster box', 164.99), 1, 'no "play"');
  assert.equal(id('MTG Dominaria Draft Booster Box', 259.99), 30, 'the set only had one kind');
});

test('sets whose names contain each other', () => {
  assert.equal(id('Magic: The Gathering - Innistrad: Crimson Vow - Draft Booster Box', 214.99), 21);
  assert.equal(id('MTG Innistrad Booster Box', 999.99), 20);
  assert.equal(id('MTG Dominaria United Set Booster Box (30 Packs)', 379.99), 31);
  assert.equal(id('MTG Dominaria Booster Box', 269.95), 30);
});

test('packs, cases and combinations are not boxes', () => {
  assert.equal(id('MTG - Reality Fracture - English Play Booster Box / Paquet de 15 cartes', 6.95), null);
  assert.equal(id('Reality Fracture - Collector Booster (anglais)', 59.99), null);
  assert.equal(id('MTG - Reality Fracture - English Play Booster Box / Caisse de 6 boîtes', 1099.95), null);
  assert.equal(id('Magic: the Gathering - Reality Fracture - Play Booster + Collector Booster Combo', 659.99), null);
  assert.equal(id('Reality Fracture - Collector Booster Display Case', 3399.99), null);
  assert.equal(id('Pokemon ME02 Phantasmal Flames Booster Box (EN)', 199.99), null);
});

test('special bundles only match themselves', () => {
  assert.equal(id('MTG Star Trek Bundle', 54.94), 11);
  assert.equal(id('Magic: The Gathering - Star Trek - Beam Me Up Bundle', 159.99), 12);
  assert.equal(id('MTG Reality Fracture Secret Lair Bundle', 119.95), 4);
  assert.equal(id('MTG - Teenage Mutant Ninja Turtles - English Pizza Bundle', 154.95), 61);
  assert.equal(id('Teenage Mutant Ninja Turtles - Bundle', 89.99), null);
});

test('a box with no US price yet needs to say it is a box', () => {
  assert.equal(id('Nauctis: The Sunken Realm  Booster box', 169.99), 80);
  assert.equal(id('Nauctis: The Sunken Realm - Play Booster Pack', 7.99), null);
});

test('other languages are marked, and English comes first', () => {
  assert.equal(matchBox(['MTG Reality Fracture Boîte de Boosters de Jeu (FR)', 159.99], index, 1.44).lang, 'French');
  const best = matchShop([['MTG Reality Fracture Boîte de Boosters de Jeu (FR)', 149.99, true, 'fr'], ['MTG Reality Fracture Play Booster Box', 169.99, false, 'sold'], ['MTG Reality Fracture Play Booster Box (EN)', 179.99, true, 'en']], index, 1.44);
  assert.equal(best[1].url, 'en'); assert.equal(best[1].other, undefined, 'in English and in stock: nothing else needed');
  const only = matchShop([['MTG Reality Fracture Play Booster Box', 169.99, false, 'sold'], ['MTG Reality Fracture Boîte de Boosters de Jeu (FR)', 159.99, true, 'fr2'], ['MTG Reality Fracture Boîte de Boosters de Jeu (FR)', 149.99, true, 'fr'], ['MTG Reality Fracture Play Booster Box (JP)', 119.99, false, 'jp']], index, 1.44)[1];
  assert.equal(only.url, 'sold'); assert.deepEqual([only.other.url, only.other.lang, only.other.stock], ['fr', 'French', true], 'the French one can still be bought');
});

test('delivery', () => {
  assert.deepEqual(delivered({ free: 150, fee: 20 }, 149.99), { total: 169.99, text: '$169.99 with delivery' });
  assert.deepEqual(delivered({ free: 150, fee: 20 }, 150), { total: 150, text: 'free delivery' });
  assert.deepEqual(delivered({ free: 200 }, 100), { total: 117, text: 'about $117 with delivery' });
});

test('reading shop pages', () => {
  assert.deepEqual(fromShopify([{ title: 'Box A', handle: 'box-a', variants: [{ title: 'Default Title', price: '99.99', available: true }, { title: 'Case', price: '500.00', available: false }] }], 'https://shop.example'),
    [['Box A', 99.99, true, 'https://shop.example/products/box-a', ''], ['Box A / Case', 500, false, 'https://shop.example/products/box-a', '']]);
  const page = '<a class="card" href="/en/product/box-b/" data-slug="box-b"><span class="badge b-out">Sold out</span><span class="name">The Brothers&#39; War &amp; more</span><span class="price" data-cad="159.5">$159.50</span></a>';
  assert.deepEqual(fromAtelier(page, 'https://shop.example'), [["The Brothers' War & more", 159.5, false, 'https://shop.example/en/product/box-b/', '']]);
});

// ---------- Commander decks ----------
const DECKS = indexSets(bySet([
  { set: 'Star Trek', date: '2026-11-13', boxes: [[10, 'Star Trek - Play Booster Display', 108, 113]] },
  { set: 'Commander: Star Trek', date: '2026-11-13', boxes: [], decks: [[100, 'Star Trek Commander Deck - Klingon Fury', 30, 33], [101, 'Star Trek Commander Deck - Federation Fleet', 40, 45],
    [102, "Star Trek Commander Deck - Klingon Fury (Collector's Edition)", 70, 72], [103, 'Star Trek Commander Deck Case', 200, 207], [104, "Star Trek Commander Deck Case (Collector's Edition)", 400, 436]] },
  { set: 'Commander: Lorwyn Eclipsed', date: '2026-01-23', boxes: [], decks: [[110, 'Lorwyn Eclipsed Commander Deck - Blight Curse', 35, 38], [111, 'Lorwyn Eclipsed Commander Deck - Dance of the Elements', 35, 38], [112, 'Lorwyn Eclipsed Commander Deck Display', 125, 131], [113, 'Lorwyn Eclipsed Commander Decks [Set of 2]', 70, 78]] },
  { set: 'Universes Beyond: Fallout', date: '2024-03-08', boxes: [], decks: [[120, 'Universes Beyond: Fallout - Science! Commander Deck', 45, 50], [121, 'Universes Beyond: Fallout - Hail, Caesar Commander Deck', 80, 90]] },
  { set: 'Commander: Teenage Mutant Ninja Turtles', date: '2026-03-06', boxes: [], decks: [[130, 'Teenage Mutant Ninja Turtles Commander Deck - Turtle Power!', 48, 50], [131, 'Teenage Mutant Ninja Turtles Commander Deck - Turtle Power! Case', 180, 188]] },
  { set: 'Commander: FINAL FANTASY', date: '2025-06-13', boxes: [], decks: [[140, 'FINAL FANTASY Commander Deck - FINAL FANTASY VII Limit Break', 50, 56]] },
  { set: 'Commander: Nauctis: The Sunken Realm', date: '2027-02-05', boxes: [], decks: [[150, 'Nauctis: The Sunken Realm Commander Deck - Seal the Deal', 58, 61], [151, 'Nauctis: The Sunken Realm Commander Deck - Seal the Deal (Premium Edition)', 130, 140]] },
]));
const deck = (title, price) => matchDeck([title, price], DECKS, 1.44)?.id ?? null;

test('Commander groups join their set', () => {
  assert.deepEqual(DECKS.map(s => s.g.set).slice(0, 3), ['Nauctis: The Sunken Realm', 'Star Trek', 'Teenage Mutant Ninja Turtles']);
  assert.equal(DECKS.find(s => s.g.set === 'Star Trek').boxes.length, 1);
});

test('reading TCGplayer deck names', () => {
  assert.deepEqual(deckOf("Modern Horizons 3 Commander Deck - Tricky Terrain (Collector's Edition)"), { deck: 'Tricky Terrain', edition: 'collector', kind: 'deck', count: 0 });
  assert.equal(deckOf('Universes Beyond: Doctor Who - Paradox Power Commander Deck').deck, 'Paradox Power');
  assert.equal(deckOf('Commander 2013 - Eternal Bargain Deck').deck, 'Eternal Bargain');
  assert.deepEqual(deckOf('Commander 2019 - Set of 4'), { deck: '', edition: '', kind: 'group', count: 4 });
  assert.equal(deckTitle("Star Trek Commander Deck Case (Collector's Edition)").text, "Sealed box of decks (Collector's Edition)");
});

test('single decks, however the shop writes them', () => {
  for (const title of ['MTG - Star Trek - English Commander Deck / Klingon Fury', 'Magic: The Gathering - Star Trek - Deck Commander / Klingon Fury', 'MTG Star Trek Klingon Fury Commander Deck']) assert.equal(deck(title, 69.99), 100, title);
  assert.equal(deck("Star Trek - Commander Deck - Klingon Fury - Collector's Edition (anglais)", 149.99), 102);
  assert.equal(deck('MTG Fallout - Science! Commander Deck', 69.95), 120);
  assert.equal(deck('Teenage Mutant Ninja Turtles-  Commander DECK', 74.99), 130, 'the set only has one');
  assert.equal(deck('MTG - Final Fantasy - English Commander Deck - Limit Break', 89.95), 140);
  assert.equal(deck("Nauctis: The Sunken Realm - Commander Deck Collector's Edition - Seal the Deal", 199.99), 151, 'called Premium by TCGplayer');
});

test('sealed boxes and sets of decks', () => {
  assert.equal(deck('MTG Star Trek Commander (Set of 4)', 282.5), 103);
  assert.equal(deck('MTG - Star Trek - English Collector Commander Deck / Ensemble de 4', 599.95), 104);
  assert.equal(deck('MTG - Lorwyn Eclipsed - English Commander Decks / Set de 2 (1 de chaque)', 89.95), 113);
  assert.equal(deck('MTG Lorwyn Eclipsed Commander Deck (Set of 4)', 242.22), 112, 'not the set of 2');
});

test('not Commander decks', () => {
  assert.equal(deck('Star Trek - Play Booster Box', 164.95), null);
  assert.equal(deck('Star Trek Klingon Fury Commander Deck Sleeves', 60), null);
  assert.equal(deck('Star Trek Commander Deck - Romulan Ruse', 69.99), null, 'no such deck');
  assert.equal(matchBox(['MTG Star Trek Commander (Set of 4)', 162], DECKS, 1.44), null);
});

test('a number after the name is another set, even when that set is missing', () => {
  const only = indexSets([{ set: 'Modern Horizons', date: '2019-06-14', boxes: [[1, 'Modern Horizons - Booster Box', 380, 400]] }, { set: 'Double Masters', date: '2020-08-07', boxes: [[2, 'Double Masters - Booster Box', 900, 1000]] }]);
  const at = (title, price) => matchBox([title, price], only, 1.44)?.id ?? null;
  assert.equal(at('MTG - Modern Horizons 3 - English Play Booster Box', 499.95), null);
  assert.equal(at('MTG Modern Horizons Booster Box (36 Packs)', 499.95), 1);
  assert.equal(at('MTG Double Masters 2022 Draft Booster Box', 999.99), null);
  assert.equal(at('MTG Double Masters 2020 Booster Box', 1449.99), 2, 'the year it came out');
});

test('boxes listed per language, and sets sharing a name', () => {
  const list = indexSets([{ set: 'FINAL FANTASY', date: '2025-06-13', boxes: [[1, 'FINAL FANTASY - Chocobo Bundle', 300, 319], [2, 'FINAL FANTASY - Chocobo Bundle (Japanese)', 220, 230], [3, 'FINAL FANTASY - Play Booster Display', 300, 320]] },
    { set: 'Mystery Booster: Retail Exclusives', date: '2020-03-13', boxes: [[4, 'Mystery Booster - Booster Box [Retail Exclusive]', 400, 420]] }, { set: 'Mystery Booster: Convention Edition Exclusives', date: '2019-11-07', boxes: [[5, 'Mystery Booster - Booster Box [Convention Edition]', 300, 320]] },
    { set: 'Adventures in the Forgotten Realms', date: '2021-07-23', boxes: [[6, 'Adventures in the Forgotten Realms - Set Booster Display', 190, 200], [7, 'Adventures in the Forgotten Realms - Draft Booster Box', 180, 190]] }]);
  const at = (title, price) => matchBox([title, price], list, 1.44);
  assert.deepEqual(at('MTG Final Fantasy Bundle Chocobo (Jp)', 315.05), { id: 2, lang: '' }, 'its own listing, so no label');
  assert.deepEqual(at('MTG Final Fantasy Boîte de Boosters de Jeu (FR)', 299.99), { id: 3, lang: 'French' });
  assert.equal(at('MTG - Mystery Booster Convention Edition Box / Boîte de 24 paquets', 399.95)?.id, 5);
  assert.equal(at('MTG - Dungeons & Dragons Adventures In The Forgotten Realms - English Set Box', 299.95)?.id, 6);
});

test('decks: names that look like noise, and things that only look like decks', () => {
  const list = indexSets(bySet([{ set: 'Commander: FINAL FANTASY', date: '2025-06-13', boxes: [], decks: [[1, 'FINAL FANTASY Commander Deck - FINAL FANTASY VII Limit Break', 50, 56], [2, 'FINAL FANTASY Commander Deck - FINAL FANTASY VII Limit Break (Game Edition)', 80, 84]] },
    { set: 'Starter Commander Decks', date: '2022-12-02', boxes: [], decks: [[3, 'Starter Commander Deck - Token Triumph', 30, 34]] },
    { set: 'Commander: Lorwyn Eclipsed', date: '2026-01-23', boxes: [], decks: [[4, 'Lorwyn Eclipsed Commander Deck Display', 125, 131]] },
    { set: 'Commander: Marvel Super Heroes', date: '2026-06-26', boxes: [], decks: [[5, 'Marvel Super Heroes Commander Deck - Avengers Assemble', 45, 48]] }]));
  const at = (title, price) => matchDeck([title, price], list, 1.44)?.id ?? null;
  assert.equal(at('MTG Final Fantasy - Commander Deck (Limit Break)', 99.95), 1);
  assert.equal(at('MTG Final Fantasy Commander Deck - Limit Break (Limit 2)', 99.95), 1);
  assert.equal(at('MTG Starter Commander Deck Token Triumph', 49.99), 3);
  assert.equal(at('MTG Lorwyn Eclipsed 8-Count Precon Deck Display', 181.5), null, '60-card decks');
  assert.equal(at('Tapis de Jeu: Avengers Assemble - Marvel Super Heroes', 39.99), null, 'a play mat');
});

test('pre-orders are marked, and lose to something on the shelf', () => {
  const page = '<a class="card" href="/en/product/a/"><span class="badge b-pre">Pre-order</span><span class="name">MTG Reality Fracture Play Booster Box (Reprint)</span><span class="price" data-cad="139.5">$139.50</span></a>'
    + '<a class="card" href="/en/product/b/"><span class="badge b-wh">Ships from warehouse in 3 to 7 business days</span><span class="name">MTG Reality Fracture Play Booster Box</span><span class="price" data-cad="159.5">$159.50</span></a>';
  const entries = fromAtelier(page, 'https://shop.example');
  assert.deepEqual(entries.map(e => e[4]), ['pre-order', 'ships in 3 to 7 business days']);
  assert.equal(matchShop(entries, index, 1.44)[1].price, 159.5);
  assert.equal(matchShop(entries.slice(0, 1), index, 1.44)[1].note, 'pre-order, reprint');
  assert.equal(fromShopify([{ title: 'Précommande MTG - Star Trek', handle: 'x', tags: ['pre-order'], variants: [{ title: 'Default Title', price: '1', available: true }] }], 's')[0][4], 'pre-order');
  assert.equal(fromShopify([{ title: 'MTG - Star Trek', handle: 'x', tags: ['pre-order'], variants: [{ title: 'Default Title', price: '1', available: true }] }], 's')[0][4], '', 'tags are often out of date');
});

test('the old set called "Commander" does not claim every deck', () => {
  const list = indexSets(bySet([{ set: 'Commander', date: '2011-06-17', boxes: [], decks: [[1, 'Commander Deck - Heavenly Inferno', 100, 110]] },
    { set: 'Commander: Nauctis: The Sunken Realm', date: '2027-02-05', boxes: [], decks: [[2, 'Nauctis: The Sunken Realm Commander Deck Case', 160, 169]] }]));
  assert.equal(matchDeck(['MTG Nauctis Commander Decks (Set of 4)', 209.99], list, 1.44)?.id, 2);
  assert.equal(matchDeck(['MTG Commander Heavenly Inferno Deck', 169.99], list, 1.44)?.id, 1);
});

test('decks: accessories and opened products are refused, and a whole box is known by its price', () => {
  const list = indexSets(bySet([{ set: 'Commander: Star Trek', date: '2026-11-13', boxes: [], decks: [[1, 'Star Trek Commander Deck - Klingon Fury', 28, 33.25], [2, 'Star Trek Commander Deck - We Are the Borg', 63, 67.15], [3, 'Star Trek Commander Deck Case', 193, 206.64], [4, "Star Trek Commander Deck - We Are the Borg (Collector's Edition)", 156, 160.14], [5, "Star Trek Commander Deck - Klingon Fury (Collector's Edition)", 65, 72.29], [6, "Star Trek Commander Deck Case (Collector's Edition)", 425, 435.68]] }]));
  const at = (title, price) => matchDeck([title, price], list, 1.44);
  assert.deepEqual(at('Magic: The Gathering - Star Trek - Collector Commander Deck', 639.99), { id: 6, lang: '', note: 'check that it is the whole box' });
  assert.equal(at('Magic: The Gathering - Star Trek - Commander Deck (EN)', 249.99).id, 3);
  assert.equal(at('Magic: The Gathering - Star Trek - Commander Deck (EN)', 69.99), null, 'one deck, and no saying which');
  for (const no of ['UG Deck Case Omnihive 1000+ MTG Star Trek', 'Ultimate Guard Deck Case 100+ MTG Star Trek', 'Gamegenic Star Trek Album - Klingon Fury', 'MTG Star Trek Commander Deck Klingon Fury (Opened, Like New)']) assert.equal(at(no, 60), null, no);
});

test('a shop is read list by list: one that is gone is skipped, one that fails twice fails the shop', async () => {
  const real = globalThis.fetch, asked = [], product = h => ({ title: h, handle: h, variants: [{ title: 'Default Title', price: '100', available: true }] });
  const answers = { a: [200, { products: [product('one')] }], gone: [404, {}], b: [200, { products: [product('two')] }], down: [500, {}] };
  globalThis.fetch = async url => { const l = /collections\/([^/]+)/.exec(url)[1]; asked.push(l); const [status, body] = answers[l]; return { ok: status === 200, status, json: async () => body }; };
  try {
    const shop = { name: 'S', site: 'https://shop.example', lists: ['a'] };
    assert.deepEqual((await readShop(shop)).map(e => e[0]), ['one']);
    assert.deepEqual((await readShop(shop, ['a', 'gone', 'b'])).map(e => e[0]).sort(), ['one', 'two']);
    asked.length = 0; await assert.rejects(readShop(shop, ['a', 'down'])); assert.equal(asked.filter(l => l === 'down').length, 2);
    await assert.rejects(readShop(shop, ['gone']), /empty list/);
  } finally { globalThis.fetch = real; }
});

test('the daily job picks the usual lists, then the cheapest that add something, in stock first', () => {
  const hit = (key, stock, recent = true) => ({ key, stock, recent }), lists = [{ handle: 'usual', cost: 30, hits: [hit('a', true)] }, { handle: 'empty', cost: 9, hits: [] }, { handle: 'everything', cost: 200, hits: [hit('a', true), hit('b', true), hit('c', false)] }, { handle: 'new-set', cost: 9, hits: [hit('b', true)] }, { handle: 'last-set', cost: 9, hits: [hit('c', false)] }, { handle: 'bulky', cost: 90, hits: [hit('d', false)] }, { handle: 'old-set', cost: 9, hits: [hit('e', false, false)] }];
  assert.deepEqual(choose(['usual', 'empty', 'deleted'], lists), ['usual', 'new-set', 'last-set']);
});

test('lists named only after a set are read too', () => {
  const names = setNames([{ set: 'Reality Fracture', date: '2026-10-02' }, { set: 'Duskmourn: House of Horror', date: '2026-01-02' }, { set: 'Commander', date: '2026-06-17' }, { set: 'Magic: The Gathering Foundations', date: '2026-02-02' }, { set: 'Alpha Edition', date: '1993-08-05' }], '2025-01-01');
  assert.deepEqual(names, ['reality fracture', 'duskmourn house of horror', 'duskmourn']);
});

test('French boxes, and boxes long sold out', () => {
  const list = indexSets(bySet([{ set: 'Reality Fracture', date: '2026-10-02', boxes: [[1, 'Reality Fracture - Play Booster Display', 104, 117.37]], decks: [] }, { set: 'Commander: Bloomburrow', date: '2024-08-02', boxes: [], decks: [[2, 'Bloomburrow Commander Deck Case', 400, 420], [3, 'Bloomburrow Commander Deck - Animated Army', 60, 70]] }]));
  assert.deepEqual(matchBox(['MTG Reality Fracture - Booster Box (FRANCAIS/FRENCH)', 124.99], list, 1.44), { id: 1, lang: 'French' });
  const old = stock => matchDeck(['Bloomburrow - Commander Deck Case', 174.99, stock], list, 1.44)?.id ?? null;
  assert.equal(old(false), 2, 'sold out at the price it had then'); assert.equal(old(true), null, 'for sale at that price, it is something else');
});
