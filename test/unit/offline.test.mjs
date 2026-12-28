import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { tilesIn, baseTiles, termTiles, fromZoom, areaOf, isAreaHead, isKeptFile, areaFile, namesOwnTiles, BASE_TILES, TOP_MAX, PACK, MANIFEST_FILE } from '../../site/offline.js';
import { unzip } from '../../site/zip.js';

test('tilesIn: the tiles an area covers at a zoom, a margin of tiles more, clamped to the world', () => {
  assert.deepEqual(tilesIn([-180, -85, 180, 85], 0), [[0, 0, 0]]);
  assert.equal(tilesIn([-180, -85, 180, 85], 2).length, 16);
  // a point-sized area: one tile; with a margin of one, its 3 × 3; at the world's corner, cut at the pole
  // but not at 180°: the margin's column goes round (a contour tile there reads its neighbour beyond)
  assert.equal(tilesIn([9.5, 44, 9.5001, 44.0001], 10).length, 1);
  assert.equal(tilesIn([9.5, 44, 9.5001, 44.0001], 10, 1).length, 9);
  assert.deepEqual(tilesIn([-180, 85.04, -179.99, 85.05], 10, 1).map(([, x, y]) => `${x}/${y}`), ['1023/0', '1023/1', '0/0', '0/1', '1/0', '1/1']);
  assert.equal(tilesIn([-180, -85, 180, 85], 1, 1).length, 4); // the whole world: each tile once
  // an edge exactly on a tile's boundary does not take the next tile
  assert.equal(tilesIn([0, 0, 90, 66.51326], 2).length, 1);
});

test('baseTiles: what OpenFreeMap\'s terms count, from a zoom to the top (at most 14); fromZoom: 3 below the view\'s', () => {
  assert.equal(fromZoom(11.7), 8);
  assert.equal(fromZoom(1), 0);
  // 40 × 40 km in the Alps, to zoom 14: under the 3,000 of the terms
  const alps = [11.6, 46.32, 12.12, 46.68];
  const n = baseTiles(alps, 8, 14);
  assert.ok(n > 500 && n < BASE_TILES, `${n}`);
  assert.equal(baseTiles(alps, 8, 20), baseTiles(alps, 8, TOP_MAX));
  assert.ok(baseTiles(alps, 0, 14) - baseTiles(alps, 8, 14) < 60); // zooms 0–7: a few tiles each, the ring included
  // the ring around the area only at the land contours' zooms (9–12), not above nor below
  assert.equal(baseTiles(alps, 12, 12), tilesIn(alps, 12, 1).length);
  assert.equal(baseTiles(alps, 13, 14), tilesIn(alps, 13).length + tilesIn(alps, 14).length);
  assert.equal(baseTiles(alps, 8, 8), tilesIn(alps, 8).length);
  // with the tiles below, which the cut may read for a shore: what the limit is held against
  assert.equal(termTiles(alps, 8, 14) - baseTiles(alps, 8, 14), Array.from({ length: 8 }, (_, z) => tilesIn(alps, z).length).reduce((a, b) => a + b));
  // 320 km at sea to zoom 12 is about the limit; to zoom 14 far over it
  const sea = [8, 42.5, 12, 45.4];
  assert.ok(baseTiles(sea, 5, 12) < 4000 && baseTiles(sea, 5, 14) > 3 * BASE_TILES);
});

test('isAreaHead: an area file opened only with its format, a date, an area of the world and zooms an area has', () => {
  const head = { format: 'earthplotter-offline-area', version: 1, name: 'A', saved: '2026-10-30T10:00:00.000Z', bounds: [9, 44, 10, 45], from: 8, top: 12, files: [] };
  assert.ok(isAreaHead(head));
  for (const bad of [{ saved: undefined }, { saved: 'soon' }, { bounds: [9, 44, 10] }, { bounds: [10, 44, 9, 45] }, { bounds: [9, 44, 10, '45'] },
    { from: undefined }, { top: 15 }, { from: 13 }, { files: {} }, { version: 2 }, { files: [{ name: 'files/0', url: 'https://example.com/1/2/3.png' }] }]) assert.ok(!isAreaHead({ ...head, ...bad }), JSON.stringify(bad));
});

test('isKeptFile: an area file carries only what saveArea keeps, on the saved hosts', () => {
  for (const url of ['https://tiles.openfreemap.org/planet', 'https://tiles.openfreemap.org/planet/20261025_080012_pt/12/2170/1480.pbf',
    'https://tiles.openfreemap.org/fonts/Noto%20Sans%20Regular/256-511.pbf', 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/11/1080/740.png',
    'https://geodata.earthplotter.org/gebco-2026/elevation.zarr/.zmetadata', 'https://geodata.earthplotter.org/gebco-2026/elevation.zarr/0/elevation/12.34',
    'https://tiles.openseamap.org/seamark/12/2170/1480.png', 'https://geodata.earthplotter.org/breakwaters-2026-12/index.json',
    'https://geodata.earthplotter.org/breakwaters-2026-12/12/2891/1878.pbf', 'https://geodata.earthplotter.org/depth-origins-2026-12-28/emodnet-2024.zarr/0/class/88.92']) assert.ok(isKeptFile(url), url);
  for (const url of [undefined, 'https://example.com/1/2/3.png', 'https://tiles.openfreemap.org/planet/x.js', 'https://tiles.openfreemap.org/styles/liberty',
    'https://s3.amazonaws.com/elevation-tiles-prod/../other/1/2/3.png', 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/1/2/3.png?x=1',
    'https://geodata.earthplotter.org/gebco-2026/elevation.zarr/.zattrs', 'https://geodata.earthplotter.org/index.json', 'https://geodata.earthplotter.org/depth-origins-2026-12-28/other.json', 'https://example.com/breakwaters-2026-12/index.json']) assert.ok(!isKeptFile(url), url);
});

test('namesOwnTiles: an area file\'s base map description opened only when its tiles are OpenFreeMap\'s', () => {
  const b = (j) => new TextEncoder().encode(typeof j === 'string' ? j : JSON.stringify(j));
  assert.ok(namesOwnTiles(b({ tiles: ['https://tiles.openfreemap.org/planet/20261025_080012_pt/{z}/{x}/{y}.pbf'] })));
  assert.ok(!namesOwnTiles(b({ tiles: ['https://example.com/{z}/{x}/{y}.pbf'] })));
  assert.ok(!namesOwnTiles(b({ tiles: ['https://tiles.openfreemap.org/a/{z}/{x}/{y}.pbf', 'https://example.com/{z}/{x}/{y}.pbf'] })));
  assert.ok(!namesOwnTiles(b({ tiles: [] })) && !namesOwnTiles(b({})) && !namesOwnTiles(b('not json')) && !namesOwnTiles(b({ tiles: [7] })));
});

test('areaOf: the view\'s bounds in the world, a centre beyond ±180° (a hand-edited link) moved by whole turns', () => {
  const view = (w, s, e, n) => ({ getBounds: () => ({ getWest: () => w, getSouth: () => s, getEast: () => e, getNorth: () => n }) });
  assert.deepEqual(areaOf(view(9, 44, 10, 45)), [9, 44, 10, 45]);
  assert.deepEqual(areaOf(view(194, 44, 196, 45)), [-166, 44, -164, 45]);
  assert.deepEqual(areaOf(view(-556, 44, -554, 45)), [164, 44, 166, 45]);
  assert.deepEqual(areaOf(view(168, -89, 190, 89)), [168, -85.05112878, 180, 85.05112878]); // across 180°: cut there
});

test('the service worker names the saved areas\' caches and their manifest as the page does', async () => {
  const sw = await readFile(new URL('../../site/sw.js', import.meta.url), 'utf8');
  assert.ok(sw.includes(`PACK = '${PACK}'`) && sw.includes(`new URL('${MANIFEST_FILE}', self.registration.scope)`));
});

test('areaFile: the area\'s files as the cache holds them, stored, with area.json listing them; the manifest and the seamarks out', async () => {
  const tile = crypto.getRandomValues(new Uint8Array(2000)), manifest = { name: 'A', saved: '2026-10-30T10:00:00.000Z', bounds: [9, 44, 10, 45], from: 8, top: 12, bytes: 2000 };
  const held = new Map([ // a Cache, as far as areaFile reads one
    ['https://earthplotter.org/pack.json', new Response(JSON.stringify(manifest), { headers: { 'content-type': 'application/json' } })],
    ['https://tiles.openfreemap.org/planet/20261025_080012_pt/12/2170/1480.pbf', new Response(tile, { headers: { 'content-type': 'application/x-protobuf' } })],
    ['https://tiles.openseamap.org/seamark/12/2170/1480.png', new Response(new Uint8Array(5))],
  ]);
  const cache = { keys: async () => [...held.keys()].map((url) => ({ url })), match: async (req) => held.get(typeof req === 'string' ? req : req.url) ?? null };
  const was = { caches: globalThis.caches, baseURI: globalThis.document.baseURI };
  globalThis.caches = { open: async () => cache }; globalThis.document.baseURI = 'https://earthplotter.org/';
  try {
    const files = await unzip(await areaFile('pack-x'));
    assert.deepEqual([...files.keys()], ['area.json', 'README.txt', 'files/0']);
    const head = JSON.parse(new TextDecoder().decode(await files.get('area.json')()));
    assert.ok(isAreaHead(head));
    assert.deepEqual(head.files, [{ name: 'files/0', url: 'https://tiles.openfreemap.org/planet/20261025_080012_pt/12/2170/1480.pbf', type: 'application/x-protobuf' }]);
    assert.deepEqual(await files.get('files/0')(), tile);
  } finally { globalThis.caches = was.caches; globalThis.document.baseURI = was.baseURI; }
});
