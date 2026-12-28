// Whether everything the page says of a depth agrees with the publishers' own cells there, and so with itself: a click,
// the isobaths (their depth, and solid or broken), the shading, Only what was measured near and far, its legend's
// shares; and the picture itself: ink along the solid lines, gaps along the broken ones. In the real page, at places known and
// at random sea places; what is true is read here from the stores' original cells, with this file's own arithmetic.
//   node test/agree.mjs --url PAGE --data DATA_HOST [--n 200] [--seed 1] [--pages 4] [--only TEXT|TEXT]
// PAGE serves the page, DATA_HOST the data host's folders. TEXT: a place's name, or views (those whose picture alone is read).
// A place the base map has as land, or as water of no known depth, is said and not counted.
import { chromium } from 'playwright-core';
import { chromeOptions } from './serve.mjs';
import { openStore } from '../site/zarr.js';
import { fmtPos } from '../site/format.js';

const args = process.argv.slice(2), arg = (name, or) => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : or);
const URL_ = arg('url', 'http://127.0.0.1:8010').replace(/\/$/, ''), GEO = arg('data', `${URL_}/geodata`), N = +arg('n', 200), PAGES = +arg('pages', 4), D2R = Math.PI / 180;
let seed = +arg('seed', 1);
const random = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; }; // mulberry32: the same places for a seed

// ---- the truth: the original cells -----------------------------------------------------------------
const open = new Map(), chunks = new Map();
const store = (name) => { if (!open.has(name)) open.set(name, openStore(`${GEO}/${name}`, async (u) => { for (let i = 0; ; i++) try { const r = await fetch(u); if (!r.ok) throw new Error(`${r.status} ${u}`); return new Uint8Array(await r.arrayBuffer()); } catch (e) { if (i > 3) throw e; } })); return open.get(name); };
const GRID = { emodnet: { cell: 1 / 960, north: 90, west: -36 }, gebco: { cell: 1 / 240, north: 90, west: -180 } };
async function cellOf(name, array, r, c) {
  const s = await store(name), { shape: [H, W], chunks: [CH, CW], attrs } = s.meta(`0/${array}`), g = name.startsWith('emodnet') || name.includes('emodnet') ? 'emodnet' : 'gebco';
  if (g === 'gebco') c = ((c % W) + W) % W; else if (c < 0 || c >= W || r >= H) return NaN;
  const key = `${name} ${array} ${Math.floor(r / CH)}.${Math.floor(c / CW)}`;
  if (!chunks.has(key)) { chunks.set(key, s.chunk(`0/${array}`, [Math.floor(r / CH), Math.floor(c / CW)])); if (chunks.size > 400) chunks.delete(chunks.keys().next().value); }
  return (await chunks.get(key))[(r % CH) * CW + (c % CW)] * (attrs.scale_factor ?? 1);
}
const place = (g, lon, lat) => [Math.floor((GRID[g].north - lat) / GRID[g].cell), Math.floor((lon - GRID[g].west) / GRID[g].cell)];
const deep = (lon, lat) => Math.max(Math.min(lon + 36, 43 - lon, lat - 30, 90 - lat), Math.min(lon + 36, -5 - lon, lat - 27, 31 - lat)); // how far inside EMODnet's area, degrees
const caspian = (lon, lat) => (lon >= 46.5 && lon <= 55.2 && lat >= 36.5 && lat <= 47.4 ? -28 : 0);
const MEASURED = 1, WORD = { 0: null, 1: 'measured', 2: 'from a satellite image', 3: 'estimated', 4: 'origin not stated' };
const classOf = (code) => (code >= 10 && code <= 15 || code === 17 ? 1 : code === 16 ? 2 : code >= 40 && code <= 48 ? 3 : 4);
const lonIn = (lon) => ((((lon + 180) % 360) + 360) % 360) - 180;
// what the cell at a place says: { by, z (from its own surface), cls (0: no water) }; grid: the one chosen in the page
async function truth(lon, lat, grid) {
  lon = lonIn(lon);
  if (grid !== 'gebco' && deep(lon, lat) >= 0.125) {
    const [r, c] = place('emodnet', lon, lat), [z, v] = await Promise.all([cellOf('emodnet-2024/elevation.zarr', 'elevation', r, c), cellOf('depth-origins-2026-12-28/emodnet-2024.zarr', 'class', r, c)]);
    return { by: v > 4 ? 'gebco' : 'emodnet', z, cls: v > 4 ? v - 4 : v };
  }
  const [r, c] = place('gebco', lon, lat), [z, code] = await Promise.all([cellOf('gebco-2026/elevation.zarr', 'elevation', r, c), cellOf('gebco-2026/tid.zarr', 'tid', r, c)]), d = z - caspian(lon, lat);
  return { by: 'gebco', z: d, cls: z < 0 && d < 0 && code > 0 && code < 127 ? classOf(code) : z < 0 && d < 0 ? 4 : 0 };
}
// the depths of the cells within n of a place, in each grid that may be drawn there (the area's edge blends two): [lowest, highest]
async function range(lon, lat, grid, n) {
  lon = lonIn(lon);
  const d = grid === 'gebco' ? -1 : deep(lon, lat), of = async (g, name) => { const [r, c] = place(g, lon, lat), k = g === 'gebco' ? 2 : n, jobs = []; for (let j = -k; j <= k; j++) for (let i = -k; i <= k; i++) jobs.push(cellOf(name, 'elevation', r + j, c + i)); return Promise.all(jobs); };
  const all = [...(d > 0 ? await of('emodnet', 'emodnet-2024/elevation.zarr') : []), ...(d < 0.25 ? await of('gebco', 'gebco-2026/elevation.zarr') : [])].filter(Number.isFinite).map((z) => Math.min(0, z - caspian(lon, lat)));
  return [Math.min(...all), Math.max(...all)];
}
// the share of the water measured in the box [w, s, e, n], n × n points of it, per cent; null: no water
async function share([w, s, e, n], grid, k) {
  const jobs = []; for (let j = 0; j < k; j++) for (let i = 0; i < k; i++) jobs.push(truth(w + ((i + 0.5) / k) * (e - w), s + ((j + 0.5) / k) * (n - s), grid));
  const cls = (await Promise.all(jobs)).filter((t) => t.cls > 0);
  return cls.length ? (100 * cls.filter((t) => t.cls === MEASURED).length) / cls.length : null;
}
// every cell of the box [w, s, e, n] where the map draws a depth (water(lon, lat)), weighed by its area: the shares of its water, per cent, of each class; null: no water
async function viewCount([w, s, e, n], grid, water) {
  const by = grid !== 'gebco' && deep((w + e) / 2, (s + n) / 2) >= 0.125 ? 'emodnet' : 'gebco', { cell, north, west } = GRID[by], lonAt = (c) => west + (c + 0.5) * cell, latAt = (r) => north - (r + 0.5) * cell;
  const rows = [Math.floor((north - n) / cell), Math.floor((north - s) / cell)], cols = [Math.floor((w - west) / cell), Math.floor((e - west) / cell)], sum = {}; let sea = 0;
  // a view the area's edge crosses holds cells of both: place by place
  if (grid !== 'gebco' && [w, e].some((x) => [s, n].some((y) => (deep(x, y) >= 0.125 ? 'emodnet' : 'gebco') !== by))) return null;
  for (let r = rows[0]; r <= rows[1]; r++) {
    const a = Math.cos(latAt(r) * D2R), line = await Promise.all(Array.from({ length: cols[1] - cols[0] + 1 }, (_, i) => truth(lonAt(cols[0] + i), latAt(r), grid)));
    for (const [i, q] of line.entries()) if (q.cls > 0 && water(lonAt(cols[0] + i), latAt(r))) { sea += a; sum[q.cls] = (sum[q.cls] ?? 0) + a; }
  }
  return sea ? { measured: (100 * (sum[1] ?? 0)) / sea, estimated: (100 * (sum[3] ?? 0)) / sea } : null;
}
const latOf = (Y) => Math.atan(Math.sinh(Math.PI * (1 - 2 * Y))) / D2R, yOf = (lat) => (1 - Math.asinh(Math.tan(lat * D2R)) / Math.PI) / 2;

// ---- the places ------------------------------------------------------------------------------------
const KNOWN = [['White Sea', 65.409, 38.159], ['Lofoten', 71.430, 10.159], ['Fram Strait', 78.375, -1.136], ['Naples', 40.60, 14.10], ['Salamis', 37.95, 23.40], ['North Sea', 54.5, 3.0], ['South Pacific', -24.93, -125.60], ['Antarctica', -65.827, 81.527], ['Wadden Sea', 53.75, 8.05], ['The Hague, beside polders', 52.12, 4.18], ['McMurdo, beside an ice shelf', -77.62, 166.2]];
// views whose picture alone is read: water the base map has twice, as sea and as river, from the zoom it does
const VIEWS = [['Rio de la Plata', 8, -35.2, -56.5], ['Chesapeake', 9, 37.6, -76.1], ['Elbe', 9, 53.95, 8.9]];
const places = KNOWN.map(([name, lat, lon]) => ({ name, lat, lon, grid: 'emodnet', known: true }));
places.push(...KNOWN.slice(0, 6).map(([name, lat, lon]) => ({ name: `${name}, GEBCO chosen`, lat, lon, grid: 'gebco' })));
// by area: half of them in EMODnet's waters (every fifth of those with GEBCO's grid chosen), half anywhere
for (let k = 0; k < N;) {
  const europe = k < N / 2, [s, n] = europe ? [30, 84] : [-78, 84], lat = Math.asin(Math.sin(s * D2R) + random() * (Math.sin(n * D2R) - Math.sin(s * D2R))) / D2R, lon = europe ? -36 + random() * 79 : -180 + random() * 360, grid = europe && k % 5 === 4 ? 'gebco' : 'emodnet';
  if (!((await truth(lon, lat, grid)).cls > 0)) continue;
  places.push({ look: k % 10 === 0, name: `random ${k++}`, lat: +lat.toFixed(5), lon: +lon.toFixed(5), grid });
}

// ---- the page asked --------------------------------------------------------------------------------
const Z = 10, W = 640, H = 512, ON = 'chart,coastline,depth,searelief,isobaths,depthsource,legend';
const tally = {}, bad = [], aside = [], came = [], late = []; // came: ms from each page's opening to its legend's shares; late: not there at the first asking
const count = (what, ok, p, say) => { const t = (tally[what] ||= [0, 0]); t[0]++; if (!ok) { t[1]++; bad.push(`${what}: ${p.name} ${fmtPos(p.lat, p.lon)} (${p.grid}): ${say}`); } };
const note = (what, v) => { (tally[what] ||= [0, 0, []])[2].push(v); };
const settled = (page) => page.waitForFunction(() => { window.still = map.loaded() && map.areTilesLoaded() ? (window.still || 0) + 1 : 0; return window.still > 3; }, null, { timeout: 60000, polling: 150 });
const clicked = async (page) => {
  const at = await page.evaluate(() => { const r = map.getContainer().getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
  await page.mouse.click(...at);
  await page.waitForFunction(() => document.querySelector('.depthpop') && !map.getContainer().hasAttribute('aria-busy'), null, { timeout: 30000 }).catch(() => {});
  return page.evaluate(() => { const b = document.querySelector('.depthpop .maplibregl-popup-content > div'); return b && { head: b.querySelector('b')?.textContent, word: b.querySelector('small')?.textContent }; });
};

// the picture: the isobaths alone, in black on white, read along each line far from any other: a broken one has gaps, a solid one none
// (the tiles' own word was not enough: a line held twice had its gaps filled by its second copy)
async function picture(page, p) {
  const ink = await page.evaluate(async () => {
    const lineLayers = map.getStyle().layers.map((l) => l.id).filter((id) => /^isobaths(-broken)?(-\d)?$/.test(id)), was = map.getStyle().layers.map((l) => [l.id, map.getLayoutProperty(l.id, 'visibility')]), paint = lineLayers.map((id) => [id, map.getPaintProperty(id, 'line-color'), map.getPaintProperty(id, 'line-width')]), bg = map.getPaintProperty('bg', 'background-color');
    for (const [id] of was) if (!lineLayers.includes(id) && id !== 'bg') map.setLayoutProperty(id, 'visibility', 'none');
    for (const id of lineLayers) { map.setPaintProperty(id, 'line-color', '#000'); map.setPaintProperty(id, 'line-width', 2); }
    map.setPaintProperty('bg', 'background-color', '#fff');
    await new Promise((r) => { setTimeout(r, 8000); map.once('idle', r); map.triggerRepaint(); });
    const W = map.getContainer().clientWidth, H = map.getContainer().clientHeight, shot = await new Promise((done) => { map.once('render', () => { const c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(map.getCanvas(), 0, 0, W, H); done(g.getImageData(0, 0, W, H).data); }); map.triggerRepaint(); });
    const lines = lineLayers.flatMap((id) => map.queryRenderedFeatures({ layers: [id] })).flatMap((f) => (f.geometry.type === 'LineString' ? [f.geometry.coordinates] : f.geometry.coordinates).map((c) => ({ kind: f.properties.measured, ele: f.properties.ele, pts: c.map((q) => map.project(q)) })));
    // which lines pass each square of 6 px: a place with one of another depth beside it is not read (one of the same depth is what is looked for: a second copy)
    const seen = new Map(); lines.forEach((l, i) => { for (const q of l.pts) { const k = `${Math.round(q.x / 6)},${Math.round(q.y / 6)}`; (seen.get(k) || seen.set(k, new Set()).get(k)).add(i); } });
    const alone = (q, i) => { for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const j of seen.get(`${Math.round(q.x / 6) + a},${Math.round(q.y / 6) + b}`) ?? []) if (lines[j].ele !== lines[i].ele) return false; return true; };
    const out = [];
    lines.forEach((l, i) => { let on = 0, n = 0; for (let k = 1; k < l.pts.length; k++) { const a = l.pts[k - 1], b = l.pts[k], len = Math.hypot(b.x - a.x, b.y - a.y); for (let d = 0; d < len; d++) { const q = { x: a.x + ((b.x - a.x) * d) / len, y: a.y + ((b.y - a.y) * d) / len }; if (q.x < 3 || q.y < 3 || q.x > W - 3 || q.y > H - 3 || !alone(q, i)) continue; n++; if (shot[(Math.round(q.y) * W + Math.round(q.x)) * 4] < 150) on++; } } if (n > 80) out.push([l.kind, on / n]); });
    for (const [id, v] of was) map.setLayoutProperty(id, 'visibility', v ?? 'visible'); for (const [id, c, w] of paint) { map.setPaintProperty(id, 'line-color', c); map.setPaintProperty(id, 'line-width', w); } map.setPaintProperty('bg', 'background-color', bg);
    return out;
  });
  for (const [kind, on] of ink) count(kind ? 'picture: a solid isobath has no gaps' : 'picture: a broken isobath has gaps', kind ? on > 0.85 : on < 0.85, p, `ink along ${(100 * on).toFixed(0)} % of it`);
}

async function ask(page, p) {
  await page.goto('about:blank');
  await page.goto(`${URL_}/#v=${Z}/${p.lat}/${p.lon}&on=${ON}${p.grid === 'gebco' ? '&grid=gebco' : ''}`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.map?.getCanvas, null, { timeout: 60000 });
  await settled(page);
  // a click in the middle, where the place is: a depth of the cells there, and its cell's word and publisher
  const box = await clicked(page);
  if (!/^[\dU]/.test(box?.head)) { aside.push(`${p.name} ${fmtPos(p.lat, p.lon)}: ${box?.head ?? 'nothing said'}`); return; }
  const [low, high] = await range(p.lon, p.lat, p.grid, 3), depth = box.head.startsWith('U') ? 0 : -parseInt(box.head);
  count('click: the depth is that of the cells there', depth >= low - 1 && depth <= Math.max(high, -1) + 1, p, `${box.head}, the cells ${low} to ${high}`);
  const e = 0.7 / 960, near0 = await Promise.all([[0, 0], ...[-e, 0, e].flatMap((a) => [-e, 0, e].map((b) => [a, b]))].map(([a, b]) => truth(p.lon + a, p.lat + b, p.grid))); // a click is a whole pixel, which may fall in the cell beside
  const words = near0.map((q) => `${{ emodnet: 'EMODnet 2024', gebco: 'GEBCO 2026' }[q.by]} · ${WORD[q.cls] ?? 'none here: from the water beside it'}`);
  count('click: the word is the cell\'s', words.includes(box.word), p, `${box.word}, the cell ${words[0]}`);

  // what the map draws in the view
  const drawn = await page.evaluate(async ({ lon, lat, grid, Z }) => {
    const [{ clipper }, { OMT_TILEJSON }, { tileXY }] = await Promise.all(['./clip.js', './catalog.js', './geo.js'].map((f) => import(f)));
    const clip = clipper({ mode: 'sea', omtTileJson: OMT_TILEJSON, grid: grid === 'gebco' ? 'gebco' : null });
    const pixel = async (z) => { // the shading's and the paper's tile there: the depth, the paper's opacity, the pixel's middle
      const { x: X, y: Y } = tileXY(lon, lat, z), x = Math.floor(X), y = Math.floor(Y), i = Math.floor((X - x) * 256), j = Math.floor((Y - y) * 256);
      const [m, paper] = await Promise.all([clip.shown(z, x, y), clip.paper(z, x, y)]), g = new OffscreenCanvas(256, 256).getContext('2d', { willReadFrequently: true });
      g.drawImage(paper, 0, 0);
      return { z, depth: m[j * 256 + i], paper: g.getImageData(i, j, 1, 1).data[3], X: (x + (i + 0.5) / 256) / 2 ** z, Y: (y + (j + 0.5) / 256) / 2 ** z };
    };
    const b = map.getBounds();
    // where the shading draws a depth, a point every quarter of its tiles' pixels: { x0, y0, w, h, on } in pixels of zoom Z + 1
    const waterIn = async () => {
      const z = Z + 1, a = tileXY(b.getWest(), b.getNorth(), z), c = tileXY(b.getEast(), b.getSouth(), z), x0 = Math.floor(a.x), y0 = Math.floor(a.y), w = Math.floor(c.x) - x0 + 1, h = Math.floor(c.y) - y0 + 1, on = [];
      for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const m = await clip.shown(z, x0 + i, y0 + j); let bits = ''; for (let k = 0; k < m.length; k++) bits += m[k] < 0 ? '1' : '0'; on.push(bits); }
      return { z, x0, y0, w, on };
    };
    const lines = map.querySourceFeatures('isobaths', { sourceLayer: 'contours' }).flatMap((f) => (f.geometry.type === 'LineString' ? [f.geometry.coordinates] : f.geometry.coordinates).map((c) => ({ ele: f.properties.ele, measured: f.properties.measured, c })));
    return { lines, near: await pixel(Z + 1), far: [await pixel(4), await pixel(7)], view: [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()], water: await waterIn(b) };
  }, { ...p, Z });

  // the shading's depth, among the cells round the place; the paper, from the cell alone (near) or its coarser cell's count (far)
  const { near } = drawn;
  if (Number.isFinite(near.depth)) {
    const [lo, hi] = await range(p.lon, p.lat, p.grid, 3);
    count('shading: the depth is that of the cells there', near.depth >= lo - 1 && near.depth <= Math.max(hi, -1) + 1, p, `${near.depth.toFixed(1)}, the cells ${lo} to ${hi}`);
    // (close in the paper is the mean over a cell's width: whole or none only where the cells beside say the same)
    const lon0 = near.X * 360 - 180, lat0 = latOf(near.Y), c = GRID[p.grid !== 'gebco' && deep(p.lon, p.lat) >= 0.125 ? 'emodnet' : 'gebco'].cell;
    const at = await truth(lon0, lat0, p.grid), beside = await Promise.all([-c, 0, c].flatMap((a) => [-c, 0, c].map((b) => truth(lon0 + a, lat0 + b, p.grid)))), alike = beside.every((q) => q.cls > 0 && (q.cls === MEASURED) === (at.cls === MEASURED)), blank = at.cls === MEASURED ? 0 : 255;
    if (alike && Math.abs(deep(p.lon, p.lat) - 0.125) > 0.002) count('Only what was measured: paper where the cells were not measured, none where they were', near.paper === blank, p, `opacity ${near.paper}, the cell ${WORD[at.cls]}`);
  }
  for (const f of drawn.far) {
    if (!Number.isFinite(f.depth) || Math.abs(deep(p.lon, p.lat)) < 0.5) continue; // land at that zoom; the area's edge, where a far pixel is wider than the blend
    const lon = f.X * 360 - 180, lat = latOf(f.Y), g = p.grid !== 'gebco' && deep(lon, lat) >= 0.125 ? 'emodnet' : 'gebco', { cell, north, west } = GRID[g], k = Math.max(0, Math.min(6, Math.floor(Math.log2(360 / (256 * 2 ** f.z) / cell)))), m = 2 ** k;
    const r = Math.floor((north - lat) / cell / m) * m, c = Math.floor((lon - west) / cell / m) * m;
    let water = 0, seen = 0; const jobs = [];
    for (let j = 0; j < m; j++) for (let i = 0; i < m; i++) jobs.push(truth(west + (c + i + 0.5) * cell, north - (r + j + 0.5) * cell, p.grid).then((q) => { if (q.cls > 0) { water++; if (q.cls === MEASURED) seen++; } }));
    await Promise.all(jobs);
    const measured = water ? (100 * seen) / water : 0, blank = 255 * (1 - Math.min(1, measured / 75));
    count('Only what was measured far out: the paper is the share of the original cells not measured', Math.abs(f.paper - blank) <= 4, p, `zoom ${f.z - 1}: opacity ${f.paper}, ${measured.toFixed(1)} % of ${water} cells measured: ${blank.toFixed(0)}`);
  }

  const N2 = 512 * 2 ** Z, px = ([lon, lat]) => [((lon + 180) / 360) * N2, yOf(lat) * N2], ll = ([x, y]) => [(x / N2) * 360 - 180, latOf(y / N2)];
  const square = ([x, y], h = 8) => { const [w, n] = ll([x - h, y - h]), [e, s] = ll([x + h, y + h]); return [w, s, e, n]; };

  // the isobaths, every 40 px along each: its depth among the cells there; solid where half of the cells in a square of 16 px
  // were measured, but for a stretch under 24 px, which may have its neighbours' kind
  let length = 0, other = 0;
  for (const { ele, measured, c } of drawn.lines.slice(0, 60)) {
    const pts = c.map(px), at = [0]; for (let i = 1; i < pts.length; i++) at.push(at[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    const along = (d) => { let i = 1; while (i < at.length - 1 && at[i] < d) i++; const f = (d - at[i - 1]) / (at[i] - at[i - 1] || 1); return [pts[i - 1][0] + f * (pts[i][0] - pts[i - 1][0]), pts[i - 1][1] + f * (pts[i][1] - pts[i - 1][1])]; };
    const wrong = async (d) => { const s = await share(square(along(d)), p.grid, 12); return s !== null && Math.abs(s - 50) > 12 && s > 50 !== !!measured; }; // near half: either
    for (let d = Math.min(20, at.at(-1) / 2); d < Math.min(at.at(-1), 400); d += 40) {
      const q = ll(along(d)), [lo, hi] = await range(...q, p.grid, 4), e = ele; // in metres below its own surface
      count('isobaths: the depth of the cells they cross', e >= lo - 1 && e <= hi + 1, p, `${e} m at ${q.map((v) => v.toFixed(4))}, the cells ${lo} to ${hi}`);
      length++;
      const cell = await truth(...q, p.grid); if (cell.cls > 0 && (cell.cls === MEASURED) !== !!measured) other++;
      const kind = 'isobaths: solid where at least half of the cells were measured, broken where not';
      if (!(await wrong(d))) { count(kind, true); continue; }
      let a = d, b = d; // the stretch round it that says other than the cells
      while (a > 0 && b - a <= 40 && await wrong(a - 3)) a -= 3;
      while (b < at.at(-1) && b - a <= 40 && await wrong(b + 3)) b += 3;
      count(kind, b - a <= 30, p, `${ele} m, ${measured ? 'solid' : 'broken'} for ${b - a} px at ${q.map((v) => v.toFixed(4))} against the cells`);
    }
  }
  if (length) note('isobaths: against the one cell under the line', [length, other]);

  if (p.known || p.look) await picture(page, p); // drawn again for it: at every tenth place

  // the legend's shares of the view, against the cells of the view
  // (asked a number of times, not for a time: this script's own counting for the other pages may hold its timers for seconds; the page notes itself when the shares came)
  let legend = null;
  for (let k = 0; k < 75 && !legend; k++) { if (k) await page.waitForTimeout(200); legend = await page.evaluate(() => { const t = document.querySelector('#legends [data-legend=depthsource]')?.getAttribute('aria-label'); return /measured \d+ %/.test(t) ? [...t.matchAll(/(?<!not )(measured|estimated) (\d+) %/g)].map((m) => [m[1], +m[2]]) : null; }); if (k === 0 && !legend) late.push(p.name); }
  came.push(await page.evaluate(() => window.legendAt ?? NaN));
  const says = Object.fromEntries(legend ?? []), seas = drawn.water, real = await viewCount(drawn.view, p.grid, (lon, lat) => { const n = 2 ** seas.z, X = ((lon + 180) / 360) * n, Y = yOf(lat) * n, i = Math.floor(X) - seas.x0, j = Math.floor(Y) - seas.y0; return seas.on[j * seas.w + i]?.[Math.floor((Y % 1) * 256) * 256 + Math.floor((X % 1) * 256)] === '1'; });
  if (real) count('legend: the shares of the view are the cells\'', Math.abs(says.measured - real.measured) <= 2 && Math.abs((says.estimated ?? 0) - real.estimated) <= 2, p, `says ${says.measured} and ${says.estimated} %, the cells ${real.measured.toFixed(1)} and ${real.estimated.toFixed(1)}${legend ? '' : ` (${await page.evaluate(() => { const e = document.querySelector('#legends [data-legend=depthsource]'); return e ? `${e.getAttribute('aria-label')}, ${e.dataset.key}` : 'no legend'; })})`}`);
}

const browser = await chromium.launch(chromeOptions()), only = arg('only', '').split('|'), queue = places.filter((p) => only.some((t) => p.name.includes(t))), t0 = Date.now();
let done = 0;
await Promise.all(Array.from({ length: Math.min(PAGES, queue.length) }, async () => {
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, serviceWorkers: 'block', acceptDownloads: true }), page = await ctx.newPage();
  await ctx.addInitScript(() => { const t = setInterval(() => { if (/measured \d+ %/.test(document.querySelector('#legends [data-legend=depthsource]')?.getAttribute('aria-label'))) { window.legendAt = performance.now(); clearInterval(t); } }, 100); });
  for (let p; (p = queue.shift());) {
    try { await ask(page, p); } catch (e) { count('asked', false, p, e.message.split('\n')[0]); }
    if (!(++done % 20)) console.log(`${done} places, ${Math.round((Date.now() - t0) / 1000)} s`);
  }
}));
for (const [name, z, lat, lon] of only.some((t) => 'views'.includes(t)) ? VIEWS : []) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' }), page = await ctx.newPage(), p = { name, lat, lon, grid: 'emodnet' };
  try { await page.goto(`${URL_}/#v=${z}/${lat}/${lon}&on=${ON}`); await page.waitForFunction(() => window.map?.getCanvas, null, { timeout: 60000 }); await settled(page); await picture(page, p); } catch (e) { count('asked', false, p, e.message.split('\n')[0]); }
  await ctx.close();
}
await browser.close();
console.log(`\n${done} places (seed ${arg('seed', 1)}): ${KNOWN.length} known, ${N} random\n`);
for (const [what, [n, wrong, notes]] of Object.entries(tally)) console.log(notes ? `      ${what}: ${notes.reduce((a, [m]) => a + m, 0)} points, ${((100 * notes.reduce((a, [, o]) => a + o, 0)) / notes.reduce((a, [m]) => a + m, 0)).toFixed(1)} % of another kind (the generalisation's cost, not a fault)` : `${wrong ? 'FAIL' : 'ok  '}  ${what}: ${n - wrong} of ${n}`);
came.sort((a, b) => a - b); if (came.length) console.log(`      legend: its shares ${(came[came.length >> 1] / 1000).toFixed(1)} s after opening (median), ${(came.at(-1) / 1000).toFixed(1)} at most; not yet there when first asked: ${late.length}`);
if (aside.length) console.log(`\nnot counted, the map has no known depth there (${aside.length}):\n  ${aside.join('\n  ')}`);
if (bad.length) console.log(`\n${bad.length} do not agree:\n  ${bad.slice(0, 80).join('\n  ')}`);
process.exit(bad.length ? 1 : 0);
