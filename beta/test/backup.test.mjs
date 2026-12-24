// node --test test/backup.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { crc, part, zip, unzip } from '../js/zip.js';
import { saveBackup, readBackup, restore, summary, lacking } from '../js/backup.js';

const card = (id, num = id.slice(1)) => ({ id, num, name: `Card ${id}`, rarity: 'common', lang: 'en', finishes: ['nonfoil', 'foil'], img: `https://cards.example/${id}.jpg?1` });
const print = n => Uint8Array.from({ length: 12 }, (_, i) => (n * 31 + i * 7) & 255);
const list = (code, name, ids) => ({ code, name, cards: ids.map(i => card(i)), entries: ids.map((_, i) => ({ card: i, fp: print(i) })) });
const jpeg = n => new Blob([Uint8Array.from({ length: 500 + n }, (_, i) => (i * n + 13) & 255)], { type: 'image/jpeg' });
const pocket = (status, at, more = {}) => ({ status, card: status === 'sure' ? at : null, behind: null, expected: at, score: .81, margin: .33, pose: { dx: .1, dy: -.2, k: 1.01 }, candidates: [{ card: at, score: .81 }, { card: 0, score: .2 }], ...more });
const page = (id, set, start, slots, more = {}) => ({ id, set, photo: jpeg(id % 97 + 1), grid: [3, 3], map: [1.5, 0, 3, 0, 1.25, 4, 0, 0, 1], start, startSure: true, slots, ...more });
const DATA = () => ({
  sets: [list('aaa', 'First: "Set" </script><b>', ['a1', 'a2', 'a3', 'a4']), list('bbb', 'Second', ['b1', 'b2']), list('ccc', 'Never used', ['c1'])],
  scans: [page(1735000000000.123, 'aaa', 0, [pocket('sure', 0, { added: 0, byHand: true }), pocket('behind', 1, { behind: 3 }), pocket('sure', 2, { shot: jpeg(5), shotScore: .7, seen: true })]), page(1735000000001.5, 'aaa', 1, [pocket('check', 1)], { grid: [4, 3], startSure: false }), page(1735000000002.25, 'bbb', null, [pocket('sure', 1)])],
  owned: [{ id: 'a1', set: 'aaa', n: 2, f: 1 }, { id: 'a3', set: 'aaa', n: 1, f: 0 }, { id: 'b2', set: 'bbb', n: 0, f: 1 }], shapes: { aaa: [4, 3] }, open: 'bbb',
});
const ABOUT = { made: 1766600000000, day: 'December 24, 2026', address: 'https://app.example/' };
const save = data => saveBackup(data, ABOUT);
// Photos as bytes, so that everything can be compared.
const plain = async v => v instanceof Blob ? { type: v.type, bytes: [...new Uint8Array(await v.arrayBuffer())] } : ArrayBuffer.isView(v) ? [v.constructor.name, ...v] : Array.isArray(v) ? Promise.all(v.map(plain)) : v && typeof v === 'object' ? Object.fromEntries(await Promise.all(Object.entries(v).map(async ([k, x]) => [k, await plain(x)]))) : v;
const bytes = async b => new Uint8Array(await b.arrayBuffer());
const fails = (file, words) => assert.rejects(readBackup(file), e => { assert.match(e.message, words); return true; });

test('everything comes back as it was', async () => {
  const data = DATA(), seen = [], back = await readBackup(await save(data), (n, all) => seen.push([n, all]));
  assert.deepEqual(await plain(back.scans), await plain(data.scans)); assert.deepEqual(back.owned, data.owned);
  assert.deepEqual(await plain(back.sets), await plain(data.sets.slice(0, 2)), 'only the sets that are needed');
  assert.deepEqual([back.open, back.shapes, back.made], ['bbb', { aaa: [4, 3] }, ABOUT.made]); assert.deepEqual(seen, [[1, 3], [2, 3], [3, 3]]);
  assert.equal(summary(back), '5 cards from 2 sets and 3 page photos'); assert.equal(summary({ owned: [{ set: 'x', n: 1, f: 0 }], scans: [1] }), '1 card from 1 set and 1 page photo');
});

test('the file is also a web page that says what it is', async () => {
  const file = await save(DATA()), text = Buffer.from(await bytes(file)).toString('latin1'), top = text.slice(0, text.indexOf('<script type="text/plain">'));
  assert.equal(file.type, 'text/html'); assert.ok(top.startsWith('<!DOCTYPE html>') && top.includes('5 cards from 2 sets and 3 page photos, saved on December 24, 2026.') && top.includes('href="https://app.example/"'));
  assert.equal(text.split(/<\/script/i).length, 1, 'nothing in it ends the part that is not shown');
});

test('files that cannot be used say why', async () => {
  const file = await save(DATA()), all = await bytes(file);
  await fails(new Blob([]), /could not open that file/); await fails(new Blob(['hello']), /not a backup/);
  await fails(new Blob(['<!DOCTYPE html>\n<head>\n<title>My Magic collection</title>']), /page for friends/);
  await fails(zip([part('xl/workbook.xml', '<x/>')], ''), /not a backup/); await fails(zip([part('backup.json', '{"app":"other","v":1}')], ''), /not a backup/);
  await fails(zip([part('backup.json', '{"app":"mtg-binder-scanner","v":3}')], ''), /newer version/);
  for (const at of [900, all.length >> 1, all.length - 60, all.length - 1]) await fails(new Blob([all.slice(0, at)]), /damaged or not complete/);
  // A single changed byte anywhere in the archive is noticed.
  const from = Buffer.from(all).indexOf('PK\x03\x04');
  for (let k = 0; k < 60; k++) { const at = from + Math.floor((all.length - from - 22) * k / 60), bad = all.slice(); bad[at] ^= 1; const got = await readBackup(new Blob([bad])).then(plain, e => e.message); if (typeof got !== 'string') assert.deepEqual(got, await plain(await readBackup(file)), `byte ${at}`); }
  const no = () => Promise.reject(new Error('x')), gone = Object.assign(new Blob([all]), { slice: () => ({ text: no, arrayBuffer: no }), arrayBuffer: no }); await fails(gone, /could not open that file/); await fails({ size: 0, slice: gone.slice, arrayBuffer: async () => new ArrayBuffer(0) }, /could not open that file/);
});

test('a file that can only be read from start to end, as some from Google Drive', async () => {
  const data = DATA(), all = await bytes(await save(data)), whole = async () => all.slice().buffer, no = () => Promise.reject(new Error('x'));
  const stuck = { size: all.length, slice: () => ({ text: no, arrayBuffer: no }), arrayBuffer: whole }, starts = { size: all.length, slice: (a, b) => new Blob([all.slice(0, (b ?? all.length) - a)]), arrayBuffer: whole }, sizeless = { ...stuck, size: 0 };
  for (const f of [stuck, starts, sizeless]) assert.deepEqual(await plain((await readBackup(f)).scans), await plain(data.scans));
});

test('zip: checksum, and other programs\u2019 rules', async () => {
  assert.equal(crc(new TextEncoder().encode('123456789')), 0xcbf43926);
  const file = zip([part('a.txt', 'A'), part('\u00e9.bin', new Uint8Array([1, 2, 3]))], 'x/y', 'before'), found = await unzip(file);
  assert.deepEqual([...found.keys()], ['a.txt', '\u00e9.bin']); assert.equal(await found.get('a.txt').data.text(), 'A'); assert.equal(await file.slice(0, 6).text(), 'before');
  assert.equal((await unzip(new Blob([file, '\r\n']))).size, 2, 'an extra line at the end does no harm'); assert.equal(await unzip(new Blob(['PK\x05\x06'])), null);
});

const empty = { sets: [], scans: [], owned: [] };
test('on an empty phone everything is stored', () => {
  const d = DATA(), r = restore(empty, d, false);
  assert.deepEqual([r.sets.length, r.scans.length, r.owned.length], [3, 3, 3]);
});

test('added to a phone with cards: what is there stays, what is missing comes in', () => {
  const saved = DATA(), here = DATA();
  assert.deepEqual(restore(here, saved, false), { sets: [], scans: [], owned: [] }, 'the same again changes nothing');
  here.scans = [page(1735999999999.5, 'aaa', 0, [pocket('sure', 0)])]; // page 1, scanned again on this phone
  here.owned = [{ id: 'a1', set: 'aaa', n: 1, f: 0 }, { id: 'a3', set: 'aaa', n: 0, f: 1 }, { id: 'a4', set: 'aaa', n: 1, f: 0 }];
  const r = restore(here, saved, false);
  assert.deepEqual(r.scans.map(s => s.id), [1735000000001.5, 1735000000002.25], 'page 1 is not there twice');
  assert.deepEqual(r.owned.map(o => [o.id, o.n, o.f]), [['a1', 2, 1], ['b2', 0, 1]], 'the higher count, and a foil stays a foil');
  assert.deepEqual(restore({ ...here, owned: [{ id: 'b2', set: 'bbb', n: 1, f: 0 }] }, saved, false).owned.map(o => o.id), ['a1', 'a3', 'b2'], 'marked as foil in the backup');
});

test('or replaced by the backup', () => {
  const saved = DATA(), here = { ...DATA(), scans: [page(9, 'aaa', 0, [pocket('sure', 3)])], owned: [{ id: 'a4', set: 'aaa', n: 9, f: 0 }] }, r = restore(here, saved, true);
  assert.deepEqual([r.sets, r.scans.length, r.owned], [[], 3, saved.owned]);
});

test('card lists that have grown since: pages still name the right cards', () => {
  const names = (scans, set) => scans.flatMap(s => s.slots.map(x => [x.status, set.cards[x.card]?.id, set.cards[x.expected]?.id, set.cards[x.behind]?.id, set.cards[x.added]?.id, x.candidates.map(c => set.cards[c.card].id).join()])), saved = DATA(), old = saved.sets[0], long = list('aaa', 'First', ['a0', 'a1', 'a2', 'a2b', 'a3', 'a4', 'a5']);
  const first = saved.scans.filter(s => s.set === 'aaa'), was = names(first, old);
  for (const replace of [false, true]) { // The phone's list is the longer one
    const r = restore({ ...empty, sets: [long] }, saved, replace); assert.ok(!r.sets.some(s => s.code === 'aaa')); assert.deepEqual(names(r.scans.filter(s => s.set === 'aaa'), long), was); assert.equal(r.scans[0].start, 1); assert.equal(r.scans[0].slots[2].shot, first[0].slots[2].shot);
  }
  // The backup's list is the longer one: then the phone's own pages are corrected
  const newer = { ...saved, sets: [long], scans: [], owned: [] }, r = restore({ ...empty, sets: [old], scans: first }, newer, false);
  assert.deepEqual([r.sets.length, r.scans.length], [1, 2]); assert.deepEqual(names(r.scans, long), was);
  // Each list has cards that the other lacks: then all of them stay, and pages still name the right ones
  const other = list('aaa', 'First', ['a2', 'a3', 'a4', 'a9']), both = restore({ ...empty, sets: [other] }, saved, false), all = both.sets.find(s => s.code === 'aaa');
  assert.deepEqual(names(both.scans.filter(s => s.set === 'aaa'), all), was); assert.deepEqual([...all.cards.map(c => c.id)].sort(), [...new Set([...old.cards, ...other.cards].map(c => c.id))].sort());
});

test('comparing a loaded backup with the real cards', async () => {
  const back = async () => { const { sets, scans, owned } = await readBackup(await save(DATA())); return { sets, scans, owned }; }, none = { cards: 0, pages: 0 }, was = DATA();
  assert.deepEqual(await lacking(await back(), was), none); assert.deepEqual(await lacking(await back(), empty), none); assert.deepEqual(await lacking(empty, was), { cards: 3, pages: 3 });
  was.scans[0].slots[0].seen = undefined; assert.deepEqual(await lacking(await back(), was), none, 'not set, or set to nothing, is the same');
  const change = async (what, cards, pages) => { const now = await back(); what(now); assert.deepEqual(await lacking(now, was), { cards, pages }, String(what)); };
  await change(n => { n.owned[0].n = 1; }, 1, 0); await change(n => { n.owned.pop(); }, 1, 0); await change(n => { n.owned[1].f = 1; }, 1, 0); await change(n => { n.owned.push({ id: 'a4', set: 'aaa', n: 1, f: 0 }); }, 0, 0);
  await change(n => { n.scans.shift(); }, 0, 1); await change(n => { n.scans[1].slots[0].status = 'empty'; }, 0, 1); await change(n => { delete n.scans[0].slots[2].shot; }, 0, 1); await change(n => { n.scans[0].slots[2].shot = jpeg(6); }, 0, 1); await change(n => { n.scans[2].photo = null; }, 0, 1);
  const other = await back(), b = await bytes(other.scans[1].photo); b[200] ^= 1; other.scans[1].photo = new Blob([b], { type: 'image/jpeg' }); assert.deepEqual(await lacking(other, was), { cards: 0, pages: 1 }, 'one byte of one photo');
  await change(n => { n.sets[0].cards.unshift(card('a0')); }, 0, 2);
});

test('hundreds of random collections: nothing gets lost, mixed up or counted twice', async () => {
  let seed = 7; const rnd = n => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 2147483648 * n); }, some = (l, p) => l.filter(() => rnd(100) < p);
  const all = Array.from({ length: 40 }, (_, i) => `a${i}`), at = (l, i) => l.cards[i]?.id, copies = o => o ? o.n + o.f : 0;
  // A phone: a card list that lacks a few cards (Scryfall adds them later), some pages of it, and cards. Pages hold cards by position.
  const phone = (list_, t) => {
    const l = list('aaa', 'First', list_), scans = some([0, 9, 18, 27], 60).map((start, i) => page(t + i + .25, 'aaa', start, Array.from({ length: 9 }, (_, k) => rnd(3) ? pocket('sure', (start + k) % l.cards.length, { added: rnd(2) ? start : undefined }) : pocket('empty', (start + k) % l.cards.length)), { startSure: rnd(5) > 0 }));
    return { sets: scans.length || rnd(2) ? [l] : [], scans: scans.map(s => ({ ...s, photo: null })), owned: [] };
  };
  const shown = (s, l) => JSON.stringify(s.slots.map(x => [x.status, at(l, x.card), at(l, x.expected), at(l, x.added), x.candidates.map(c => at(l, c.card))]));
  for (let n = 0; n < 400; n++) {
    const short = some(all, 80 + rnd(21)), lists = rnd(2) ? [all, short] : [short, all], here = phone(lists[0], 1e6), saved = phone(rnd(4) ? lists[1] : lists[0], rnd(6) ? 2e6 : 1e6);
    if (!saved.sets.length) saved.sets = [list('aaa', 'First', lists[1])];
    for (const p of [here, saved]) if (p.sets.length) p.owned = some(p.sets[0].cards, 50).map(c => ({ id: c.id, set: 'aaa', n: rnd(3), f: rnd(2) })).filter(copies);
    const list_ = r => r.sets[0] || here.sets[0], add = restore(here, saved, false), l = list_(add), now = new Map(here.scans.map(s => [s.id, s])); for (const s of add.scans) now.set(s.id, s);
    for (const s of here.scans) assert.equal(shown(now.get(s.id), l), shown(s, here.sets[0]), 'pages of this phone still show the same cards');
    for (const s of saved.scans) { const same = now.get(s.id), other = here.scans.find(o => o.startSure && s.startSure && at(here.sets[0], o.start) === at(saved.sets[0], s.start)); if (!same) assert.ok(other, 'a page is only left out if this phone has it'); else if (!here.scans.some(o => o.id === s.id)) assert.equal(shown(same, l), shown(s, saved.sets[0])); }
    const own = new Map(here.owned.map(o => [o.id, o])); for (const o of add.owned) own.set(o.id, o);
    for (const id of all) assert.equal(copies(own.get(id)), Math.max(copies(here.owned.find(o => o.id === id)), copies(saved.owned.find(o => o.id === id))));
    const again = restore({ sets: [l], scans: [...now.values()], owned: [...own.values()] }, saved, false); assert.deepEqual([again.sets, again.scans, again.owned].map(x => x.length), [0, 0, 0], 'loading it twice changes nothing');
    const back = restore(here, saved, true); assert.equal(back.owned, saved.owned); back.scans.forEach((s, i) => assert.equal(shown(s, list_(back)), shown(saved.scans[i], saved.sets[0])));
  }
});
