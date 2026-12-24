// Pages with cards from any set. Pure functions on pockets, next to pages.js.
//
// On a page of one set, a pocket names its card by its place in that set's list: a number. A card from another set, and every card
// on a page without a set, is named by its Scryfall id: a text. The page keeps those cards itself, in `cards`.
//
// A card as the library gives it: { id, set, sn: name of the set, num, name, lang, finishes, rarity, img, normal, rel }. `normal`
// is false for promos, boxed specials and reprint lists; `rel` is the date it came out.
export const ANY = 'any';

// Which printing is it? The same picture often appears in several sets, and a photo of a page does not show which one it is.
// So: the set of the page if it has the card, else the set that the other cards on the page are from, else one you already have
// cards from, else the newest. A set can have the same picture twice, as a regular card and as a special foil, which a photo does not
// show either: then the card that belongs in the pocket, if that is known, else the regular one.
// pockets: [{ status, prints, expected }], where `prints` are the printings that look like this, likeliest first, or none, and `expected`
// is the id of the card that belongs there.
// Returns for each pocket null or { card, others, among }: `others` says how many more sets it could just as well be from, and `among`
// has one card of each of them, for which.js to tell them apart by the set symbol.
export function choosePrints(pockets, { home = null, mine = new Set() } = {}) {
  const usual = pockets.map(x => { const p = x?.prints || [], n = p.filter(c => c.normal); return n.length ? n : p; });
  const setsOf = l => new Set(l.map(c => c.set)), votes = new Map(), regular = c => (c.finishes || ['nonfoil']).includes('nonfoil') ? 0 : 1;
  const from = (l, set, expected) => { const own = l.filter(c => c.set === set); return own.find(c => c.id === expected) || own.sort((a, b) => regular(a) - regular(b) || order(a, b))[0]; };
  usual.forEach((l, i) => { const s = setsOf(l); if (s.size === 1 && pockets[i].status === 'sure') votes.set(l[0].set, (votes.get(l[0].set) || 0) + 1); });
  return usual.map((l, i) => {
    if (!l.length) return null;
    const { prints: all, expected } = pockets[i], own = home && from(all, home, expected);
    if (own) return { card: own, others: 0 };
    const near = [...setsOf(all)].filter(s => votes.get(s) >= 2).sort((a, b) => votes.get(b) - votes.get(a))[0];
    if (near) return { card: from(all, near, expected), others: 0 };
    const had = [...setsOf(l)].filter(s => mine.has(s)), card = from(l, had[0] || l[0].set, expected);
    const sets = [...setsOf(l)]; return { card, others: sets.length - 1, ...(sets.length > 1 ? { among: [card, ...sets.filter(s => s !== card.set).map(s => from(l, s))].slice(0, 8) } : {}) };
  });
}

// Is this the same page, scanned again? Without an order to go by, it is if the same cards are in the same pockets. Only names count,
// because you may have chosen another set for a card, and what the app read counts as well as what you made of it. A pocket that one of
// the photos does not show clearly can only speak for it. Both pages have their cards in `cards`. Returns how alike they are, 0 for
// different pages.
export function samePage(a, b) {
  if ((a.grid || [3, 3]).join() !== (b.grid || [3, 3]).join()) return 0;
  const names = new Map([...a.cards || [], ...b.cards || []].map(c => [c.id, c.name.split(' // ')[0]])), name = id => names.get(id) || id, ratios = [];
  const said = x => [x.status === 'sure' ? x.card : null, x.byHand ? x.candidates?.[0]?.card : null].filter(id => id != null).map(name), guess = x => (x.candidates || []).slice(0, 3).map(c => name(c.card));
  let same = 0, other = 0, alike = 0;
  a.slots.forEach((x, i) => {
    const y = b.slots[i], p = said(x), q = said(y);
    if (!p.length && !q.length) { if (x.status === 'check' && y.status === 'check' && guess(x)[0] === guess(y)[0]) alike++; return; } // not clear on either, but the best guess is the same
    if (p.length && q.length) { if (!p.some(n => q.includes(n))) return other++; same++; if (x.contrast && y.contrast) ratios.push(Math.log(x.contrast / y.contrast)); }
    else if (p.some(n => guess(y).includes(n)) || q.some(n => guess(x).includes(n))) same++;
  });
  // Two photos in a row: a page with many empty pockets shows most of the page behind it. So then only one card may differ, and the others
  // have to be about as clear on both, because through a pocket a card looks paler.
  if (other && Math.abs(a.no - b.no) === 1 && (other > 1 || !(Math.abs(ratios.sort((x, y) => x - y)[ratios.length >> 1]) < .22))) return 0;
  const alone = s => s.slots.filter(x => said(x).length).length === 1;
  return same >= (same + other) * .6 && (same > 1 || alike > a.slots.length / 2 || (same === 1 && alone(a) && alone(b))) ? same + alike - other : 0;
}
// The one of these pages that is most like `s`, or null.
export const likest = (pages, s) => pages.map(o => [o, samePage(o, s)]).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;

// Through an empty pocket you see the card of the page behind it. So if the same card is in the same pocket of a page and of the one that
// was scanned after it, it is there only once, on the later one. But a card that is on the page more than once is no accident.
// Returns the empty pockets of `page`.
export function seenThrough(page, next) {
  if ((page.grid || [3, 3]).join() !== (next.grid || [3, 3]).join() || page.slots.length < 2) return [];
  const names = new Map([...page.cards || [], ...next.cards || []].map(c => [c.id, c.name.split(' // ')[0]])), name = id => names.get(id) || id, here = page.slots.map(x => x.status === 'sure' ? name(x.card) : null);
  return page.slots.flatMap((x, i) => { const y = next.slots[i], there = y.status === 'sure' ? y.card : y.status === 'behind' ? y.behind : null; return here[i] != null && !x.byHand && there != null && here[i] === name(there) && here.indexOf(here[i]) === here.lastIndexOf(here[i]) ? [i] : []; });
}

// What a page without a set is called: the names of its sets, the most frequent first.
export function setsOn(slots, cardAt) {
  const n = new Map();
  for (const x of slots) { const c = x.status === 'sure' && cardAt(x.card); if (c?.sn) n.set(c.sn, (n.get(c.sn) || 0) + 1); }
  return [...n.keys()].sort((a, b) => n.get(b) - n.get(a));
}

// Adds a card to the list of a set of which only your own cards are on the phone, in the order of the numbers.
const order = (a, b) => a.num.localeCompare(b.num, 'en', { numeric: true });
export function addCard(record, { set, sn, normal, rel, ...card }) {
  const s = record || { code: set, name: sn, part: true, cards: [], entries: [] };
  if (s.cards.some(c => c.id === card.id)) return null;
  // Pages of a set that is here as a whole name cards by position, so there a card can only be added at the end.
  return { ...s, cards: s.part ? [...s.cards, card].sort(order) : [...s.cards, card] };
}
