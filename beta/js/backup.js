// Everything the app keeps in one file, and back again: cards, pages with their photos, and the card lists they refer to.
// The file is a small web page that says what it is, followed by a zip archive. Phones can send a web page straight to Google
// Drive, but not a zip file. Renamed to .zip, it opens in any other program too.
import { crc, part, zip, unzip } from './zip.js';
import { ANY, samePage } from './anyset.js';

const APP = 'mtg-binder-scanner', VERSION = 2, TITLE = 'My Magic backup';
const safe = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
export const many = (n, what) => `${n.toLocaleString('en-CA')} ${what}${n === 1 ? '' : 's'}`;
const gridOf = s => s.grid || [3, 3], copies = o => (o.n || 0) + (o.f || 0);

// How much there is, in words: "371 cards from 2 sets and 55 page photos".
export function summary({ owned, scans }) {
  const cards = owned.reduce((t, o) => t + copies(o), 0), sets = new Set(owned.map(o => o.set)).size;
  return `${many(cards, 'card')}${sets ? ` from ${many(sets, 'set')}` : ''} and ${many(scans.length, 'page photo')}`;
}

// ---------- saving ----------
// data: { sets, scans, owned } as they are stored, shapes: { set code: [across, down] }, and `open`: the code of the set in use.
// `made` is the time, `day` that time as a date to read, and `address` where the app is.
export async function saveBackup({ sets, scans, owned, shapes = {}, open = null }, { made, day, address, progress = () => {} }) {
  const parts = [], taken = new Set(), used = new Set([...owned, ...scans].map(o => o.set)), pages = [];
  // Photos are read one at a time for their checksums, and are not kept in memory.
  const photo = async (name, blob) => {
    let own = name; for (let k = 2; taken.has(own); k++) own = `${name} (${k})`;
    taken.add(own); own = `photos/${own}.jpg`;
    parts.push(part(own, blob, crc(new Uint8Array(await blob.arrayBuffer()))));
    return own;
  };
  for (const [i, s] of scans.entries()) {
    const size = gridOf(s)[0] * gridOf(s)[1], name = `${s.set} ${s.start == null || s.start % size ? 'photo' : `page ${s.start / size + 1}`}`, slots = [];
    for (const [k, x] of s.slots.entries()) slots.push(x.shot ? { ...x, shot: await photo(`${name} pocket ${k + 1}`, x.shot) } : x);
    pages.push({ ...s, photo: s.photo ? await photo(name, s.photo) : null, slots });
    progress(i + 1, scans.length);
  }
  const lists = sets.filter(s => used.has(s.code)).map(({ entries, ...s }) => {
    const prints = `prints/${s.code}.bin`, all = new Uint8Array(entries.reduce((t, e) => t + e.fp.length, 0));
    entries.reduce((at, e) => { all.set(e.fp, at); return at + e.fp.length; }, 0);
    parts.push(part(prints, all));
    return { ...s, prints, entries: entries.map(e => e.card) };
  });
  const info = JSON.stringify({ app: APP, v: VERSION, made, open, shapes, owned, sets: lists, scans: pages }).replace(/</g, '\\u003c');
  return zip([part('backup.json', info), ...parts], 'text/html', front({ day, address, about: summary({ owned, scans }) }));
}

// What someone sees who opens the file itself. The archive stands in a script of a kind that browsers neither run nor show.
const front = ({ day, address, about }) => `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${TITLE}</title>
<style>body { margin:0 auto; max-width:560px; padding:24px 18px; background:#14201b; color:#eef3ee; font:17px/1.5 system-ui,sans-serif; } h1 { font-size:24px; } a { color:#e9b949; } li { margin:8px 0; } .dim { color:#a9baaf; font-size:15px; }</style>
</head>
<body>
<h1>${TITLE}</h1>
<p>${safe(about)}, saved on ${safe(day)}.</p>
<p>To get them back, on this phone or another one:</p>
<ol>
<li>Open <a href="${safe(address)}">Mega Scanner 9000</a>.</li>
<li>Tap Cards, then Backup, then Load a backup.</li>
<li>Choose this file.</li>
</ol>
<p class="dim">Your cards and photos are inside this file, but this page cannot show them. Keep the file as it is.</p>
<script type="text/plain">`;

// ---------- loading ----------
const WRONG = `That is not a backup. Choose the file called \u201c${TITLE}\u201d with a date.`, DAMAGED = 'This backup is damaged or not complete, so nothing was changed. Copy the file to this phone again, or choose another backup.';
const UNREAD = 'Your phone could not open that file. If it is in Google Drive, download it first, then choose it from your Downloads.';

// Reads a backup and checks every part of it, without changing anything on the phone. Throws an Error that says what is wrong.
export async function readBackup(file, progress = () => {}) {
  const look = async f => { const head = await f.slice(0, 2048).text(); return { head, ours: head.includes(`<title>${TITLE}</title>`), found: await unzip(f) }; };
  let got = file.size ? await look(file).catch(() => null) : null;
  // A file straight from Google Drive can sometimes only be read from start to end, so then a copy is made first.
  if (!got || (got.ours && !got.found)) got = await file.arrayBuffer().then(b => b.byteLength ? look(new Blob([b])) : null).catch(() => null) || got;
  if (!got) throw new Error(UNREAD);
  const { head, ours, found } = got;
  if (head.includes('<title>My Magic collection</title>')) throw new Error(`That is your page for friends, not a backup. A backup is called \u201c${TITLE}\u201d with a date.`);
  if (!found?.has('backup.json')) throw new Error(ours ? DAMAGED : WRONG);
  // The bytes are copied out of the file, so that it does not matter if the file goes away while they are being stored.
  const bytes = async name => {
    const f = found.get(name); let b;
    if (!f) throw new Error(DAMAGED);
    try { b = new Uint8Array(await f.data.arrayBuffer()); } catch { throw new Error(UNREAD); }
    if (b.length !== f.size || crc(b) !== f.sum) throw new Error(DAMAGED);
    return b;
  };
  let info;
  const text = await bytes('backup.json');
  try { info = JSON.parse(new TextDecoder().decode(text)); } catch { throw new Error(DAMAGED); }
  if (info.app !== APP) throw new Error(WRONG);
  if (!(info.v <= VERSION)) throw new Error('This backup was made by a newer version of the app. Close the app, open it again, and try once more.');
  const photo = async name => name && new Blob([await bytes(name)], { type: 'image/jpeg' });
  try {
    const sets = [], scans = [];
    for (const { prints, entries, ...s } of info.sets) {
      const all = await bytes(prints), size = all.length / entries.length;
      sets.push({ ...s, entries: entries.map((card, i) => ({ card, fp: all.slice(i * size, (i + 1) * size) })) });
    }
    for (const s of info.scans) {
      const slots = [];
      for (const x of s.slots) slots.push(x.shot ? { ...x, shot: await photo(x.shot) } : x);
      scans.push({ ...s, photo: await photo(s.photo), slots });
      progress(scans.length, info.scans.length);
    }
    return { made: info.made, open: info.open === ANY || sets.some(s => s.code === info.open && !s.part) ? info.open : sets.find(s => !s.part)?.code ?? (sets.length ? ANY : null), shapes: info.shapes || {}, owned: info.owned, sets, scans };
  } catch (e) { throw [UNREAD, DAMAGED].includes(e.message) ? e : new Error(DAMAGED); }
}

// ---------- putting it back ----------
const sameList = (a, b) => a.length === b.length && a.every((c, i) => c.id === b[i].id);
const covers = (a, b) => { const ids = new Set(a.map(c => c.id)); return b.every(c => ids.has(c.id)); };
// Pages name their cards by position in the set's list. Scryfall adds cards to a set now and then, so another phone may have a
// longer list, in which they stand elsewhere.
function moved(scan, from, to) {
  if (sameList(from, to)) return scan;
  const at = new Map(to.map((c, i) => [c.id, i])), go = p => p == null || typeof p === 'string' ? p : at.get(from[p]?.id) ?? null;
  return { ...scan, start: go(scan.start), slots: scan.slots.map(x => {
    const card = go(x.card);
    return { ...x, card, status: x.card != null && card == null ? 'check' : x.status, expected: go(x.expected), behind: go(x.behind), ...(x.added === undefined ? {} : { added: go(x.added) }), candidates: (x.candidates || []).map(c => ({ ...c, card: go(c.card) })).filter(c => c.card != null) };
  }) };
}

// One list out of two: `s` with the cards that only `o` has. Of a set that is here as a whole, the order may not change.
const withAll = (s, o) => { const ids = new Set(s.cards.map(c => c.id)), more = o.cards.filter(c => !ids.has(c.id)); return more.length ? { ...s, cards: [...s.cards, ...more] } : s; };
function better(mine, theirs) {
  if (!mine) return theirs;
  if (mine.part && theirs.part) return withAll(mine, theirs);
  if (mine.part) return withAll(theirs, mine);
  if (theirs.part) return withAll(mine, theirs);
  if (covers(mine.cards, theirs.cards)) return mine;
  return theirs.entries.length > mine.entries.length ? withAll(theirs, mine) : withAll(mine, theirs);
}

// What has to be stored so that the phone has what is in the backup. Both are { sets, scans, owned }; so is the result.
// Either everything on the phone makes way for it (`replace`), or it is added: what is here stays, and only what is missing comes in.
export function restore(here, saved, replace) {
  const lists = new Map(saved.sets.map(s => {
    const mine = here.sets.find(o => o.code === s.code);
    return [s.code, { mine, theirs: s, use: better(mine, s) }];
  }));
  const fit = (s, side) => { const l = lists.get(s.set); return l?.[side] ? moved(s, l[side].cards, l.use.cards) : s; };
  const sets = [...lists.values()].filter(l => l.use !== l.mine).map(l => l.use), scans = saved.scans.map(s => fit(s, 'theirs'));
  if (replace) return { sets, scans, owned: saved.owned };
  const stay = here.scans.map(s => fit(s, 'mine'));
  const page = s => [s.set, s.start, gridOf(s)].join(), ids = new Set(stay.map(s => s.id)), pages = new Set(stay.filter(s => s.start != null && s.startSure).map(page)), mine = new Map(here.owned.map(o => [o.id, o]));
  const more = scans.filter(s => !ids.has(s.id) && !(s.startSure && pages.has(page(s))) && !(s.set === ANY && stay.some(o => o.set === ANY && samePage(o, s) > 0)));
  // Pages without a set are numbered as they come
  let last = Math.max(0, ...stay.map(s => s.no || 0));
  const come = more.map(s => s.set === ANY && stay.some(o => o.set === ANY && o.no === s.no) ? { ...s, no: ++last } : s);
  // The higher count of a card is right more often: a page scanned again only ever counts one. Marking a foil is done by hand.
  const owned = new Map(saved.owned.filter(o => { const m = mine.get(o.id); return !m || copies(o) > copies(m) || (copies(o) === copies(m) && o.f > m.f); }).map(o => [o.id, o]));
  // But on pages without a set every pocket is a copy of its own. So a card on such a page here and on another in the backup is there twice.
  const pockets = new Map(), both = new Set();
  for (const s of [...stay, ...come]) if (s.set === ANY) for (const x of s.slots) if (x.one && x.added) { pockets.set(x.added, (pockets.get(x.added) || 0) + 1); if (come.includes(s) && mine.has(x.added)) both.add(x.added); }
  for (const id of both) {
    const m = mine.get(id), o = saved.owned.find(o => o.id === id), now = owned.get(id) || m, n = o ? Math.min(pockets.get(id), copies(m) + copies(o)) - copies(now) : 0, kind = o?.f && !o.n ? 'f' : 'n';
    if (n > 0) owned.set(id, { ...now, [kind]: now[kind] + n });
  }
  // Copies counted from a page that had been removed here are not loose any more if that page comes back (see setCount in app.js).
  for (const s of come) for (const x of s.slots) {
    const id = typeof x.added === 'number' ? lists.get(s.set)?.use.cards[x.added]?.id : x.added, o = owned.get(id) || mine.get(id);
    if (o?.loose) { const { loose, ...rest } = o; owned.set(id, loose > 1 ? { ...rest, loose: loose - 1 } : rest); }
  }
  return { sets, scans: [...stay.filter((s, i) => s !== here.scans[i]), ...come], owned: [...owned.values()] };
}

// ---------- trying it out ----------
const inOrder = (k, v) => v instanceof Blob ? undefined : v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a < b ? -1 : 1)) : v;
async function sameBytes(a, b) {
  if (!a || !b || a.size !== b.size) return !a && !b;
  const [x, y] = (await Promise.all([a.arrayBuffer(), b.arrayBuffer()])).map(v => new Uint8Array(v));
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false;
  return true;
}
// How many cards and pages of `was` are not in `now`, or not exactly the same. Photos are compared byte by byte.
export async function lacking(now, was) {
  const cards = new Map(now.owned.map(o => [o.id, o])), pages = new Map(now.scans.map(s => [s.id, s])), lists = new Map(now.sets.map(s => [s.code, s.cards]));
  let n = 0;
  for (const s of was.scans) {
    const o = pages.get(s.id), cardsOf = was.sets.find(l => l.code === s.set)?.cards || [];
    let same = !!o && JSON.stringify(o, inOrder) === JSON.stringify(s, inOrder) && sameList(lists.get(s.set) || [], cardsOf) && await sameBytes(o.photo, s.photo);
    for (let i = 0; same && i < s.slots.length; i++) same = await sameBytes(o.slots[i].shot, s.slots[i].shot);
    if (!same) n++;
  }
  return { cards: was.owned.filter(o => { const c = cards.get(o.id); return !c || c.n !== o.n || c.f !== o.f; }).length, pages: n };
}
