#!/usr/bin/env node
// How each depth the page draws was obtained: two stores and a list, read beside the depths' own
// (site/origin.js). Published as plain files at geodata.earthplotter.org/depth-origins-2026-12-28/.
//
//   node tools/origin.mjs download DIR                          what EMODnet says of each cell, into DIR/raw (resumable)
//   node tools/origin.mjs references DIR                        DIR/depth-origins-2026-12-28/references.json: the surveys and grids it names
//   node tools/origin.mjs build DIR EMODNET_DIR GEBCO_DIR       DIR/depth-origins-2026-12-28/{emodnet-2024,gebco-2026}.zarr
//          [emodnet|gebco] [--workers N]                        one of the two alone
//   node tools/origin.mjs verify DIR EMODNET_DIR GEBCO_DIR      every chunk there; shares counted again from the cells, at random
//   node tools/origin.mjs service DIR EMODNET_DIR [N] [SEED]    N random cells asked of EMODnet's own point service, one at a time
// EMODNET_DIR and GEBCO_DIR are those of tools/emodnet.mjs and tools/gebco.mjs, built.
//
// The rule: a depth is followed to where its publisher took it from.
//   EMODnet names a survey       measured; where its flag says interpolated, measured if the cell holds at least one
//                                delivered value (its value_count), else estimated
//   EMODnet names a grid made by others (GEBCO, IBCAO, a country's, …)       what GEBCO's type code says of the place; but where
//                                EMODnet's flag says interpolated and the cell holds no delivered value, estimated (GEBCO's
//                                own grid of 2024 apart: always flagged, and its code is of that very depth)
//   the depth is GEBCO's         GEBCO's type code
//   nothing says                 not stated
// A delivered value is a sounding or a node of the survey's own grid: EMODnet does not tell them apart.
// The type code is that of the GEBCO release that holds the value: GEBCO 2024's where EMODnet names GEBCO 2024
// (98 % of 2,080 cells within 1 % of its depth; 2026's codes would give 15 % of them another class), else 2026's
// (where it names IBCAO 5, 97 % of 2,332 cells are within 1 % of GEBCO 2026's depth).
//
// emodnet-2024.zarr   the cells of emodnet-2024/elevation.zarr
//   level 0    class      0 no depth, 1 measured, 2 from a satellite image, 3 estimated, 4 not stated; 5 to 8 the same, of a depth
//                         that is GEBCO 2026's, where EMODnet has no water near (tools/emodnet.mjs)
//              code       GEBCO's type code where it was asked; 0 where a survey of EMODnet's settles it
//              reference  line of references.json; −1 no depth, −2 the depth is GEBCO 2026's, −3 EMODnet names nothing
//   levels 1–6 measured, estimated, satellite: the share of the cell's water, in whole per cent (0 none, 100 all; −1 no
//              water), counted on level 0's cells, not on the level below: a vote of votes drifts. The rest is not stated
//              gebco      the same: the share whose depth is GEBCO 2026's
// gebco-2026.zarr     the cells of gebco-2026/tid.zarr, levels 1–6 the same; level 0 is that store's codes themselves
//
// Kept by hand in DIR/raw: names.json.gz, EMODnet's 22,063 references in the order of cdi_index (variable cdi_reference of
// its NetCDF tiles; its Zarr has the numbers without the names); gebco-2024-tid/, GEBCO 2024's type codes, the two
// north-eastern files of gebco_2024_tid_geotiff.zip (CEDA).
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { mkdirSync, writeFileSync, readFileSync, existsSync, statSync, renameSync, rmSync, openSync, readSync, closeSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { cpus } from 'node:os';
import { gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { decode, openStore } from '../site/zarr.js';
import { lru } from '../site/net.js';
import { MEASURED, SATELLITE, ESTIMATED, UNSTATED, GEBCOS, classOfCode } from '../site/catalog.js';
import { bloscEncode } from './gebco.mjs';

export const RELEASE = 'depth-origins-2026-12-28';
const DTM = 'https://s3.waw3-1.cloudferro.com/emodnet/emodnet_bathymetry/14157/bathymetry_dtm_2024.zarr', VARS = ['cdi_index', 'value_count'];
const AGENT = { 'user-agent': 'bathymetry-origin/1.0' };
const LEVELS = 7, SHARES = ['measured', 'estimated', 'satellite'], NONE = -1, FROM_GEBCO = 3; // (source.zarr's value, tools/emodnet.mjs)
const TID24 = ['w-90.0_e0.0', 'w0.0_e90.0'].map((s) => `gebco_2024_tid_n90.0_s0.0_${s}.tif`), TID24_AT = 137782; // uncompressed, rows from the north, cells of 15″
export const GRIDS = {
  emodnet: { name: 'emodnet-2024.zarr', H: 72000, W: 75840, C: 500, cell: 1 / 960, north: 90, west: -36, cells: ['class', 'code', 'reference'], shares: [...SHARES, 'gebco'] },
  gebco: { name: 'gebco-2026.zarr', H: 43200, W: 86400, C: 512, cell: 1 / 240, north: 90, west: -180, cells: [], shares: SHARES },
};
// what a reference of EMODnet's names: a survey, GEBCO 2024, or another grid compiled by others
const NOTHING = 0, SURVEY = 1, GEBCO24 = 2, COMPILED = 3;
export const kindOf = (name) => (name.includes(':CDI:') ? SURVEY : /GEBCO/.test(name) ? GEBCO24 : COMPILED);
// the class of a cell of EMODnet's own: what it names, its flag, the values delivered in it, GEBCO's type code there
export function classOf(kind, flagged, values, code) {
  if (kind === NOTHING) return UNSTATED;
  if (kind === SURVEY) return !flagged || values > 0 ? MEASURED : ESTIMATED;
  if (kind === COMPILED && flagged && !(values > 0)) return ESTIMATED; // GEBCO may have a sounding there: this depth is not it
  return classOfCode(code) || UNSTATED;
}
// a share as a whole per cent, 0 and 100 kept for none and all
export const pct = (n, of) => (!of ? NONE : n === of ? 100 : !n ? 0 : Math.min(99, Math.max(1, Math.round((100 * n) / of))));

const read = (p) => { const b = readFileSync(p); return b.length ? new Uint8Array(b.buffer, b.byteOffset, b.length) : null; };
const metas = {}, meta = (store, name) => (metas[store] ||= JSON.parse(readFileSync(join(store, '.zmetadata'))).metadata)[`${name}/.zarray`];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- download ------------------------------------------------------------------------------------
async function download(dir, parallel = 8) {
  const raw = join(dir, 'raw'), todo = [], t0 = Date.now(), min = () => ((Date.now() - t0) / 60e3).toFixed(1);
  for (const v of VARS) mkdirSync(join(raw, v), { recursive: true });
  if (!existsSync(join(raw, '.zmetadata'))) writeFileSync(join(raw, '.zmetadata'), Buffer.from(await (await fetch(`${DTM}/.zmetadata`, { headers: AGENT })).arrayBuffer()));
  for (const v of VARS) for (let r = 0; r < 72; r++) for (let c = 0; c < 76; c++) { const p = join(raw, v, `${r}.${c}`); if (!existsSync(p) || !statSync(p).size) todo.push(`${v}/${r}.${c}`); }
  console.log(`${todo.length} chunks to fetch`);
  let next = 0, done = 0, bytes = 0, failed = 0;
  await Promise.all(Array.from({ length: parallel }, async () => {
    while (next < todo.length) {
      const name = todo[next++], path = join(raw, name); let ok = false;
      for (let a = 1; a <= 6 && !ok; a++) {
        const res = await fetch(`${DTM}/${name}`, { headers: AGENT, signal: AbortSignal.timeout(60e3) }).catch((e) => e);
        if (res.status === 403 || res.status === 404) { writeFileSync(path, ''); ok = true; break; } // not stored: no value in it
        const b = res.ok ? await res.arrayBuffer().catch(() => null) : null;
        if (!b) { await wait(1500 * a); continue; }
        writeFileSync(`${path}.part`, Buffer.from(b)); renameSync(`${path}.part`, path); bytes += b.byteLength; ok = true;
      }
      if (!ok) { failed++; console.log(`FAILED ${name}`); }
      if (++done % 500 === 0) console.log(`${done} of ${todo.length}, ${(bytes / 1e6).toFixed(0)} MB, ${min()} min`);
    }
  }));
  console.log(`done: ${(bytes / 1e6).toFixed(0)} MB, ${min()} min${failed ? `, ${failed} FAILED: run again` : ''}`);
  return !failed;
}

// ---- the list of surveys and grids ----------------------------------------------------------------
// { publisher, edmo: { number: institute }, refs: [[s survey | g grid, EDMO number, the publisher's own name, first day, last day], …] }.
// Institutes and dates from SeaDataNet's open directories (EDMO, CDI), a few hundred a query, one at a time;
// the answers kept in raw/seadatanet and not asked twice. A date it does not give is left out
const names = (dir) => JSON.parse(gunzipSync(readFileSync(join(dir, 'raw/names.json.gz'))));
async function references(dir) {
  const keep = join(dir, 'raw/seadatanet'), BATCH = 250, DCT = 'http://purl.org/dc/terms/', ED = 'https://edmo.seadatanet.org/report/';
  mkdirSync(keep, { recursive: true });
  const ask = async (host, query, file) => {
    const path = join(keep, file);
    if (existsSync(path)) return JSON.parse(readFileSync(path));
    for (let a = 1; a <= 4; a++) {
      const r = await fetch(`https://${host}.seadatanet.org/sparql/sparql`, { method: 'POST', headers: { ...AGENT, accept: 'application/sparql-results+json', 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ query }), signal: AbortSignal.timeout(55e3) }).then((x) => (x.ok ? x.json() : null)).catch(() => null);
      if (r) { const rows = r.results.bindings.map((b) => Object.fromEntries(Object.entries(b).map(([k, v]) => [k, v.value]))); writeFileSync(path, JSON.stringify(rows)); return rows; }
      await wait(4000 * a);
    }
    throw new Error(`${host}: no answer for ${file}: run again`);
  };
  const refs = names(dir).map((n) => { const local = n.split(':').slice(3).join(':') || n, m = /^(\d+)_(.*)$/.exec(local); return { kind: kindOf(n) === SURVEY ? 's' : 'g', org: m ? +m[1] : null, id: m ? m[2] : local }; });
  const orgs = [...new Set(refs.map((r) => r.org).filter(Boolean))].sort((a, b) => a - b), dates = new Map();
  const who = await ask('edmo', `SELECT ?s ?n WHERE { VALUES ?s { ${orgs.map((o) => `<${ED}${o}>`).join(' ')} } ?s <http://www.w3.org/ns/org#name> ?n }`, 'edmo-names.json');
  for (const org of orgs) { // identifiers repeat between publishers
    const ids = [...new Set(refs.filter((r) => r.kind === 's' && r.org === org).map((r) => r.id))];
    for (let k = 0; k < ids.length; k += BATCH) for (const r of await ask('cdi', `SELECT ?id ?t WHERE { VALUES ?id { ${ids.slice(k, k + BATCH).map((i) => JSON.stringify(i)).join(' ')} } ?x <${DCT}identifier> ?id ; <${DCT}publisher> <${ED}${org}> ; <https://schema.org/temporalCoverage> ?t }`, `cdi-${org}-${k}.json`)) dates.set(`${org}_${r.id}`, r.t);
  }
  const out = { publisher: 'EMODnet Bathymetry DTM 2024, cdi_reference (CC BY 4.0); institutes and dates: SeaDataNet, EDMO and CDI directories', edmo: Object.fromEntries(who.map((r) => [r.s.slice(ED.length), r.n])),
    refs: refs.map((r) => { const t = r.kind === 's' && dates.get(`${r.org}_${r.id}`), [a, b] = t ? t.split('/').map((s) => s.slice(0, 10)) : []; return [r.kind, r.org, r.id, ...(t ? [a, b || a] : [])]; }) };
  mkdirSync(join(dir, RELEASE), { recursive: true });
  writeFileSync(join(dir, RELEASE, 'references.json'), JSON.stringify(out));
  console.log(`references.json: ${out.refs.length} names, ${out.refs.filter((r) => r.length > 3).length} dated, ${Object.keys(out.edmo).length} of ${orgs.length} institutes`);
}

// ---- build ---------------------------------------------------------------------------------------
// The work is cut in squares of 8 × 8 chunks of level 0 (levels 0 to 3 are whole in each); level 3's counts stay in
// shared memory, and levels 4 to 6 are summed from them: every share is a count of level 0's cells.
const put = (path, a, bytes) => { const d = bloscEncode(new Uint8Array(a.buffer, a.byteOffset, a.byteLength), bytes); writeFileSync(path, d); return d.length; };
// a window of one of GEBCO 2026's stores (rows from the north, columns from 180° W)
const gebcoChunks = lru(130);
async function gebcoWindow(store, name, T, r0, c0, h, w) {
  const m = meta(store, name), out = new T(h * w);
  for (let R = r0 >> 9; R <= (r0 + h - 1) >> 9; R++) for (let C = c0 >> 9; C <= (c0 + w - 1) >> 9; C++) {
    const b = await gebcoChunks(`${name}/${R}.${C}`, () => decode(m, read(join(store, name, `${R}.${C}`)))), a = Math.max(c0, C * 512), z = Math.min(c0 + w, (C + 1) * 512);
    for (let r = Math.max(r0, R * 512); r < Math.min(r0 + h, (R + 1) * 512); r++) out.set(b.subarray((r - R * 512) * 512 + a - C * 512, (r - R * 512) * 512 + z - C * 512), (r - r0) * w + a - c0);
  }
  return out;
}
function codes2024(raw, r0, c0, h, w) {
  const out = new Int8Array(h * w), N = 21600;
  for (const [k, file] of TID24.entries()) {
    const a = Math.max(c0, N * (k + 1)), z = Math.min(c0 + w, N * (k + 2));
    if (a >= z) continue;
    const b = Buffer.alloc(h * N), fd = openSync(join(raw, 'gebco-2024-tid', file));
    for (let got = 0; got < b.length;) got += readSync(fd, b, got, b.length - got, TID24_AT + r0 * N + got);
    closeSync(fd);
    for (let r = 0; r < h; r++) for (let c = a; c < z; c++) out[r * w + c - c0] = b[r * N + c - N * (k + 1)];
  }
  return out;
}
let kinds = null;
async function square({ which, sr, sc, shared, out, dir, edir, gdir }) {
  const g = GRIDS[which], S = 8 * g.C, R0 = sr * S, C0 = sc * S, h = Math.min(S, g.H - R0), w = Math.min(S, g.W - C0), cls = new Uint8Array(S * S), size = {}, area = {}; let whose = null; // source.zarr's word on each cell of EMODnet's area
  const TID = join(gdir, 'zarr/gebco-2026/tid.zarr'), raw = join(dir, 'raw');
  const add = (o, k, n) => { o[k] = (o[k] || 0) + n; };
  const chunksOf = (k) => { const n = 8 >> k, l = []; for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) { const R = sr * n + a, C = sc * n + b; if (R * g.C < g.H / 2 ** k && C * g.C < g.W / 2 ** k) l.push([R, C, a * g.C, b * g.C]); } return l; };
  const cut = (a, side, r0, c0) => { const o = new a.constructor(g.C * g.C); for (let r = 0; r < g.C; r++) o.set(a.subarray((r0 + r) * side + c0, (r0 + r) * side + c0 + g.C), r * g.C); return o; };
  if (which === 'gebco') { // water is what lies below 0: Antarctica's ice sheet has a code too (70), 12.6 million km² of it
    const t = await gebcoWindow(TID, '0/tid', Int8Array, R0, C0, h, w), z = await gebcoWindow(join(gdir, 'zarr/gebco-2026/elevation.zarr'), '0/elevation', Int16Array, R0, C0, h, w);
    for (let i = 0; i < h; i++) { const n = [0, 0, 0, 0, 0]; for (let j = 0; j < w; j++) n[cls[i * S + j] = z[i * w + j] < 0 ? classOfCode(t[i * w + j]) : 0]++; const km = (111.195 * g.cell) ** 2 * Math.cos(((g.north - (R0 + i + 0.5) * g.cell) * Math.PI) / 180); n.forEach((v, c) => c && add(area, c, v * km)); }
  } else {
    kinds ||= Uint8Array.from(names(dir), kindOf);
    const ref = new Int16Array(S * S).fill(-1), code = new Int8Array(S * S), own = new Int8Array(S * S), values = new Uint8Array(S * S), SOURCE = join(edir, 'zarr/emodnet-2024/source.zarr');
    for (const [R, C, r0, c0] of chunksOf(0)) { const b = await decode(meta(SOURCE, '0/source'), read(join(SOURCE, '0/source', `${R}.${C}`))); for (let r = 0; r < g.C; r++) own.set(b.subarray(r * g.C, (r + 1) * g.C), (r0 + r) * S + c0); }
    whose = own;
    // EMODnet's own chunks: 1000 × 1000 cells, rows from the south; one not stored holds no value
    for (let a = 0; a < h / 1000; a++) for (let b = 0; b < Math.ceil(w / 1000); b++) {
      const [idx, cnt] = await Promise.all(VARS.map(async (v) => { const d = read(join(raw, v, `${71 - (R0 / 1000 + a)}.${C0 / 1000 + b}`)); return d && decode(meta(raw, v), d); }));
      for (let r = 0; r < 1000; r++) for (let c = 0; c < Math.min(1000, w - b * 1000); c++) { const p = (999 - r) * 1000 + c, q = (a * 1000 + r) * S + b * 1000 + c; ref[q] = idx && idx[p] >= 0 ? idx[p] : -3; values[q] = +(!!cnt && cnt[p] > 0); }
    }
    const t = await gebcoWindow(TID, '0/tid', Int8Array, R0 / 4, 34560 + C0 / 4, h / 4, w / 4), t24 = codes2024(raw, R0 / 4, 34560 + C0 / 4, h / 4, w / 4);
    for (let i = 0; i < S; i++) {
      const lat = g.north - (R0 + i + 0.5) * g.cell, km = (111.195 * g.cell) ** 2 * Math.cos((lat * Math.PI) / 180), n = {};
      for (let j = 0; j < S; j++) {
        const p = i * S + j, s = i < h && j < w ? own[p] : 0;
        if (!s) { ref[p] = -1; continue; }
        const q = (i >> 2) * (w / 4) + (j >> 2), kind = s === FROM_GEBCO ? COMPILED : ref[p] >= 0 ? kinds[ref[p]] : NOTHING, flagged = s === 2;
        if (s === FROM_GEBCO) ref[p] = -2;
        if (kind === GEBCO24) code[p] = t24[q]; else if (kind === COMPILED) code[p] = t[q];
        const c = cls[p] = classOf(kind, flagged, values[p], code[p]);
        if (lat > 30 || (lat > 27 && g.west + (C0 + j + 0.5) * g.cell < -5)) { const key = `${['', 'not flagged', 'flagged', 'GEBCO 2026'][s]}|${kind}|${c}`; n[key] = (n[key] || 0) + 1; } // the area the page reads (catalog.js EMODNET_AREA)
      }
      for (const k in n) add(area, k, n[k] * km);
    }
    const said = Int8Array.from(cls, (c, p) => (c && own[p] === FROM_GEBCO ? c + GEBCOS : c));
    for (const [R, C, r0, c0] of chunksOf(0)) for (const [name, a, bytes] of [['class', said, 1], ['code', code, 1], ['reference', ref, 2]]) add(size, name, put(join(out, '0', name, `${R}.${C}`), cut(a, S, r0, c0), bytes));
  }
  let side = S, n = [null, MEASURED, ESTIMATED, SATELLITE].map((k) => Uint8Array.from(cls, (c) => +(k ? c === k : c > 0))); // water, then each share
  if (whose) n.push(Uint8Array.from(whose, (s, p) => +(cls[p] > 0 && s === FROM_GEBCO)));
  for (let k = 1; k < 4; k++) {
    const d = side / 2, from = side;
    n = n.map((a) => { const o = new Uint8Array(d * d); for (let r = 0; r < d; r++) for (let c = 0; c < d; c++) { const i = 2 * r * from + 2 * c; o[r * d + c] = a[i] + a[i + 1] + a[i + from] + a[i + from + 1]; } return o; });
    side = d;
    for (const [R, C, r0, c0] of chunksOf(k)) { const all = cut(n[0], side, r0, c0); g.shares.forEach((name, q) => add(size, name, put(join(out, String(k), name, `${R}.${C}`), Int8Array.from(cut(n[q + 1], side, r0, c0), (v, i) => pct(v, all[i])), 1))); }
  }
  const W3 = g.W / 8, H3 = g.H / 8, wide = Math.min(g.C, W3 - sc * g.C);
  n.forEach((a, q) => { const all = new Uint8Array(shared, q * W3 * H3, W3 * H3); for (let r = 0; r < Math.min(g.C, H3 - sr * g.C); r++) all.set(a.subarray(r * side, r * side + wide), (sr * g.C + r) * W3 + sc * g.C); });
  return { size, area };
}
if (!isMainThread && workerData?.origin) parentPort.on('message', async (j) => parentPort.postMessage(await square(j)));

const varsAt = (g, k) => (k ? g.shares : g.cells), levelsOf = (g) => Array.from({ length: LEVELS }, (_, k) => k).filter((k) => varsAt(g, k).length);
function metadata(which) {
  const g = GRIDS[which], md = { '.zgroup': { zarr_format: 2 } }, share = (what) => ({ units: '%', long_name: `share of the cell's water, counted on the original cells, whose depth was ${what}; -1 no water` });
  const about = { class: { flag_values: [0, 1, 2, 3, 4, 5, 6, 7, 8], flag_meanings: 'no_depth measured from_a_satellite_image estimated not_stated gebco_measured gebco_from_a_satellite_image gebco_estimated gebco_not_stated' },
    code: { long_name: 'GEBCO\'s type code that decided the class: GEBCO 2024\'s where EMODnet names GEBCO 2024, else GEBCO 2026\'s; 0 where a survey EMODnet names did' },
    reference: { long_name: 'line of references.json; -1 no depth, -2 the depth is GEBCO 2026\'s, -3 EMODnet names no source' },
    measured: share('measured'), estimated: share('estimated'), satellite: share('read from a satellite image'), gebco: { units: '%', long_name: 'share of the cell\'s water, counted on the original cells, whose depth is GEBCO 2026\'s; -1 no water' } };
  for (const k of levelsOf(g)) {
    md[`${k}/.zgroup`] = { zarr_format: 2 };
    for (const v of varsAt(g, k)) {
      const two = v === 'reference';
      md[`${k}/${v}/.zarray`] = { zarr_format: 2, shape: [g.H / 2 ** k, g.W / 2 ** k], chunks: [g.C, g.C], dtype: two ? '<i2' : '|i1', compressor: { id: 'blosc', cname: 'zlib', clevel: 9, shuffle: two ? 1 : 0, blocksize: 0 }, fill_value: v === 'class' || v === 'code' ? 0 : -1, order: 'C', filters: null };
      md[`${k}/${v}/.zattrs`] = { _ARRAY_DIMENSIONS: ['latitude', 'longitude'], ...about[v], cell_size_degrees: g.cell * 2 ** k, north: g.north, west: g.west };
    }
  }
  md['.zattrs'] = { title: 'How each depth was obtained', source: `${which === 'emodnet' ? 'EMODnet Bathymetry Consortium (2024), EMODnet Digital Bathymetry (DTM 2024), doi:10.12770/cf51df64-56f9-4a99-b1aa-36b8d7b743a1, CC BY 4.0; GEBCO 2024 and ' : 'GEBCO Compilation Group (2026) '}GEBCO 2026 type identifier grids, https://www.gebco.net` };
  return md;
}
async function build(which, dirs, workers) {
  const g = GRIDS[which], t0 = Date.now(), min = () => ((Date.now() - t0) / 60e3).toFixed(1), S = 8 * g.C, W3 = g.W / 8, H3 = g.H / 8;
  const out = join(existsSync('/dev/shm') ? '/dev/shm' : dirs.dir, `${RELEASE}-${which}`), final = join(dirs.dir, RELEASE, g.name); // in memory, then copied: small files over a network one by one are slow
  rmSync(out, { recursive: true, force: true });
  for (const k of levelsOf(g)) for (const v of varsAt(g, k)) mkdirSync(join(out, String(k), v), { recursive: true });
  const md = metadata(which);
  for (const [key, v] of Object.entries(md)) { if (key.includes('/')) mkdirSync(join(out, key, '..'), { recursive: true }); writeFileSync(join(out, key), JSON.stringify(v)); }
  writeFileSync(join(out, '.zmetadata'), JSON.stringify({ zarr_consolidated_format: 1, metadata: md }));
  const shared = new SharedArrayBuffer((1 + g.shares.length) * W3 * H3), jobs = [], sizes = {}, areas = {}, sum = (o, m) => { for (const k in m) o[k] = (o[k] || 0) + m[k]; };
  for (let sr = 0; sr * S < g.H; sr++) for (let sc = 0; sc * S < g.W; sc++) jobs.push({ which, sr, sc, shared, out, ...dirs });
  const pool = Array.from({ length: workers }, () => new Worker(fileURLToPath(import.meta.url), { workerData: { origin: true } }));
  await new Promise((resolve, reject) => {
    let next = 0, done = 0; const give = (w) => { if (next < jobs.length) w.postMessage(jobs[next++]); };
    for (const w of pool) { w.on('error', reject); w.on('message', (r) => { sum(sizes, r.size); sum(areas, r.area); if (++done % 20 === 0) console.log(`${which}: ${done} of ${jobs.length} squares, ${min()} min`); if (done === jobs.length) resolve(); else give(w); }); give(w); }
  }).finally(() => Promise.all(pool.map((w) => w.terminate())));
  let n = Array.from({ length: 1 + g.shares.length }, (_, q) => new Uint8Array(shared, q * W3 * H3, W3 * H3)), w = W3, h = H3;
  for (let k = 4; k < LEVELS; k++) {
    const d = w / 2, e = h / 2, from = w;
    if (d % 1 || e % 1) throw new Error(`level ${k}: ${h} × ${w} is odd`);
    n = n.map((a) => { const o = new Uint16Array(d * e); for (let r = 0; r < e; r++) for (let c = 0; c < d; c++) { const i = 2 * r * from + 2 * c; o[r * d + c] = a[i] + a[i + 1] + a[i + from] + a[i + from + 1]; } return o; });
    w = d; h = e;
    for (let R = 0; R * g.C < h; R++) for (let C = 0; C * g.C < w; C++) g.shares.forEach((name, q) => {
      const o = new Int8Array(g.C * g.C).fill(NONE);
      for (let r = 0; r < Math.min(g.C, h - R * g.C); r++) for (let c = 0; c < Math.min(g.C, w - C * g.C); c++) { const p = (R * g.C + r) * w + C * g.C + c; o[r * g.C + c] = pct(n[q + 1][p], n[0][p]); }
      sizes[name] += put(join(out, String(k), name, `${R}.${C}`), o, 1);
    });
  }
  console.log(`${which}: built, ${min()} min; copying`);
  mkdirSync(final, { recursive: true });
  execFileSync('sh', ['-c', 'cd "$1" && find . -type d | (cd "$2" && xargs mkdir -p) && find . -type f -print0 | xargs -0 -P 24 -n 200 sh -c \'d="$1"; shift; for f; do cp "$f" "$d/$f"; done\' _ "$2"', '_', out, final]);
  rmSync(out, { recursive: true, force: true });
  writeFileSync(join(dirs.dir, `counts-${which}.json`), JSON.stringify({ sizes, areas }, null, 1));
  const all = Object.values(areas).reduce((a, b) => a + b, 0), by = {};
  for (const [k, v] of Object.entries(areas)) { const c = k.split('|').pop(); by[c] = (by[c] || 0) + v; }
  console.log(`${which}: ${min()} min, ${(Object.values(sizes).reduce((a, b) => a + b, 0) / 1e6).toFixed(0)} MB; of ${(all / 1e6).toFixed(2)} million km² of water ${['', 'measured', 'from a satellite image', 'estimated', 'not stated'].map((s, c) => c && `${s} ${((100 * (by[c] || 0)) / all).toFixed(1)} %`).filter(Boolean).join(', ')}`);
}

// ---- checks --------------------------------------------------------------------------------------
const random = (seed) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const files = async (p) => { try { return new Uint8Array(readFileSync(p)); } catch { return null; } };
const open = async (path) => { const s = await openStore(path, files), keep = lru(90); return (name, C, r, c) => keep(`${name}/${Math.floor(r / C)}.${Math.floor(c / C)}`, () => s.chunk(name, [Math.floor(r / C), Math.floor(c / C)])).then((b) => b[(r % C) * C + (c % C)]); };
async function verify({ dir, gdir }) {
  let bad = 0; const rnd = random(20261226);
  for (const [which, g] of Object.entries(GRIDS)) {
    const path = join(dir, RELEASE, g.name), at = await open(path), T = await open(join(gdir, 'zarr/gebco-2026/tid.zarr')), Z = await open(join(gdir, 'zarr/gebco-2026/elevation.zarr'));
    const classAt = which === 'emodnet' ? (r, c) => at('0/class', g.C, r, c) : async (r, c) => (await Z('0/elevation', g.C, r, c) < 0 ? classOfCode(await T('0/tid', g.C, r, c)) : 0);
    let missing = 0, n = 0;
    for (const k of levelsOf(g)) for (const v of varsAt(g, k)) for (let R = 0; R * g.C < g.H / 2 ** k; R++) for (let C = 0; C * g.C < g.W / 2 ** k; C++) { n++; if (!existsSync(join(path, String(k), v, `${R}.${C}`))) missing++; }
    console.log(`${which}: ${n} chunks, ${missing} missing`); bad += missing;
    for (let k = 1; k < LEVELS; k++) {
      const f = 2 ** k; let done = 0, differ = 0, mixed = 0;
      while (done < (k > 4 ? 12 : k > 2 ? 40 : 120)) {
        const r = Math.floor((rnd() * g.H) / f), c = Math.floor((rnd() * g.W) / f), cnt = new Array(9).fill(0);
        for (let a = 0; a < f; a++) for (let b = 0; b < f; b++) cnt[await classAt(r * f + a, c * f + b)]++;
        const water = f * f - cnt[0], of = (k) => cnt[k] + cnt[k + GEBCOS]; if (!water && rnd() < 0.95) continue;
        const got = await Promise.all(g.shares.map((v) => at(`${k}/${v}`, g.C, r, c))), want = [of(MEASURED), of(ESTIMATED), of(SATELLITE), cnt[5] + cnt[6] + cnt[7] + cnt[8]].slice(0, g.shares.length).map((v) => pct(v, water));
        done++; if (want[0] > 0 && want[0] < 100) mixed++; if (String(got) !== String(want)) { differ++; console.log(`  level ${k}, ${r} ${c}: ${got}, counted ${want}`); }
      }
      console.log(`${which} level ${k}: ${done} cells counted again (${mixed} mixed), ${differ} differ`); bad += differ;
    }
  }
  return !bad;
}
// The service answers for the cell asked or, in some places, for its neighbour: a name or a flag may differ on a border
async function service({ dir, edir }, N = 30, seed = 1) {
  const g = GRIDS.emodnet, at = await open(join(dir, RELEASE, g.name)), S = await open(join(edir, 'zarr/emodnet-2024/source.zarr')), rnd = random(seed * 7919), { refs } = JSON.parse(readFileSync(join(dir, RELEASE, 'references.json')));
  const n = { asked: 0, silent: 0, name: 0, kind: 0, flag: 0, disputed: 0, disputedSame: 0 };
  while (n.asked < N) {
    const south = Math.sin((27 * Math.PI) / 180), lat = (Math.asin(south + rnd() * (1 - south)) * 180) / Math.PI, lon = -36 + rnd() * 79; // even by area
    const r = Math.floor((g.north - lat) / g.cell), c = Math.floor((lon - g.west) / g.cell), s = lat < 30 && lon > -5 ? 0 : await S('0/source', g.C, r, c);
    if (s !== 1 && s !== 2) continue;
    const ref = await at('0/reference', g.C, r, c), cls = await at('0/class', g.C, r, c), x = g.west + (c + 0.5) * g.cell, y = g.north - (r + 0.5) * g.cell;
    let a = null; for (let k = 0; k < 4 && !a?.reference; k++) a = await fetch(`https://rest.emodnet-bathymetry.eu/depth_sample?geom=POINT(${x.toFixed(6)}%20${y.toFixed(6)})`, { headers: AGENT, signal: AbortSignal.timeout(15e3) }).then((q) => q.json()).catch(() => null);
    n.asked++; if (!a?.reference) { n.silent++; continue; }
    const ours = ref >= 0 ? refs[ref] : [], theirs = a.reference.identifier, survey = ours[0] === 's', same = theirs === ours[2] || theirs === `${ours[1]}_${ours[2]}`;
    n.name += +same; n.kind += +((a.reference.type === 'DTM') === !survey); n.flag += +(!!a.interpolationType === (s === 2));
    if (survey && s === 2) { n.disputed++; n.disputedSame += +((a.elementarySurfaces > 0) === (cls === MEASURED)); // (elementarySurfaces: its name for value_count)
      }
    if (!same) console.log(`  ${y.toFixed(3)} ${x.toFixed(3)}: ${ours[2]}, the service ${theirs}`);
    await wait(250);
  }
  console.log(JSON.stringify(n));
  return n.name >= 0.95 * (n.asked - n.silent);
}

if (isMainThread && process.argv[1] === fileURLToPath(import.meta.url)) {
  const [cmd, dir, ...rest] = process.argv.slice(2), i = rest.indexOf('--workers'), workers = i >= 0 ? Number(rest.splice(i, 2)[1]) : Math.min(8, cpus().length);
  const dirs = { dir, edir: rest[0], gdir: rest[1] };
  if (cmd === 'download' && dir) process.exit((await download(dir)) ? 0 : 1);
  else if (cmd === 'references' && dir) await references(dir);
  else if (cmd === 'build' && rest.length > 1) for (const which of GRIDS[rest[2]] ? [rest[2]] : Object.keys(GRIDS)) await build(which, dirs, workers);
  else if (cmd === 'verify' && rest.length > 1) process.exit((await verify(dirs)) ? 0 : 1);
  else if (cmd === 'service' && rest.length) process.exit((await service(dirs, Number(rest[1]) || 30, Number(rest[2]) || 1)) ? 0 : 1);
  else { console.error('usage: node tools/origin.mjs download|references DIR | build|verify DIR EMODNET_DIR GEBCO_DIR | service DIR EMODNET_DIR [N] [SEED]'); process.exit(2); }
}
