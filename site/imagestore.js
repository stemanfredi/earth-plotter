// The pixels of the user's images (draw/images.js), kept in this browser only (IndexedDB), never sent:
// each image cut once (imagecut-worker.js) into a pyramid of pieces, PIECE px square at most, level
// 0 the picture as it is, each next level half as large, up to the one that is a single piece. An
// image is known by its file's SHA-256, so a drawing finds it again in any drawing of this browser.
// Its record ({ sha256, width, height, levels }) is written after its pieces: a cut broken off midway
// leaves no image (its pieces are written over by the next).

export const PIECE = 1024;
export const CUT = 2; // how pieces are cut: an image cut another way (an older page's) is cut again
const DB = 'earthplotter-images';

let opened = null;
function db() {
  opened ??= new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('images', { keyPath: 'sha256' }); r.result.createObjectStore('pieces'); };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => { opened = null; reject(r.error); };
  });
  return opened;
}
const done = (r) => new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
async function tx(stores, mode, fn) {
  const t = (await db()).transaction(stores, mode), out = fn(t);
  await new Promise((resolve, reject) => { t.oncomplete = resolve; t.onerror = t.onabort = () => reject(t.error ?? new Error('storage refused')); });
  return out;
}

const pieceKey = (sha, l, i, j) => `${sha}/${l}/${i}/${j}`;
// the levels' sizes: [[width, height], …], level 0 the picture's
export function levelsOf(width, height) {
  const out = [[width, height]];
  while (Math.max(...out.at(-1)) > PIECE) { const [w, h] = out.at(-1); out.push([Math.ceil(w / 2), Math.ceil(h / 2)]); }
  return out;
}

// an image's record, or undefined when this browser does not hold it (or holds it cut another way)
export const imageRecord = async (sha) => { const r = await done((await db()).transaction('images').objectStore('images').get(sha)); return r?.cut === CUT ? r : undefined; };
// piece i, j (column, row) of level l, as a Blob
export const pieceBlob = async (sha, l, i, j) => done((await db()).transaction('pieces').objectStore('pieces').get(pieceKey(sha, l, i, j)));
export const putPiece = (sha, l, i, j, blob) => tx('pieces', 'readwrite', (t) => t.objectStore('pieces').put(blob, pieceKey(sha, l, i, j)));
export const putRecord = (rec) => tx('images', 'readwrite', (t) => t.objectStore('images').put(rec));
// an image and its pieces gone from this browser
export const forget = (sha) => tx(['images', 'pieces'], 'readwrite', (t) => {
  t.objectStore('images').delete(sha);
  t.objectStore('pieces').delete(IDBKeyRange.bound(`${sha}/`, `${sha}/￿`));
});
// every image held, cut as this page cuts (CUT): [{ sha256, width, height, levels, bytes, stored }], stored
// the bytes its pieces take (counted once, then kept in its record)
export async function records() {
  const all = (await done((await db()).transaction('images').objectStore('images').getAll())).filter((r) => r.cut === CUT);
  for (const r of all) if (r.stored == null) { r.stored = await storedBytes(r.sha256); await putRecord(r); }
  return all;
}
async function storedBytes(sha) {
  let n = 0;
  await new Promise((resolve, reject) => {
    const q = db().then((d) => d.transaction('pieces').objectStore('pieces').openCursor(IDBKeyRange.bound(`${sha}/`, `${sha}/\uffff`)));
    q.then((r) => { r.onsuccess = () => { const c = r.result; if (!c) { resolve(); return; } n += c.value?.size ?? 0; c.continue(); }; r.onerror = () => reject(r.error); }, reject);
  });
  return n;
}
// what the browser lets the page keep: { used, quota } bytes, and whether it keeps it however short of
// space it runs (persisted); nulls where it does not say
export async function storageState() {
  const est = await navigator.storage?.estimate?.().catch(() => null), persisted = await navigator.storage?.persisted?.().catch(() => null);
  return { used: est?.usage ?? null, quota: est?.quota ?? null, persisted: persisted ?? null };
}
