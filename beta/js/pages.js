// What is known about a binder page once it has been read again or corrected by hand. Pure functions on its pockets.
//
// A pocket: { status: sure | check | empty | behind, card, candidates: [{ card, score }], ... } as recognize.js returns it, plus
//   byHand  a person decided what is in it
//   seen    whether the photo shows that card, if a person said so: true when they chose the card looking at the photo, false
//           after "I have it now", when the photo still shows the empty pocket or a card behind it
//   shot    a cut-out from an earlier, better photo of the same card, and `shotScore`, how good that was

// How much the photo looks like a card, 0 to 1. Only the best few cards are kept, so 0 also means "not among them".
export const likeness = (x, card = x.card) => x.candidates?.find(c => c.card === card)?.score ?? 0;
const closest = x => (x.candidates || []).reduce((a, c) => c.score > a.score ? c : a, { card: null, score: 0 });
// What the app itself took the pocket for, whatever a person made of it later.
const readAs = x => closest(x).score < .4 ? null : x.candidates[0].card;

// Does the photo show the card the pocket is said to hold?
export function shows(x) {
  if (x.status !== 'sure' || x.card == null) return false;
  if (x.shot) return true;
  return x.seen ?? (likeness(x) >= .4 && likeness(x) > closest(x).score - .15);
}
export const quality = x => x.shot ? x.shotScore : x.seen ? Math.max(.5, likeness(x)) : likeness(x);

// Pockets from before `byHand` was kept: a card the app did not read there, or "empty" where it did read one.
const chosen = x => x.byHand ?? ((x.status === 'sure' && readAs(x) !== x.card) || (x.status === 'empty' && readAs(x) != null));

// Brings what was known into a new reading of the same page. Returns the pockets whose earlier photo is the better one.
export function merge(old, next) {
  // A photo in which far fewer cards are recognised says little about pockets where it sees nothing.
  const poor = next.filter(x => x.status === 'sure').length < old.filter(shows).length * .7, keep = [];
  next.forEach((x, i) => {
    const o = old[i], c = closest(x), other = card => c.card !== card && c.score >= .6 && c.score > likeness(x, card) + .15;
    if (!o) return;
    const same = () => Object.assign(x, { status: o.status, card: o.card, byHand: o.byHand });
    if (chosen(o) && x.card !== o.card && (readAs(x) === readAs(o) || (x.status !== 'sure' && !(o.status === 'sure' && other(o.card))))) {
      // The same misreading, or nothing clear: the person's word stands.
      same();
      if (o.seen != null && !(likeness(x) >= .5)) x.seen = o.seen;
    } else if (o.status === 'sure' && x.status === 'check' && !other(o.card)) same();
    else if (o.byHand && o.status === 'sure' && x.status === 'sure' && x.card === o.card) x.byHand = true;
    else if (o.status === 'sure' && x.status === 'empty' && poor) same();
    // So that a card this page added by mistake can still be taken back. Never when another card is in the pocket now.
    // On a page without a set, where each pocket stands for one copy, that copy goes when another card is there.
    if (x.card == null || x.card === o.card || x.card === o.added || o.one) { x.added ??= o.added; if (o.one) x.one = true; }
    if (x.status === 'sure' && o.status === 'sure' && x.card === o.card && shows(o) && (!shows(x) || quality(o) > quality(x) + .05)) keep.push(i);
  });
  return keep;
}

// Without any page order there is nothing to back up one or two lucky matches, for instance with the wrong set open.
export function doubt(start, slots) {
  const sure = slots.filter(x => x.status === 'sure');
  if (start == null && sure.length < 3) for (const x of sure) x.status = 'check';
}

export const front = c => c.name.split(' // ')[0], BASIC = /^(Snow-Covered )?(Plains|Island|Swamp|Mountain|Forest|Wastes)$/;
// Which cards a binder of this set still lacks, as positions in the set's list. Of each name only the first version counts, because
// the later ones are special prints, and basic lands do not count. And only where the pocket is known to be empty: on pages that
// were scanned, or that hold at least two cards (their photo may have been removed since), but not where a pocket is still to be
// checked.
export function missing(cards, have, scans, size = 9) {
  const known = new Set(), unsure = new Set(), on = new Map(), names = new Set(), page = i => Math.floor(i / size);
  for (const s of scans) if (s.start != null) s.slots.forEach((x, i) => (x.status === 'check' ? unsure : known).add(s.start + i));
  cards.forEach((c, i) => { if (have(c)) on.set(page(i), (on.get(page(i)) || 0) + 1); });
  return [...cards.keys()].filter(i => {
    const name = front(cards[i]), first = !names.has(name);
    names.add(name);
    return first && !BASIC.test(name) && !have(cards[i]) && !unsure.has(i) && (known.has(i) || on.get(page(i)) > 1);
  });
}
