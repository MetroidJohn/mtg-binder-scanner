// Everything is kept on this phone, in IndexedDB. Stores: sets, scans, owned.
const open = new Promise((ok, no) => {
  const r = indexedDB.open('binder', 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('sets', { keyPath: 'code' }); r.result.createObjectStore('scans', { keyPath: 'id' }); r.result.createObjectStore('owned', { keyPath: 'id' }); };
  r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
});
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
// Many changes at once, of which either all happen or none: { store: records to put }. `empty` lists the stores to clear first.
export async function change(records, empty = []) {
  const t = (await open).transaction(Object.keys(records), 'readwrite'), end = done(t);
  try {
    for (const s of empty) t.objectStore(s).clear();
    for (const s in records) for (const v of records[s]) t.objectStore(s).put(v);
  } catch (e) { end.catch(() => {}); t.abort(); throw e; }
  return end;
}
