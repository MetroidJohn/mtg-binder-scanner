import * as db from './store.js';
import { settings } from './store.js';
import { listSets, downloadSet, fetchPrices, fetchCardPrices, fetchPrint, fetchRate, fetchLowest, fetchBoxes, fetchLists, goodLists } from './scryfall.js';
import { lookUp, lookUpBox, lookUpDeck, boxName, searchUrl, slug } from './facetoface.js';
import { collectionSheet } from './xlsx.js';
import { collectionPage } from './page.js';
import { saveBackup, readBackup, restore, summary, many, lacking } from './backup.js';
import { ANY, choosePrints, samePage, likest, seenThrough, setsOn, addCard } from './anyset.js';
import { librarySize, haveLibrary, fetchLibrary } from './catalog.js';
import { shows, quality, merge, doubt, missing, front, BASIC } from './pages.js';
import { relight, poor } from './light.js';
import { SHOPS, FACE_TO_FACE, delivered, readShop, bySet, indexSets, matchShop, deckTitle } from './boxshops.js';
import { apply, slotCentre, CARD_W, CARD_H } from './recognize.js';
import { startCamera, cameraOn, setShape, grab } from './camera.js';
import * as signal from './signal.js';

const $ = id => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids.filter(k => k != null)); return e; };
const toast = t => { const e = $('toast'); e.textContent = t; e.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => e.classList.remove('show'), 3500); };

let set = null, owned = new Map(), scans = [], filter = 'all', waiting = 0;
// Every set you own cards from, loaded only for "All my sets": { sets: [{ code, name, cards }], home: card id -> set, usd, low, places }.
let everything = false, library = null;
// "Any set": pages whose cards can be from different sets. On every page, a pocket names its card by its place in the list of the
// page's set, or by its Scryfall id if it is from another set (see anyset.js). `guests` are those cards, `others` the pages that
// do not belong to the open set.
const anySet = { code: ANY, name: 'Any set', cards: [], entries: [] }, mixed = s => s.set === ANY, guests = new Map();
let others = [];
const cardAt = p => typeof p === 'string' ? guests.get(p) : set.cards[p];
const homeOf = c => library?.home.get(c.id) || (c.set && c.set !== set?.code ? { code: c.set, name: c.sn, cards: [c], entries: [], part: true } : set);
const worker = new Worker('js/worker.js', { type: 'module' }), jobs = new Map();
worker.onmessage = ({ data }) => { const j = jobs.get(data.id); jobs.delete(data.id); data.error ? j.no(new Error(data.error)) : j.ok(data.result); };
worker.onerror = () => { for (const j of jobs.values()) j.no(new Error('Recognition stopped. Reload the app.')); jobs.clear(); };
let ready = null; // the card library being opened in the worker, or open
const ask = (what, give = []) => new Promise((ok, no) => { const id = crypto.randomUUID(); jobs.set(id, { ok, no }); worker.postMessage({ id, ...what }, give); });

// ---------- collection ----------
const total = c => { const o = owned.get(c.id); return o ? o.n + o.f : 0; };
const foilOnly = c => c.finishes.length > 0 && !c.finishes.includes('nonfoil');
// `loose`: how many of the copies were counted from pages of a set that are not in the list any more.
async function setCount(card, n, f, loose = 0) {
  const o = { id: card.id, set: card.set || homeOf(card).code, n: Math.max(0, n), f: Math.max(0, f), ...(loose > 0 ? { loose } : {}) };
  if (o.n + o.f) { owned.set(card.id, o); await put('owned', o); } else { owned.delete(card.id); await del('owned', card.id); }
}
// What belongs together is stored at once, so that a page is never kept without its cards, or its cards without the page, also if the
// app is closed or the phone is full in between.
let pending = null;
const put = async (s, v) => { if (pending) pending[s].set(s === 'sets' ? v.code : v.id, v); else await db.put(s, v); };
const del = async (s, k) => { if (pending) pending[s].set(k, null); else await db.del(s, k); };
const setOf = async code => pending?.sets.get(code) || await db.get('sets', code);
async function together(job) {
  const all = pending = { sets: new Map(), scans: new Map(), owned: new Map() };
  try {
    const result = await job(), of = f => Object.fromEntries(Object.entries(all).map(([s, m]) => [s, f([...m])]));
    pending = null;
    await db.change(of(l => l.map(([, v]) => v).filter(Boolean)), [], of(l => l.filter(([, v]) => !v).map(([k]) => k)));
    return result;
  } catch (e) { pending = null; await reload(); drawScans(); drawCards(); throw e; }
}
// Everything as it is stored.
async function reload() {
  owned = new Map((await db.all('owned')).map(o => [o.id, o]));
  const all = (await db.all('scans')).sort((a, b) => b.id - a.id);
  scans = all.filter(s => s.set === set?.code); others = all.filter(s => s.set !== set?.code);
  for (const s of all) for (const c of s.cards || []) guests.set(c.id, c);
}
// A scan adds a card only if it was not owned yet, so scanning a page twice never double counts. If a pocket turns out to hold
// something else, the card it added goes again, unless another pocket has it too.
// The other pockets that hold this card, on any page of any set.
async function elsewhere(c, slot) {
  const code = c.set || homeOf(c).code, home = code === set.code ? set : await setOf(code), at = home?.cards.findIndex(o => o.id === c.id) ?? -1;
  return [...scans, ...others].flatMap(page => page.slots.filter(x => x !== slot && x.status === 'sure' && (x.card === c.id || (page.set === code && x.card === at))).map(slot => ({ page, slot })));
}
// A set that is not on this phone is kept with only the cards you have, until you choose it for scanning.
async function adopt(card) { const s = addCard(await setOf(card.set), card); if (s) await put('sets', s); }
// On pages without a set, `each` pocket is a copy of its own, so a second one counts too. `one` on the pocket says that it did.
async function record(slot, pos, each = false) {
  if (slot.added != null && slot.added !== pos) await takeBack(slot);
  if (typeof pos === 'string') await adopt(cardAt(pos));
  if (pos != null && slot.added !== pos) {
    const c = cardAt(pos), o = owned.get(c.id) || { n: 0, f: 0 };
    if (o.loose || each || !(o.n + o.f)) {
      // A copy without a page belongs in this pocket now, so that it goes if the pocket turns out to hold something else.
      await (o.loose ? setCount(c, o.n, o.f, o.loose - 1) : foilOnly(c) ? setCount(c, o.n, o.f + 1) : setCount(c, o.n + 1, o.f));
      slot.added = pos; if (each) slot.one = true;
    }
  }
  slot.card = pos;
}
async function takeBack(slot) {
    const c = cardAt(slot.added), o = c && owned.get(c.id);
    if (o) {
      // As many copies stay as the other pockets stand for. A number that these do not explain is one you set yourself.
      const rest = await elsewhere(c, slot), ones = rest.filter(h => h.slot.one).length, held = Math.max(ones + (rest.some(h => !h.slot.one && h.slot.added != null) ? 1 : 0), rest.length ? 1 : 0), have = o.n + o.f;
      const left = slot.one ? Math.max(have - 1, held) : have === held + 1 ? held : have;
      if (left < have) await (o.n ? setCount(c, o.n - 1, o.f, o.loose) : setCount(c, 0, o.f - 1, o.loose));
      // If the copy stays because of a pocket that found the card counted already, that pocket stands for it from now on.
      const heir = left && rest.every(h => h.slot.added == null) && (rest.find(h => !h.page.known) || rest[0]);
      if (heir) { heir.slot.added = heir.slot.card; await put('scans', heir.page); }
    }
    slot.added = null; delete slot.one;
}

// ---------- prices ----------
// Kept in the settings per set as { at, usd: { card id: [regular, foil, TCGplayer id] } } and refreshed daily, like Scryfall's own prices.
const DAY = 864e5, read = k => { try { return JSON.parse(settings.get(k)); } catch { return null; } };
const save = (k, v) => { try { settings.set(k, JSON.stringify(v)); } catch { /* storage full: prices just reload next time */ } };
// Saved data is only used if it still looks as expected.
const sane = (v, ok) => { try { return ok(v) ? v : null; } catch { return null; } };
const readPrices = k => sane(read(k), v => v.at && v.usd);
let rate = sane(read('rate'), v => v.at && v.cad > 0), prices = null, lowest = null;
const cad = v => v == null || !rate ? null : Math.round(v * rate.cad * 100) / 100; // whole cents, so that lists add up to their total
const money = v => v == null ? 'No price' : v.toLocaleString('en-CA', { style: 'currency', currency: 'CAD' });
const guestUsd = {}; // of cards from other sets
const usdOf = c => prices?.usd[c.id] || library?.usd[c.id] || guestUsd[c.id] || [];
const each = (c, foil) => cad(usdOf(c)[foil ? 1 : 0]);
// The version you own if you own one, otherwise the cheapest way to get the card.
function price(c) {
  const o = owned.get(c.id);
  if (o) return each(c, !o.n);
  const p = [each(c, false), each(c, true)].filter(v => v != null);
  return p.length ? Math.min(...p) : null;
}
const worth = c => { const o = owned.get(c.id); return o ? o.n * (each(c, false) ?? 0) + o.f * (each(c, true) ?? 0) : 0; };
// One request at a time, however many parts of the app ask for it.
const stale = x => !x || Date.now() - x.at > DAY;
let incoming = null;
const freshRate = () => incoming ||= fetchRate().then(v => { save('rate', rate = { ...v, at: Date.now() }); }).finally(() => { incoming = null; });
// Prices of single cards, kept with those of their set. If they cannot load, the cards show without.
async function priceGuests(cards) {
  const need = cards.filter(c => !usdOf(c).length);
  for (const c of need) { const p = readPrices('prices:' + c.set)?.usd[c.id]; if (p) guestUsd[c.id] = p; }
  const ids = need.filter(c => !guestUsd[c.id]).map(c => c.id);
  if (stale(rate)) freshRate().catch(() => {});
  if (!ids.length) return;
  const usd = await fetchCardPrices(ids).catch(() => ({}));
  Object.assign(guestUsd, usd);
  for (const code of new Set(need.filter(c => usd[c.id]).map(c => c.set))) { const old = readPrices('prices:' + code); save('prices:' + code, { at: old?.at || 1, // not the prices of the whole set, so still to be fetched
    usd: { ...old?.usd, ...Object.fromEntries(need.filter(c => c.set === code && usd[c.id]).map(c => [c.id, usd[c.id]])) } }); }
}
async function refreshPrices(force) {
  if (set === anySet) { if (force || stale(rate)) await freshRate().catch(() => {}); return drawCards(); }
  const code = set.code, old = x => force || stale(x);
  const [r, p] = await Promise.allSettled([
    old(rate) ? freshRate() : null,
    old(prices) || Object.values(prices.usd)[0]?.length < 3 ? fetchPrices(code).then(usd => { const v = { at: Date.now(), usd }; save('prices:' + code, v); if (set.code === code) { prices = v; drawCards(); } }) : null]);
  drawCards();
  const ids = Object.values(prices?.usd || {}).map(v => v[2]).filter(Boolean);
  if (set.code === code && ids.length && (old(lowest) || !Object.keys(lowest.usd).length)) {
    // Optional extra: if it cannot load, the market price still shows.
    const usd = await fetchLowest(ids).catch(() => null);
    if (usd) { const v = { at: Date.now(), usd }; save('lowest:' + code, v); if (set.code === code) lowest = v; }
  }
  if (r.status === 'rejected' || p.status === 'rejected') { if (force || !rate || !prices) toast('Could not update prices. Check your connection.'); } else if (force) toast('Prices updated.');
}

// ---------- scanning ----------
// Binder page shape as [across, down], remembered per set. 1 by 1 is for single cards. Scans made before this choice existed are 3 by 3.
const LAYOUTS = [[3, 3], [4, 3], [1, 1]];
let layout = LAYOUTS[0];
const gridOf = s => s.grid || LAYOUTS[0], pockets = s => gridOf(s)[0] * gridOf(s)[1];
function useLayout(g) {
  layout = g; setShape(g);
  for (const b of $('layout').children) b.classList.toggle('on', b.dataset.g === g.join());
}
const MAX = 1280, SHARP = 2200; // longest side in pixels, of the copy that is read and of the photo that is kept
function shrink(src, w, h, most = MAX) {
  const k = Math.min(1, most / Math.max(w, h)), c = el('canvas', { width: Math.round(w * k), height: Math.round(h * k) });
  c.getContext('2d', { willReadFrequently: true }).drawImage(src, 0, 0, c.width, c.height);
  return c;
}
async function recognize(canvas, start, grid, code) {
  if ((code === ANY || grid.join() === '1,1') && !ready && !await openLibrary()) throw new Error('This needs the card library. Scan the page again when you have it.');
  await ready?.catch(() => {});
  const img = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
  return ask({ code, pixels: img.data.buffer, width: img.width, height: img.height, grid, start, next: scans[0]?.start != null ? scans[0].start + pockets(scans[0]) : 0 }, [img.data.buffer]);
}
let coming = 0; // photos chosen but not handed over yet
const pagesLeft = () => waiting + coming, busyText = () => pagesLeft() ? `Reading ${pagesLeft()} page${pagesLeft() > 1 ? 's' : ''}…` : '', showBusy = () => { $('busy').textContent = busyText(); };
// Changes to pages are made one after the other, because each looks at what is there.
let queue = Promise.resolve();
const inTurn = job => queue = queue.then(job, job);
// The photo that is kept is sharper than the copy that is read, so that single cards can be shown from it.
function take(src, w, h, grid = layout) {
  const sharp = shrink(src, w, h, SHARP), photo = new Promise(ok => sharp.toBlob(ok, 'image/jpeg', .8));
  return { photo, read: scan(shrink(sharp, sharp.width, sharp.height), photo, grid) };
}
// Pockets as the library describes them become pockets of a page: each picture is taken for its likeliest printing.
function named(found, home, know) {
  const mine = new Set([...owned.values()].map(o => o.set)), pick = l => choosePrints(l, { home, mine }), best = pick(found);
  const name = c => { guests.set(c.id, c); know.set(c.id, c); return c.id; };
  return found.map((x, i) => {
    const b = best[i], first = b && name(b.card), rest = (x.candidates || []).map(c => [pick([{ status: 'check', prints: c.prints }])[0], c.score]).filter(([p]) => p).map(([p, score]) => ({ card: name(p.card), score }));
    return { status: b ? x.status : 'empty', card: b && x.status !== 'empty' ? first : null, behind: null, expected: null, score: x.score, margin: x.margin, pose: x.pose, contrast: x.contrast && Math.round(x.contrast * 100) / 100, ...(b?.others ? { others: b.others, among: b.among } : {}),
      candidates: b ? [{ card: first, score: x.score }, ...rest.filter(c => c.card !== first)].slice(0, 6) : rest };
  });
}
// Pockets that hold no card of the open set, but one of another.
function fillIn(r, home, know) {
  for (const [i, x] of Object.entries(r.found || {})) {
    const was = r.slots[i], [y] = named([{ ...x, expected: set.cards[was.expected]?.id }], home, know), at = y.card == null ? -1 : set.cards.findIndex(c => c.id === y.card);
    if (y.status === 'sure') Object.assign(was, at >= 0 ? { status: 'sure', card: at } : { ...y, expected: was.expected });
  }
}
const cardsOn = (slots, know) => [...know.values()].filter(c => slots.some(x => x.card === c.id || x.candidates?.some(k => k.card === c.id)));
const DROPPED = 'That page was dropped because the set changed. Scan it again.', NOTHING = 'No binder page found. Get every pocket in frame, check the page shape, and try again.';
async function file(r, photo, grid, home) {
  if (set.code !== home && !r.any) throw new Error(DROPPED);
  const know = new Map(), s = { id: Date.now() + Math.random(), set: home, photo, grid, map: r.map };
  if (r.any) { // A page without a set, or one where nothing fits the open set
    Object.assign(s, { set: ANY, start: null, startSure: false, slots: named(r.any, home === ANY ? null : home, know) });
    if (!s.slots.some(x => x.card != null)) return toast('No cards found. Get every pocket in frame, check the page shape, and try again.');
  } else {
    if (r.aligned < 2) return toast(NOTHING);
    Object.assign(s, { start: r.start, startSure: r.startSure, slots: r.slots });
    doubt(s.start, s.slots);
    fillIn(r, home, know);
    if (s.start == null && !s.slots.some(x => x.status === 'sure')) return toast(`No cards from ${set.name} found. Get every pocket in frame, check the set and the page shape, and try again.`);
  }
  const doubtful = s.slots.flatMap((x, i) => { const { among } = x; delete x.among; return among && x.status === 'sure' ? [[i, among]] : []; });
  if (know.size) s.cards = cardsOn(s.slots, know);
  if (mixed(s)) { const slots = await fileMixed(s); tellSets(s, doubtful).catch(() => {}); return slots; }
  const lists = new Map([[home, set.cards]]), told = byId(s, lists), placed = o => o.start != null && o.startSure, fits = scans.filter(o => gridOf(o).join() === grid.join() && !mixed(o));
  // The same place in the set, or the same cards if one of the two photos did not tell the place.
  const before = (placed(s) && fits.find(o => placed(o) && o.start === s.start)) || likest(fits.filter(o => !placed(o) || !placed(s)).map(o => byId(o, lists)), told)?.page;
  if (before && placed(before) && !placed(s)) { Object.assign(s, { start: before.start, startSure: true }); s.slots.forEach((x, i) => { x.expected = before.slots[i].expected; }); }
  if (before) await bringOver(before, s);
  const twins = others.filter(o => mixed(o) && !o.known && samePage(o, told));
  await together(async () => {
    // Scanned without its set before. Its cards stay counted there, but where one was taken for that of another set, it is of this one.
    for (const o of twins) {
      for (const [i, x] of o.slots.entries()) {
        const p = s.slots[i].status === 'sure' ? s.slots[i].card : null, c = p != null && cardAt(p), was = x.status === 'sure' && cardAt(x.card);
        if (!c || !was || c.id === was.id || front(c) !== front(was)) continue;
        const own = { set: set.code, sn: set.name, ...c }, foil = owned.get(was.id)?.f && !owned.get(was.id).n && c.finishes.includes('foil');
        guests.set(c.id, own); o.cards = [...(o.cards || []).filter(k => k.id !== c.id), own];
        await record(x, c.id, true);
        const now = owned.get(c.id); if (foil && now?.n) await setCount(c, now.n - 1, now.f + 1, now.loose);
      }
      await put('scans', o);
    }
    if (before) { await del('scans', before.id); scans = scans.filter(o => o !== before); }
    for (const slot of s.slots) if (slot.status === 'sure') { const p = slot.card; slot.card = null; await record(slot, p); }
    scans.unshift(s); await put('scans', s);
  });
  drawScans(); buzz(s); tellSets(s, doubtful).catch(() => {});
  if (s.cards) priceGuests(s.cards).then(drawScans);
  return s.slots;
}
const buzz = s => navigator.vibrate?.(s.slots.some(x => x.status === 'check') ? [60, 60, 60] : 40);
// The same picture often came out in several sets, and then the likeliest is taken. What tells them apart is small: the set symbol and
// the line at the bottom. So once the page is filed, the official pictures are fetched and compared with the photo, about 0.3 MB for a card.
// The pocket is corrected to the one that fits best; if that is not clear, it still says that it could be of another set. Without
// internet, it stays as it is, and you can choose.
async function tellSets(s, doubtful) {
  const open = doubtful.filter(([i]) => s.slots[i].others && !s.slots[i].byHand);
  if (!open.length || navigator.connection?.saveData) return;
  const picture = async c => { const r = await fetch(c.img.replace('/small/', '/normal/')); if (!r.ok) throw new Error(r.status); return r.blob(); };
  const pockets = (await Promise.all(open.map(async ([slot, among]) => ({ slot, among, pose: s.slots[slot].pose, was: s.slots[slot].card, pictures: await Promise.all(among.map(picture)).catch(() => null) })))).filter(p => p.pictures);
  if (!pockets.length) return;
  const best = await ask({ tell: { photo: s.photo, map: s.map, cols: gridOf(s)[0], pockets: pockets.map(({ slot, pose, pictures }) => ({ slot, pose, pictures })) } });
  await inTurn(async () => {
    if (!scans.includes(s) && !others.includes(s)) return;
    await together(async () => {
      for (const [n, { slot, among, was }] of pockets.entries()) {
        const x = s.slots[slot], c = among[best[n].best];
        if (!c || x.status !== 'sure' || x.byHand || x.card !== was) continue; // not clear, or changed meanwhile
        if (best[n].sure) delete x.others;
        if (c.id === was) continue;
        guests.set(c.id, c); s.cards = [...(s.cards || []).filter(o => o.id !== c.id), c];
        await record(x, c.id, mixed(s) && !s.known);
        x.candidates = x.candidates.map(k => k.card === was ? { ...k, card: c.id } : k);
      }
      await put('scans', s);
    });
    drawScans(); drawCards(); priceGuests(s.cards || []).then(drawScans);
  });
}
// A card that is seen through an empty pocket was counted on both pages. It stays counted on the one it is in.
async function emptyPockets(page, next) {
  const through = seenThrough(page, next);
  for (const i of through) { const x = page.slots[i], card = x.card; await record(x, null); Object.assign(x, { status: 'behind', behind: card }); delete x.others; }
  if (through.length) await put('scans', page);
}
// The same for pages from before the app knew this, or from a backup that is that old.
const checkEmptyPockets = () => inTurn(async () => {
  const pages = [...scans, ...others].filter(s => mixed(s) && pockets(s) > 1).sort((a, b) => a.no - b.no), pairs = pages.map((s, i) => [s, pages[i + 1]]).filter(([s, next]) => next?.no === s.no + 1 && seenThrough(s, next).length);
  if (!pairs.length) return;
  const count = () => [...owned.values()].reduce((t, o) => t + o.n + o.f, 0), was = count();
  await together(async () => { for (const [s, next] of pairs) await emptyPockets(s, next); });
  drawScans(); if (everything) { await loadLibrary(); } drawCards();
  const less = was - count();
  if (less) toast(`${many(less, 'card')} had been counted twice, because ${less === 1 ? 'it shows' : 'they show'} through an empty pocket. That is put right now.`);
}).catch(() => { /* next time */ });
// A page with all its cards named by their ids, with candidates.
const byId = (o, lists) => { const id = p => typeof p === 'number' ? lists.get(o.set)?.[p]?.id : p; return { ...o, page: o, cards: [...o.cards || [], ...lists.get(o.set) || []], slots: o.slots.map(x => ({ ...x, card: id(x.card), candidates: x.candidates?.map(c => ({ ...c, card: id(c.card) })) })) }; };
// The same card in the same pocket as before, but taken for that of another set this time: it stays what it was.
function samePrints(before, s) {
  const names = new Map([...before.cards || [], ...s.cards || []].map(c => [c.id, front(c)])), name = id => names.get(id);
  s.slots.forEach((x, i) => {
    const was = before.slots[i].card, now = x.card ?? x.candidates?.[0]?.card;
    if (typeof was === 'string' && name(was) === name(now) && !before.slots[i].others) delete x.others; // the set is known
    if (typeof was !== 'string' || typeof now !== 'string' || was === now || !name(was) || name(was) !== name(now)) return;
    if (x.card === now) x.card = was;
    x.candidates = [{ ...x.candidates?.[0], card: was, score: x.candidates?.find(c => c.card === now)?.score ?? x.score }, ...(x.candidates || []).filter(c => c.card !== was && c.card !== now)];
  });
  const ids = new Set((s.cards || []).map(c => c.id));
  s.cards = [...s.cards || [], ...(before.cards || []).filter(c => !ids.has(c.id) && s.slots.some(x => x.card === c.id))];
}
async function fileMixed(s) {
  // The same page again is not counted again, also if it was scanned with its own set open. A single card is: it may be another copy.
  const lists = new Map((await db.all('sets')).map(l => [l.code, l.cards]));
  const here = set === anySet ? scans : others, one = pockets(s) === 1;
  s.no = Math.max(0, ...here.filter(mixed).map(o => o.no || 0)) + 1;
  const before = one ? null : likest(here.filter(mixed), s), own = one ? null : likest([...scans, ...others].filter(o => !mixed(o)).map(o => byId(o, lists)), s);
  s.known = before ? before.known : !!own;
  if (before) await bringOver(before, s);
  else if (own) samePrints(own, s);
  s.no = before?.no || s.no;
  await together(async () => {
    if (before) { await del('scans', before.id); here.splice(here.indexOf(before), 1); }
    for (const slot of s.slots) if (slot.status === 'sure') { const p = slot.card; slot.card = null; await record(slot, p, !s.known); }
    here.unshift(s); await put('scans', s);
    const at = no => here.find(o => mixed(o) && pockets(o) > 1 && o.no === no);
    if (!one) for (const [page, next] of [[at(s.no - 1), s], [s, at(s.no + 1)]]) if (page && next) await emptyPockets(page, next);
  });
  const [first] = s.slots, card = first.status === 'sure' && cardAt(first.card);
  if (one && card) toast(`${front(card)}, ${card.sn}: added.`);
  else if (set !== anySet) toast(`These cards are not from ${set.name}. They are in your collection now, and the page is under \u201cAny set\u201d.`);
  drawScans(); buzz(s);
  priceGuests(s.cards).then(drawScans);
  return s.slots;
}
// Scanned again: the new page replaces the old one, but not what was known, nor any photo that was better.
async function bringOver(before, s) {
  if (mixed(s)) samePrints(before, s);
  const better = merge(before.slots, s.slots);
  if (before.cards) { const ids = new Set((s.cards || []).map(c => c.id)); s.cards = [...s.cards || [], ...before.cards.filter(c => !ids.has(c.id))]; }
  if (!better.length) return;
  const cut = await crops(before);
  for (const i of better) { const o = before.slots[i]; Object.assign(s.slots[i], { shotScore: quality(o), shot: o.shot || await new Promise(ok => cut(i, 504).toBlob(ok, 'image/jpeg', .85)) }); }
  cut.done();
}
async function scan(canvas, shot, grid) {
  const home = set.code;
  waiting++; showBusy();
  try {
    const [r, photo] = await Promise.all([recognize(canvas, null, grid, home), shot]);
    return await inTurn(() => file(r, photo, grid, home));
  } catch (e) { toast(e.message); } finally { waiting--; showBusy(); }
}

const num = p => p == null ? '?' : `#${cardAt(p)?.num ?? '?'}`;
const pageName = s => pockets(s) === 1 ? `Single card ${s.no}` : `Mixed page ${s.no}`;
const from = s => { const l = setsOn(s.slots, cardAt); return !l.length ? '' : l.length < 3 ? `: ${l.join(', ')}` : `: cards from ${l.length} sets`; };
const title = s => mixed(s) ? `${pageName(s)}${from(s)}` : s.start == null ? 'Page order unknown' : `${s.start % pockets(s) ? '' : `Page ${s.start / pockets(s) + 1}, `}${num(s.start)} to ${num(Math.min(s.start + pockets(s) - 1, set.cards.length - 1))}`;
// What a slot on the little page map says: the card in it, the one missing from it, or the likely one with a question mark.
function slotName(x) {
  const c = cardAt(x.status === 'sure' ? x.card : x.expected ?? (typeof x.card === 'string' ? x.card : null));
  return c ? `${c.num} ${front(c)}${x.status === 'check' ? '?' : ''}` : x.status === 'check' ? 'Check this one' : 'Empty';
}
function drawScans() {
  $('scans').replaceChildren(...scans.map(s => {
    const n = k => s.slots.filter(x => x.status === k).length, unsure = n('check'), gone = n('empty') + n('behind');
    return el('button', { className: 'scan', onclick: () => review(s) },
      el('b', { textContent: title(s) }), el('span', { textContent: `${many(n('sure'), 'card')}${mixed(s) ? gone && pockets(s) > 1 ? `, ${gone} empty` : '' : `, ${gone} missing`}` }), unsure ? el('span', { className: 'ask', textContent: `, ${unsure} to check` }) : null,
      el('div', { className: 'slots', style: `--cols:${gridOf(s)[0]}` }, ...s.slots.map(x => el('div', { className: x.status }, el('p', { textContent: slotName(x) })))));
  }));
}

// ---------- dialogs ----------
const dlg = $('dlg');
function show(name, back, ...body) {
  dlg.replaceChildren(el('div', { className: 'top' }, back && el('button', { textContent: 'Back', onclick: back }), el('h2', { textContent: name }), el('button', { textContent: 'Close', onclick: () => dlg.close() })), ...body.filter(Boolean));
  if (!dlg.open) dlg.showModal();
  dlg.scrollTop = 0;
}
dlg.onclick = e => { if (e.target === dlg) dlg.close(); };
const pic = c => c?.img ? el('img', { src: c.img, alt: '', loading: 'lazy' }) : el('div', { className: 'noimg' });

// Cuts single pockets out of a page photo and straightens them. The page's map is in pixels of the copy that was read.
async function crops(s) {
  const [bmp, ...earlier] = await Promise.all([s.photo, ...s.slots.map(x => x.shot)].map(b => b && createImageBitmap(b))), big = Math.max(1, Math.max(bmp.width, bmp.height) / MAX);
  const cut = (i, W = 252) => {
    const H = W * CARD_H / CARD_W, [cx, cy] = slotCentre(i, gridOf(s)[0]), p = s.slots[i].pose || { dx: 0, dy: 0, k: 1 }, w = CARD_W * p.k / 2, h = CARD_H * p.k / 2;
    const [a, b, d, e] = [[-w, -h], [w, -h], [w, h], [-w, h]].map(([x, y]) => apply(s.map, cx + p.dx + x, cy + p.dy + y).map(v => v * big));
    // One card is small enough to treat as a parallelogram: how far one pixel to the right, and one down, move in the photo.
    const right = n => (b[n] - a[n] + d[n] - e[n]) / 2 / W, down = n => (e[n] - a[n] + d[n] - b[n]) / 2 / H, start = n => (a[n] + b[n] + d[n] + e[n]) / 4 - right(n) * W / 2 - down(n) * H / 2;
    const c = el('canvas', { width: W, height: H }), g = c.getContext('2d');
    g.imageSmoothingQuality = 'high';
    if (earlier[i]) { g.drawImage(earlier[i], 0, 0, W, H); return c; }
    g.setTransform(new DOMMatrix([right(0), right(1), down(0), down(1), start(0), start(1)]).inverse());
    g.drawImage(bmp, 0, 0);
    return c;
  };
  cut.done = () => { for (const b of [bmp, ...earlier]) b?.close(); };
  return cut;
}

async function review(s) {
  const crop = await crops(s);
  const tiles = s.slots.map((x, i) => {
    const c = cardAt(x.card ?? x.expected), missing = x.status === 'empty' || x.status === 'behind', away = typeof x.card === 'string';
    const label = x.status === 'check' ? 'Tap to check' : x.status === 'behind' ? mixed(s) ? `${front(cardAt(x.behind) || { name: 'A card' })} shows through from the page behind it` : `Missing. ${num(x.behind)} shows through` : missing ? mixed(s) ? '' : 'Missing' : `${mixed(s) && total(c) > 1 ? `Have ${total(c)}` : owned.get(c.id)?.f ? 'Foil' : 'Have'}${price(c) == null ? '' : `, ${money(price(c))}`}`;
    return el('button', { className: `tile ${missing ? 'missing' : x.status}`, onclick: () => fix(s, i) },
      x.status === 'check' ? crop(i) : pic(c), el('b', { textContent: x.status === 'check' ? `Pocket ${i + 1}` : c ? `#${c.num} ${c.name}` : 'Empty pocket' }), away && x.status === 'sure' ? el('em', { textContent: `${c.sn}${x.others ? ', or another set' : ''}` }) : null, el('em', { textContent: label }),
      missing && c ? el('span', { className: 'price', textContent: price(c) == null ? 'Buy' : `Buy, ${money(price(c))}` }) : null);
  });
  const first = el('input', { value: s.start == null ? '' : set.cards[s.start]?.num ?? '', ariaLabel: 'Number of the first card on this page', size: 4 });
  const redo = async () => {
    const home = set.code, at = set.cards.findIndex(c => c.num.toLowerCase() === first.value.trim().toLowerCase());
    if (at < 0) return toast('There is no card with that number in this set.');
    toast('Reading the page again…');
    try {
      const b = await createImageBitmap(s.photo), r = await recognize(shrink(b, b.width, b.height), at, gridOf(s), home);
      await inTurn(() => together(async () => {
        if (set.code !== home || !scans.includes(s)) throw new Error('This page has changed meanwhile. Open it again.');
        const had = new Set(owned.keys()), know = new Map();
        fillIn(r, home, know);
        // Same place in the set: what you decided stays. Another place: the cards this page added are taken back first.
        if (at === s.start) for (const i of merge(s.slots, r.slots)) { const { shot, shotScore, seen } = s.slots[i]; Object.assign(r.slots[i], { shot, shotScore, seen }); }
        const was = s.slots;
        if (know.size) s.cards = [...(s.cards || []).filter(c => !know.has(c.id)), ...cardsOn(r.slots, know)];
        Object.assign(s, { slots: r.slots, start: at, startSure: true, map: r.map });
        for (let i = 0; i < r.slots.length; i++) { const next = r.slots[i], p = next.status === 'sure' ? next.card : null; next.added = was[i].added; next.card = next.status === 'check' ? next.card : null; if (next.status !== 'check') await record(next, p); }
        await put('scans', s); drawScans(); review(s);
        const gone = [...had].filter(id => !owned.has(id)).length, came = [...owned.keys()].filter(id => !had.has(id)).length;
        toast(gone || came ? `Read again: ${came} added to your cards, ${gone} taken out.` : 'Read again. Your cards are unchanged.');
      }));
    } catch (e) { toast(e.message); }
  };
  show(title(s), null, s.startSure || mixed(s) ? null : el('p', { className: 'note', textContent: 'This page could sit in more than one place in the set. Enter the number of its first card below, then tap Reread.' }), el('div', { className: 'pockets', style: `--cols:${gridOf(s)[0]}` }, ...tiles),
    mixed(s) ? null : el('div', { className: 'row' }, el('label', {}, 'First card number', first), el('button', { textContent: 'Reread', onclick: redo })),
    el('div', { className: 'row' }, el('button', { textContent: 'Remove from list', onclick: () => mixed(s) && !s.known && s.slots.some(x => x.added != null) ? askDrop() : drop(false) })));
  const drop = cards => inTurn(() => together(async () => {
    const n = cards ? s.slots.filter(x => x.added != null).length : 0;
    if (cards) for (const x of s.slots) if (x.added != null) await record(x, null);
    if (!mixed(s)) for (const x of s.slots) { const c = x.added != null && cardAt(x.added), o = c && owned.get(c.id); if (o) await setCount(c, o.n, o.f, (o.loose || 0) + 1); }
    scans = scans.filter(o => o !== s); await del('scans', s.id);
    return n;
  })).then(n => { drawScans(); drawCards(); dlg.close(); toast(n ? `Removed, with its photo and ${many(n, 'card')}.` : 'Removed, with its photo. Your cards are unchanged.'); }, e => toast(e.message));
  // On a page without a set, each pocket was counted as a card of its own.
  const askDrop = () => show(`Remove ${pageName(s).toLowerCase()}?`, () => review(s), el('p', { textContent: `It added ${many(s.slots.filter(x => x.added != null).length, 'card')} to your collection.` }), el('div', { className: 'opts' },
    el('button', { className: 'opt', onclick: () => drop(true) }, el('span', {}, 'Remove the page and its cards', el('small', { textContent: 'For example to scan it again, or because the cards are gone.' }))),
    el('button', { className: 'opt', onclick: () => drop(false) }, el('span', {}, 'Remove only the page', el('small', { textContent: 'The cards stay. If you scan the page again, they are counted again.' })))));
}

// What you decide about a pocket. The page may have been scanned again since it was opened, and then this one is gone.
const change = (s, job) => inTurn(async () => {
  if (!scans.includes(s)) { dlg.close(); throw new Error('This page has changed meanwhile. Open it again.'); }
  await together(async () => { await job(); await put('scans', s); });
  drawScans(); review(s);
}).catch(e => toast(e.message));

async function fix(s, i) {
  if (mixed(s) || typeof s.slots[i].card === 'string') return fixAny(s, i);
  const x = s.slots[i], crop = await crops(s);
  // `seen`: the photo shows this card. Not after "I have it now", until the page is scanned again.
  const choose = (p, seen = true) => change(s, async () => {
    if (p !== x.card || !seen) delete x.shot;
    await record(x, p); Object.assign(x, { status: p == null ? 'empty' : 'sure', byHand: true, seen: p == null ? null : seen }); if (p == null) x.behind = null;
  });
  const option = p => { const c = set.cards[p]; return el('button', { className: 'opt', onclick: () => choose(p) }, pic(c), el('span', {}, c.name, el('small', { textContent: `#${c.num}${p === x.expected ? ', belongs in this pocket' : ''}` }))); };
  const list = el('div', { className: 'opts' });
  // Every version of the card that belongs here (or of the best guess), as pictures, then the other guesses.
  const version = p => {
    const c = set.cards[p], about = [p === x.expected && 'Belongs here', foilOnly(c) && 'Foil only'].filter(Boolean).join('. ');
    return el('button', { className: `tile${p === x.card ? ' sure' : ''}`, ariaLabel: `${c.name} #${c.num}`, onclick: () => choose(p) }, pic(c), el('b', { textContent: `#${c.num}` }),
      about ? el('em', { textContent: about }) : null, price(c) == null ? null : el('span', { className: 'price', textContent: money(price(c)) }));
  };
  const suggest = () => {
    const guesses = x.candidates.map(c => c.card).filter(p => set.cards[p]), main = set.cards[x.expected] ? x.expected : x.card ?? guesses[0];
    const same = main == null ? [] : [...set.cards.keys()].filter(p => front(set.cards[p]) === front(set.cards[main])).sort((a, b) => (b === main) - (a === main) || a - b);
    const others = guesses.filter(p => !same.includes(p)).slice(0, 4);
    list.replaceChildren(...(same.length ? [el('h3', { textContent: same.length > 1 ? `${front(set.cards[main])}: ${same.length} versions` : front(set.cards[main]) }), el('div', { className: 'pockets', style: '--cols:3' }, ...same.map(version))] : []),
      ...(others.length ? [el('h3', { textContent: 'Other guesses' }), ...others.map(option)] : []));
  };
  suggest();
  const search = el('input', { type: 'search', placeholder: 'Other: name or number' });
  // A card of another set, once the library is there
  const guest = c => el('button', { className: 'opt', onclick: () => change(s, async () => {
    guests.set(c.id, c); if (!s.cards?.some(o => o.id === c.id)) s.cards = [...s.cards || [], c];
    delete x.shot; await record(x, c.id); Object.assign(x, { status: 'sure', byHand: true, seen: true, behind: null });
    priceGuests([c]).then(drawScans);
  }) }, pic(c), el('span', {}, front(c), el('small', { textContent: `${c.sn} #${c.num}` })));
  let typed = 0;
  search.oninput = async () => {
    const q = search.value.trim(), n = ++typed, own = match(q).slice(0, 12);
    if (!q) return suggest();
    list.replaceChildren(...own.map(option));
    const more = ready && q.length > 2 ? (await ask({ find: q }).catch(() => [])).filter(c => c.set !== set.code).slice(0, 12) : [];
    if (n === typed && more.length) list.append(el('h3', { textContent: 'From other sets' }), ...more.map(guest));
  };
  const need = x.status === 'empty' || x.status === 'behind' ? set.cards[x.expected] : null;
  if (need) {
    const have = total(need), why = x.status === 'behind' ? `Pocket ${i + 1} is empty. ${num(x.behind)} from a later page shows through.` : `Pocket ${i + 1} is empty.`;
    return show(`Missing: #${need.num} ${need.name}`, () => review(s),
      el('div', { className: 'pair' }, el('div', { style: 'flex:none;width:38%', className: 'tile' }, pic(need)), el('div', {}, el('p', { className: 'note', textContent: why }), have ? el('p', { textContent: `You already have ${have} of this card.` }) : null, el('button', { textContent: 'I have it now', onclick: () => choose(x.expected, false) }))),
      tcgplayer(need), store(need), games401(need),
      el('details', {}, el('summary', { textContent: 'Not empty? Choose the card in this pocket' }), el('div', { className: 'pair' }, crop(i)), list, el('div', { className: 'row' }, search)));
  }
  show(`Pocket ${i + 1}`, () => review(s), el('div', { className: 'pair' }, crop(i), el('div', {}, el('button', { textContent: 'Empty pocket', onclick: () => choose(null) }), x.status === 'sure' ? counts(set.cards[x.card]) : null)),
    ...(x.status === 'sure' ? [tcgplayer(set.cards[x.card]), store(set.cards[x.card]), games401(set.cards[x.card])] : []),
    el('p', { className: 'note', textContent: 'Which card is in this pocket?' }), list, el('div', { className: 'row' }, search));
}

// The same for a pocket that can hold a card of any set.
async function fixAny(s, i) {
  const x = s.slots[i], crop = await crops(s), c = cardAt(x.card), sure = x.status === 'sure', list = el('div', { className: 'opts' });
  const choose = card => change(s, async () => {
    if (card) { guests.set(card.id, card); if (!s.cards?.some(o => o.id === card.id)) s.cards = [...s.cards || [], card]; }
    if ((card?.id ?? null) !== x.card) delete x.shot;
    await record(x, card ? card.id : null, mixed(s) && !s.known);
    Object.assign(x, { status: card ? 'sure' : 'empty', byHand: true, seen: card ? true : null, others: undefined });
    if (card) priceGuests([card]).then(drawScans);
  });
  const option = c => el('button', { className: 'opt', onclick: () => choose(c) }, pic(c), el('span', {}, front(c), el('small', { textContent: `${c.sn} #${c.num}` })));
  const version = v => el('button', { className: `tile${sure && v.id === x.card ? ' sure' : ''}`, ariaLabel: `${v.name}, ${v.sn} #${v.num}`, onclick: () => choose(v) }, pic(v), el('b', { textContent: v.sn }), el('em', { textContent: `#${v.num}` }), price(v) == null ? null : el('span', { className: 'price', textContent: money(price(v)) }));
  let prints = [];
  const suggest = () => {
    const guesses = (x.candidates || []).map(k => cardAt(k.card)).filter(o => o && (!c || front(o) !== front(c)));
    list.replaceChildren(...(c ? [el('h3', { textContent: `${front(c)}: ${sure ? 'which set?' : 'is this the card?'}` }), el('div', { className: 'pockets', style: '--cols:3' }, ...(prints.length ? prints : [c]).map(version))] : []), ...(guesses.length ? [el('h3', { textContent: c ? 'Other guesses' : 'Which card is it?' }), ...guesses.map(option)] : []));
  };
  suggest();
  if (c) ask({ versions: c.id, name: c.name }).then(l => { prints = l; for (const o of l) guests.set(o.id, guests.get(o.id) || o); if (!search.value) suggest(); return priceGuests(l); }).then(() => { if (!search.value) suggest(); }, () => {});
  const search = el('input', { type: 'search', placeholder: 'Other: name of the card' });
  let typed = 0;
  search.oninput = async () => { const q = search.value.trim(), n = ++typed; if (!q) return suggest(); const l = await ask({ find: q }).catch(() => []); if (n === typed) list.replaceChildren(...(l.length ? l.map(option) : [el('p', { className: 'note', textContent: 'No card with that name.' })])); };
  const behind = x.status === 'behind' && cardAt(x.behind);
  show(pockets(s) === 1 ? 'Single card' : `Pocket ${i + 1}`, () => review(s), el('div', { className: 'pair' }, crop(i), el('div', {}, el('button', { textContent: 'Empty pocket', onclick: () => choose(null) }), sure ? counts(c) : null)),
    behind ? el('p', { className: 'note', textContent: `${front(behind)} is in the same pocket of the page you scanned next, so this pocket counts as empty. If you have a second one here, tap it below.` }) : null, list, el('div', { className: 'row' }, search), ...(sure ? [tcgplayer(c), store(c), games401(c)] : []));
}

function counts(c) {
  const box = el('div'), draw = () => {
    const o = owned.get(c.id) || { n: 0, f: 0 };
    const line = (name, key) => el('div', { className: 'step' }, name, el('div', {},
      el('button', { textContent: '−', ariaLabel: `One less ${name}`, disabled: !o[key], onclick: () => change(key, -1) }), el('output', { textContent: o[key] }), el('button', { textContent: '+', ariaLabel: `One more ${name}`, onclick: () => change(key, 1) })));
    box.replaceChildren(...(foilOnly(c) ? [] : [line('Regular', 'n')]), ...(c.finishes.some(f => f !== 'nonfoil') ? [line('Foil', 'f')] : []),
      ...(o.n && !o.f && c.finishes.includes('foil') ? [el('button', { textContent: 'It is a foil', onclick: async () => { await setCount(c, o.n - 1, 1); draw(); drawCards(); } })] : []));
  };
  const change = async (k, d) => { const o = { n: 0, f: 0, ...owned.get(c.id) }; o[k] += d; await setCount(c, o.n, o.f); draw(); drawCards(); };
  draw(); return box;
}

const CONDITIONS = { NM: 'Near mint', PL: 'Played' };
const link = (href, ...kids) => el('a', { href, target: '_blank', rel: 'noopener', className: 'offer' }, ...kids);
const section = (...kids) => el('section', { className: 'store' }, ...kids);
// Prices you can buy at carry their finish and Canadian amount, so the cheapest can be pointed out.
const buyable = (node, foil, amount) => { if (amount != null) { node.dataset.buy = foil ? 'foil' : 'regular'; node.dataset.cad = amount; } return node; };
function markCheapest(root, foil) {
  const all = [...root?.querySelectorAll(`[data-buy="${foil ? 'foil' : 'regular'}"]`) ?? []], cents = e => Math.round(e.dataset.cad * 100);
  const min = Math.min(...all.map(cents));
  all.forEach(e => e.classList.toggle('best', all.length > 1 && cents(e) === min));
}
const buyLine = (c, shop) => el('span', { className: 'buy', textContent: `${total(c) ? 'View' : 'Buy'} at ${shop}` });
function tcgplayer(c) {
  const [n, f, id] = usdOf(c);
  const both = v => `${rate ? `${money(cad(v))} ` : ''}(US$${v.toFixed(2)})`, low = lowest?.usd[id] || library?.low[id] || [];
  const line = (name, foil, market, cheapest) => market == null && cheapest == null ? [] : [el('b', { textContent: name }),
    ...(cheapest == null ? [] : [buyable(el('span', { className: 'in', textContent: `Lowest ${both(cheapest)}` }), foil, cad(cheapest))]), ...(market == null ? [] : [el('span', { textContent: `Market ${both(market)}` })])];
  const lines = [...line('Regular', false, n, low[0]), ...line('Foil', true, f, low[1])];
  return section(el('h3', { textContent: 'TCGplayer' }),
    link(id ? `https://www.tcgplayer.com/product/${id}` : `https://www.tcgplayer.com/search/magic/product?q=${encodeURIComponent(c.name)}`, ...(lines.length ? lines : [el('span', { textContent: 'No price' })]), buyLine(c, 'TCGplayer')),
    low.some(v => v != null) ? el('p', { className: 'note', textContent: 'Lowest is roughly the cheapest listing, whatever its condition, before shipping. Updated daily. Not every seller ships to Canada.' }) : null);
}
function store(c) {
  const box = el('section', { className: 'store' }, el('h3', { textContent: 'Face to Face Games' }));
  const finishes = c.finishes.includes('nonfoil') ? [false] : [];
  if (c.finishes.some(f => f !== 'nonfoil')) finishes.push(true);
  for (const foil of finishes) {
    const name = foil ? 'Foil' : 'Regular', row = el('div', {}, el('p', { className: 'note', textContent: `${name}: checking the store…` }));
    box.append(row);
    lookUp(c, homeOf(c).name, foil).then(p => row.replaceChildren(p
      ? link(p.url, el('b', { textContent: name }), ...p.offers.map(o => buyable(el('span', { className: o.stock ? 'in' : 'out', textContent: `${CONDITIONS[o.condition] || o.condition} ${money(o.price)}, ${o.stock ? 'in stock' : 'sold out'}` }), foil, o.stock ? o.price : null)), p.offers.some(o => o.stock) ? buyLine(c, 'Face to Face') : el('span', { className: 'buy', textContent: 'View at Face to Face' }))
      : el('p', { className: 'note', textContent: `${name}: no exact match found. Try the search below.` })),
    () => row.replaceChildren(el('p', { className: 'note', textContent: `${name}: could not reach the store.` })))
      .then(() => markCheapest(box.parentElement, foil));
  }
  box.append(link(searchUrl(c, homeOf(c).name), 'Search the store for this card'));
  return box;
}

// Links only: 401 Games' terms do not allow automated reading of their site, so nothing is looked up.
// Their page addresses are name, finish and set code. That is only reliable for the main version of a
// card, which comes first in the set; other versions and basic lands get a search instead.
function games401(c) {
  const site = 'https://store.401games.ca', home = homeOf(c);
  const main = !home.part && !BASIC.test(c.name) && home.cards.find(o => front(o) === front(c)).id === c.id;
  const page = foil => link(`${site}/products/${slug(c.name)}${foil ? '-foil' : ''}-${home.code}`, el('b', { textContent: foil ? 'Foil' : 'Regular' }), buyLine(c, '401 Games'));
  return section(el('h3', { textContent: '401 Games' }),
    main && c.finishes.includes('nonfoil') ? page(false) : null, main && c.finishes.includes('foil') ? page(true) : null,
    link(`${site}/search?q=${encodeURIComponent(`${front(c)} ${home.code.toUpperCase()}`)}`, main ? 'Search the store for this card' : buyLine(c, '401 Games')),
    el('p', { className: 'note', textContent: `${main ? 'If a page is not found, use the search. ' : ''}Prices are on their site and are not counted when picking the cheapest.` }));
}

// ---------- box search ----------
// `boxes`: every set's sealed boxes and Commander decks, refreshed daily. `boxKind`: which of the two is shown.
// `market`: each shop's offers by product as { at, items }, read from the shops when this tab is opened and kept for two hours.
// `silent`: shops that gave no answer, and when. Their older prices are shown with their age, are never called the cheapest,
// and go after a day.
const FRESH = 72e5;
let boxes = sane(read('boxes'), v => v.at && v.sets.every(g => g.set && g.date != null && g.boxes && g.decks)), boxKind = 'boxes', loading = null, boxError = '';
const market = sane(read('market'), v => v.v === 4 && Object.values(v.shops).every(x => x.at && x.items)) || { v: 4, shops: {} }, silent = new Map();
let lists = sane(read('lists'), goodLists) || {}; // which lists of each shop to read, refreshed daily; optional
// Face to Face is asked product by product, only for the set on screen: name -> { at, busy, offer, failed }. Refresh sets `since`.
const ftf = new Map();
let since = 0, reading = 0, asked = 0;
// Shops that deliver to Ontario but are linked, not read: their terms do not allow it, or their pages do not permit it.
const MORE = [['In Ontario', [['401 Games, Toronto', q => `https://store.401games.ca/search?q=${q}`], ['Hobbiesville, Ottawa and Toronto', q => `https://www.hobbiesville.com/search?q=${q}`],
  ['Board Game Bliss, Toronto', q => `https://www.boardgamebliss.com/search?q=${q}`], ['Untouchables, Mississauga', q => `https://untouchables.ca/search?q=${q}`], ['Deck Out Gaming, Oshawa', q => `https://deckoutgaming.ca/search?q=${q}`],
  ['Game Knight, London', q => `https://www.gameknightleagues.com/search?q=${q}`], ['J&J Cards, Waterloo', q => `https://shop.jjcards.com/search.asp?keyword=${q}`], ['Chimera Gaming, Kitchener', q => `https://chimeragamingonline.com/search?q=${q}`],
  ["Wizard's Tower, Ottawa", q => `https://wizardtower.com/search?q=${q}`], ['Danireon, Ottawa', q => `https://www.danireon.com/search?q=${q}`], ['GT Games, Carleton Place', q => `https://gtgames.ca/search?q=${q}`]]],
['Elsewhere', [['Always Games, Laval', q => `https://alwaysgames.ca/search?q=${q}`], ['The Mythic Store, Québec City', q => `https://themythicstore.com/search?q=${q}`], ['Carta Magica, Montreal', q => `https://www.cartamagica.com/products/search?q=${q}`],
  ['eBay', q => `https://www.ebay.ca/sch/i.html?_nkw=${q}`], ['Amazon', q => `https://www.amazon.ca/s?k=${q}`], ['Google Shopping', q => `https://www.google.ca/search?tbm=shop&q=${q}`]]]];
// mtgcompare.app has a page for each regular set since 2018.
const comparePage = g => g.date < '2018' || /secret lair|promo|mystery|jumpstart|double feature|^time spiral|^(double|ultimate|iconic) masters$|^modern horizons$|^battlebond|^masters 25|^unstable/i.test(g.set) ? null
  : `https://mtgcompare.app/ca/sets/${slug(g.set.replace(/^(Universes Beyond|Magic: The Gathering):\s*/i, ''))}`;

// Answers are shown together: when the last is in, or after six seconds and then every five. Otherwise rows would move under
// a finger, and the first shop to answer would look like the cheapest.
let patience = 0, partial = false, moved = 0;
const busy = () => !!loading || reading > 0 || [...ftf.values()].some(v => v.busy);
const begin = () => { if (!busy()) { partial = false; patience = Date.now() + 6e3; } };
const lookAgain = () => { clearTimeout(settle.t); if (busy()) settle.t = setTimeout(settle, Math.max(0, patience - Date.now())); };
function settle() {
  showAge();
  if (busy() && Date.now() < patience) return lookAgain();
  partial = busy();
  if (partial) patience = Date.now() + 5e3;
  moved = Date.now(); drawBoxes();
}
// Only one download at a time, however often the tab is opened meanwhile. A list from yesterday will do if today's is slow.
const loadBoxes = () => boxes && Date.now() - boxes.at < DAY ? null : loading ||= Promise.all([fetchBoxes(boxes ? 8e3 : 2e4), fetchLists().then(v => save('lists', lists = v), () => {})])
  .then(([list]) => { save('boxes', boxes = { at: Date.now(), sets: bySet(list) }); boxError = ''; }, e => { boxError = e.message; }).finally(() => { loading = null; });
async function openBoxes(force) {
  begin();
  const cutOff = silent.size === SHOPS.length; // no shop answered: that was the phone's connection
  if (force || cutOff) since = Date.now();
  if (stale(rate)) freshRate().then(settle, () => {}); // for the US price only, so nothing waits for it
  const list = loadBoxes();
  if (list) { drawBoxes(); await list; }
  // A shop that gave no answer is tried again, but not more than once a minute.
  const due = !boxes || reading ? [] : SHOPS.filter(s => force || cutOff || (silent.has(s.name) ? Date.now() - silent.get(s.name) > 6e4 : !(Date.now() - market.shops[s.name]?.at < FRESH)));
  if (due.length) readMarket(due);
  drawBoxes();
}
// Today's lists, and the usual ones, so that one added in an update counts at once.
const listsOf = shop => shop.lists && [...new Set([...lists[shop.name] || [], ...shop.lists])];
async function readMarket(due) {
  begin(); reading = asked = due.length;
  const index = indexSets(boxes.sets), dollar = rate?.cad || 1.4;
  await Promise.all(due.map(async shop => {
    // Saved shop by shop, so that leaving halfway loses nothing: whatever is missing is read next time.
    try { market.shops[shop.name] = { at: Date.now(), items: matchShop(await readShop(shop, listsOf(shop)), index, dollar) }; silent.delete(shop.name); save('market', market); }
    catch { silent.set(shop.name, Date.now()); }
    reading--; settle();
  }));
}
// Point Box Search at the set being scanned. "Star Trek Commander" is a set of its own on Scryfall; here it is a switch.
function pointBoxes(name) {
  if (!$('boxFind')) return;
  $('boxFind').value = name.replace(/ Commander$/, '');
  if (/ Commander$/.test(name)) showKind('decks');
  if (!$('boxes').hidden) openBoxes();
}
function showKind(kind) {
  boxKind = kind;
  for (const b of $('boxKind').children) b.classList.toggle('on', b.dataset.k === kind);
}
const ago = t => { const m = Math.round((Date.now() - t) / 6e4); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`; };

function askFaceToFace(g, name, deck, usd) {
  const old = ftf.get(name);
  if (old?.busy || (old && old.at >= since && Date.now() - old.at < (old.failed ? 6e4 : FRESH))) return old;
  begin();
  const now = { at: Date.now(), busy: true, offer: null, failed: false };
  ftf.set(name, now);
  (deck ? lookUpDeck(g.set, deck, g.decks.filter(d => { const x = deckTitle(d[1]); return x.kind === 'deck' && x.edition === deck.edition; }).length) : lookUpBox(name))
    .then(p => {
      // The address is a guess, so a price far from the usual one means it is some other product.
      const o = p?.offers[0], x = o && usd && rate ? o.price / cad(usd) : 1;
      now.offer = o && x > .3 && x < 3.5 ? { price: o.price, stock: o.stock, url: p.url } : null;
    }).catch(() => { now.failed = true; }).finally(() => { now.busy = false; settle(); });
  return now;
}

function shopRow(o, best) {
  const small = [o.shop.city, o.text, o.lang && `${o.lang} cards`, o.note, o.old && `price from ${ago(o.at)}`].filter(Boolean).join(', ');
  return el('a', { href: o.url, target: '_blank', rel: 'noopener', className: `shop${best ? ' pick' : ''}` }, el('span', {}, el('b', { textContent: o.shop.name }), el('small', { textContent: small })),
    el('span', { className: 'amount' }, best ? el('em', { textContent: 'cheapest \u2192 ' }) : null, money(o.price)));
}
const deckIn = name => boxKind === 'decks' ? deckTitle(name) : null;
function boxCard(g, [id, name, , usd], face) {
  const deck = deckIn(name), title = deck ? `${g.set} - ${deck.text}` : boxName(name), wait = busy();
  const offers = SHOPS.flatMap(shop => {
    const m = market.shops[shop.name], o = m?.items[id], age = Date.now() - m?.at;
    return o && age < DAY && (!wait || partial) ? [o, o.other].filter(Boolean).map(o => ({ ...o, shop, at: m.at, old: age > FRESH || silent.has(shop.name) })) : [];
  });
  if (face.offer && (!wait || partial)) offers.push({ ...face.offer, shop: FACE_TO_FACE });
  // Once a set is out, a pre-order is not "in stock": it is listed last and never called the cheapest.
  const released = g.date <= new Date().toISOString().slice(0, 10), later = o => released && /pre-order/.test(o.note);
  const all = offers.map(o => ({ ...o, ...delivered(o.shop, o.price) })).sort((a, b) => !!a.old - !!b.old || later(a) - later(b) || a.total - b.total);
  const here = all.filter(o => o.stock), out = all.filter(o => !o.stock), best = wait ? null : here.find(o => !o.lang && !o.old && !later(o));
  const q = encodeURIComponent(`Magic ${deck ? `${g.set} Commander deck ${deck.deck}` : title.replace(' - ', ' ')}`), compare = comparePage(g), away = (url, text) => el('a', { href: url, target: '_blank', rel: 'noopener', textContent: text });
  return el('section', { className: 'box' }, el('h3', { textContent: deck ? deck.text : title.split(' - ').slice(1).join(' - ') || title }),
    ...here.map(o => shopRow(o, o === best)),
    here.length ? null : el('p', { className: 'note', textContent: wait ? 'Checking shops…' : silent.size === SHOPS.length ? 'Could not reach the shops.' : 'None of the shops checked has this in stock.' }),
    ...out.sort((a, b) => a.price - b.price).map(o => el('a', { href: o.url, target: '_blank', rel: 'noopener', className: 'shop gone' }, el('span', {}, o.shop.name), el('span', { className: 'amount' }, el('small', { textContent: o.other ? 'English sold out' : 'sold out' }), money(o.price)))),
    face.failed ? el('p', { className: 'note', textContent: 'No answer from Face to Face.' }) : null,
    el('div', { className: 'chips' }, compare ? away(compare, 'Compare 180+ Canadian stores') : null, away(`https://www.tcgplayer.com/product/${id}`, usd == null || !rate ? 'US market price' : `US market price: ${money(cad(usd))} CAD`)),
    el('details', {}, el('summary', { textContent: 'Search other shops' }), ...MORE.map(([where, shops]) => el('div', { className: 'more' }, el('b', { textContent: where }), ...shops.map(([shop, url]) => away(url(q), shop))))));
}
function showAge() {
  const at = list => list.map(s => market.shops[s.name]?.at).filter(Boolean), quiet = SHOPS.filter(s => silent.has(s.name)), heard = at(SHOPS.filter(s => !silent.has(s.name))), ever = at(SHOPS);
  $('boxAge').textContent = reading ? `Checking shops, ${asked - reading} of ${asked}…` : boxes && busy() ? 'Checking shops…' : quiet.length === SHOPS.length ? `Could not reach the shops.${ever.length ? ` Last checked ${ago(Math.max(...ever))}.` : ''}`
    : heard.length ? `Shops checked ${ago(Math.min(...heard))}${quiet.length ? `. No answer from ${quiet.map(s => s.name).join(', ')}` : ''}` : '';
  $('boxRefresh').disabled = !!(reading || loading);
}
// What each shop has of this set. A shop that does not list a box is not shown under that box, so this is where to see it was read.
function whoHas(goods) {
  const rows = [...SHOPS.map(shop => [shop, goods.map(([b]) => { const o = market.shops[shop.name]?.items[b[0]]; return o?.other || o; }), silent.has(shop.name)]), [FACE_TO_FACE, goods.map(([, face]) => face.offer), goods.some(([, face]) => face.failed)]];
  const say = offers => { const have = offers.filter(Boolean), here = have.filter(o => o.stock).length, out = have.length - here; return [here && `${here} in stock`, out && `${out} sold out`].filter(Boolean).join(', ') || 'none listed'; };
  return el('details', {}, el('summary', { textContent: `What each shop has (${rows.length} shops)` }), el('div', { className: 'more who' }, ...rows.map(([shop, offers, quiet]) =>
    el('a', { href: shop.site, target: '_blank', rel: 'noopener' }, shop.name, el('small', { textContent: busy() && !partial ? 'checking\u2026' : quiet ? 'no answer' : say(offers) })))));
}
function drawBoxes() {
  showAge();
  if (!boxes) return $('boxList').replaceChildren(el('p', { className: 'note', textContent: loading || !boxError ? 'Loading boxes…' : `${boxError} Then tap Refresh.` }));
  const q = slug($('boxFind').value), what = boxKind === 'decks' ? 'Commander deck' : 'box', hits = boxes.sets.filter(g => g[boxKind]?.length && slug(g.set).includes(q)), one = hits.find(g => slug(g.set) === q) || (hits.length === 1 ? hits[0] : null);
  const others = hits.filter(g => g !== one).slice(0, 40).map(g => el('button', { className: 'opt', onclick: () => { $('boxFind').value = g.set; drawBoxes(); scrollTo(0, 0); } }, el('span', {}, g.set, el('small', { textContent: `${g.date.slice(0, 4)}, ${g[boxKind].length} ${what}${g[boxKind].length === 1 ? '' : what === 'box' ? 'es' : 's'}` }))));
  // Ordinary boxes before bundles, sealed boxes of decks before single decks, then by usual price.
  const usual = b => (boxKind === 'decks' ? deckTitle(b[1]).order : /\bbundle|fat pack/i.test(b[1]) ? 1 : 0) * 1e6 + (b[3] ?? b[2] ?? 1e5), open = [...$('boxList').querySelectorAll('details')].map(d => d.open), soon = one && one.date > new Date().toISOString().slice(0, 10);
  const goods = one ? [...one[boxKind]].sort((a, b) => usual(a) - usual(b)).map(b => [b, askFaceToFace(one, b[1], deckIn(b[1]), b[3])]) : [];
  $('boxList').replaceChildren(...(one ? [el('h2', { textContent: `${one.set}, ${one.date.slice(0, 4)}` }), soon ? el('p', { className: 'note', textContent: `Not out yet. Releases ${new Date(`${one.date}T12:00`).toLocaleDateString('en-CA', { month: 'long', day: 'numeric', year: 'numeric' })}, so these are pre-orders.` }) : '', whoHas(goods),
    ...goods.map(([b, face]) => boxCard(one, b, face)),
    el('p', { className: 'note', textContent: 'Canadian dollars, before tax. "Cheapest" counts delivery to Ontario. Where a shop works that out at checkout, $17 is assumed. Prices can change, so check on the shop\u2019s page before you pay.' })] : []),
    ...(others.length ? [el('h3', { textContent: one ? 'Related sets' : q ? 'Choose a set' : 'Newest sets' }), el('div', { className: 'opts' }, ...others)] : []),
    ...(hits.length ? [] : [el('p', { className: 'note', textContent: `No ${what === 'box' ? 'boxes' : 'Commander decks'} found for that set. Try part of its name.` })]));
  $('boxList').querySelectorAll('details').forEach((d, i) => { d.open = !!open[i]; });
  lookAgain();
}

// ---------- card list ----------
function match(q) {
  q = q.toLowerCase().replace(/^#/, '');
  const exact = [], rest = [];
  set.cards.forEach((c, p) => { if (c.num.toLowerCase() === q) exact.push(p); else if (c.name.toLowerCase().includes(q)) rest.push(p); });
  return [...exact, ...rest];
}

// Where each scanned card sits: card id -> { text: "Page 3, pocket 9" by its newest scan, s and i: the scan and pocket with the
// best photo of it, if there is one }.
function placesIn(list, listOf) {
  const m = new Map();
  for (const s of [...list].sort((a, b) => a.id - b.id)) s.slots.forEach((x, i) => {
    const cards = listOf(s.set) || [], id = typeof x.card === 'string' ? x.card : cards[x.card]?.id;
    if (x.status !== 'sure' || !id) return;
    const page = mixed(s) ? pockets(s) === 1 ? '' : `${pageName(s)}, ` : s.start == null ? '' : typeof x.card === 'string' ? `${s.set.toUpperCase()} page ${Math.floor(s.start / pockets(s)) + 1}, ` : s.start % pockets(s) ? `Page starting at #${cards[s.start]?.num}, ` : `Page ${s.start / pockets(s) + 1}, `;
    const was = m.get(id) || { q: 0 }, q = shows(x) ? quality(x) : 0;
    m.set(id, { ...was, text: pockets(s) === 1 ? pageName(s) : `${page}${page ? 'pocket' : 'Pocket'} ${i + 1}`, ...(q && q > was.q - .05 ? { s, i, q } : {}) });
  });
  return m;
}
async function loadLibrary() {
  const [sets, shots] = await Promise.all([db.all('sets'), db.all('scans')]), lib = { sets: [], home: new Map(), usd: {}, low: {}, places: new Map() };
  const lists = new Map(sets.map(s => [s.code, s.cards]));
  lib.places = placesIn(shots, code => lists.get(code));
  for (const { code, name, cards, entries, part } of sets.sort((a, b) => a.name.localeCompare(b.name))) {
    if (!cards.some(total)) continue;
    const home = { code, name, cards, entries, part };
    lib.sets.push(home);
    for (const c of cards) lib.home.set(c.id, home);
    Object.assign(lib.usd, readPrices('prices:' + code)?.usd); Object.assign(lib.low, readPrices('lowest:' + code)?.usd);
  }
  lib.ask = shots.flatMap(s => s.slots).filter(x => x.status === 'check').length;
  library = lib;
}
// Prices of the sets that are not open. One set at a time, to go easy on Scryfall.
async function refreshOthers(force) {
  // Sets of which only some cards are here are asked for together, card by card.
  const old = s => { const p = readPrices('prices:' + s.code); return force || !p || Date.now() - p.at > DAY || s.cards.some(c => !p.usd[c.id]); }, some = (library?.sets || []).filter(s => s.part && old(s));
  if (some.length) try {
    const usd = await fetchCardPrices(some.flatMap(s => s.cards.map(c => c.id)));
    for (const s of some) save('prices:' + s.code, { at: Date.now(), usd: Object.fromEntries(s.cards.map(c => [c.id, usd[c.id] || [null, null, null]])) });
  } catch { /* keep the prices we had */ }
  for (const { code, part } of library?.sets || []) {
    if (part) continue;
    const p = readPrices('prices:' + code);
    if (code === set.code || (!force && p && Date.now() - p.at < DAY)) continue;
    try {
      const usd = await fetchPrices(code); save('prices:' + code, { at: Date.now(), usd });
      save('lowest:' + code, { at: Date.now(), usd: await fetchLowest(Object.values(usd).map(v => v[2]).filter(Boolean)) });
    } catch { /* keep the prices we had */ }
  }
  if (everything) { await loadLibrary(); drawCards(); }
}
async function showEverything(on) {
  on ||= set === anySet; $('scope').hidden = set === anySet;
  if (on) await loadLibrary();
  everything = on;
  for (const b of $('scope').children) b.classList.toggle('on', (b.dataset.s === 'all') === on);
  $('filter').hidden = on; drawCards();
  if (on) refreshOthers();
}

const owns = o => [o.n && `${o.n}`, o.f && `${o.f} foil`].filter(Boolean).join(', ');
// Takes shadows and glare off a cut-out, by comparing it with the card's own print. Returns whether it is worth showing.
const prints = new Map(); // card id -> the fingerprint of its official picture
async function printOf(card) {
  if (!prints.has(card.id)) {
    const home = homeOf(card), fp = home.entries?.find(e => home.cards[e.card]?.id === card.id)?.fp || (card.img && await fetchPrint(card.img).catch(() => null));
    if (!fp) return null;
    prints.set(card.id, fp);
  }
  return prints.get(card.id);
}
function light(canvas, print, likeness) {
  if (!print) return true;
  const g = canvas.getContext('2d'), px = g.getImageData(0, 0, canvas.width, canvas.height), was = relight(px.data, canvas.width, canvas.height, print);
  g.putImageData(px, 0, 0);
  return !poor(was, likeness);
}
// Your own copy, cut out of the page it was scanned on.
function photo({ s, i, q }, card) {
  const b = el('button', { className: 'tile have', ariaExpanded: 'false', onclick: () => { const big = b.parentElement.classList.toggle('big'); b.ariaExpanded = String(big); b.lastChild.textContent = big ? 'Tap to make smaller' : 'Tap to enlarge'; } }, el('div', { className: 'noimg' }), el('b', { textContent: 'In your binder' }), el('em', { textContent: 'Tap to enlarge' }));
  Promise.all([crops(s), printOf(card)]).then(([cut, print]) => { const c = cut(i, 504); light(c, print, q); b.firstChild.replaceWith(c); cut.done(); }).catch(() => { b.disabled = true; b.lastChild.textContent = 'This photo could not be opened.'; });
  return b;
}
// One card: your photo of it and the official picture, how many you own, and the shops.
function openCard(c, place) {
  const o = owned.get(c.id);
  show(`#${c.num} ${c.name}`, null, everything || place ? el('p', { className: 'note', textContent: [everything && homeOf(c).name, place?.text].filter(Boolean).join('. ') }) : null,
    ...(place?.s ? [el('div', { className: 'pair both' }, photo(place, c), el('div', { className: 'tile' }, pic(c), el('b', { textContent: 'Official picture' }))), counts(c)] : [el('div', { className: 'pair' }, el('div', { style: 'flex:none;width:38%', className: 'tile' }, pic(c)), counts(c))]),
    o && !place?.s ? el('p', { className: 'note', textContent: `No photo of yours yet. Scan ${place ? 'this page again' : 'the page it is on'} to see it here.` }) : null, tcgplayer(c), store(c), games401(c));
}
function tile(c, place) {
  const o = owned.get(c.id), from = homeOf(c);
  return el('button', { className: `tile ${o ? 'have' : 'missing'}`, onclick: () => openCard(c, place) }, pic(c), el('b', { textContent: `#${c.num} ${c.name}` }),
    everything ? el('em', { textContent: from.name }) : null, place ? el('em', { textContent: place.text }) : null,
    el('em', { textContent: o ? `Have ${owns(o)}` : 'Missing' }), el('span', { className: 'price', textContent: money(price(c)) }));
}
const LIMIT = 300;
function drawEverything() {
  const mine = library.sets.flatMap(s => s.cards.filter(total)), q = $('find').value.trim().toLowerCase().replace(/^#/, '');
  const copies = mine.reduce((t, c) => { const o = owned.get(c.id); return t + o.n + o.f; }, 0), n = library.sets.length;
  $('sum').textContent = `${mine.length} different cards from ${n} set${n === 1 ? '' : 's'}, ${copies} in total`;
  $('worth').textContent = rate ? `Worth about ${money(mine.reduce((t, c) => t + worth(c), 0))} CAD` : 'Prices not loaded yet';
  $('asOf').textContent = rate ? `TCGplayer prices, at $1 US = $${rate.cad.toFixed(2)} Canadian` : '';
  const exact = c => c.num.toLowerCase() === q, found = !q ? mine : [...mine.filter(exact), ...mine.filter(c => !exact(c) && c.name.toLowerCase().includes(q))];
  $('list').replaceChildren(...found.slice(0, LIMIT).map(c => tile(c, library.places.get(c.id))));
  $('listNote').textContent = !mine.length ? 'No cards yet. Scan a page first.' : !found.length ? 'None of your cards match.' : found.length > LIMIT ? `Showing the first ${LIMIT} of ${found.length}. Type a name to narrow it down.` : '';
}
function drawCards() {
  $('listNote').textContent = ''; drawBackup();
  if (everything) return drawEverything();
  if (!set) { $('sum').textContent = 'Choose a set to see its cards.'; $('list').replaceChildren(); return; }
  const have = set.cards.filter(total).length, q = $('find').value.trim(), places = placesIn([...scans, ...others], code => code === set.code ? set.cards : null);
  $('sum').textContent = `${have} of ${set.cards.length} cards, ${set.cards.length - have} missing`;
  $('worth').textContent = !prices || !rate ? 'Prices not loaded yet' : `Yours are worth about ${money(set.cards.reduce((t, c) => t + worth(c), 0))} CAD`;
  $('asOf').textContent = !prices || !rate ? '' : `TCGplayer prices from ${new Date(prices.at).toLocaleDateString('en-CA', { month: 'short', day: 'numeric' })}, at $1 US = $${rate.cad.toFixed(2)} Canadian`;
  $('list').replaceChildren(...(q ? match(q) : set.cards.keys().toArray?.() ?? [...set.cards.keys()]).filter(p => filter === 'all' || (filter === 'have') === !!total(set.cards[p])).map(p => {
    const c = set.cards[p];
    return tile(c, total(c) ? places.get(c.id) : null);
  }));
  if (!$('list').children.length) $('listNote').textContent = 'No cards match.';
}
function download(blob, name) {
  const a = el('a', { href: URL.createObjectURL(blob), download: name });
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
const day = t => new Date(t).toLocaleDateString('en-CA', { month: 'long', day: 'numeric', year: 'numeric' }), today = () => new Date().toLocaleDateString('en-CA');
// Everything you own, set by set, with prices no more than a day old where they can be had. Regular and foil copies are apart.
async function inventory() {
  if (set) await Promise.race([Promise.all([refreshPrices(), refreshOthers()]), new Promise(ok => setTimeout(ok, 3e4))]);
  await loadLibrary();
  const sets = library.sets.map(s => ({ name: s.name, cards: s.cards.flatMap(c => {
    const o = owned.get(c.id) || { n: 0, f: 0 };
    return [[o.n, false], [o.f, true]].filter(([count]) => count).map(([count, foil]) => ({ id: c.id, num: c.num, name: front(c), foil, count, each: each(c, foil), official: c.img }));
  }) })), dates = library.sets.map(s => readPrices('prices:' + s.code)?.at).filter(at => at > DAY);
  return { sets, worth: rate && dates.length ? `Worth is TCGplayer\u2019s market price on ${day(Math.min(...dates))}, in Canadian dollars at $1 US = $${rate.cad.toFixed(4)}. It is a guide, not an offer to buy.` : 'Prices could not be loaded, so none are shown.' };
}
// A slow job behind a button, which says how far it is.
async function busily(button, job) {
  const label = [...button.childNodes], say = t => { button.textContent = t; };
  button.disabled = true; say('Preparing\u2026');
  try {
    while (pagesLeft()) { say(busyText()); await new Promise(ok => setTimeout(ok, 300)); }
    await queue.catch(() => {}); await loadLibrary();
    if (!library.sets.length) return toast('Nothing here yet. Scan a page first.');
    await job(say);
  } catch { toast('That did not work. Try again.'); } finally { button.disabled = false; button.replaceChildren(...label); }
}

const leftOut = () => library.ask ? el('p', { className: 'note', textContent: `${library.ask} pocket${library.ask === 1 ? ' is' : 's are'} still waiting for a tap to confirm the card (orange in the Scan tab), so ${library.ask === 1 ? 'it is' : 'they are'} not included.` }) : null;
// A spreadsheet. The .xlsx format is also what Google Sheets opens: it has no file format of its own.
const exportExcel = () => busily($('xlsx'), async () => {
  const { sets, worth } = await inventory(), file = `My Magic collection ${today()}.xlsx`;
  for (const c of sets.flatMap(s => s.cards)) if (c.foil) c.name += ' (foil)';
  download(collectionSheet(sets, `My whole collection, ${day(Date.now())}`, `Tap the + beside a set to drop down its cards. ${worth} Change a number under \u201cI own\u201d and the totals follow.`), file);
  show('Spreadsheet saved', null, el('p', { textContent: `Look for \u201c${file}\u201d in your Downloads. It opens in Google Sheets, so you do not need Excel. Tap the + beside a set to drop down its cards.` }), leftOut(),
    el('h3', { textContent: 'On your phone' }), el('p', { textContent: 'You need the free Google Sheets app, so install it first if you do not have it. Then tap the file in your Downloads. If you are asked, choose Sheets.' }),
    el('h3', { textContent: 'On a computer' }), el('ol', {}, el('li', { textContent: 'On your phone, open the Google Drive app, tap New (+), then Upload, and pick the file.' }), el('li', { textContent: 'On the computer, go to drive.google.com and double-click the file. It opens in your browser.' })),
    link('https://drive.google.com/drive/my-drive', 'Open Google Drive'));
});

// Your own photo of each card, small enough to send, or null where it did not come out well. Page photos are large, so only one
// is open at a time.
async function myPhotos(say) {
  const out = new Map(), pages = new Map(), cards = new Map(library.sets.flatMap(s => s.cards.map(c => [c.id, c])));
  for (const [id, { s, i, q }] of library.places) if (s && owned.has(id)) pages.set(s, [...pages.get(s) || [], [id, i, q]]);
  const W = [...pages.values()].flat().length > 1500 ? 189 : 252; // about 13 KB each, so 5 MB for 400 cards
  const type = el('canvas', { width: 1, height: 1 }).toDataURL('image/webp').startsWith('data:image/webp') ? 'image/webp' : 'image/jpeg'; // iPhones cannot write WebP
  let n = 0;
  for (const [s, list] of pages) {
    say(`Photos, page ${++n} of ${pages.size}\u2026`); await new Promise(ok => setTimeout(ok)); // so that this can be seen
    try {
      const cut = await crops(s);
      for (const [id, i, q] of list) { const c = cut(i, W); out.set(id, light(c, await printOf(cards.get(id)), q) ? c.toDataURL(type, .5) : null); }
      cut.done();
    } catch { /* the official picture stands in */ }
  }
  return out;
}
// A web page for friends: your sets, and under each card your own photo of it. Regular and foil copies share a line.
const exportPage = () => busily($('page'), async say => {
  const { sets, worth } = await inventory(), photos = await myPhotos(say), cards = new Map();
  for (const s of sets) {
    const mine = new Map();
    for (const { id, num, name, foil, count, each, official } of s.cards) {
      if (!mine.has(id)) mine.set(id, { num, name, official, photo: photos.get(id), poor: photos.get(id) === null, kinds: [] });
      mine.get(id).kinds.push({ foil, count, each });
    }
    s.cards = [...mine.values()]; for (const [id, c] of mine) cards.set(id, c);
  }
  // Where the official picture stands in for a photo, it is fetched at once if scripts are off. So large ones only for a few.
  const without = [...cards.values()].filter(c => !c.photo);
  for (const c of cards.values()) if (c.photo || without.length <= 40) c.official &&= c.official.replace('/small/', '/normal/');
  // The cards you are still looking for, so that friends can offer them
  const shots = await db.all('scans'), wants = library.sets.filter(s => !s.part && shots.some(o => o.set === s.code)).map(s => { // sets you scan page by page
    const g = read('grid:' + s.code) || LAYOUTS[0];
    return { name: s.name, cards: missing(s.cards, total, shots.filter(o => o.set === s.code), g[0] * g[1]).map(p => {
      const c = s.cards[p]; return { num: c.num, name: front(c), each: price(c), official: c.img.replace('/small/', '/normal/'), other: s.cards.find(o => front(o) === front(c) && total(o))?.num };
    }) };
  }).filter(s => s.cards.length), lack = wants.reduce((t, s) => t + s.cards.length, 0);
  let address = null;
  const draw = (prices, list) => {
    const page = collectionPage({ sets, wants: list ? wants : [], date: day(Date.now()), note: worth, money, prices }), file = new File([page], `My Magic collection ${today()}.html`, { type: 'text/html' });
    const send = { files: [file], title: 'My Magic collection' }, save = () => { download(file, file.name); toast('Saving the page to Downloads.'); };
    URL.revokeObjectURL(address); address = URL.createObjectURL(page);
    show('Your collection page', null, el('p', { className: 'note', textContent: `This is what friends will see. It opens in any browser, without this app or an account.${without.length ? ` ${without.length} of your cards ${without.length === 1 ? 'shows' : 'show'} the official picture, because there is no photo yet or it came out too dark or too bright. To fix that, scan the page again in good light: the best photo of each card is kept.` : ''}` }), leftOut(),
      lack ? el('p', { className: 'note', textContent: list ? `At the end it lists the ${many(lack, 'card')} missing from the pages you scanned, so that friends can offer them.` : 'The cards you are missing are not on it.' }) : null,
      el('iframe', { src: address, title: 'Your collection page', className: 'preview', sandbox: 'allow-scripts' }),
      el('div', { className: 'row' }, navigator.canShare?.(send) ? el('button', { className: 'primary', textContent: 'Send to friends', onclick: () => navigator.share(send).catch(e => { if (e.name !== 'AbortError') save(); }) }) : null, el('button', { textContent: `Save (${(file.size / 1048576).toFixed(1)} MB)`, onclick: save })),
      el('div', { className: 'row fit' }, rate ? el('button', { textContent: prices ? 'Hide prices' : 'Show prices', onclick: () => draw(!prices, list) }) : null, lack ? el('button', { textContent: list ? 'Hide missing cards' : 'Show missing cards', onclick: () => draw(prices, !list) }) : null));
  };
  draw(true, true);
  dlg.addEventListener('close', () => URL.revokeObjectURL(address), { once: true });
});
async function exportCsv() {
  const sets = new Map((await db.all('sets')).map(s => [s.code, s])), rows = [['Name', 'Set code', 'Set name', 'Collector number', 'Foil', 'Quantity', 'Scryfall ID', 'Price each (CAD)']];
  for (const s of sets.values()) { const p = readPrices('prices:' + s.code), at = (c, k) => cad(p?.usd[c.id]?.[k])?.toFixed(2) ?? ''; for (const c of s.cards) { const o = owned.get(c.id); if (o?.n) rows.push([c.name, s.code.toUpperCase(), s.name, c.num, 'normal', o.n, c.id, at(c, 0)]); if (o?.f) rows.push([c.name, s.code.toUpperCase(), s.name, c.num, 'foil', o.f, c.id, at(c, 1)]); } }
  if (rows.length === 1) return toast('Nothing to export yet. Scan a page first.');
  const csv = rows.map(r => r.map(v => /[",\n]/.test(v) ? `"${String(v).replaceAll('"', '""')}"` : v).join(',')).join('\r\n');
  download(new Blob([csv], { type: 'text/csv' }), 'mtg-collection.csv');
}

// ---------- backup ----------
// `backup` in the settings says when the last one was made and what it held: { at, cards, pages }.
const lastBackup = () => sane(read('backup'), v => v.at > 0 && v.cards >= 0);
const newCards = last => Math.max(0, owned.size - last.cards), shortDay = t => new Date(t).toLocaleDateString('en-CA', { month: 'long', day: 'numeric' });
function drawBackup() {
  const last = lastBackup(), note = $('backedUp');
  if (!note) return;
  const n = last ? newCards(last) : 0;
  note.textContent = testing ? 'You are testing it now' : !owned.size ? 'Save or load your cards' : !last ? 'You have none yet' : n ? `${many(n, 'new card')} since ${shortDay(last.at)}` : `Made ${shortDay(last.at)}`;
  note.classList.toggle('due', !!testing || (owned.size > 0 && (!last || n > 0)));
  if (testing) drawTest();
}
const allData = async () => { const [sets, shots, mine] = await Promise.all(['sets', 'scans', 'owned'].map(db.all)); return { sets, scans: shots, owned: mine }; };
function openBackup() {
  if (testing) return openTest();
  const last = lastBackup(), make = el('button', { className: 'primary', textContent: 'Make a backup', onclick: () => makeBackup(make) });
  show('Backup', null, el('p', { textContent: 'Your cards and page photos are only on this phone. A backup is one file with all of them. Keep it somewhere else, like Google Drive, and you can get everything back on this phone or a new one.' }),
    owned.size ? el('p', { className: 'note', textContent: last ? `Last backup: ${day(last.at)}. ${newCards(last) ? many(newCards(last), 'new card') : 'No new cards'} since then.` : 'You have no backup yet.' }) : null,
    el('div', { className: 'row' }, owned.size ? make : null, loadButton(openBackup)),
    owned.size ? el('button', { className: 'opt erase', onclick: askErase }, el('span', {}, 'Erase, to test my backup', el('small', { textContent: 'Your real cards are set aside until the test is over.' }))) : null);
}
const makeBackup = button => busily(button, async say => {
  const data = await allData(), made = Date.now(), file = new File([await saveBackup({ ...data, open: set?.code, shapes: Object.fromEntries(data.sets.map(s => [s.code, read('grid:' + s.code)]).filter(([, g]) => g)) },
    { made, day: day(made), address: new URL('.', location).href, progress: (n, all) => say(`Page ${n} of ${all}\u2026`) })], `My Magic backup ${today()}.html`, { type: 'text/html' });
  const kept = () => { save('backup', { at: made, cards: data.owned.length, pages: data.scans.length }); drawBackup(); }, send = { files: [file], title: 'My Magic backup' };
  const keep = note => {
    download(file, file.name); kept();
    show('Backup saved', openBackup, note && el('p', { textContent: note }), el('p', { textContent: `Look for \u201c${file.name}\u201d in your Downloads. If this phone gets lost, so does that file, so put a copy in Google Drive:` }),
      el('ol', {}, el('li', { textContent: 'Open the Google Drive app and tap New (+), then Upload.' }), el('li', { textContent: 'Pick the file in your Downloads.' })), link('https://drive.google.com/drive/my-drive', 'Open Google Drive'));
  };
  const size = `${Math.max(.1, file.size / 1048576).toFixed(1)} MB`, sent = () => { kept(); show('Backup sent', openBackup, el('p', { textContent: `Check that \u201c${file.name}\u201d is where you sent it. In Google Drive, look under Recent.` }), link('https://drive.google.com/drive/recent', 'Open Google Drive')); };
  const share = () => navigator.share(send).then(sent, e => { if (e.name !== 'AbortError') keep('Your phone could not send the file directly, so it was saved instead.'); });
  show('Your backup is ready', openBackup, el('p', { textContent: `${summary(data)}, ${size} in all.` }),
    navigator.canShare?.(send) ? el('p', { className: 'note', textContent: 'Tap Send, pick Drive from the list, then tap Save.' }) : null,
    el('div', { className: 'opts' }, navigator.canShare?.(send) ? el('button', { className: 'primary', textContent: 'Send to Google Drive', onclick: share }) : null, el('button', { textContent: 'Save on this phone', onclick: () => keep() })));
});

const loadButton = back => el('button', { textContent: 'Load a backup', onclick: () => askBackup(back) });
// Asks for the file, the first time or after one that cannot be used.
function askBackup(back, wrong) {
  const input = el('input', { type: 'file', hidden: true, accept: '.html,.htm,.zip,text/html,application/zip,application/octet-stream', onchange: () => { if (input.files[0]) loadBackup(input.files[0], back); } });
  show('Load a backup', back, el('p', { textContent: wrong || 'Choose the file called \u201cMy Magic backup\u201d with a date.' }),
    /Android/.test(navigator.userAgent) ? el('p', { className: 'note', textContent: 'If it is in Google Drive, look for Drive in the list that opens. It can be behind the three lines at the top left.' }) : null,
    el('div', { className: 'row' }, el('button', { className: 'primary', textContent: wrong ? 'Choose another file' : 'Choose the file', onclick: () => input.click() }), input));
}
async function loadBackup(file, back) {
  const bar = el('progress', { max: 1, value: 0 }), title = 'Load a backup';
  show(title, null, el('p', { textContent: 'Checking the file\u2026' }), bar);
  let saved, here;
  try {
    saved = await readBackup(file, (n, all) => { bar.value = n / all; });
    while (pagesLeft()) await new Promise(ok => setTimeout(ok, 300));
    here = await allData();
  } catch (e) { return bar.isConnected && dlg.open ? askBackup(back, e.message) : null; }
  if (!bar.isConnected || !dlg.open) return; // closed meanwhile
  const what = `Backup from ${day(saved.made)}: ${summary(saved)}.`, load = replace => inTurn(async () => {
    show(title, null, el('p', { textContent: 'Loading\u2026' }), el('progress'));
    const { sets, scans: pages, owned: cards } = restore(await allData(), saved, replace);
    await db.change({ sets, scans: pages, owned: cards }, replace ? ['scans', 'owned'] : []);
    for (const [code, g] of Object.entries(saved.shapes)) if (replace || !read('grid:' + code)) save('grid:' + code, g);
    await reload();
    if (!testing && (!lastBackup() || replace)) save('backup', { at: saved.made, cards: saved.owned.length, pages: saved.scans.length });
    const code = !set || replace ? saved.open : set.code, open = code === ANY ? anySet : await db.get('sets', code);
    if (open && !open.part) await useSet(open);
    if (everything) await showEverything(true); else library = null;
    if (testing) return testResult();
    if (set) checkEmptyPockets();
    dlg.close(); toast(`Done. You now have ${summary({ owned: [...owned.values()], scans: await db.all('scans') })}.`);
  }).catch(e => show(title, back, el('p', { textContent: `${e.message} Nothing was changed.` })));
  if (!here.owned.length && !here.scans.length) return show(title, back, el('p', { textContent: what }), el('div', { className: 'row' }, el('button', { className: 'primary', textContent: 'Load it', onclick: () => load(false) })));
  const choose = () => show(title, back, el('p', { textContent: what }), el('p', { textContent: `This phone already has ${summary(here)}.` }),
    el('div', { className: 'opts' }, el('button', { className: 'opt', onclick: () => load(false) }, el('span', {}, 'Add what is missing here', el('small', { textContent: 'Everything on this phone stays.' }))),
      el('button', { className: 'opt', onclick: sure }, el('span', {}, 'Go back to this backup', el('small', { textContent: 'The cards and pages on this phone are replaced.' })))));
  const sure = () => show('Are you sure?', choose, el('p', { textContent: `The ${summary(here)} on this phone will be removed. You will have what is in the backup: ${summary(saved)}.` }),
    el('div', { className: 'row' }, el('button', { className: 'primary', textContent: 'Yes, replace them', onclick: () => load(true) })));
  choose();
}

// ---------- trying out a backup ----------
// The app becomes empty, as on a new phone, and the backup is loaded into it. Nothing is deleted for that: the real cards stay
// in their own database (see store.js), and the app goes back to it afterwards. Scanning is off meanwhile, because what is
// scanned into a test would be lost.
const { testing } = db, ownSetting = k => k === 'set' || k === 'backup' || k.startsWith('grid:');
function askErase() {
  const last = lastBackup(), n = last && newCards(last), make = el('button', { className: last ? '' : 'primary', textContent: 'Make a backup', onclick: () => makeBackup(make) });
  if (!last) return show('Make a backup first', openBackup, el('p', { textContent: 'Then you can erase the app and load the backup, to see if everything comes back.' }), el('div', { className: 'row' }, make));
  show('Erase, for a test?', openBackup, el('p', { textContent: 'The app will be empty, like on a new phone. Then you load your backup, and the app checks if everything came back.' }),
    el('p', { textContent: 'Your real cards are not deleted. They are set aside on this phone until the test is over.' }),
    n ? el('p', { className: 'note', textContent: `Your last backup does not have your ${n === 1 ? 'newest card' : `${n} newest cards`}. Make a new one first if you want ${n === 1 ? 'it' : 'them'} in the test.` }) : null,
    el('div', { className: 'row' }, el('button', { className: 'primary', textContent: 'Erase', onclick: () => startTest().catch(() => toast('That did not work. Nothing was changed.')) }), n ? make : null));
}
async function startTest() {
  while (pagesLeft()) await new Promise(ok => setTimeout(ok, 300));
  await queue.catch(() => {}); await db.clearTest();
  const kept = Object.fromEntries(settings.keys().filter(ownSetting).map(k => [k, settings.get(k)]));
  settings.set('test', JSON.stringify({ kept })); // first, so that nothing is lost if the app is closed right here
  for (const k in kept) settings.remove(k);
  location.reload();
}
function endTest() {
  for (const k of settings.keys().filter(ownSetting)) settings.remove(k);
  for (const [k, v] of Object.entries(testing.kept)) settings.set(k, v);
  settings.remove('test');
  location.reload();
}
// Always in view during a test, so that nobody takes it for the real thing.
function drawTest() {
  if (!$('test')) $('setBtn').before(el('div', { id: 'test', className: 'test' }, el('span', {}), el('button', { onclick: openTest })));
  $('test').firstChild.textContent = owned.size ? 'Test: this is what is in your backup.' : 'Test: the app is empty.'; $('test').lastChild.textContent = owned.size ? 'Finish' : 'Go on';
}
function openTest() {
  if (owned.size) return testResult();
  show('The app is empty now', null, el('p', { textContent: 'This is how it looks on a new phone. Load your backup to see if everything comes back.' }), el('p', { className: 'note', textContent: 'Your real cards are set aside on this phone. If you stop the test, they are back at once.' }),
    el('div', { className: 'row' }, Object.assign(loadButton(openTest), { className: 'primary' }), el('button', { textContent: 'Stop the test', onclick: endTest })));
}
async function testResult() {
  show('Test my backup', null, el('p', { textContent: 'Comparing everything with your real cards\u2026' }), el('progress'));
  try {
    const was = await db.real(), { cards, pages } = await lacking(await allData(), was), all = !cards && !pages;
    show(all ? 'Your backup works' : 'It works, but it is not up to date', null, el('p', { textContent: all ? `Everything came back exactly as it was: ${summary(was)}. Every card and photo was compared with your real ones.`
      : `The backup loads, but these are not in it, or have changed since: ${[cards && many(cards, 'card'), pages && many(pages, 'page')].filter(Boolean).join(' and ')}. Make a new backup after the test.` }),
    el('p', { textContent: 'Close this to look around in your backup. Or finish the test to go on with your real cards.' }), el('div', { className: 'row' }, el('button', { className: 'primary', textContent: 'Finish the test', onclick: endTest })));
  } catch (e) { show('Test my backup', null, el('p', { textContent: `The cards could not be compared. ${e.message}` }), el('div', { className: 'row' }, el('button', { className: 'primary', textContent: 'Finish the test', onclick: endTest }))); }
}

// ---------- sets ----------
async function chooseSet() {
  if (testing && !owned.size) return openTest();
  const have = (await db.all('sets')).filter(s => !s.part), box = el('div', { className: 'sets' }), search = el('input', { type: 'search', placeholder: 'Set name or code', ariaLabel: 'Search sets' });
  let sets = have.map(s => ({ code: s.code, name: s.name, count: s.cards.length, date: '' }));
  const onPhone = await haveLibrary();
  const draw = () => {
    const q = search.value.trim().toLowerCase();
    box.replaceChildren(...(q ? [] : [el('button', { className: 'opt any', onclick: () => pickSet(anySet) }, el('span', {}, 'Any set', el('small', { textContent: `Finds out by itself which set each card is from${onPhone ? '' : '. Needs one download first'}` })))]), ...sets.filter(s => !q || s.code === q || s.name.toLowerCase().includes(q)).sort((a, b) => (b.code === q) - (a.code === q)).slice(0, 60).map(s =>
      el('button', { className: 'opt', onclick: () => pickSet(s) }, el('span', {}, s.name, el('small', { textContent: `${s.code.toUpperCase()}, ${s.count} cards${have.some(h => h.code === s.code) ? ', on this phone' : ''}` })))));
  };
  search.oninput = draw; draw();
  show('Choose a set', null, have.length ? null : el('div', { className: 'row fresh' }, el('span', { textContent: 'Cards on another phone, or in Binder Scanner? Load your backup here.' }), loadButton(chooseSet)), search, box);
  try { const on = new Set(have.map(h => h.code)); sets = (await listSets()).sort((a, b) => on.has(b.code) - on.has(a.code) || b.date.localeCompare(a.date)); draw(); } catch (e) { toast(have.length ? 'Offline: showing sets on this phone.' : e.message); }
}
async function pickSet(s) {
  if (s === anySet) { if (!await openLibrary()) return; dlg.close(); return inTurn(() => useSet(anySet)); }
  let full = await db.get('sets', s.code);
  if (!full || full.part) {
    const mine = full;
    const bar = el('progress', { max: 1, value: 0 });
    show(s.name, null, el('p', { textContent: 'Getting this set ready. This happens once, then it is stored on your phone.' }), bar);
    try { const { prices: usd, ...rest } = await downloadSet(s, v => { bar.value = v; }); save('prices:' + s.code, { at: Date.now(), usd }); await inTurn(async () => { full = rest; for (const c of (await db.get('sets', s.code))?.cards || []) full = addCard(full, { ...c, set: s.code }) || full; await db.put('sets', full); }); } catch (e) { toast(e.message); return chooseSet(); }
  }
  dlg.close(); await inTurn(() => useSet(full)); if (everything) showEverything(false);
}
// Gets the card library onto the phone, once, and has the worker open it, which takes a moment: whoever needs it waits for `ready`.
// Returns whether it is on the phone. Several photos may ask for it at the same time, but you are asked only once.
let opening = null;
const openLibrary = () => opening ||= bringLibrary().finally(() => { opening = null; });
async function bringLibrary() {
  if (!await haveLibrary() && !await getLibrary('To recognize cards from any set, the app needs to know every Magic card. It gets a small fingerprint of each one, once. After that it also works without internet.')) return false;
  if (!ready) unpackLibrary();
  renewLibrary();
  return true;
}
function unpackLibrary() {
  ready = ask({ library: true }).catch(e => { ready = null; toast('The card library could not be opened. Close the app, open it again, and try once more.'); throw e; });
  ready.catch(() => {});
}
// New cards come out all the time, so what is new is fetched once a day. If that is much, because every fingerprint got better, it asks first.
async function renewLibrary() {
  if (Date.now() - settings.get('library') < DAY || navigator.onLine === false) return;
  try {
    const size = await librarySize(), much = size > 3e6;
    if (much && dlg.open) return;
    settings.set('library', Date.now());
    if (!size || much && !await getLibrary('There is a better card library, which recognizes more cards. The one on your phone keeps working until this one is here.', size)) return;
    if (!much) await fetchLibrary();
    unpackLibrary();
  } catch { /* tomorrow */ }
}
async function getLibrary(why, size) {
  size ??= await librarySize().catch(() => null);
  const bar = el('progress', { max: 1, value: 0 }), stop = new AbortController();
  if (!await new Promise(ok => {
    const go = el('button', { className: 'primary', textContent: size ? `Download ${Math.round(size / 1e6)} MB` : 'Download', onclick: () => { dlg.onclose = null; ok(true); } });
    show('Get the card library', null, el('p', { textContent: why }), el('p', { className: 'note', textContent: 'Best done on Wi-Fi. It takes about a minute.' }), el('div', { className: 'row' }, go));
    dlg.onclose = () => { dlg.onclose = null; ok(false); };
  })) return false;
  show('Get the card library', null, el('p', { textContent: 'Downloading. You can leave this open.' }), bar);
  dlg.onclose = () => stop.abort();
  try { await fetchLibrary(v => { bar.value = v; }, stop.signal); settings.set('library', Date.now()); } catch (e) { toast(stop.signal.aborted ? 'Stopped. What was downloaded is kept for next time.' : e.message); return false; } finally { dlg.onclose = null; if (dlg.open) dlg.close(); }
  return true;
}
async function useSet(full) {
  const any = full === anySet;
  set = full; settings.set('set', full.code); prices = readPrices('prices:' + full.code); lowest = readPrices('lowest:' + full.code);
  if (!any) worker.postMessage({ code: full.code, entries: full.entries });
  const shape = read('grid:' + full.code)?.join(); useLayout(LAYOUTS.find(g => g.join() === shape) || LAYOUTS[0]);
  await reload();
  $('setBtn').textContent = full.name; $('pick').disabled = !!testing;
  if (testing) $('camText').textContent = 'Scanning is off during the test.';
  else if (!cameraOn()) { $('camText').textContent = 'Fit the page in the grid, with the phone flat above it. Tilt it slightly if you see glare. If the phone\u2019s shadow falls on the page, turn on the flashlight.'; $('camStart').hidden = false; }
  if (any) await showEverything(true); else $('scope').hidden = false;
  drawScans(); drawCards(); refreshPrices(); if (!any) pointBoxes(full.name);
  priceGuests([...guests.values()].filter(c => owned.has(c.id))).then(drawScans);
  // With the library on the phone, cards of other sets are found on this set's pages too.
  if (!testing && (any || await haveLibrary())) openLibrary();
}

$('camStart').onclick = startCamera;
// Where the browser can put the app on the home screen, a button offers it.
addEventListener('beforeinstallprompt', e => { e.preventDefault(); $('install').hidden = false; $('install').lastChild.onclick = () => { $('install').hidden = true; e.prompt(); }; });
addEventListener('appinstalled', () => { $('install').hidden = true; });
if ($('boxes')) { // Missing for a few minutes after an update, if the phone still holds the old page.
  let typing;
  $('boxFind').oninput = () => { clearTimeout(typing); typing = setTimeout(() => boxes ? drawBoxes() : openBoxes(), 400); };
  $('boxRefresh').onclick = () => openBoxes(true);
  $('boxKind').onclick = e => { if (e.target.dataset.k) { showKind(e.target.dataset.k); drawBoxes(); } };
  // A tap that lands just after new prices came in was meant for what was there before.
  $('boxList').addEventListener('click', e => { if (Date.now() - moved < 500) { e.preventDefault(); e.stopPropagation(); } }, true);
  const back = () => { if (!document.hidden && !$('boxes').hidden) openBoxes(); };
  document.addEventListener('visibilitychange', back); addEventListener('online', back);
}
$('layout').onclick = e => { const g = LAYOUTS.find(g => g.join() === e.target.dataset.g); if (g) { useLayout(g); if (set) save('grid:' + set.code, g); } };
useLayout(layout);
signal.start(toast, settings);
$('shoot').onclick = () => { const photo = grab(SHARP); if (photo) signal.photo(take(photo, photo.width, photo.height).read); };
$('pick').onclick = () => $('file').click();
$('file').onchange = async () => {
  const grid = layout, files = [...$('file').files], reads = [];
  coming += files.length; showBusy();
  for (const f of files) { try { const b = await createImageBitmap(f); coming--; const t = take(b, b.width, b.height, grid); reads.push(t.read); await t.photo; b.close(); } catch { coming--; showBusy(); reads.push(null); toast(`Could not open ${f.name}.`); } }
  $('file').value = ''; signal.batch(reads);
};
$('setBtn').onclick = chooseSet; $('csv').onclick = exportCsv; if ($('xlsx')) $('xlsx').onclick = exportExcel; if ($('page')) $('page').onclick = exportPage; if ($('backup')) $('backup').onclick = openBackup; $('reprice').onclick = async () => { if (!set) return; await refreshPrices(true); if (everything) await refreshOthers(true); if (set === anySet) toast('Prices updated.'); };
$('scope').onclick = e => { if (e.target.dataset.s) showEverything(e.target.dataset.s === 'all'); }; $('find').oninput = drawCards;
document.querySelectorAll('nav button').forEach(b => b.onclick = () => {
  document.querySelectorAll('nav button').forEach(o => o.classList.toggle('on', o === b));
  for (const t of ['scan', 'cards', 'boxes']) if ($(t)) $(t).hidden = b.dataset.tab !== t;
  if (b.dataset.tab === 'boxes') return openBoxes();
  everything ? showEverything(true) : drawCards();
});
$('filter').onclick = e => { if (!e.target.dataset.f) return; filter = e.target.dataset.f; for (const b of $('filter').children) b.classList.toggle('on', b === e.target); drawCards(); };

(async () => {
  owned = new Map((await db.all('owned')).map(o => [o.id, o]));
  if (testing) drawTest();
  navigator.storage?.persist?.();
  const last = settings.get('set') === ANY ? anySet : settings.get('set') && await db.get('sets', settings.get('set'));
  last && !last.part ? await useSet(last) : chooseSet();
  if (set && !testing) checkEmptyPockets();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
