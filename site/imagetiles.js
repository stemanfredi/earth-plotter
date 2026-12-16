// The map's tiles of the user's images (draw/images.js; their pixels: imagestore.js), image://<key>/z/x/y,
// 512 px on the map, made of 1024: key names what is drawn (show()), a new one each time its placement or
// crop changes, so that MapLibre never keeps a tile of an older one. Each tile is made by one of two workers
// (imagetile-worker.js), off the page's thread; one the map no longer needs (panned past) is cancelled.

import { CIRC } from './geo.js';
import { matrixOf, mul3 } from './imagepaint.js';

export const TILE_PX = 512; // a tile's size on the map
// a tile's pixels: twice its size each way, so that a tile shown enlarged (between two zooms the map
// stretches it up to 1.4 times) or on a screen of two pixels a point stays as sharp as the picture is
export const RENDER_PX = 2 * TILE_PX;
const shown = new Map(); // key → { sha, rec, fit (a placement, draw/images.js), clip }
export const show = (key, what) => shown.set(key, what);
export const hide = (key) => shown.delete(key);
const blank = () => ({ data: new ArrayBuffer(0) });

const WORKERS = 2;
const workers = [], waiting = new Map(); // id → { resolve, reject }
let next = 0;
function worker(n) {
  if (!workers[n]) {
    const w = new Worker(new URL('./imagetile-worker.js', import.meta.url), { type: 'module' });
    w.onmessage = ({ data }) => { const p = waiting.get(data.id); if (!p) return; waiting.delete(data.id); if (data.error) p.reject(new Error(data.error)); else p.resolve(data.data); };
    w.onerror = (e) => { for (const [id, p] of waiting) if (p.n === n) { waiting.delete(id); p.reject(new Error(e.message || 'tile worker failed')); } workers[n] = null; };
    workers[n] = w;
  }
  return workers[n];
}

// picture px → Web Mercator metres (its placement) → tile z/x/y's px (y down), px a side
export function tileMatrix(fit, z, x, y, px = RENDER_PX) {
  const res = CIRC / 2 ** z / px, X0 = -CIRC / 2 + (x * CIRC) / 2 ** z, Y0 = CIRC / 2 - (y * CIRC) / 2 ** z;
  return mul3([1 / res, 0, -X0 / res, 0, -1 / res, Y0 / res, 0, 0, 1], matrixOf(fit));
}

export function imageTile({ url }, abortController) {
  const [, key, z, x, y] = /^image:\/\/([^/]+)\/(\d+)\/(\d+)\/(\d+)$/.exec(url).map((v, i) => (i > 1 ? +v : v));
  const s = shown.get(key);
  if (!s) return Promise.resolve(blank());
  const id = next++, n = id % WORKERS, w = worker(n);
  return new Promise((resolve, reject) => {
    waiting.set(id, { n, resolve: (data) => resolve({ data }), reject });
    abortController?.signal.addEventListener('abort', () => { if (waiting.delete(id)) { w.postMessage({ cancel: id }); reject(new DOMException('aborted', 'AbortError')); } });
    w.postMessage({ id, sha: s.sha, rec: s.rec, m: tileMatrix(s.fit, z, x, y), clip: s.clip, px: RENDER_PX });
  });
}
