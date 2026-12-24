// The card library: a small fingerprint of every Magic card, so that cards are recognized whatever set they are from. It is made by
// tools/library.py, which also describes the files. It is the same for everyone and can be fetched again at any time, so it is kept
// apart from your cards and is in no backup. New cards come as new files, so only those are fetched later.
const FORMAT = 1; // of files that search.js can read. tools/library.py has the same number
const HOME = 'https://raw.githubusercontent.com/MetroidJohn/mtg-binder-scanner/library/', LIST = 'library.json';
const open = new Promise((ok, no) => {
  const r = indexedDB.open('card-library', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('files');
  r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
});
async function run(mode, fn) {
  const t = (await open).transaction('files', mode), q = fn(t.objectStore('files'));
  await new Promise((ok, no) => { t.oncomplete = ok; t.onabort = () => no(new Error(t.error?.name === 'QuotaExceededError' ? 'Not saved: your phone is out of storage space.' : 'The card library could not be saved. Try again.')); });
  return q.result;
}
const kept = async () => new Set(await run('readonly', s => s.getAllKeys())), get = name => run('readonly', s => s.get(name));
// The files a library.json names, each { file, bytes, sha256 }. A file never changes once it is out: its checksum is part of its key here,
// so another version is another file.
const filesOf = list => [list.basis, ...list.parts], key = f => `${f.file} ${f.sha256}`, sha = async b => [...new Uint8Array(await crypto.subtle.digest('SHA-256', b))].map(v => v.toString(16).padStart(2, '0')).join('');

async function load(name, signal) {
  for (let n = 0; ; n++) {
    try { const r = await fetch(HOME + name, { signal, cache: name === LIST ? 'no-cache' : 'default' }); if (r.ok) return r; } catch (e) { if (signal?.aborted) throw e; }
    if (n === 2) throw new Error('The card library could not be downloaded. Check your connection and try again.');
    await new Promise(ok => setTimeout(ok, 1000 * 2 ** n));
  }
}
async function newest(signal) {
  const list = await (await load(LIST, signal)).json();
  if (list.format !== FORMAT) throw new Error('The card library has changed. Close the app, open it again, and try once more.');
  return list;
}

// Is a complete library on the phone? An older one will do: it only lacks the newest cards.
export const haveLibrary = async () => (await get(LIST))?.format === FORMAT;
// How many bytes are still to be fetched.
export async function librarySize() {
  const [list, here] = await Promise.all([newest(), kept()]);
  return filesOf(list).filter(f => !here.has(key(f))).reduce((t, f) => t + f.bytes, 0);
}
// Fetches what is missing. What has arrived stays, also if the rest is stopped. The list is saved last: it says that all is here.
export async function fetchLibrary(progress = () => {}, signal) {
  const list = await newest(signal), here = await kept(), need = filesOf(list).filter(f => !here.has(key(f))), all = need.reduce((t, f) => t + f.bytes, 0) || 1;
  let done = 0, next = 0;
  const some = async () => {
    while (next < need.length) {
      const f = need[next++], data = await (await load(f.file, signal)).arrayBuffer();
      if (await sha(data) !== f.sha256) throw new Error('The card library arrived damaged. Try again.');
      signal?.throwIfAborted();
      await run('readwrite', s => s.put(data, key(f)));
      progress((done += f.bytes) / all);
    }
  };
  await Promise.all([some(), some(), some()]);
  await run('readwrite', s => s.put(list, LIST));
  const now = new Set([LIST, ...filesOf(list).map(key)]);
  for (const k of await kept()) if (!now.has(k)) await run('readwrite', s => s.delete(k));
}
// Gives one file at a time by its name, as openLibrary in search.js asks for them, so that they are never all in memory at once.
export async function libraryFile(name) {
  const list = await get(LIST);
  if (name === LIST) return list;
  const data = await get(key(filesOf(list).find(f => f.file === name)));
  if (!data) throw new Error('A part of the card library is gone.');
  return data;
}
