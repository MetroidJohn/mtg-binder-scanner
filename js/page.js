// The collection as one web page for friends: its worth at the top, a line per set, and per card your own photo of it.
// Everything is inside the one file. Lines open and close without any script, so it also works in mail and file previews.

const safe = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const count = (n, what) => `${n.toLocaleString('en-CA')} ${what}${n === 1 ? '' : 's'}`;

// sets: [{ name, cards: [{ num, name, foil, count, each, worth, photo, official }] }]. `each` and `worth` are in dollars, or
// null without a price; `photo` is a data: address of your own picture, `official` the address of the published one.
export function collectionPage({ sets, date, note, money }) {
  const all = sets.flatMap(s => s.cards), copies = l => l.reduce((t, c) => t + c.count, 0), value = l => l.reduce((t, c) => t + (c.worth ?? 0), 0);
  const parts = [`<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<meta name="theme-color" content="#14201b">
<meta property="og:title" content="My Magic collection">
<meta property="og:description" content="${safe(`${count(copies(all), 'card')} from ${count(sets.length, 'set')}`)}">
<title>My Magic collection</title>
<style>${CSS}</style>
</head>
<body>
<header>
<h1>My Magic collection</h1>
<p class="total">${safe(money(value(all)))}</p>
<p>${safe(`${count(copies(all), 'card')} from ${count(sets.length, 'set')}, ${date}`)}</p>
<p class="how">Tap a set to see its cards. Tap a card to see the real one from my binder.</p>
</header>
<main>
`];
  for (const s of sets) {
    parts.push(`<details class="set">
<summary><span class="name">${safe(s.name)}</span><span class="n">${safe(count(copies(s.cards), 'card'))}</span><span class="v">${safe(money(value(s.cards)))}</span></summary>
`);
    for (const c of s.cards) {
      const picture = c.photo ? `<img src="${safe(c.photo)}" alt="My ${safe(c.name)}" loading="lazy">` : c.official ? `<img src="${safe(c.official)}" alt="Official picture of ${safe(c.name)}" loading="lazy" referrerpolicy="no-referrer">` : '';
      parts.push(`<details class="card"><summary>${picture}<span class="name"><small>${safe(c.num)}</small> ${safe(c.name)}${c.foil ? ' <i>Foil</i>' : ''}</span><span class="n">${c.count > 1 ? `&times;${c.count}` : ''}</span><span class="v">${c.each == null ? 'No price' : safe(money(c.worth))}</span></summary>`
        + `<p>${c.photo ? '' : 'This is the official picture. '}${c.count > 1 && c.each != null ? `${safe(money(c.each))} each.` : ''}</p></details>\n`);
    }
    parts.push('</details>\n');
  }
  parts.push(`</main>
<footer>${safe(note)}</footer>
</body>
</html>
`);
  return new Blob(parts, { type: 'text/html' });
}

// A card's picture is one image for both sizes: small on the line, large once the card is opened.
const CSS = `
:root { color-scheme:dark; --bg:#14201b; --panel:#1e2d27; --line:#35493f; --text:#eef3ee; --dim:#a9baaf; --go:#e9b949; --ok:#6fd39a; }
* { box-sizing:border-box; }
body { margin:0 auto; max-width:760px; padding:20px 14px 40px; background:var(--bg); color:var(--text); font:16px/1.4 system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif; -webkit-text-size-adjust:100%; }
header { padding:4px 2px 16px; } h1 { margin:0; font-size:20px; font-weight:600; } header p { margin:4px 0 0; color:var(--dim); } header .total { color:var(--ok); font-size:44px; font-weight:700; line-height:1.15; letter-spacing:-.5px; } header .how { margin-top:12px; color:var(--text); }
summary { display:grid; align-items:center; cursor:pointer; list-style:none; -webkit-tap-highlight-color:transparent; } summary::-webkit-details-marker { display:none; }
summary:focus-visible { outline:2px solid var(--go); outline-offset:2px; border-radius:8px; }
summary::before { content:'+'; color:var(--go); font-size:24px; font-weight:600; line-height:1; text-align:center; } details[open]>summary::before { content:'\\2212'; }
.name { min-width:0; overflow-wrap:anywhere; } .n { color:var(--dim); white-space:nowrap; text-align:right; } .v { white-space:nowrap; text-align:right; font-variant-numeric:tabular-nums; }
.set { background:var(--panel); border:1px solid var(--line); border-radius:14px; margin:10px 0; } .set>summary { grid-template-columns:24px minmax(0,1fr) auto auto; gap:4px 12px; padding:14px; min-height:56px; } .set>summary .name { font-weight:600; font-size:17px; } .set>summary .v { color:var(--ok); font-weight:600; }
.set[open]>summary { position:sticky; top:0; z-index:1; background:var(--panel); border-radius:14px 14px 0 0; border-bottom:1px solid var(--line); }
.card { border-top:1px solid var(--line); margin:0 14px; } .set>summary+.card { border-top:0; } .card>summary { grid-template-columns:24px 44px minmax(0,1fr) auto auto; gap:4px 12px; padding:8px 0; min-height:60px; }
.card small { color:var(--dim); font-size:14px; } .card i { color:var(--go); font-style:normal; font-size:13px; } .card p { margin:0 0 14px 36px; color:var(--dim); font-size:14px; } .card p:empty { margin:0; height:6px; }
img { grid-column:2; width:44px; aspect-ratio:63/88; object-fit:cover; border-radius:4.5%; background:#0b120f; display:block; } .card .name { grid-column:3; } .card .n { grid-column:4; } .card .v { grid-column:5; }
.card[open] img { grid-row:2; grid-column:2/-1; width:min(270px,100%); margin:4px 0 8px; } .card[open] .name { grid-column:2/4; } .card[open]>summary .name { font-weight:600; }
footer { margin-top:24px; color:var(--dim); font-size:13px; }
@media (max-width:430px) { .set>summary .n { grid-column:2; grid-row:2; text-align:left; font-size:14px; } .set>summary .v { grid-column:4; } }
`;
