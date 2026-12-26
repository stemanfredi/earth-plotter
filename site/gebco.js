// GEBCO 2026 for the map: its grids of 15″ cells, published as multiscale Zarr stores (tools/gebco.mjs
// builds them, catalog.js says where), sampled at a tile's pixel centres. Each zoom reads the
// coarsest level whose cells are no larger than its pixels (level 0, GEBCO's own cells, from zoom 8
// up). Chunks (512 × 512 cells, about 2° at level 0) are shared by many neighbouring tiles: the
// latest are kept.
//   gebcoTile   the sea's depths for the elevation tiles (clip.js): a cubic B-spline over 4 × 4 cells,
//               in floating point, so no precision is lost however far the map zooms in, and
//               isobaths curve through GEBCO's whole metres instead of breaking at its cells (a
//               straight-line interpolation left a wave one cell long on flat shelves); the
//               spline barely moves anything smaller than a cell, below what the data resolves.
//               Two blends from the one pass: raw, over every cell, what inland water is classified
//               from; sea, over the water cells only, the sea's drawn depths: a land cell beside the
//               shore (tens of metres up) no longer pulls the water next to it shallower over a
//               cell's width. Where water holds less than WATER_FULL of the weights (the OSM sea
//               beyond GEBCO's coast: a harbour basin it calls land), its depth is divided by
//               WATER_FULL instead, so it fades to the shore over about a cell: divided by its own
//               weight, a single water cell at the window's edge drew its whole depth at once, and
//               every isobath down to it on one line (the port of La Spezia: 0 to 33 m in 50 m).
//               Where it holds less than SHORE of them, about a cell beyond the grid's water, no depth at
//               all (0 or more): farther than that it is not this water's shore. The share is as smooth as
//               the depths, so the edge is a curve, not the corners of cells
//   how each depth drawn was obtained: origin.js
import { openStore } from './zarr.js';
import { latOf, tileBounds, TILE } from './geo.js';
import { fetchBytes, lru } from './net.js';
import { GEBCO, EMODNET, EMODNET_AREA } from './catalog.js';

const SIZE = TILE, CELL = 15 / 3600, KEEP = 96, WATER_FULL = 0.5, SHORE = 0.02; // KEEP: chunks kept of each store (512 kB each at most): a zoomed-out view's, and its neighbours'


const stores = lru(Infinity);
// a store, the map's and the GIS export's (values.js): every chunk of it is written (tools/gebco.mjs),
// so one the host has not got is a failure (a broken upload), never the fill value read as the deepest sea
export const gebcoStore = (url) => stores(url, () => openStore(url, async (u) => { const b = await fetchBytes(u); if (!b) throw new Error(`Depths: ${new URL(u).pathname.slice(1)} is missing`); return b; })); // named with its store: GEBCO's or EMODnet's

// an array's grid, as its finest level says: level 0's cell size, its north-west corner, levels, whether it goes round
// the world (GEBCO's store says none of it: 15″ cells from 90° N, 180° W). Each array its own: of one store
// some have every level, some the first alone, some all but it (origin.js)
const grids = new Map();
export function gridOf(s, url, variable) {
  const key = `${url} ${variable}`;
  if (!grids.has(key)) {
    let first = 0; // the finest level it has: shares start at 1 (origin.js)
    while (first < 24 && !s.meta(`${first}/${variable}`)) first++;
    const { attrs: a, shape } = s.meta(`${first}/${variable}`), cell = (a.cell_size_degrees ?? CELL * 2 ** first) / 2 ** first;
    let levels = first;
    while (s.meta(`${levels}/${variable}`)) levels++;
    grids.set(key, { cell, north: a.north ?? 90, west: a.west ?? -180, levels, global: Math.abs(shape[1] * 2 ** first * cell - 360) < cell });
  }
  return grids.get(key);
}
// the level for tiles of zoom z: the coarsest whose cells are no larger than the tile's pixels
export const levelFor = (z, g) => Math.max(0, Math.min(g.levels - 1, Math.floor(Math.log2(360 / (SIZE * 2 ** z) / g.cell))));

// how wide a cell of the grid drawn there is in tile z/x/y, in its pixels (west to east): two at least, as wide as they come where a coarser level is read (clip.js readAt)
export const cellPixels = (z, x, y, grid = null) => Math.max(2, ((grid !== 'gebco' && tileIn(z, x, y) ? CELL / 4 : CELL) * SIZE * 2 ** z) / 360);

// Where EMODnet's grid is read (catalog.js EMODNET_AREA). inside: how far inside the area a point is,
// in degrees (the deepest it is in any one box; 0 or less outside). Within EDGE of the area's edge the
// two grids are blended, from GEBCO's at the edge to EMODnet's, so that no line breaks there
export const EDGE = 0.25;
export const inside = (lon, lat) => Math.max(...EMODNET_AREA.map(([w, s, e, n]) => Math.min(lon - w, e - lon, lat - s, n - lat)));
// a tile against the area: 0 beyond it, 1 EDGE inside it or more all over, else 0.5 (to ask per pixel);
// margin: with that many pixels round it
export function tileIn(z, x, y, margin = 0) {
  const m = margin / SIZE, [w, , , n] = tileBounds(z, x - m, y - m), [, s, e] = tileBounds(z, x + m, y + m);
  if (EMODNET_AREA.some(([bw, bs, be, bn]) => w >= bw + EDGE && e <= be - EDGE && s >= bs + EDGE && n <= bn - EDGE)) return 1;
  return EMODNET_AREA.some(([bw, bs, be, bn]) => w < be && e > bw && s < bn && n > bs) ? 0.5 : 0;
}
// each pixel of a tile on the area's edge: (i, j) → how far inside, in EDGEs (1 or more: EMODnet's alone)
export function pixelIn(z, x, y) {
  const N = 2 ** z, latAt = (j) => latOf((y + (j + 0.5) / SIZE) / N), lats = Float64Array.from({ length: SIZE }, (_, j) => latAt(j));
  return (i, j) => inside(((x + (i + 0.5) / SIZE) / N) * 360 - 180, lats[j] ?? latAt(j)) / EDGE; // (a pixel round the tile too: gridTile's margin)
}
// `store level/row.col` → promise of the chunk's cells, kept store by store: a view in European seas
// reads two grids, and one's chunks would push the other's out within the view
const kept = new Map();
const chunks = (key, make) => { const url = key.slice(0, key.indexOf(' ')); if (!kept.has(url)) kept.set(url, lru(KEEP)); return kept.get(url)(key, make); };

// a grid's cells at level k, rows r0…r1 and columns c0…c1, as one block (row-major, scaled), copied from
// their chunks once, so that sampling it is plain indexing. Beyond the world's grid it goes round the
// antimeridian and stops at the poles; NaN beyond a regional one
export async function blockOf(url, variable, k, r0, r1, c0, c1) {
  const s = await gebcoStore(url), g = gridOf(s, url, variable), name = `${k}/${variable}`, meta = s.meta(name), [H, W] = meta.shape, [CH, CW] = meta.chunks, scale = meta.attrs.scale_factor ?? 1;
  // a cell's place, or −1 beyond a regional grid
  const colAt = (c) => (g.global ? ((c % W) + W) % W : c >= 0 && c < W ? c : -1);
  const rowAt = (r) => (g.global ? Math.min(H - 1, Math.max(0, r)) : r >= 0 && r < H ? r : -1);
  // the chunks those cells are in, fetched together
  const need = new Map(), chunkCols = new Set(), chunkRows = new Set();
  for (let c = c0; c <= c1; c++) if (colAt(c) >= 0) chunkCols.add(Math.floor(colAt(c) / CW)); // a tile spans a few hundred cells at most
  for (let r = r0; r <= r1; r++) if (rowAt(r) >= 0) chunkRows.add(Math.floor(rowAt(r) / CH));
  for (const cr of chunkRows) for (const cc of chunkCols) { const key = `${url} ${name}/${cr}.${cc}`; need.set(key, chunks(key, () => s.chunk(name, [cr, cc]))); }
  const got = new Map(await Promise.all([...need].map(async ([key, p]) => [key, await p])));
  const ww = c1 - c0 + 1, wh = r1 - r0 + 1, win = new Float32Array(ww * wh).fill(NaN);
  const colChunk = new Int32Array(ww), colOff = new Int32Array(ww);
  for (let x = 0; x < ww; x++) { const c = colAt(c0 + x); colChunk[x] = c < 0 ? -1 : Math.floor(c / CW); colOff[x] = c % CW; }
  for (let y = 0; y < wh; y++) {
    const r = rowAt(r0 + y);
    if (r < 0) continue;
    const cr = Math.floor(r / CH), ro = (r % CH) * CW;
    let cc = -1, block = null;
    for (let x = 0; x < ww; x++) {
      if (colChunk[x] < 0) continue;
      if (colChunk[x] !== cc) { cc = colChunk[x]; block = got.get(`${url} ${name}/${cr}.${cc}`); } // a new chunk: a few times a row
      win[y * ww + x] = block[ro + colOff[x]] * scale;
    }
  }
  return win;
}

// a grid's values at the pixel centres of 256 px Web Mercator tile z/x/y, row-major, north up:
// each pixel its cell's own value (nearest: codes, shares), or smoothly interpolated (a cubic B-spline), as
// { raw, sea }: over every cell, and over the cells below sea level alone where any is (exported
// for the unit tests). margin: that many pixels more on every side; at: the zoom whose level is read (clip.js readAt)
export async function gridTile(url, variable, z, x, y, nearest, margin = 0, at = z) {
  const s = await gebcoStore(url), g = gridOf(s, url, variable), k = levelFor(at, g), cs = g.cell * 2 ** k, n = 2 ** z, side = SIZE + 2 * margin;
  // each pixel centre's place in the grid, in cells (0.5 off a cell's corner is its centre)
  const col = Float64Array.from({ length: side }, (_, i) => (((x + (i - margin + 0.5) / SIZE) / n) * 360 - 180 - g.west) / cs - 0.5);
  const row = Float64Array.from({ length: side }, (_, j) => (g.north - latOf((y + (j - margin + 0.5) / SIZE) / n)) / cs - 0.5);
  const r0 = Math.floor(row[0]) - 1, r1 = Math.floor(row[side - 1]) + 2;
  const c0 = Math.floor(col[0]) - 1, c1 = Math.floor(col[side - 1]) + 2;
  const ww = c1 - c0 + 1, win = await blockOf(url, variable, k, r0, r1, c0, c1);
  if (nearest) {
    const own = new Float32Array(side * side);
    for (let j = 0; j < side; j++) for (let i = 0, o = (Math.round(row[j]) - r0) * ww - c0; i < side; i++) own[j * side + i] = win[o + Math.round(col[i])];
    return own;
  }
  const out = new Float32Array(side * side);
  const seaOut = new Float32Array(side * side);
  // cubic B-spline weights of the four cells around t ∈ [0, 1): the columns' once for the tile
  const bs = (t, w, o) => { const t2 = t * t, t3 = t2 * t; w[o] = (1 - t) ** 3 / 6; w[o + 1] = (3 * t3 - 6 * t2 + 4) / 6; w[o + 2] = (-3 * t3 + 3 * t2 + 3 * t + 1) / 6; w[o + 3] = t3 / 6; };
  const wc = new Float64Array(side * 4), cx = new Int32Array(side), wr = new Float64Array(4);
  for (let i = 0; i < side; i++) { const ca = Math.floor(col[i]); cx[i] = ca - 1 - c0; bs(col[i] - ca, wc, i * 4); }
  for (let j = 0; j < side; j++) {
    const ra = Math.floor(row[j]);
    bs(row[j] - ra, wr, 0);
    const rows4 = [0, 1, 2, 3].map((a) => (ra - 1 + a - r0) * ww);
    for (let i = 0; i < side; i++) {
      const x = cx[i], o = i * 4;
      let sum = 0, sea = 0, ws = 0;
      for (let a = 0; a < 4; a++) {
        const b = rows4[a] + x;
        for (let k = 0; k < 4; k++) {
          const v = win[b + k], w = wr[a] * wc[o + k];
          sum += w * v;
          if (v < 0) { sea += w * v; ws += w; }
        }
      }
      out[j * side + i] = sum;
      seaOut[j * side + i] = ws >= SHORE ? sea / Math.max(ws, WATER_FULL) : Math.max(0, sum);
    }
  }
  return { raw: out, sea: seaOut };
}

// GEBCO's metres at the pixel centres of tile z/x/y, { raw, sea } as above; rejects if the store cannot be
// read (the tile fails, as any tile does: the map reports it)
export const gebcoTile = (z, x, y, margin, at) => gridTile(GEBCO, 'elevation', z, x, y, false, margin, at);
// the sea's depths drawn there: EMODnet's over its area (tools/emodnet.mjs: its grid whole, 1/16′ cells),
// GEBCO's beyond. On the area's edge the two are blended (above); a pixel whose cells reach beyond
// EMODnet's grid is GEBCO's. Inside the area GEBCO's grid is not read at all: its chunks, which hold the
// land's heights too, were 7 of the first view's 10 MB
export async function seaTile(z, x, y, margin = 0, at = z) {
  const where = tileIn(z, x, y, margin), side = SIZE + 2 * margin, gebco = () => gebcoTile(z, x, y, margin, at).then((g) => g.sea);
  if (!where) return gebco();
  // EMODnet's store not to be opened at all (the network's own failure, not the host's answer) where
  // GEBCO's tile is read, from the same host: an offline area saved before EMODnet's grid was read,
  // which keeps GEBCO's alone. (A chunk of a store that opened failing is a tile failed, asked again.) Drawn from those, rather than nothing; a click there names no grid (app.js)
  const [m, g] = await Promise.all([gebcoStore(EMODNET).then(() => gridTile(EMODNET, 'elevation', z, x, y, false, margin, at), (e) => { if (e instanceof TypeError) return null; throw e; }), where < 1 ? gebco() : null]);
  if (!m) return g ?? gebco();
  if (!g) return m.sea;
  const t = pixelIn(z, x, y);
  for (let j = 0, p = 0; j < side; j++) {
    for (let i = 0; i < side; i++, p++) {
      if (Number.isNaN(m.raw[p])) { m.sea[p] = g[p]; continue; }
      const k = Math.max(0, t(i - margin, j - margin));
      if (k < 1 && m.sea[p] < 0 && g[p] < 0) m.sea[p] = k * m.sea[p] + (1 - k) * g[p];
      else if (k === 0) m.sea[p] = g[p];
    }
  }
  return m.sea;
}
