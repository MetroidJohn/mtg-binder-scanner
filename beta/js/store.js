// Mega Scanner 9000 began as the beta of Binder Scanner (github.com/MetroidJohn/mtg-binder-scanner). Both are at metroidjohn.github.io,
// where they could see each other's data, so each has databases and settings of its own. These have kept the name from back then,
// because the cards scanned with the beta are in them.
const NAME = 'beta', PRE = 'beta:';
export const settings = {
  get: k => localStorage.getItem(PRE + k), set: (k, v) => localStorage.setItem(PRE + k, v), remove: k => localStorage.removeItem(PRE + k),
  keys: () => Object.keys(localStorage).filter(k => k.startsWith(PRE)).map(k => k.slice(PRE.length)),
};

// Everything is kept on this phone, in IndexedDB. Stores: sets, scans, owned.
// While a backup is tried out, the app uses an empty database of its own, and the real one is not touched. Then `test` in
// the settings holds { kept }: the settings to put back afterwards.
export const testing = (() => { try { return JSON.parse(settings.get('test')); } catch { return null; } })();
const REAL = NAME, TEST = `${NAME}-test`, STORES = ['sets', 'scans', 'owned'];
const connect = name => new Promise((ok, no) => {
  const r = indexedDB.open(name, 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('sets', { keyPath: 'code' }); r.result.createObjectStore('scans', { keyPath: 'id' }); r.result.createObjectStore('owned', { keyPath: 'id' }); };
  r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
});
const open = connect(testing ? TEST : REAL);
if (!testing) indexedDB.deleteDatabase(TEST);
// A failed change always ends in an abort, and only then is the reason known.
const done = t => new Promise((ok, no) => { t.oncomplete = () => ok(); t.onabort = () => no(new Error(t.error?.name === 'QuotaExceededError' ? 'Not saved: your phone is out of storage space.' : 'Not saved. Try again.', { cause: t.error })); });
const run = async (store, mode, fn) => {
  const t = (await open).transaction(store, mode), q = fn(t.objectStore(store));
  await done(t);
  return q.result;
};
export const get = (s, k) => run(s, 'readonly', o => o.get(k));
export const all = s => run(s, 'readonly', o => o.getAll());
export const put = (s, v) => run(s, 'readwrite', o => o.put(v));
export const del = (s, k) => run(s, 'readwrite', o => o.delete(k));
// Many changes at once, of which either all happen or none: { store: records to put }. `empty` lists the stores to clear first, and
// `gone` holds what to delete: { store: keys }.
export async function change(records, empty = [], gone = {}) {
  const t = (await open).transaction(Object.keys(records), 'readwrite'), end = done(t);
  try {
    for (const s of empty) t.objectStore(s).clear();
    for (const s in gone) for (const k of gone[s]) t.objectStore(s).delete(k);
    for (const s in records) for (const v of records[s]) t.objectStore(s).put(v);
  } catch (e) { end.catch(() => {}); t.abort(); throw e; }
  return end;
}
// Before a test: makes sure that its database is empty.
export async function clearTest() {
  const d = await connect(TEST), t = d.transaction(STORES, 'readwrite'), end = done(t);
  for (const s of STORES) t.objectStore(s).clear();
  await end.finally(() => d.close());
}
// During a test: what the real database holds, as { sets, scans, owned }.
export async function real() {
  const d = await connect(REAL), t = d.transaction(STORES), end = done(t), q = STORES.map(s => t.objectStore(s).getAll());
  await end.finally(() => d.close());
  return Object.fromEntries(STORES.map((s, i) => [s, q[i].result]));
}
