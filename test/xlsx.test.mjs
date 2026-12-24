// node --test test/xlsx.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { collectionSheet } from '../js/xlsx.js';

// The zip is not compressed, so its parts can be read as they are.
const part = async (blob, name) => {
  const b = Buffer.from(await blob.arrayBuffer());
  for (let at = 0; b.readUInt32LE(at) === 0x04034b50;) {
    const size = b.readUInt32LE(at + 18), named = b.readUInt16LE(at + 26), from = at + 30 + named;
    if (b.toString('utf8', at + 30, from) === name) return b.toString('utf8', from, from + size);
    at = from + size;
  }
};
const cell = (sheet, ref) => { const m = new RegExp(`<c r="${ref}"[^>]*>(?:<f>(.*?)</f>)?(?:<v>(.*?)</v>)?</c>`).exec(sheet); return m && { formula: m[1], value: m[2] }; };
const SETS = [
  { name: 'Dominaria United', cards: [{ num: '263', name: 'Plains', count: 4, each: .32 }] },
  { name: 'Tarkir: Dragonstorm', cards: [{ num: '4', name: 'Bearer of Glory', count: 1, each: .12 }, { num: '4', name: 'Bearer of Glory (foil)', count: 2, each: 1.05 }, { num: '9a', name: 'R&D\'s <Secret> "Lair"', count: 3, each: null }] },
];

test('totals are formulas over the right rows, with their results', async () => {
  const s = await part(collectionSheet(SETS, 'title', 'note'), 'xl/worksheets/sheet1.xml');
  assert.deepEqual(cell(s, 'A2'), { formula: 'E5+E7', value: '3.5' }, 'the whole collection, at the top');
  assert.deepEqual(cell(s, 'C2'), { formula: 'C5+C7', value: '10' });
  assert.deepEqual(cell(s, 'E5'), { formula: 'SUM(E6:E6)', value: '1.28' });
  assert.deepEqual(cell(s, 'E7'), { formula: 'SUM(E8:E10)', value: '2.22' });
  assert.deepEqual(cell(s, 'C7'), { formula: 'SUM(C8:C10)', value: '6' });
  assert.deepEqual(cell(s, 'E9'), { formula: 'IF(ISNUMBER(D9),C9*D9,"")', value: '2.1' });
  assert.deepEqual(cell(s, 'E10'), { formula: 'IF(ISNUMBER(D10),C10*D10,"")', value: '' }, 'no price, so nothing is added');
});

test('card names cannot damage the file', async () => {
  assert.match(await part(collectionSheet(SETS, 'title', 'note'), 'xl/sharedStrings.xml'), /R&amp;D's &lt;Secret&gt; "Lair"/);
  assert.match(await part(collectionSheet([], 'title', 'nothing yet'), 'xl/worksheets/sheet1.xml'), /<f>0<\/f><v>0<\/v>/);
});

test('each set is one line that drops down its cards', async () => {
  const s = await part(collectionSheet(SETS, 'title', 'note'), 'xl/worksheets/sheet1.xml'), row = n => new RegExp(`<row r="${n}"([^>]*)>`).exec(s)[1];
  assert.match(s, /<outlinePr summaryBelow="0"\/>/, 'the + belongs to the line above the cards');
  for (const n of [5, 7]) { assert.match(row(n), /collapsed="1"/); assert.doesNotMatch(row(n), /hidden|outlineLevel/); }
  for (const n of [6, 8, 9, 10]) assert.match(row(n), /hidden="1" outlineLevel="1"/);
});
