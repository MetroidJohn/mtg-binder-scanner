// node --test test/pages.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { missing } from '../js/pages.js';
import { shows, merge, doubt } from '../js/pages.js';

// Scores as real photos of real pages gave them. Cards are positions in the set.
const read = (status, card, ...scores) => ({ status, card: status === 'sure' || status === 'check' ? card : null, behind: status === 'behind' ? card : null, candidates: scores.map(([card, score]) => ({ card, score })) });
const good = (card, score = .85) => read('sure', card, [card, score], [90, .6]);
const page = f => Array.from({ length: 9 }, (_, i) => f(i));

test('a photo is only used if it shows the card', () => {
  assert.ok(shows(good(3)));
  assert.ok(shows({ ...read('check', 15, [15, .43], [217, .48]), status: 'sure' }), 'confirmed by a tap');
  assert.ok(!shows(read('empty', null, [54, .35], [0, .33])));
  const have = { ...read('behind', 9, [9, .81], [7, .66]), status: 'sure', card: 0 };
  assert.ok(!shows(have), '"I have it now", saved before `seen` existed: the photo shows the card behind');
  assert.ok(!shows({ ...have, seen: false }) && shows({ ...have, seen: true }));
});

test('a worse photo of the same page changes nothing, and the better cut-outs are kept', () => {
  const old = page(i => i < 2 ? read('behind', i + 9, [i + 9, .8]) : good(i)), next = page(i => i < 3 ? read('empty', null, [40, .3]) : i < 7 ? read('check', i + 20, [i + 20, .45], [i, .43]) : good(i, i === 7 ? .7 : .84));
  assert.deepEqual(merge(old, next), [2, 3, 4, 5, 6, 7]);
  assert.deepEqual(next.map(x => x.status), ['empty', 'empty', ...Array(7).fill('sure')]);
  assert.deepEqual(next.slice(2).map(x => x.card), [2, 3, 4, 5, 6, 7, 8]);
});

test('a better photo replaces, and a card that left its pocket is noticed', () => {
  const old = page(i => good(i, .7)), next = page(i => i === 4 ? read('behind', 13, [13, .8]) : good(i, .9));
  assert.deepEqual(merge(old, next), []);
  assert.equal(next[4].status, 'behind');
});

test('another card in the pocket is asked about, not renamed', () => {
  const old = page(good), next = page(i => i === 5 ? read('check', 300, [300, .95], [5, .5]) : good(i));
  old[5].added = 5; merge(old, next);
  assert.equal(next[5].status, 'check'); assert.equal(next[5].added, undefined, 'so the first card is never taken away');
});

test('corrections by hand survive the same misreading, but not a clear new card', () => {
  const old = page(good);
  Object.assign(old[4], { card: 376, byHand: true, seen: true, added: 376 }); Object.assign(old[5], { status: 'empty', card: null, byHand: true });
  Object.assign(old[6], { ...read('behind', 15, [15, .8]), status: 'sure', card: 6, byHand: true, seen: false });
  const again = page(i => i === 6 ? read('behind', 15, [15, .82]) : good(i)); merge(old, again);
  assert.deepEqual([again[4].card, again[4].added, shows(again[4])], [376, 376, true]); assert.equal(again[5].status, 'empty');
  assert.deepEqual([again[6].status, again[6].card, shows(again[6])], ['sure', 6, false], '"I have it now", not in the binder yet');
  const put = page(good); merge(old, put); assert.ok(put[6].card === 6 && shows(put[6]), 'now it is in the binder, and its photo is used');
  const other = page(i => i === 4 ? read('sure', 4, [4, .9]) : i === 5 ? read('sure', 200, [200, .9]) : good(i)); old[4].candidates = [{ card: 60, score: .7 }]; merge(old, other);
  assert.deepEqual([other[4].card, other[5].card], [4, 200]);
});

test('one or two matches without any page order are asked about', () => {
  const few = [good(1), good(70), read('check', 3, [3, .5])], many = [good(1), good(70), good(33)];
  doubt(null, few); doubt(null, many); assert.deepEqual([...few, ...many].map(x => x.status), ['check', 'check', 'check', 'sure', 'sure', 'sure']);
  const placed = [good(1)]; doubt(0, placed); assert.equal(placed[0].status, 'sure');
});

test('what a binder of a set still lacks', () => {
  const names = ['Ann', 'Bob', 'Cid', 'Dan', 'Eve', 'Fay', 'Gus', 'Hal', 'Ida', 'Joe', 'Kim // Kim Again', 'Lou', 'Plains', 'Ann', 'Bob', 'Kim', 'Max', 'Ned'], cards = names.map((name, i) => ({ id: `c${i}`, name })), at = (...have) => (scans = [], size = 3) => missing(cards, c => have.includes(+c.id.slice(1)), scans, size);
  const page = (start, text) => ({ start, slots: [...text].map(x => ({ status: { X: 'sure', '.': 'empty', b: 'behind', '?': 'check' }[x] })) });
  assert.deepEqual(at(0, 1, 3)(), [2], 'a page with one card may be there by chance, one with two is known');
  assert.deepEqual(at(0, 1, 3)([page(3, 'X.b')]), [2, 4, 5], 'a scanned page is known, whatever is on it'); assert.deepEqual(at()([page(0, '...')]), [0, 1, 2]);
  assert.deepEqual(at(0, 1, 3)([page(3, 'X.?')]), [2, 4], 'not a pocket that has to be checked'); assert.deepEqual(at(0)([{ ...page(0, 'X..'), start: null }]), [], 'nor a page with an unknown place');
  assert.deepEqual(at(0)([page(9, '...'), page(12, '....'), page(16, '..')]), [9, 10, 11, 16, 17], 'no basic lands, and no second version of a card');
  assert.deepEqual(at(13)([page(0, '...')]), [0, 1, 2], 'owning only another version does not fill the pocket'); assert.deepEqual(at(0, 1, 3)([], 6), [2, 4, 5], 'other page shapes');
});
