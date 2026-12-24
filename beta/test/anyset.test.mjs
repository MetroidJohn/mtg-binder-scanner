// node --test beta/test/anyset.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { choosePrints, samePage, likest, seenThrough, setsOn, addCard } from '../js/anyset.js';

const print = (set, num, more = {}) => ({ id: `${set}-${num}`, set, sn: set.toUpperCase(), num: String(num), name: `Card ${num}`, normal: true, rel: '2020-01-01', ...more });
const pocket = (prints, status = 'sure') => ({ status, prints }), picked = (pockets, more) => choosePrints(pockets, more).map(r => r && `${r.card.id}${r.others ? ` +${r.others}` : ''}`);

test('which printing it is', () => {
  assert.deepEqual(picked([pocket([print('aaa', 1)]), pocket([], 'empty'), pocket([print('new', 5), print('old', 7)])]), ['aaa-1', null, 'new-5 +1'], 'only one set, no card, and the newest of two');
  assert.deepEqual(picked([pocket([print('aaa', 1), print('promo', 1, { normal: false })])]), ['aaa-1'], 'a promo with the same picture raises no question');
  assert.deepEqual(picked([pocket([print('promo', 1, { normal: false }), print('box', 3, { normal: false })])]), ['promo-1 +1'], 'unless there are only such');
  assert.deepEqual(picked([pocket([print('new', 5), print('old', 7)])], { home: 'old' }), ['old-7'], 'the set of the page'); assert.deepEqual(picked([pocket([print('new', 5), print('plst', 7, { normal: false })])], { home: 'plst' }), ['plst-7'], 'whatever kind of set that is');
  assert.deepEqual(picked([pocket([print('new', 5), print('old', 7), print('mid', 2)])], { mine: new Set(['old']) }), ['old-7 +2'], 'a set you have cards from, but not for certain');
});

test('the same picture twice in a set: the regular card, unless the other one belongs there', () => {
  const plains = pocket([print('tmt', 305, { finishes: ['foil'] }), print('tmt', 191, { finishes: ['nonfoil', 'foil'] })]), twice = pocket([print('tmt', 20), print('tmt', 9)]);
  assert.deepEqual(picked([plains]), ['tmt-191'], 'however they are listed'); assert.deepEqual(picked([plains], { home: 'tmt' }), ['tmt-191']); assert.deepEqual(picked([plains], { mine: new Set(['tmt']) }), ['tmt-191']);
  assert.deepEqual(picked([plains, pocket([print('tmt', 1)]), pocket([print('tmt', 2)])]), ['tmt-191', 'tmt-1', 'tmt-2']); assert.deepEqual(picked([twice]), ['tmt-9'], 'the lower number, if both are regular');
  assert.deepEqual(picked([{ ...plains, expected: 'tmt-305' }], { home: 'tmt' }), ['tmt-305'], 'the page is in order, and the foil is next'); assert.deepEqual(picked([{ ...plains, expected: 'tmt-77' }], { home: 'tmt' }), ['tmt-191']);
  assert.deepEqual(picked([pocket([print('tmt', 305, { finishes: ['foil'] })])]), ['tmt-305'], 'when there is no other');
});

test('the other cards on the page say which set it is', () => {
  const both = pocket([print('new', 5), print('old', 7)]);
  assert.deepEqual(picked([both, pocket([print('old', 1)]), pocket([print('old', 2)])]), ['old-7', 'old-1', 'old-2']);
  assert.deepEqual(picked([both, pocket([print('old', 1)])]), ['new-5 +1', 'old-1'], 'one card says too little'); assert.deepEqual(picked([both, pocket([print('old', 1)], 'check'), pocket([print('old', 2)])])[0], 'new-5 +1', 'and so does one that is not sure');
});

test('the same page scanned again', () => {
  const page = (text, grid) => ({ grid, slots: [...text].map(c => c === '.' ? { status: 'empty', card: null } : c === '?' ? { status: 'check', card: 'a' } : { status: 'sure', card: c }) });
  assert.ok(samePage(page('abcdefghi'), page('abcdefghi'))); assert.ok(samePage(page('abcdefghi'), page('abc.?fghx')), 'one card changed, two not recognized'); assert.ok(!samePage(page('abcdefghi'), page('abcxxxxxx'))); assert.ok(!samePage(page('abcdefghi'), page('bcdefghia')));
  assert.ok(samePage(page('a........'), page('a........')), 'the only card on both'); assert.ok(!samePage(page('abcdefghi'), page('axxxxxxxx')), 'one of nine is not enough');
  assert.ok(samePage(page('ab.c.?.d.'), page('abxcxxxdx')), 'the first photo was poor'); assert.ok(!samePage(page('a........'), page('b........')));
  const by = (p, i, card) => { p.slots[i] = { status: card ? 'sure' : 'empty', card, byHand: true, candidates: [{ card: p.slots[i].card, score: .9 }] }; return p; }, fixed = [0, 1, 2, 3].reduce((p, i) => by(p, i, i % 2 ? null : 'z' + i), page('abcdefghi'));
  assert.ok(samePage(fixed, page('abcdefghi')), 'the same photo again after corrections'); assert.ok(samePage(page('abcdefghi'), fixed));
  const guess = page('a????????'); guess.slots.forEach((x, i) => { if (i) x.candidates = [{ card: 'q', score: .5 }, { card: 'abcdefghi'[i], score: .4 }]; }); assert.ok(samePage(page('abcdefghi'), guess), 'a dark photo in which the right cards are among the guesses');
  const named = (p, set) => ({ ...p, slots: p.slots.map(x => ({ ...x, card: x.card && set + x.card })), cards: [...'abcdefghi'].map(c => ({ id: set + c, name: `Card ${c}` })) }); assert.ok(samePage(named(page('abcdefghi'), 'x-'), named(page('abcdefghi'), 'y-')), 'the same cards, taken for those of another set'); assert.ok(samePage(page('a', [1, 1]), page('a', [1, 1])), 'but it is for a single card'); assert.ok(!samePage(page('abcdefghi'), page('.........'))); assert.ok(!samePage(page('abcdefghi'), page('abcdefghi', [4, 3])));
});

test('two pages in a row, the first with empty pockets through which the second shows', () => {
  const cards = [...'abcdefghijklmnopqrstu'].map(x => ({ id: x, name: `Card ${x}` })), sheet = (text, more = {}) => ({ cards, ...more, slots: [...text].map(x => x === '.' ? { status: 'empty', card: null } : { status: 'sure', card: x, contrast: more.contrast }) });
  const full = sheet('abcdefghi', { no: 2 }), few = sheet('xyzdefghi', { no: 1 });
  assert.equal(samePage(few, full), 0, 'three cards of its own are not the page behind it'); assert.ok(samePage({ ...few, no: 7 }, full) > 0, 'scanned much later, it is the page with three new cards');
  assert.deepEqual(seenThrough(few, full), [3, 4, 5, 6, 7, 8]); assert.deepEqual(seenThrough(full, sheet('jklmnopqr', { no: 3 })), []);
  assert.ok(samePage(sheet('abcdefghx', { no: 1, contrast: .5 }), sheet('abcdefghi', { no: 2, contrast: .55 })) > 0, 'one card changed, the others just as clear');
  assert.equal(samePage(sheet('abcdefghx', { no: 1, contrast: .3 }), sheet('abcdefghi', { no: 2, contrast: .55 })), 0, 'the others paler: seen through');
  assert.equal(likest([few, full], sheet('abcdefgh.', { no: 5 })), full, 'the page that is most like it, not the first'); assert.equal(likest([sheet('jklmnopqr')], full), null); assert.equal(likest([], full), null);
  const mine = sheet('abcdefghi', { no: 1 }); mine.slots[4].byHand = true; assert.deepEqual(seenThrough(mine, sheet('jkcmepqrs', { no: 2 })), [2], 'not where you said what it is');
  assert.deepEqual(seenThrough(sheet('aaaabbbbc', { no: 1 }), sheet('aaadddddc', { no: 2 })), [8], 'four of a kind are no accident'); assert.deepEqual(seenThrough(sheet('a'), sheet('a')), [], 'single cards');
  const next = sheet('jklmnopqr', { no: 2 }); Object.assign(next.slots[0], { status: 'behind', card: null, behind: 'a' }); assert.deepEqual(seenThrough(full, next), [0], 'seen through both');
});

test('two poor photos of one page: only guesses, but the same ones', () => {
  const cards = [...'abcdefghi'].map(x => ({ id: x, name: `Card ${x}` })), dim = text => ({ cards, slots: [...text].map(x => ({ status: 'check', card: x, candidates: [{ card: x, score: .4 }] })) });
  assert.ok(samePage(dim('abcdefghi'), dim('abcdeihgf')) > 0); assert.equal(samePage(dim('abcdefghi'), dim('abciiihgf')), 0, 'too few in common');
});

test('names of the sets on a page', () => {
  const cards = { a: print('x', 1), b: print('y', 2), c: print('y', 3) }, slots = [{ status: 'sure', card: 'a' }, { status: 'sure', card: 'b' }, { status: 'check', card: 'a' }, { status: 'sure', card: 'c' }, { status: 'empty', card: null }];
  assert.deepEqual(setsOn(slots, id => cards[id]), ['Y', 'X']); assert.deepEqual(setsOn([], () => null), []);
});

test('a set of which only your own cards are here', () => {
  let s = null; for (const n of ['12', '3', '3a', '100']) s = addCard(s, print('dmu', n));
  assert.deepEqual([s.code, s.name, s.part, s.cards.map(c => c.num)], ['dmu', 'DMU', true, ['3', '3a', '12', '100']]); assert.deepEqual(Object.keys(s.cards[0]), ['id', 'num', 'name']); assert.equal(addCard(s, print('dmu', '12')), null, 'already there');
  const whole = { code: 'tdm', name: 'Tarkir', cards: [{ id: 'z', num: '5' }], entries: [1] }, more = addCard(whole, print('tdm', 1)); assert.deepEqual(more.cards.map(c => c.num), ['5', '1'], 'at the end, so that pages still name the right cards'); assert.deepEqual([more.part, more.entries, whole.cards.length], [undefined, [1], 1]);
});
