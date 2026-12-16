// Draws one of the user's pictures (its pieces: imagestore.js) into a 2D canvas through any placement:
// T, a 3 × 3 matrix taking the picture's pixels to the canvas's (row by row; an affine when its last
// row is 0 0 1, else a perspective). From the level of its pyramid as fine as the canvas needs. Used by
// the map's tiles (imagetile-worker.js) and by the picture shown while it is placed (draw/placemap.js).
// No DOM: it runs in workers.
//
// A canvas draws affines only. A perspective is drawn in cells, each with the affine that matches it at
// the cell's middle, the cells split until that affine is off by under a quarter of a canvas pixel at
// their corners (cellsOf); each cell, as each piece, a pixel larger than its share, so that no seam shows.

import { PIECE } from './imagestore.js';

export const MAX_MISS = 0.25; // canvas px: how far a cell's affine may be from the perspective at its corners
const MIN_CELL = 8; // level px: a cell is not split below this

export const mul3 = (a, b) => [0, 1, 2].flatMap((r) => [0, 1, 2].map((c) => a[3 * r] * b[c] + a[3 * r + 1] * b[3 + c] + a[3 * r + 2] * b[6 + c]));
export function invert3(m) {
  const [a, b, c, d, e, f, g, h, i] = m, A = e * i - f * h, B = f * g - d * i, C = d * h - e * g, det = a * A + b * B + c * C;
  return [A, c * h - b * i, b * f - c * e, B, a * i - c * g, c * d - a * f, C, b * g - a * h, a * e - b * d].map((v) => v / det);
}
export const apply3 = (m, [x, y]) => { const w = m[6] * x + m[7] * y + m[8]; return [(m[0] * x + m[1] * y + m[2]) / w, (m[3] * x + m[4] * y + m[5]) / w]; };
export const isAffine = (m) => m[6] === 0 && m[7] === 0;
// a placement (draw/images.js: { kind, a…f } or { kind, h }) as a matrix
export const matrixOf = (t) => (t.kind === 'perspective' ? [...t.h] : [t.a, t.b, t.c, t.d, t.e, t.f, 0, 0, 1]);
// the affine that matches m at p (its value and its derivatives there), as a matrix
export function tangent(m, [x, y]) {
  const w = m[6] * x + m[7] * y + m[8], [u, v] = apply3(m, [x, y]);
  const a = (m[0] - u * m[6]) / w, b = (m[1] - u * m[7]) / w, d = (m[3] - v * m[6]) / w, e = (m[4] - v * m[7]) / w;
  return [a, b, u - a * x - b * y, d, e, v - d * x - e * y, 0, 0, 1];
}
// canvas px per picture px at p: the geometric mean of a pixel's sides there
const scaleAt = (m, p) => { const t = tangent(m, p); return Math.sqrt(Math.abs(t[0] * t[4] - t[1] * t[3])); };

// The cells a box of the picture [x0, y0, x1, y1] is drawn in through m: [{ box, t }], t each one's affine
// (its tangent at its middle), split in four until it is off by under MAX_MISS at the box's corners
export function cellsOf(m, box, minSide = MIN_CELL) {
  if (isAffine(m)) return [{ box, t: m }];
  const out = [], walk = ([x0, y0, x1, y1]) => {
    const t = tangent(m, [(x0 + x1) / 2, (y0 + y1) / 2]);
    const off = Math.max(...[[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map((p) => { const [a, b] = apply3(m, p), [c, d] = apply3(t, p); return Math.hypot(a - c, b - d); }));
    if (off <= MAX_MISS || x1 - x0 <= minSide || y1 - y0 <= minSide) { out.push({ box: [x0, y0, x1, y1], t }); return; }
    const mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
    for (const b of [[x0, y0, mx, my], [mx, y0, x1, my], [x0, my, mx, y1], [mx, my, x1, y1]]) walk(b);
  };
  walk(box);
  return out;
}

// What the canvas (w × h px) shows of the picture through m: the level drawn from, and its pieces
// [[i, j]] (rec: the picture's record, imagestore.js)
export function piecesFor(rec, m, w, h) {
  const inv = invert3(m), pts = [[0, 0], [w, 0], [w, h], [0, h], [w / 2, h / 2]].map((p) => apply3(inv, p));
  const fine = pts.every((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]));
  // the scale where the canvas's middle shows the picture (inside it): the level as fine as that needs
  const mid = fine ? [Math.max(0, Math.min(rec.width, pts[4][0])), Math.max(0, Math.min(rec.height, pts[4][1]))] : [rec.width / 2, rec.height / 2];
  const l = Math.max(0, Math.min(rec.levels - 1, Math.floor(Math.log2(1 / scaleAt(m, mid))))), k = 2 ** l;
  const xs = fine ? pts.slice(0, 4).map((p) => p[0]) : [0, rec.width], ys = fine ? pts.slice(0, 4).map((p) => p[1]) : [0, rec.height];
  const cols = Math.ceil(Math.ceil(rec.width / k) / PIECE), rows = Math.ceil(Math.ceil(rec.height / k) / PIECE);
  const i0 = Math.max(0, Math.floor(Math.min(...xs) / k / PIECE)), i1 = Math.min(cols - 1, Math.floor(Math.max(...xs) / k / PIECE));
  const j0 = Math.max(0, Math.floor(Math.min(...ys) / k / PIECE)), j1 = Math.min(rows - 1, Math.floor(Math.max(...ys) / k / PIECE));
  const list = [];
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) list.push([i, j]);
  return { l, list };
}

// Draws the pieces given ([[l, i, j, bitmap]], coarser levels first: what is finer goes over them) into g
// through m, cut to clip (a polygon in the picture's pixels) if given.
export function drawPieces(g, m, pieces, clip = null) {
  g.save();
  if (clip) {
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.beginPath();
    clip.forEach((p, n) => { const [x, y] = apply3(m, p); if (n) g.lineTo(x, y); else g.moveTo(x, y); }); // a straight edge stays straight in perspective too
    g.closePath();
    g.clip();
  }
  g.imageSmoothingQuality = 'high';
  for (const [l, i, j, bmp] of pieces) {
    const k = 2 ** l, x0 = i * PIECE * k, y0 = j * PIECE * k;
    // piece px → picture px: x0 + k·u
    for (const { box, t } of cellsOf(m, [x0, y0, x0 + bmp.width * k, y0 + bmp.height * k], MIN_CELL * k)) {
      g.setTransform(t[0] * k, t[3] * k, t[1] * k, t[4] * k, t[2] + t[0] * x0 + t[1] * y0, t[5] + t[3] * x0 + t[4] * y0);
      if (box[0] === x0 && box[1] === y0 && box[2] === x0 + bmp.width * k && box[3] === y0 + bmp.height * k) { g.drawImage(bmp, 0, 0); continue; } // the whole piece, as it is
      // the cell's part of the piece, a pixel more right and down
      const sx = Math.floor((box[0] - x0) / k), sy = Math.floor((box[1] - y0) / k);
      const sw = Math.min(bmp.width - sx, Math.ceil((box[2] - x0) / k) - sx + 1), sh = Math.min(bmp.height - sy, Math.ceil((box[3] - y0) / k) - sy + 1);
      if (sw > 0 && sh > 0) g.drawImage(bmp, sx, sy, sw, sh, sx, sy, sw, sh);
    }
  }
  g.restore();
}

// A cache of decoded pieces, the least used dropped past max: get(key) → bitmap or undefined; load(key,
// make) once; a dropped bitmap is closed (none is held while being drawn: drawing is synchronous)
export function pieceCache(max) {
  const m = new Map(), loading = new Map();
  const touch = (k) => { const v = m.get(k); m.delete(k); m.set(k, v); return v; };
  return {
    get: (k) => (m.has(k) ? touch(k) : undefined),
    load(k, make) {
      if (m.has(k)) return Promise.resolve(touch(k));
      if (!loading.has(k)) loading.set(k, make().then((v) => { m.set(k, v); while (m.size > max) { const [old, bmp] = m.entries().next().value; m.delete(old); bmp?.close?.(); } return v; }).finally(() => loading.delete(k)));
      return loading.get(k);
    },
    get size() { return m.size; },
  };
}
