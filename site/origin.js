// How the depth drawn at each place was obtained, by its publisher's own account: what the isobaths'
// solid and broken stretches, the layer Only what was measured and a click say.
// Read from two stores beside the depths (catalog.js ORIGIN, tools/origin.mjs), on the same cells and levels: the share, in
// per cent, of each cell's water that was measured, estimated, or read from a satellite image; what is left
// is not stated; −1 no water. Every level's shares are counted on the grid's original cells: a vote of the
// level below, then of that one, called a sea with one estimated column in nine wholly estimated four
// levels up. At level 0 a cell is wholly one thing, and what the stores have is its class (EMODnet's: with whose the depth is), or GEBCO's type
// code, in the depths' own folder. No information is never "measured": a place the store has no water at is not; a store that
// cannot be opened gives null, and whoever asked says that it was not read.
//   shareTile    a share at the pixels of a tile, of the grid the depth there is drawn from
//   ownWater     where the grid's own cells are water (a lagoon whose depth it knows): by the same stores
//   borrowed     where the depth in EMODnet's area is GEBCO's
//   classAt      how the depth at one place was obtained, and whose it is (a click)
//   ownCells     the files a click in a tile reads of it
//   viewShares   the shares over a view (the legend)
import { gebcoStore, gridOf, gridTile, levelFor, blockOf, inside, tileIn, pixelIn, cellPixels, EDGE } from './gebco.js';
import { GEBCO_TID, ORIGIN, MEASURED, SATELLITE, ESTIMATED, GEBCOS, DEM_SEA_MAX, classOfCode } from './catalog.js';
import { windowMean } from './isobaths.js';
import { latOf, tileXY, tileBounds, TILE, D2R } from './geo.js';

// whether a store opens: not (the network's own failure, not the host's answer) in an offline area saved
// before the page read it, which then says nothing of how its depths are known, rather than fail their tiles
const opens = (url) => gebcoStore(url).then(() => true, (e) => { if (e instanceof TypeError) return false; throw e; });

// each publisher's store: the array of its cells at level 0, and a value's class there
const CELLS = { emodnet: { url: ORIGIN.emodnet, name: 'class', classOf: (v) => (v > GEBCOS ? v - GEBCOS : v || 0) }, gebco: { url: GEBCO_TID, name: 'tid', classOf: classOfCode } };
const KIND_CLASS = { measured: MEASURED, estimated: ESTIMATED, satellite: SATELLITE };
// a publisher's shares of a kind at a tile's pixels, as gridTile reads them: from its cells where those are what the zoom asks for
async function sharesOf(by, kind, z, x, y, margin, at) {
  const { url, name, classOf } = CELLS[by], s = await gebcoStore(url), fine = levelFor(at, { ...gridOf(s, url, name), levels: 2 }) === 0;
  if (!fine) return gridTile(ORIGIN[by], kind, z, x, y, true, margin, at);
  return (await gridTile(url, name, z, x, y, true, margin, 24)).map((v) => { const c = classOf(v); return c ? 100 * (c === KIND_CLASS[kind]) : -1; });
}

// kind ('measured', 'estimated', 'satellite') over tile z/x/y and margin pixels round it, at the level of zoom `at` (gebco.js gridTile). The store is
// the one of the grid drawn: EMODnet's in its area (grid 'gebco': nowhere); on the area's edge, where the
// two depths are blended, that of the one that weighs more. null: a store it needs cannot be opened
export async function shareTile(kind, z, x, y, grid = null, margin = 0, at = z) {
  const where = grid === 'gebco' ? 0 : tileIn(z, x, y, margin), side = TILE + 2 * margin;
  const read = async (by) => (await opens(ORIGIN[by]) ? sharesOf(by, kind, z, x, y, margin, at) : null);
  const [own, world] = await Promise.all([where ? read('emodnet') : null, where < 1 ? read('gebco') : null]);
  if ((where && !own) || (where < 1 && !world)) return null;
  if (!world || !own) return own ?? world;
  const t = pixelIn(z, x, y);
  for (let j = 0, p = 0; j < side; j++) for (let i = 0; i < side; i++, p++) if (t(i - margin, j - margin) < 0.5) own[p] = world[p];
  return own;
}

// 1 at the pixels of tile z/x/y where the publisher itself has water, 0 elsewhere: EMODnet's surveyed or
// interpolated cells, or GEBCO's with a code of its own (0: land; 127: none). Not GEBCO's depths under EMODnet's land: behind the shore
// those are polders, land below the sea's level, and a canal through one would be drawn as deep as the land is low.
// One test for the colours and the lines in inland water
export async function ownWater(z, x, y, grid = null, at = z) {
  if (grid === 'gebco' || !tileIn(z, x, y)) return (await gridTile(GEBCO_TID, 'tid', z, x, y, true, 0, at)).map((v) => +(v > 0 && v < 127));
  return (await opens(ORIGIN.emodnet)) ? ownTile(z, x, y, 0, at) : new Float32Array(TILE * TILE);
}
// the same of EMODnet's alone, with a margin: its cells' word, or, of a coarser level, most of its water
async function ownTile(z, x, y, margin, at) {
  const url = ORIGIN.emodnet, s = await gebcoStore(url), read = (name) => gridTile(url, name, z, x, y, true, margin, at);
  if (levelFor(at, { ...gridOf(s, url, 'class'), levels: 2 }) === 0) return (await read('class')).map((v) => +(v > 0 && v <= GEBCOS));
  return (await read('gebco')).map((v) => +(v >= 0 && v < 50));
}

// (i, j) → whether the depth at a tile's pixel is GEBCO's though in EMODnet's area: none of EMODnet's own water within two cells and a half
// (tools/emodnet.mjs takes GEBCO's where there is none within five). null where there is no such thing to ask. Under a metre
// such a depth is not one: the edge of GEBCO's water, spread over cells it calls land
export async function borrowed(z, x, y, grid = null, at = z) {
  if (grid === 'gebco' || !tileIn(z, x, y) || !(await opens(ORIGIN.emodnet))) return null;
  const cell = cellPixels(z, x, y, grid), more = Math.ceil(2.5 * cell), side = TILE + 2 * more;
  const near = windowMean(await ownTile(z, x, y, more, at), side, 5 * cell);
  return (i, j) => near(i + more + 0.5, j + more + 0.5) === 0;
}
// how the depth at [lon, lat] was obtained: { by: 'emodnet' or 'gebco', whose it is; cls, a class (0: land to that grid, the depth
// drawn is the water's beside it) }. EMODnet's store says it of GEBCO's depths under EMODnet's land too
const cellOf = async (url, name, lon, lat) => { const { cell, north, west } = gridOf(await gebcoStore(url), url, name), r = Math.floor((north - lat) / cell), c = Math.floor((lon - west) / cell); return (await blockOf(url, name, 0, r, r, c, c))[0]; };
export async function classAt(lon, lat, grid = null) {
  if (grid === 'gebco' || inside(lon, lat) < EDGE / 2) return { by: 'gebco', cls: classOfCode(await cellOf(GEBCO_TID, 'tid', lon, lat)) }; // on the edge, where the two are blended: the one that weighs more
  const v = await cellOf(ORIGIN.emodnet, 'class', lon, lat);
  return { by: v > GEBCOS ? 'gebco' : 'emodnet', cls: CELLS.emodnet.classOf(v) };
}
// what a click in tile z/x/y reads besides the depths, read for its files alone: an area being saved keeps them (offline.js)
export async function ownCells(z, x, y, grid = null) {
  const where = grid === 'gebco' ? 0 : tileIn(z, x, y), [w, s, e, n] = tileBounds(z, x, y);
  const read = async (url, name) => { const { cell, north, west } = gridOf(await gebcoStore(url), url, name); await blockOf(url, name, 0, Math.floor((north - n) / cell), Math.floor((north - s) / cell), Math.floor((w - west) / cell), Math.floor((e - west) / cell)); };
  await Promise.all([...(where ? [read(ORIGIN.emodnet, 'class')] : []), ...(where < 1 ? [read(GEBCO_TID, 'tid')] : [])]);
}

// The shares of the sea in a view, [west, south, east, north] (its longitudes may run past 180°), in per
// cent: { measured, estimated, satellite, unstated }, or null with no sea in it. From the few tiles that
// cover it, each pixel weighed by its area on the ground, and counted only where the map draws a depth: a grid has water where
// the map has land (polders, ice shelves). drawn(z, x, y): the depths as the shading's tile has them (clip.js), 256 px
export async function viewShares([w, s, e, n], zoom, grid, drawn) {
  const z = Math.max(0, Math.floor(zoom) - 1), N = 2 ** z, a = tileXY(0, n, z).y, b = tileXY(0, s, z).y, x0 = ((w + 180) / 360) * N, x1 = ((e + 180) / 360) * N;
  const KINDS = ['measured', 'estimated', 'satellite'], sum = { measured: 0, estimated: 0, satellite: 0 }, jobs = [];
  const up = Math.min(z + 2, DEM_SEA_MAX) - z, f = 2 ** up; // the tiles the shading draws at this zoom, already cut: f × f to one of these
  let sea = 0;
  for (let y = Math.max(0, Math.floor(a)); y <= Math.min(N - 1, Math.floor(b)); y++) for (let x = Math.floor(x0); x <= Math.floor(Math.min(x1, x0 + N)); x++) jobs.push([x, y]);
  await Promise.all(jobs.map(async ([x, y]) => {
    const wx = ((x % N) + N) % N, t = await Promise.all(KINDS.map((k) => shareTile(k, z, wx, y, grid)));
    if (t.includes(null)) throw new Error('how the depths were measured could not be read');
    const cuts = await Promise.all(Array.from({ length: f * f }, (_, k) => {
      const i = k % f, j = Math.floor(k / f), inView = x + (i + 1) / f > x0 && x + i / f < x1 && y + (j + 1) / f > a && y + j / f < b;
      return inView ? drawn(z + up, wx * f + i, y * f + j) : null;
    }));
    for (let j = 0; j < TILE; j++) {
      const Y = y + (j + 0.5) / TILE, area = Math.cos(latOf(Y / N) * D2R) ** 2, J = Math.floor((j + 0.5) * f);
      if (Y < a || Y > b) continue;
      for (let i = 0; i < TILE; i++) {
        const X = x + (i + 0.5) / TILE, p = j * TILE + i, I = Math.floor((i + 0.5) * f);
        if (X < x0 || X > x1 || !(t[0][p] >= 0) || !(cuts[Math.floor(J / TILE) * f + Math.floor(I / TILE)]?.[(J % TILE) * TILE + (I % TILE)] < 0)) continue;
        sea += area;
        KINDS.forEach((k, q) => { sum[k] += area * t[q][p]; });
      }
    }
  }));
  if (!sea) return null;
  for (const k of KINDS) sum[k] /= sea;
  return { ...sum, unstated: Math.max(0, 100 - sum.measured - sum.estimated - sum.satellite) };
}
