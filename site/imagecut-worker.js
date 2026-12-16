// Cuts an image file into the pyramid of pieces imagestore.js keeps, off the page's thread (a scan of
// 250 megapixels takes seconds, and a gigabyte while it is whole). Asked { file }; answers
// { progress: 0–1 } as it goes, then { sha256, width, height } or { error }. An image already held
// (the same fingerprint, cut the way this one cuts) is not cut again.

import { PIECE, CUT, levelsOf, imageRecord, pieceBlob, putPiece, putRecord } from './imagestore.js';

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

self.onmessage = async ({ data: { file } }) => {
  let bmp = null;
  try {
    const bytes = await file.arrayBuffer();
    const sha256 = hex(await crypto.subtle.digest('SHA-256', bytes));
    const had = await imageRecord(sha256);
    if (had?.cut === CUT) { self.postMessage({ sha256, width: had.width, height: had.height }); return; }
    try { bmp = await createImageBitmap(new Blob([bytes], { type: file.type })); } catch { throw new Error('This browser could not read the picture (not an image, or too large for it)'); }
    const { width, height } = bmp, levels = levelsOf(width, height);
    const total = levels.reduce((n, [w, h]) => n + Math.ceil(w / PIECE) * Math.ceil(h / PIECE), 0);
    let made = 0, stored = 0;
    const put = async (l, i, j, c) => {
      const blob = await c.convertToBlob({ type: 'image/jpeg', quality: 0.9 });
      stored += blob.size;
      await putPiece(sha256, l, i, j, blob);
      if (++made % 8 === 0) self.postMessage({ progress: made / total });
    };
    // Canvases drawn on the CPU (willReadFrequently): a GPU's draws from a picture wider than its
    // largest texture (16 384 px), shrunk, came out banded and doubled in a desktop Chrome.
    const canvas = (w, h) => { const c = new OffscreenCanvas(w, h), g = c.getContext('2d', { willReadFrequently: true }); g.imageSmoothingQuality = 'high'; return [c, g]; };
    // a piece: a pixel more than its share right and down (imagetiles.js: drawn turned, pieces would
    // show their seams), its size at level l
    const sizeOf = (l, i, j) => [Math.min(PIECE + 1, levels[l][0] - i * PIECE), Math.min(PIECE + 1, levels[l][1] - j * PIECE)];
    // level 0: the picture's pixels as they are
    for (let j = 0; j * PIECE < height; j++) for (let i = 0; i * PIECE < width; i++) {
      const [pw, ph] = sizeOf(0, i, j), [c, g] = canvas(pw, ph);
      g.drawImage(bmp, i * PIECE, j * PIECE, pw, ph, 0, 0, pw, ph);
      await put(0, i, j, c);
    }
    bmp.close(); bmp = null; // a gigabyte for a large scan: freed before the levels above
    // each next level half the one below, from its pieces (read back, a few rows at a time)
    for (let l = 1; l < levels.length; l++) {
      const [bw, bh] = levels[l - 1], below = new Map(); // 'i j' → the level below's piece, decoded
      const pieceBelow = async (i, j) => { const k = `${i} ${j}`; if (!below.has(k)) below.set(k, await createImageBitmap(await pieceBlob(sha256, l - 1, i, j))); return below.get(k); };
      for (let j = 0; j * PIECE < levels[l][1]; j++) {
        for (let i = 0; i * PIECE < levels[l][0]; i++) {
          const [pw, ph] = sizeOf(l, i, j), x0 = 2 * i * PIECE, y0 = 2 * j * PIECE;
          const sw = Math.min(2 * pw, bw - x0), sh = Math.min(2 * ph, bh - y0), [src, sg] = canvas(sw, sh);
          for (let y = Math.floor(y0 / PIECE); y * PIECE < y0 + sh; y++) for (let x = Math.floor(x0 / PIECE); x * PIECE < x0 + sw; x++) sg.drawImage(await pieceBelow(x, y), x * PIECE - x0, y * PIECE - y0);
          const [c, g] = canvas(pw, ph);
          g.drawImage(src, 0, 0, sw, sh, 0, 0, pw, ph);
          await put(l, i, j, c);
        }
        for (const [k, b] of below) if (+k.split(' ')[1] < 2 * (j + 1)) { b.close(); below.delete(k); } // rows the next row does not read
      }
      for (const b of below.values()) b.close();
    }
    await putRecord({ sha256, width, height, levels: levels.length, bytes: file.size, stored, cut: CUT, name: file.name });
    self.postMessage({ sha256, width, height });
  } catch (e) {
    self.postMessage({ error: e?.message || String(e) });
  } finally { bmp?.close(); }
};
