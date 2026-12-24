// node --test test/page.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { collectionPage } from '../js/page.js';

const money = v => `$${v.toFixed(2)}`;
const card = (num, name, count, each, more = {}) => ({ num, name, count, each, worth: each == null ? null : count * each, foil: false, photo: 'data:image/webp;base64,AAAA', official: 'https://cards.example/a.jpg', ...more });
const page = sets => collectionPage({ sets, date: 'December 24, 2026', note: 'A guide.', money }).text();
const times = (text, part) => text.split(part).length - 1;

test('totals at the top, then sets, then cards with their own photo', async () => {
  const p = await page([
    { name: 'Tarkir: Dragonstorm', cards: [card('4', 'Bearer of Glory', 1, .12), card('4', 'Bearer of Glory', 2, 1.05, { foil: true }), card('9a', 'No price here', 3, null)] },
    { name: 'Dominaria United', cards: [card('263', 'Plains', 1, .3, { photo: undefined })] },
  ]);
  assert.ok(p.includes('<p class="total">$2.52</p>\n<p>7 cards from 2 sets, December 24, 2026</p>'));
  assert.ok(p.includes('Tarkir: Dragonstorm</span><span class="n">6 cards</span><span class="v">$2.22<'));
  assert.ok(p.includes('<span class="n">1 card</span><span class="v">$0.30<'));
  assert.equal(times(p, '<details class="card">'), 4);
  assert.ok(p.includes('Bearer of Glory <i>Foil</i></span><span class="n">&times;2</span><span class="v">$2.10<'));
  assert.ok(p.includes('>No price<'));
  assert.equal(times(p, 'alt="My '), 3);
  assert.ok(p.includes('alt="Official picture of Plains"') && p.includes('This is the official picture.'));
});

test('no script, and names cannot break the page', async () => {
  const p = await page([{ name: '"><script>x</script>', cards: [card('1', '<img src=x> & \'R&D\'', 1, 1)] }]);
  assert.ok(!p.includes('<script') && !p.includes('<img src=x'));
  assert.ok(p.includes('&#60;img src=x&#62; &#38; &#39;R&#38;D&#39;'));
});
