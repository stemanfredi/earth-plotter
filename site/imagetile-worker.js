// Makes the map's tiles of the user's images (imagetiles.js asks), off the page's thread: each a 512 px
// picture of what lies in tile z/x/y, through the image's placement, cut to its crop, encoded as WebP
// (transparent outside it; PNG where WebP cannot be written). Asked { id, sha, rec, m, clip } (m: the
// picture's pixels → the tile's, imagepaint.js) or { cancel: id }; answers { id, data } or { id, error }.
// One tile at a time, the newest first: a pan asks for the tiles now in view while the old ones wait,
// and the map cancels those it no longer needs. Its decoded pieces are kept up to MAX_PIECES.

import { pieceBlob } from './imagestore.js';
import { piecesFor, drawPieces, pieceCache } from './imagepaint.js';

const MAX_PIECES = 32; // decoded pieces, each up to 4 MB
const PX = 512;
const cache = pieceCache(MAX_PIECES);
const queue = new Map(); // id → its ask, waiting
let busy = false;

self.onmessage = ({ data }) => {
  if (data.cancel != null) { queue.delete(data.cancel); return; }
  queue.set(data.id, data);
  run();
};

async function run() {
  if (busy) return;
  busy = true;
  while (queue.size) {
    const id = [...queue.keys()].at(-1), ask = queue.get(id); // the newest
    queue.delete(id);
    try { self.postMessage(...await tile(ask)); } catch (e) { self.postMessage({ id, error: e?.message || String(e) }); }
  }
  busy = false;
}

async function tile({ id, sha, rec, m, clip }) {
  const { l, list } = piecesFor(rec, m, PX, PX);
  const pieces = [];
  for (const [i, j] of list) {
    const bmp = await cache.load(`${sha}/${l}/${i}/${j}`, async () => {
      const b = await pieceBlob(sha, l, i, j);
      if (!b) throw new Error('a piece of the picture is missing from this browser');
      return createImageBitmap(b);
    });
    pieces.push([l, i, j, bmp]);
  }
  const c = new OffscreenCanvas(PX, PX);
  drawPieces(c.getContext('2d'), m, pieces, clip);
  const buf = await (await c.convertToBlob({ type: 'image/webp', quality: 0.9 })).arrayBuffer();
  return [{ id, data: buf }, [buf]];
}
