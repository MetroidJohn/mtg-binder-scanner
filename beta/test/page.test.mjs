// node --test test/page.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { collectionPage } from '../js/page.js';

const money = v => `$${v.toFixed(2)}`;
const card = (num, name, kinds, more = {}) => ({ num, name, kinds: kinds.map(([count, each, foil = false]) => ({ count, each, foil })), photo: 'data:image/webp;base64,AAAA', official: 'https://cards.example/a.jpg', ...more });
const page = (sets, more) => collectionPage({ sets, date: 'December 24, 2026', note: 'A guide.', money, ...more }).text();
const times = (text, part) => text.split(part).length - 1;
const SETS = [
  { name: 'Tarkir: Dragonstorm', cards: [card('4', 'Bearer of Glory', [[1, .12], [2, 1.05, true]]), card('9a', 'No price here', [[3, null]]), card('10', 'Shiny', [[1, 2, true]])] },
  { name: 'Dominaria United', cards: [card('263', 'Plains', [[4, .32]], { photo: undefined })] },
];

test('totals at the top, then sets, then cards with their own photo', async () => {
  const p = await page(SETS);
  assert.ok(p.includes('<p class="total">$5.50 <small>CAD</small></p>\n<p>11 cards from 2 sets, December 24, 2026</p>'));
  assert.ok(p.includes('<h2>Tarkir: Dragonstorm</h2><span class="n">7 cards</span><span class="v">$4.22</span>'));
  assert.equal(times(p, '<details class="card">'), 4);
  assert.ok(p.includes('Bearer of Glory</span><span class="n">#4, 1 regular, 2 foil</span><span class="v">$2.22<'), 'one line for both finishes');
  assert.ok(p.includes('Shiny</span><span class="n">#10, Foil</span><span class="v">$2.00<'));
  assert.ok(p.includes('Plains</span><span class="n">#263, 4 \u00d7 $0.32</span><span class="v">$1.28<'));
  assert.ok(p.includes('#9a, 3 copies</span><span class="v">No price<') && p.includes('3 cards without a price are not counted in it.'));
  assert.equal(times(p, 'data:image/webp'), 3);
  assert.equal(times(p, '<i style="background-image:url(&#34;https://cards.example/a.jpg&#34;)"></i></span>'), 3, 'the official picture beside each photo'); assert.equal(times(p, '<span>My card</span><span>Official, from Scryfall</span>'), 3);
  assert.equal(times(p, 'The official picture. I have no photo of mine yet.'), 1);
});

const WANTS = [{ name: 'Tarkir: Dragonstorm', cards: [{ num: '8', name: 'Dragonback Lancer', each: .37, official: 'https://cards.example/8.jpg' }, { num: '171', name: 'Barrensteppe Siege', each: null, official: 'https://cards.example/171.jpg', other: '384' }] }, { name: 'Dominaria United', cards: [] }];
test('the cards you are looking for', async () => {
  const p = await page(SETS, { wants: WANTS }), part = p.slice(p.indexOf('<h2 class="part">'));
  assert.ok(p.indexOf('Plains</span>') < p.indexOf('Cards I\u2019m looking for</h2>'), 'after your own cards'); assert.ok(p.includes('content="11 cards from 2 sets. Looking for 2 more."'));
  assert.ok(part.includes('<h3>Tarkir: Dragonstorm</h3><span class="n">2 cards</span></summary>') && !part.includes('Dominaria'), 'only sets where something is missing');
  assert.ok(part.includes('Dragonback Lancer</span><span class="n">#8</span><span class="v">$0.37</span>') && part.includes('Barrensteppe Siege</span><span class="n">#171, I have another version</span><span class="v">No price</span>') && part.includes('The version I have is #384.'));
  assert.ok(p.includes('<p class="total">$5.50 <small>CAD</small></p>'), 'they are not counted in what yours are worth'); assert.equal(times(part, '<img'), 0, 'their pictures are only fetched once opened'); assert.equal(times(part, '<i style="background-image'), 2);
  const none = await page(SETS); assert.ok(!none.includes('looking for') && none.includes('content="11 cards from 2 sets."'));
  assert.ok(!/\$|>No price</.test((await page(SETS, { wants: WANTS, prices: false })).split('<body>')[1]));
});

test('without prices, wanted or not, no amount is shown', async () => {
  for (const p of [await page(SETS, { prices: false }), await page([{ name: 'S', cards: [card('1', 'A', [[2, null]]), card('2', 'B', [[9, null]])] }])]) {
    assert.ok(!/\$|\bCAD\b|>No price<|<footer/.test(p.slice(p.indexOf('<body>'))));
    assert.match(p, /<p class="total">11 cards<\/p>\n<p>from [12] sets?, December/);
  }
});

test('names cannot break the page', async () => {
  const p = await page([{ name: '"><script>x</script>', cards: [card('1', '<img src=x> & \'R&D\'', [[1, 1]])] }]);
  assert.equal(times(p, '<script'), 1);
  const odd = await page([{ name: 'S', cards: [card('1', 'A', [[1, 1]], { official: 'https://x/a.jpg?1")\\"><b>' })] }]);
  assert.ok(odd.includes('<i style="background-image:url(&#34;https://x/a.jpg?1%22)%5C%22&#62;&#60;b&#62;&#34;)"></i>'), 'an address cannot end its style');
  assert.ok(!p.includes('<img src=x') && p.includes('&#60;img src=x&#62; &#38; &#39;R&#38;D&#39;'));
});
