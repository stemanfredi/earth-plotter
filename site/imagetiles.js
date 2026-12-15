// The user's images drawn (draw/images.js; their pixels: imagestore.js). paint() draws a picture's
// pieces into a canvas through any affine transform, from the level of its pyramid as fine as the
// canvas needs: the map's tiles (image://) and the preview while placing (placemap.js) both draw with it.

import { PIECE, pieceBlob } from './imagestore.js';
import { lru } from './net.js';
import { CIRC } from './geo.js';

const pieces = lru(96); // decoded pieces (each up to 4 MB): what a few screens draw from
const pieceOf = (sha, l, i, j) => pieces(`${sha}/${l}/${i}/${j}`, async () => {
  const b = await pieceBlob(sha, l, i, j);
  if (!b) throw new Error('piece missing');
  return createImageBitmap(b);
});

// Draws the picture (its fingerprint sha, its record rec: imagestore.js) into g, of w × h px, through T
// = [a, b, c, d, e, f] (canvas setTransform's: a picture's pixel x, y at a·x + c·y + e, b·x + d·y + f),
// cut to clip (a polygon in the picture's pixels) if given. Resolves once drawn.
export async function paint(g, w, h, sha, rec, T, clip = null) {
  const [a, b, c, d, e, f] = T, det = a * d - b * c;
  const scale = Math.sqrt(Math.abs(det)); // canvas px per picture px
  const l = Math.max(0, Math.min(rec.levels - 1, Math.floor(Math.log2(1 / scale)))), k = 2 ** l;
  // the canvas's corners in the picture: which pieces it shows
  const inv = ([u, v]) => { const x = u - e, y = v - f; return [(d * x - c * y) / det, (a * y - b * x) / det]; };
  const cs = [[0, 0], [w, 0], [w, h], [0, h]].map(inv);
  const xs = cs.map((p) => p[0]), ys = cs.map((p) => p[1]);
  const lw = Math.ceil(rec.width / k), lh = Math.ceil(rec.height / k);
  const i0 = Math.max(0, Math.floor(Math.min(...xs) / k / PIECE)), i1 = Math.min(Math.ceil(lw / PIECE) - 1, Math.floor(Math.max(...xs) / k / PIECE));
  const j0 = Math.max(0, Math.floor(Math.min(...ys) / k / PIECE)), j1 = Math.min(Math.ceil(lh / PIECE) - 1, Math.floor(Math.max(...ys) / k / PIECE));
  const want = [];
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) want.push([i, j, pieceOf(sha, l, i, j)]);
  const got = await Promise.all(want.map(([i, j, p]) => p.then((bmp) => [i, j, bmp])));
  g.save();
  if (clip) {
    g.setTransform(...T);
    g.beginPath();
    clip.forEach(([x, y], n) => (n ? g.lineTo(x, y) : g.moveTo(x, y)));
    g.closePath();
    g.clip();
  }
  g.imageSmoothingQuality = 'high';
  for (const [i, j, bmp] of got) {
    const x0 = i * PIECE * k, y0 = j * PIECE * k;
    g.setTransform(a * k, b * k, c * k, d * k, e + a * x0 + c * y0, f + b * x0 + d * y0);
    g.drawImage(bmp, 0, 0); // a pixel past its share: under the next piece, no seam between them
  }
  g.restore();
}

// ---- the map's tiles ------------------------------------------------------------------------------
// image://<key>/z/x/y, 512 px: key names what is drawn (show()), a new one each time it changes, so
// that MapLibre never keeps a tile of an older placement
export const TILE_PX = 512;
const shown = new Map(); // key → { sha, rec, fit, clip }
export const show = (key, what) => shown.set(key, what);
export const hide = (key) => shown.delete(key);
const blank = () => ({ data: new ArrayBuffer(0) });

export async function imageTile({ url }) {
  const [, key, z, x, y] = /^image:\/\/([^/]+)\/(\d+)\/(\d+)\/(\d+)$/.exec(url).map((v, i) => (i > 1 ? +v : v));
  const s = shown.get(key);
  if (!s) return blank();
  const res = CIRC / 2 ** z / TILE_PX, X0 = -CIRC / 2 + (x * CIRC) / 2 ** z, Y0 = CIRC / 2 - (y * CIRC) / 2 ** z;
  const { a, b, c, d, e, f } = s.fit;
  // picture px → Web Mercator metres (the fit) → this tile's px (y down)
  const T = [a / res, -d / res, b / res, -e / res, (c - X0) / res, (Y0 - f) / res];
  const cv = new OffscreenCanvas(TILE_PX, TILE_PX), g = cv.getContext('2d');
  await paint(g, TILE_PX, TILE_PX, s.sha, s.rec, T, s.clip);
  return { data: await (await cv.convertToBlob({ type: 'image/png' })).arrayBuffer() };
}
