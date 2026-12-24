// Live price and stock at Face to Face Games (facetofacegames.com), looked up one card at a time when
// it is opened. Their product addresses are built from name, number, set and finish; special versions
// add a word, and some showcase names cannot be guessed, so a search link is the fallback.
const SITE = 'https://facetofacegames.com';
export const slug = s => s.normalize('NFD').replace(/[\u0300-\u036f'’".,!]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const KINDS = ['', 'borderless-', 'extended-art-', 'showcase-'];
const seen = new Map();

export const searchUrl = (card, setName) => `${SITE}/search?q=${encodeURIComponent(`${card.name.split(' // ')[0]} [${card.num}] [${setName}]`)}`;

async function find(card, setName, foil) {
  for (const kind of KINDS) {
    const url = `${SITE}/products/${slug(card.name)}-${slug(card.num)}-${kind}${slug(setName)}-${foil ? 'foil' : 'non-foil'}`;
    const r = await fetch(`${url}.js`);
    if (r.status === 404) continue;
    if (!r.ok) throw new Error(`Store answered ${r.status}`);
    const p = await r.json();
    return { url, offers: p.variants.map(v => ({ condition: v.title, price: v.price / 100, stock: v.available })) };
  }
  return null;
}

// Resolves to { url, offers: [{ condition, price, stock }] }, or null if the store has no page we can find.
export function lookUp(card, setName, foil) {
  const key = `${card.id}:${foil}`, old = seen.get(key);
  if (old && Date.now() - old.at < 36e5) return old.found;
  const found = find(card, setName, foil);
  seen.set(key, { at: Date.now(), found });
  found.catch(() => seen.delete(key));
  return found;
}
