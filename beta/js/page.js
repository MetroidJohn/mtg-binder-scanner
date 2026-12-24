// The collection as one web page for friends: its worth at the top, a line per set, and per card your own photo of it beside the
// official picture. Everything but those official pictures is inside the one file. Lines open and close without a script, so it also works in mail and file previews.

const safe = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
// An address inside a style: quoted, and without anything that could end the quote.
const backdrop = url => `background-image:url(&#34;${safe(url.replace(/["\\\s]/g, encodeURIComponent))}&#34;)`;
const many = (n, what, more = `${what}s`) => `${n.toLocaleString('en-CA')} ${n === 1 ? what : more}`;
const sum = (list, f) => list.reduce((t, x) => t + f(x), 0);

// sets: [{ name, cards: [{ num, name, photo, poor, official, kinds: [{ foil, count, each }] }] }]. `each` is in dollars, or null
// without a price; `photo` is a data: address of your own picture, `official` the address of the published one, and `poor` says
// that there is a photo, but not one worth showing.
// wants: [{ name, cards: [{ num, name, each, official, other }] }], the cards you are looking for. `other` is the number of another
// version of the card that you do own.
export function collectionPage({ sets, wants = [], date, note, money, prices = true }) {
  const copies = c => sum(c.kinds, k => k.count), priced = c => c.kinds.filter(k => k.each != null), worth = c => sum(priced(c), k => Math.round(k.count * k.each * 100) / 100);
  const cards = sets.flatMap(s => s.cards), total = many(sum(cards, copies), 'card'), show = prices && cards.some(c => priced(c).length), unpriced = sum(cards, c => sum(c.kinds, k => k.each == null ? k.count : 0));
  // "#262, 4 × $0.32". The number is written so that it cannot be read as how many there are.
  const about = c => {
    const [k, other] = c.kinds, some = k.count === 1 ? '' : show && k.each != null ? `${k.count} \u00d7 ${money(k.each)}` : `${k.count} copies`;
    return [`#${c.num}`, ...(other ? c.kinds.map(k => `${k.count} ${k.foil ? 'foil' : 'regular'}`) : [k.foil && 'Foil', some])].filter(Boolean).join(', ');
  };
  const wanted = sum(wants, s => s.cards.length);
  const parts = [`<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<meta name="referrer" content="no-referrer">
<meta name="theme-color" content="#14201b">
<meta property="og:title" content="My Magic collection">
<meta property="og:description" content="${safe(`${total} from ${many(sets.length, 'set')}.${wanted ? ` Looking for ${many(wanted, 'more', 'more')}.` : ''}`)}">
<title>My Magic collection</title>
<style>${CSS}</style>
</head>
<body>
<header>
<h1>My Magic collection</h1>
<p class="total">${show ? `${safe(money(sum(cards, worth)))} <small>CAD</small>` : safe(total)}</p>
<p>${safe(`${show ? `${total} ` : ''}from ${many(sets.length, 'set')}, ${date}`)}</p>
<p class="how">Tap a set to see its cards. Tap a card to see ${cards.some(c => c.photo && c.official) ? 'my photo of it next to the official picture' : cards.some(c => c.photo) ? 'my photo of it' : 'its picture'}.</p>
</header>
<main>
`];
  sets.forEach((s, i) => {
    parts.push(`<details class="set" id="s${i + 1}">
<summary><h2>${safe(s.name)}</h2><span class="n">${safe(many(sum(s.cards, copies), 'card'))}</span>${show ? `<span class="v">${safe(money(sum(s.cards, worth)))}</span>` : ''}</summary>
`);
    for (const c of s.cards) {
      // The official picture beside your photo is a background, because those are only fetched once the card is opened, even
      // where scripts are off.
      const src = c.photo || c.official, both = c.photo && c.official;
      parts.push(`<details class="card"><summary>${src ? `<span class="pics${both ? '' : ' one'}"><img src="${safe(src)}" alt="" loading="lazy">${both ? `<i style="${backdrop(c.official)}"></i>` : ''}</span>` : ''}<span class="name">${safe(c.name)}</span><span class="n">${safe(about(c))}</span>${show ? `<span class="v">${priced(c).length ? safe(money(worth(c))) : 'No price'}</span>` : ''}</summary>`
        + `${both ? '<p class="pair"><span>My card</span><span>Official, from Scryfall</span></p>' : c.photo ? '' : `<p>The official picture. ${c.poor ? 'My own photo of this one did not come out well.' : 'I have no photo of mine yet.'}</p>`}</details>\n`);
    }
    parts.push(`<a href="#s${i + 1}">Back to the top of ${safe(s.name)}</a>\n</details>\n`);
  });
  if (wanted) parts.push('<h2 class="part">Cards I\u2019m looking for</h2>\n<p class="part">Got one to spare? Let me know.</p>\n');
  wants.forEach((s, i) => {
    if (!s.cards.length) return;
    parts.push(`<details class="set want" id="w${i + 1}">\n<summary><h3>${safe(s.name)}</h3><span class="n">${safe(many(s.cards.length, 'card'))}</span></summary>\n`);
    for (const c of s.cards) parts.push(`<details class="card"><summary>${c.official ? `<span class="pics one"><i style="${backdrop(c.official)}"></i></span>` : ''}<span class="name">${safe(c.name)}</span><span class="n">${safe(`#${c.num}${c.other ? ', I have another version' : ''}`)}</span>${show ? `<span class="v">${c.each == null ? 'No price' : safe(money(c.each))}</span>` : ''}</summary>`
      + `<p>The official picture.${c.other ? ` The version I have is #${safe(c.other)}.` : ''}</p></details>\n`);
    parts.push(`<a href="#w${i + 1}">Back to the top of ${safe(s.name)}</a>\n</details>\n`);
  });
  parts.push(`</main>
${show ? `<footer>${safe(note)}${unpriced ? ` ${many(unpriced, 'card')} without a price ${unpriced === 1 ? 'is' : 'are'} not counted in it.` : ''}</footer>
` : ''}<script>${SCRIPT}</script>
</body>
</html>
`);
  return new Blob(parts, { type: 'text/html' });
}

// Only a nicety: brings a photo that opens below the edge of the screen into view.
const SCRIPT = "addEventListener('toggle',e=>{const d=e.target;if(d.open&&d.className==='card')d.scrollIntoView({block:'nearest',behavior:matchMedia('(prefers-reduced-motion:reduce)').matches?'auto':'smooth'})},true)";

// A card's picture is one image for both sizes: small on the line, large once the card is opened.
const CSS = `
:root { color-scheme:dark; --bg:#14201b; --panel:#1e2d27; --line:#35493f; --text:#eef3ee; --dim:#a9baaf; --go:#e9b949; --ok:#6fd39a; }
* { box-sizing:border-box; }
body { margin:0 auto; max-width:760px; padding:20px 14px 40px; background:var(--bg); color:var(--text); font:16px/1.4 system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif; -webkit-text-size-adjust:100%; }
header { padding:4px 2px 16px; } h1 { margin:0; font-size:20px; font-weight:600; } header p { margin:4px 0 0; color:var(--dim); } header .total { color:var(--ok); font-size:clamp(28px,12vw,44px); font-weight:700; line-height:1.15; letter-spacing:-.5px; } .total small { font-size:18px; font-weight:600; letter-spacing:0; } header .how { margin-top:12px; color:var(--text); }
summary { display:grid; grid-template-columns:22px minmax(0,1fr) auto; align-items:center; column-gap:12px; cursor:pointer; list-style:none; -webkit-tap-highlight-color:transparent; } summary::-webkit-details-marker { display:none; }
summary:focus-visible,a:focus-visible { outline:2px solid var(--go); outline-offset:2px; border-radius:8px; }
summary::before { content:'+'; content:'+' / ''; grid-row:1/3; color:var(--go); font-size:24px; font-weight:600; line-height:1; text-align:center; } details[open]>summary::before { content:'\\2212'; content:'\\2212' / ''; }
h2,h3,.name { grid-column:2; grid-row:1; align-self:end; margin:0; font-size:17px; font-weight:600; line-height:1.3; overflow-wrap:break-word; hyphens:auto; -webkit-hyphens:auto; hyphenate-limit-chars:12 5 5; } .n { grid-column:2; grid-row:2; align-self:start; color:var(--dim); font-size:14px; } .v { grid-column:3; grid-row:1/3; white-space:nowrap; text-align:right; font-variant-numeric:tabular-nums; }
.set { background:var(--panel); border:1px solid var(--line); border-radius:14px; margin:10px 0; scroll-margin-top:8px; } .set>summary { padding:12px 14px; min-height:60px; } .set>summary .v { color:var(--ok); font-weight:600; } .set[open]>summary { border-bottom:1px solid var(--line); }
.set>a { display:block; padding:16px 14px; border-top:1px solid var(--line); color:var(--dim); font-size:14px; }
.card { margin:0 14px; scroll-margin:8px; } .card+.card { border-top:1px solid var(--line); } .card>summary { grid-template-columns:22px 44px minmax(0,1fr) auto; padding:8px 0; min-height:60px; } .card .name { font-size:16px; font-weight:500; } .card .name,.card .n { grid-column:3; } .card .v { grid-column:4; }
.card p { margin:0 0 14px; color:var(--dim); font-size:14px; }
.pics { grid-column:2; grid-row:1/3; width:44px; } .pics>* { display:block; width:100%; aspect-ratio:63/88; object-fit:cover; border-radius:4.5%; background:#0b120f center/cover; } .card:not([open]) i { display:none; }
.card[open]>summary { grid-template-columns:22px minmax(0,1fr) auto; } .card[open] .name,.card[open] .n { grid-column:2; } .card[open] .v { grid-column:3; } .card[open] .name { font-weight:600; }
.card[open] .pics { grid-column:1/-1; grid-row:3; width:auto; margin:10px 0 6px; } .card[open] .pics,.pair { display:flex; gap:10px; }
.card[open] .pics>*,.pair>* { flex:none; width:calc(50% - 5px); width:min(270px,50% - 5px,(100vh - 140px)*63/88); } .card[open] .one>* { width:min(270px,100%); width:min(270px,100%,(100vh - 140px)*63/88); }
h2.part { margin:30px 2px 0; font-size:20px; } p.part { margin:2px 2px 12px; color:var(--dim); }
.want .card>summary { grid-template-columns:22px minmax(0,1fr) auto; min-height:52px; } .want .name,.want .n { grid-column:2; } .want .card .v { grid-column:3; } .want .card:not([open]) .pics { display:none; }
footer { margin-top:24px; color:var(--dim); font-size:13px; }
@media (max-width:345px) { body { padding:14px 8px 32px; } summary,.card>summary { column-gap:8px; } .v { grid-column:2; grid-row:3; text-align:left; } .card { margin:0 8px; } .card>summary { grid-template-columns:18px 40px minmax(0,1fr); } .card .v { grid-column:3; } .pics { grid-row:1/4; width:40px; } .card[open]>summary { grid-template-columns:18px minmax(0,1fr); } .card[open] .pics { grid-row:4; } .card[open] .v,.want .card .v { grid-column:2; } .want .card>summary { grid-template-columns:18px minmax(0,1fr); } }
@media (max-width:235px) { .card:not([open]) .pics { display:none; } .card>summary { grid-template-columns:16px minmax(0,1fr); } .card .name,.card .n,.card .v { grid-column:2; } h2,h3 { font-size:16px; } .card[open] .pics { flex-direction:column; } .card[open] .pics>* { width:100%; } .pair { flex-direction:column; gap:0; } .pair>* { width:auto; } .pair>:first-child::before { content:'Above: '; } .pair>:last-child::before { content:'Below: '; } }
`;
