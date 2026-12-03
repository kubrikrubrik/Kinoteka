// Локальное хранилище на устройстве (IndexedDB). Если браузер его не даёт
// (например, приватный режим), работаем в памяти и честно сообщаем об этом.
const NAME = 'cinema';
const VERSION = 2;
const STORES = ['kv', 'cache', 'cacheTimes'];
let dbPromise = null;
const memory = new Map(STORES.map((s) => [s, new Map()]));
export let persistent = true;

function open() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    let req;
    try { req = indexedDB.open(NAME, VERSION); } catch { persistent = false; resolve(null); return; }
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const s of STORES) if (!db.objectStoreNames.contains(s)) db.createObjectStore(s);
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
    req.onerror = () => { persistent = false; resolve(null); };
    req.onblocked = () => { /* другая вкладка держит старую версию — подождём */ };
  });
  return dbPromise;
}

function tx(db, store, mode, fn) {
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    let result;
    Promise.resolve(fn(s)).then((r) => { result = r; });
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}
const wrap = (req) => new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });

export async function get(store, key) {
  const db = await open();
  if (!db) return memory.get(store).get(key);
  try {
    let out;
    await tx(db, store, 'readonly', async (s) => { out = await wrap(s.get(key)); });
    return out;
  } catch { return memory.get(store).get(key); }
}

export async function set(store, key, value) {
  memory.get(store).set(key, value);
  const db = await open();
  if (!db) return;
  try { await tx(db, store, 'readwrite', (s) => { s.put(value, key); }); }
  catch (e) { console.warn('IndexedDB: запись не удалась', e); }
}

export async function del(store, key) {
  memory.get(store).delete(key);
  const db = await open();
  if (!db) return;
  try { await tx(db, store, 'readwrite', (s) => { s.delete(key); }); } catch { /* ignore */ }
}

export async function entries(store) {
  const db = await open();
  if (!db) return [...memory.get(store).entries()];
  const out = [];
  await tx(db, store, 'readonly', (s) => new Promise((resolve) => {
    const req = s.openCursor();
    req.onsuccess = () => {
      const c = req.result;
      if (!c) { resolve(); return; }
      out.push([c.key, c.value]);
      c.continue();
    };
    req.onerror = () => resolve();
  }));
  return out;
}

export async function clear(store) {
  memory.get(store).clear();
  const db = await open();
  if (!db) return;
  try { await tx(db, store, 'readwrite', (s) => { s.clear(); }); } catch { /* ignore */ }
}

// Кэш ответов TMDB с отметкой времени и обрезкой старых записей.
export async function cacheGet(key) { return get('cache', key); }
export async function cachePut(key, value) {
  await set('cache', key, value);
  await set('cacheTimes', key, Date.now());
}
export async function cacheTrim(max = 1200) {
  const times = await entries('cacheTimes');
  if (times.length <= max) return 0;
  times.sort((a, b) => a[1] - b[1]);
  const drop = times.slice(0, times.length - max);
  for (const [k] of drop) { await del('cache', k); await del('cacheTimes', k); }
  return drop.length;
}
