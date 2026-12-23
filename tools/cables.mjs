#!/usr/bin/env node
// The world's submarine telecom cables as vector tiles for Earth Plotter: TeleGeography's Submarine
// Cable Map as it stood on 2 September 2022, the last copy archived from its public repository, whose
// LICENSE and README put it under CC BY-NC-SA 3.0 (the repository is gone; the data it sells today, and
// what its site serves, never came under that licence: not read here). Schematic: each line says what a
// cable joins and roughly which way it goes, not where it lies. Published as plain files at
// geodata.earthplotter.org/<RELEASE>/{z}/{x}/{y}.pbf (docs/development.md: the data host), under the same
// licence; the page reads them through its worldcables:// handler (app.js).
//
//   node tools/cables.mjs download DIR    DIR/cable-geo.json, from the Internet Archive
//   node tools/cables.mjs build DIR       DIR/tiles/<RELEASE>/: tiles, zooms 0 to CABLES_Z, and index.json
//
// One layer, "cables": lines, each with its name (property name), whether it was only planned in
// September 2022 (property p, 1; else 0) and its colour (property c, an index in catalog.js
// CABLE_COLOURS), chosen so that cables running close to one another differ.
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import geojsonvt from 'geojson-vt';
import vtpbf from 'vt-pbf';
import { CABLES, CABLES_Z, CABLE_COLOURS } from '../site/catalog.js';

const RELEASE = CABLES.split('/').pop(); // the page's (catalog.js)
const SOURCE = 'https://web.archive.org/web/20220902123745id_/https://raw.githubusercontent.com/telegeography/www.submarinecablemap.com/master/web/public/api/v3/cable/cable-geo.json';

// The map draws what is only planned in grey: a cable, or a part of one. Its own lists (the
// repository's status/in-service.json and planned.json, of November 2021) disagree on these: grey but
// in service, and coloured but planned. The lists are followed
const GREY = '#939597';
const IN_SERVICE = new Set(['dos-continentes-l-ll', 'gulf-of-california-cable', 'jscfs', 'junior', 'jupiter', 'labuan-brunei-submarine-cable',
  'oran-valencia-orval', 'pasuli', 'poseidon', 'st-thomas-st-croix-system', 'tanjun-pandan-sungai-kakap-cable-system']);
const PLANNED = new Set(['blue', 'singapore-myanmar-sigmar', 'ultramar-ge']);
export const isPlanned = ({ id, color }) => PLANNED.has(id) || (color === GREY && !IN_SERVICE.has(id));
// a feature of the map as the tiles keep it: its line, its name, whether planned, its colour (colours: coloursOf's)
export const featureOf = ({ properties, geometry }, colours) => ({ type: 'Feature', properties: { name: properties.name, p: isPlanned(properties) ? 1 : 0, c: colours.get(properties.name) }, geometry });

// Each cable's colour, 0 to n − 1, by name: the cables with the most company first, each takes the colour
// least met among those already coloured beside it (how many cells of a degree they share or touch), then
// the least used
export function coloursOf(features, n) {
  const cells = new Map(); // cable → the cells it crosses
  for (const { properties: { name }, geometry } of features) {
    const own = cells.get(name) ?? cells.set(name, new Set()).get(name);
    for (const line of geometry.coordinates) for (let i = 1; i < line.length; i++) {
      const [[x0, y0], [x1, y1]] = [line[i - 1], line[i]], steps = Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)) * 2) || 1;
      for (let k = 0; k <= steps; k++) own.add(`${Math.floor(x0 + ((x1 - x0) * k) / steps)}/${Math.floor(y0 + ((y1 - y0) * k) / steps)}`);
    }
  }
  const at = new Map(); // cell → the cables in it
  for (const [name, own] of cells) for (const c of own) (at.get(c) ?? at.set(c, []).get(c)).push(name);
  const beside = new Map(); // cable → cable → how much they run together
  for (const [name, own] of cells) {
    const met = new Map();
    for (const c of own) {
      const [x, y] = c.split('/').map(Number);
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (const other of at.get(`${x + dx}/${y + dy}`) ?? []) if (other !== name) met.set(other, (met.get(other) ?? 0) + (dx || dy ? 1 : 3));
    }
    beside.set(name, met);
  }
  const company = (name) => [...beside.get(name).values()].reduce((a, b) => a + b, 0);
  const colours = new Map(), used = Array(n).fill(0);
  for (const name of [...cells.keys()].sort((a, b) => company(b) - company(a) || (a < b ? -1 : 1))) {
    const met = Array(n).fill(0);
    for (const [other, w] of beside.get(name)) if (colours.has(other)) met[colours.get(other)] += w;
    let best = 0;
    for (let c = 1; c < n; c++) if (met[c] < met[best] || (met[c] === met[best] && used[c] < used[best])) best = c;
    colours.set(name, best);
    used[best]++;
  }
  return colours;
}

export async function download(dir) {
  mkdirSync(dir, { recursive: true });
  const r = await fetch(SOURCE, { signal: AbortSignal.timeout(60e3) });
  if (!r.ok) throw new Error(`the Internet Archive: HTTP ${r.status}`);
  const { features } = await r.json(); // read whole before it is kept
  writeFileSync(join(dir, 'cable-geo.json'), JSON.stringify({ type: 'FeatureCollection', features }));
  console.log(`${features.length} features`);
}

export function build(dir) {
  const out = join(dir, 'tiles', RELEASE), source = JSON.parse(readFileSync(join(dir, 'cable-geo.json'), 'utf8')).features;
  const colours = coloursOf(source, CABLE_COLOURS.length), features = source.map((f) => featureOf(f, colours));
  const cut = geojsonvt({ type: 'FeatureCollection', features }, { maxZoom: CABLES_Z, indexMaxZoom: CABLES_Z, indexMaxPoints: 0, buffer: 64 });
  const tiles = {};
  let n = 0, bytes = 0, largest = 0;
  for (let z = 0; z <= CABLES_Z; z++) {
    tiles[z] = [];
    for (let x = 0; x < 2 ** z; x++) for (let y = 0; y < 2 ** z; y++) {
      const t = cut.getTile(z, x, y);
      if (!t?.features.length) continue;
      const pbf = vtpbf.fromGeojsonVt({ cables: t }, { version: 2 });
      mkdirSync(join(out, `${z}`, `${x}`), { recursive: true });
      writeFileSync(join(out, `${z}`, `${x}`, `${y}.pbf`), pbf);
      tiles[z].push(x, y);
      n++; bytes += pbf.length; largest = Math.max(largest, pbf.length);
    }
  }
  const planned = features.filter((f) => f.properties.p).length;
  writeFileSync(join(out, 'index.json'), JSON.stringify({ source: 'Submarine Cable Map, TeleGeography, 2 September 2022; cut into tiles, names and lines only',
    licence: 'CC BY-NC-SA 3.0, https://creativecommons.org/licenses/by-nc-sa/3.0/', features: features.length, planned, bytes, built: new Date().toISOString(), tiles }));
  console.log(`${features.length} features (${planned} planned); ${n} tiles, ${(bytes / 1e6).toFixed(2)} MB, the largest ${(largest / 1e3).toFixed(0)} kB`);
}

const [cmd, dir] = process.argv.slice(2);
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (cmd === 'download' && dir) await download(dir);
  else if (cmd === 'build' && dir) build(dir);
  else { console.error('usage: node tools/cables.mjs download|build DIR'); process.exit(1); }
}
