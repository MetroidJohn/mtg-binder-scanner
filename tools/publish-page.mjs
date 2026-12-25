// Puts a page that Mega Scanner made with "Show friends" at mega-collection/, the address that never changes:
//   node tools/publish-page.mjs FILE        (FILE can also be mega-collection/index.html itself, after a change)
// It adds what chats show of a link (the picture is mega-collection/preview.jpg) and a version. GitHub's servers and browsers may hand out an older
// copy of a page for up to ten minutes, so the page looks up version.txt when it opens, and fetches itself anew if there is a newer one.
import fs from 'node:fs';

const DIR = new URL('../mega-collection/', import.meta.url), HOME = 'https://metroidjohn.github.io/mtg-binder-scanner/mega-collection/';
const CHECK = `(async () => { try {
  if (/[?&]v=/.test(location.search)) return history.replaceState(null, '', location.pathname + location.hash);
  const now = (await (await fetch('version.txt?' + Math.floor(Date.now() / 6e4), { cache: 'no-store' })).text()).trim();
  if (/^\\d+$/.test(now) && now !== document.querySelector('meta[name=version]').content) location.replace('?v=' + now + location.hash);
} catch { /* without internet the copy will do */ } })();`;

const title = /<title>/, ours = /<meta (property="og:(url|image)"|name="(twitter:card|version)")[^>]*>\n|<script id="newest">[\s\S]*?<\/script>\n/g;
const page = fs.readFileSync(process.argv[2], 'utf8').replace(ours, ''), version = new Date().toISOString().replace(/\D/g, '').slice(0, 14);
if (!title.test(page) || !page.includes('class="set"')) throw new Error('This is not a page from "Show friends".');
fs.writeFileSync(new URL('index.html', DIR), page.replace(title, () => `<meta property="og:url" content="${HOME}">
<meta property="og:image" content="${HOME}preview.jpg">
<meta name="twitter:card" content="summary_large_image">
<meta name="version" content="${version}">
<script id="newest">${CHECK}</script>
<title>`));
fs.writeFileSync(new URL('version.txt', DIR), `${version}\n`);
console.log(`Version ${version}. Now commit and push.`);
