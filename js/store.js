// Everything is kept on this phone, in IndexedDB. Stores: sets, scans, owned.
const open = new Promise((ok, no) => {
  const r = indexedDB.open('binder', 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('sets', { keyPath: 'code' }); r.result.createObjectStore('scans', { keyPath: 'id' }); r.result.createObjectStore('owned', { keyPath: 'id' }); };
  r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
});
const run = async (store, mode, fn) => {
  const t = (await open).transaction(store, mode), q = fn(t.objectStore(store));
  return new Promise((ok, no) => { t.oncomplete = () => ok(q.result); t.onerror = t.onabort = () => no(t.error?.name === 'QuotaExceededError' ? new Error('Not saved: your phone is out of storage space.') : t.error); });
};
export const get = (s, k) => run(s, 'readonly', o => o.get(k));
export const all = s => run(s, 'readonly', o => o.getAll());
export const put = (s, v) => run(s, 'readwrite', o => o.put(v));
export const del = (s, k) => run(s, 'readwrite', o => o.delete(k));
