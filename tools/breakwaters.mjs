#!/usr/bin/env node
// OpenStreetMap's breakwaters and groynes as vector tiles for Earth Plotter: the base map's tiles
// (OpenMapTiles' schema) have piers but neither, so a harbour's breakwaters and a beach's groynes
// were missing from the chart. About 117,000 features worldwide, fetched in one query from QLever's
// index of the OSM planet (the University of Freiburg's public SPARQL endpoint: seconds, where the
// Overpass servers took hours region by region), cut into tiles once, and published as plain files at
// geodata.earthplotter.org/<RELEASE>/{z}/{x}/{y}.pbf (docs/development.md: the data host); the page
// reads them through its breakwaters:// handler (app.js), asking only for the tiles the index lists.
//
//   node tools/breakwaters.mjs download DIR    DIR/qlever.tsv: every one, its kind, its area tag, its
//                                              geometry (WKT), and DIR/qlever.json: the planet's date
//   node tools/breakwaters.mjs build DIR       DIR/tiles/<RELEASE>/: tiles at zoom TILE_Z, and index.json
//
// One layer, "breakwaters": polygons (an area: osm2rdf's geometry, a closed way or a multipolygon) and
// lines, each with property k, "breakwater" or "groyne". One zoom of tiles, TILE_Z: the page's source
// stops there and magnifies it above (style.js), as the chart draws them only from that zoom; at its
// 4096 units a tile's grid is about 2 m at the equator, finer than what OSM maps of them.
import { mkdirSync, writeFileSync, readFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import geojsonvt from 'geojson-vt';
import vtpbf from 'vt-pbf';
import { tileXY } from '../site/geo.js';
import { BREAKWATERS, BREAKWATERS_Z } from '../site/catalog.js';

export const RELEASE = BREAKWATERS.split('/').pop(); // the page's (catalog.js): a new release is named there
export const TILE_Z = BREAKWATERS_Z;
export const KINDS = ['breakwater', 'groyne'];
const QLEVER = 'https://qlever.dev/api/osm-planet';
const AGENT = 'osm-extract/1.0'; // a client's name, as public services ask for one
const QUERY = `PREFIX osmkey: <https://www.openstreetmap.org/wiki/Key:>
PREFIX geo: <http://www.opengis.net/ont/geosparql#>
SELECT ?o ?v ?area ?wkt WHERE { ?o osmkey:man_made ?v . VALUES ?v { ${KINDS.map((k) => `"${k}"`).join(' ')} }
  OPTIONAL { ?o osmkey:area ?area } ?o geo:hasGeometry/geo:asWKT ?wkt }`;

// ---- download -------------------------------------------------------------------------------------
export async function download(dir) {
  mkdirSync(dir, { recursive: true });
  const ask = (body, accept) => fetch(QLEVER, { method: 'POST', headers: { 'user-agent': AGENT, accept, 'content-type': 'application/x-www-form-urlencoded' }, body, signal: AbortSignal.timeout(600e3) });
  const r = await ask(`query=${encodeURIComponent(QUERY)}`, 'text/tab-separated-values');
  if (!r.ok) throw new Error(`QLever: HTTP ${r.status}`);
  const text = await r.text(), file = join(dir, 'qlever.tsv');
  writeFileSync(`${file}.part`, text);
  renameSync(`${file}.part`, file); // named when whole
  // which planet the index was built from: its name says the planet file ("planet-260921.osm.pbf")
  // (the rows are kept by now: a failure here leaves the date unknown, not the download failed)
  const stats = await fetch(`${QLEVER}?cmd=stats`, { headers: { 'user-agent': AGENT } }).then((s) => s.json()).catch(() => ({}));
  const planet = /planet-(\d\d)(\d\d)(\d\d)\.osm\.pbf/.exec(stats['name-index'] || '');
  writeFileSync(join(dir, 'qlever.json'), JSON.stringify({ fetched: new Date().toISOString(), planet: planet ? `20${planet[1]}-${planet[2]}-${planet[3]}` : null, index: stats['name-index'] ?? null }));
  console.log(`${text.split('\n').length - 2} rows; the planet of ${planet ? `20${planet[1]}-${planet[2]}-${planet[3]}` : 'an unknown date'}`);
}

// ---- from QLever's rows to features ---------------------------------------------------------------
// a WKT geometry as GeoJSON's: lines, polygons and their multi forms; null for a point. A collection
// (a relation whose ways do not close) is not one geometry: geometriesOf
export function geometryOf(wkt) {
  const m = /^\s*([A-Z]+)\s*(.*)$/s.exec(wkt);
  if (!m) return null;
  const [, type, body] = m;
  const pt = (s) => s.trim().split(/\s+/).map(Number);
  const line = (s) => s.replace(/^\s*\(|\)\s*$/g, '').split(',').map(pt);
  const parts = (s) => { // the top-level parenthesised groups of s ("(a),(b)" → ["(a)", "(b)"])
    const out = []; let depth = 0, from = 0;
    for (let i = 0; i < s.length; i++) { if (s[i] === '(') { if (!depth) from = i; depth++; } else if (s[i] === ')') { depth--; if (!depth) out.push(s.slice(from, i + 1)); } }
    return out;
  };
  const inner = body.trim().replace(/^\(|\)$/g, '');
  if (type === 'LINESTRING') return { type: 'LineString', coordinates: line(inner) };
  if (type === 'POLYGON') return { type: 'Polygon', coordinates: parts(inner).map(line) };
  if (type === 'MULTILINESTRING') return { type: 'MultiLineString', coordinates: parts(inner).map(line) };
  if (type === 'MULTIPOLYGON') return { type: 'MultiPolygon', coordinates: parts(inner).map((p) => parts(p.slice(1, -1)).map(line)) };
  return null; // a point: a breakwater mapped as a node, which has no shape to draw; a collection: below
}
// what a WKT says, as GeoJSON geometries: one, or a collection's own items (each its own type, a
// multi form among them; nested collections too), its points left out
export function geometriesOf(wkt) {
  const m = /^\s*GEOMETRYCOLLECTION\s*\((.*)\)\s*$/s.exec(wkt);
  if (!m) { const g = geometryOf(wkt); return g ? [g] : []; }
  const items = [], s = m[1];
  // the top-level items: each a type's name and its parenthesised body, commas between them
  for (let i = 0, d = 0, from = 0; i <= s.length; i++) {
    if (s[i] === '(') d++;
    else if (s[i] === ')') d--;
    else if ((s[i] === ',' && !d) || i === s.length) { if (s.slice(from, i).trim()) items.push(s.slice(from, i).trim()); from = i + 1; }
  }
  return items.flatMap(geometriesOf);
}
// a row as features, k its kind: osm2rdf's geometry (a collection's areas and lines each a feature of
// its own), but a closed way tagged area=no a closed line; none for another kind or nothing to draw
export function featuresOf(kind, area, wkt) {
  if (!KINDS.includes(kind)) return [];
  const gs = geometriesOf(wkt).map((g) => (g.type === 'Polygon' && area === 'no' ? { type: 'LineString', coordinates: g.coordinates[0] } : g));
  const polys = gs.filter((g) => g.type === 'Polygon').map((g) => g.coordinates).concat(...gs.filter((g) => g.type === 'MultiPolygon').map((g) => g.coordinates));
  const lines = gs.filter((g) => g.type === 'LineString').map((g) => g.coordinates).concat(...gs.filter((g) => g.type === 'MultiLineString').map((g) => g.coordinates));
  const one = (type, many) => (many.length === 1 ? { type, coordinates: many[0] } : { type: `Multi${type}`, coordinates: many });
  return [...(polys.length ? [one('Polygon', polys)] : []), ...(lines.length ? [one('LineString', lines)] : [])]
    .map((geometry) => ({ type: 'Feature', properties: { k: kind }, geometry }));
}
const unquote = (s) => (s && s.startsWith('"') ? s.slice(1, s.lastIndexOf('"')) : s ?? '');

// ---- tiles -------------------------------------------------------------------------------------
const bboxOf = (g) => { let w = 180, s = 90, e = -180, n = -90; const f = (c) => (typeof c[0] === 'number' ? (w = Math.min(w, c[0]), e = Math.max(e, c[0]), s = Math.min(s, c[1]), n = Math.max(n, c[1])) : c.forEach(f)); f(g.coordinates); return [w, s, e, n]; };

export function build(dir) {
  const out = join(dir, 'tiles', RELEASE), features = [], counts = {};
  const rows = readFileSync(join(dir, 'qlever.tsv'), 'utf8').split('\n').slice(1).filter(Boolean);
  const meta = (() => { try { return JSON.parse(readFileSync(join(dir, 'qlever.json'), 'utf8')); } catch { return {}; } })();
  for (const row of rows) {
    const [, v, area, wkt] = row.split('\t');
    for (const f of featuresOf(unquote(v), unquote(area), unquote(wkt))) {
      features.push(f);
      const c = `${f.properties.k} ${f.geometry.type}`;
      counts[c] = (counts[c] || 0) + 1;
    }
  }
  console.log(features.length, 'features', counts);
  // the tiles at TILE_Z each feature's box touches: the only ones asked of the cut
  const want = new Set();
  for (const f of features) {
    const [w, s, e, n] = bboxOf(f.geometry), lo = tileXY(w, Math.min(85, n), TILE_Z), hi = tileXY(e, Math.max(-85, s), TILE_Z);
    for (let x = Math.floor(lo.x); x <= Math.floor(hi.x); x++) for (let y = Math.floor(lo.y); y <= Math.floor(hi.y); y++) want.add(`${x}/${y}`);
  }
  // simplified at TILE_Z with a tolerance of one unit (about 2 m), not geojson-vt's three: a groyne a
  // few metres wide keeps its shape
  const cut = geojsonvt({ type: 'FeatureCollection', features }, { maxZoom: TILE_Z, indexMaxZoom: 4, indexMaxPoints: 0, tolerance: 1, buffer: 64 });
  let tiles = 0, bytes = 0, largest = 0;
  const index = [];
  for (const k of want) {
    const [x, y] = k.split('/').map(Number), t = cut.getTile(TILE_Z, x, y);
    if (!t?.features.length) continue;
    const pbf = vtpbf.fromGeojsonVt({ breakwaters: t }, { version: 2 });
    mkdirSync(join(out, `${TILE_Z}`, `${x}`), { recursive: true });
    writeFileSync(join(out, `${TILE_Z}`, `${x}`, `${y}.pbf`), pbf);
    index.push(x, y);
    tiles++; bytes += pbf.length; largest = Math.max(largest, pbf.length);
  }
  // the page reads index.json first and asks only for the tiles listed (a missing tile would be a
  // 404, which the browser logs as an error however the page handles it)
  writeFileSync(join(out, 'index.json'), JSON.stringify({ source: 'OpenStreetMap contributors, ODbL, via QLever', planet: meta.planet ?? null, zoom: TILE_Z, counts, bytes, built: new Date().toISOString(), tiles: { [TILE_Z]: index } }));
  console.log(`${tiles} tiles, ${(bytes / 1e6).toFixed(1)} MB, the largest ${(largest / 1e3).toFixed(0)} kB`);
  return { tiles, bytes, counts };
}

const [cmd, dir] = process.argv.slice(2);
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (cmd === 'download' && dir) await download(dir);
  else if (cmd === 'build' && dir) build(dir);
  else { console.error('usage: node tools/breakwaters.mjs download|build DIR'); process.exit(1); }
}
