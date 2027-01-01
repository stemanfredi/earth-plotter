import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GROUPS, ITEMS, EOX_YEARS, DEPTH_SCHEMES, DEPTH_BANDS, NO_DEPTH, NO_DEPTH_HATCH, NO_DEPTH_M, NO_DEPTH_HATCH_M, EDGE_M, DEPTH_LEVELS, classOfCode, MEASURED, SATELLITE, ESTIMATED, UNSTATED, DEM_TILES, domainEnd, gibsDomainUrl, CMEMS, drawsOf, DENSITY, densityTiles } from '../../site/catalog.js';
import { cmemsStyle } from '../../site/cmems.js';
import { buildStyle, depthRamp, SEA_PICTURES } from '../../site/style.js';
import { CSP_HOSTS } from '../../tools/deps.mjs';

const style = buildStyle({ seaUrls: {}, landDemUrl: 'clip-land://{z}/{x}/{y}', contourUrl: 'c://b', date: '2026-10-19' });
const NO_LAYERS = new Set(['legend']); // items that drive the page, not style layers

test('every menu item has a group and layers; every item layer has an item', () => {
  const groups = new Set(GROUPS.map((g) => g.id));
  const ids = new Set(ITEMS.map((i) => i.id));
  assert.equal(ids.size, ITEMS.length, 'duplicate item id');
  for (const it of ITEMS) {
    assert.ok(groups.has(it.group), `${it.id}: unknown group ${it.group}`);
    const info = it.infoOf?.(Object.keys(it.variants)[0]) ?? it.info; // an item whose ⓘ follows its variant: its default's
    assert.ok(info?.src && info?.lic && info?.res, `${it.id}: provenance incomplete`);
    if (it.infoOf) for (const v of Object.keys(it.variants)) assert.ok(it.infoOf(v)?.src, `${it.id}: ${v} without provenance`);
    if (!NO_LAYERS.has(it.id)) assert.ok(style.layers.some((l) => l.metadata?.item === it.id), `${it.id}: no layers`);
  }
  for (const l of style.layers) if (l.metadata?.item) assert.ok(ids.has(l.metadata.item), `${l.id}: unknown item`);
});

test('layer ids unique, sources defined, item layers start hidden', () => {
  const seen = new Set();
  for (const l of style.layers) {
    assert.ok(!seen.has(l.id), `duplicate layer ${l.id}`);
    seen.add(l.id);
    if (l.source) assert.ok(style.sources[l.source], `${l.id}: missing source ${l.source}`);
    if (l.metadata?.item) assert.equal(l.layout?.visibility, 'none', `${l.id} not hidden at start`);
  }
});

test('variants: each choice has a layer, except colour schemes', () => {
  for (const it of ITEMS.filter((i) => i.variants && i.id !== 'depth' && !i.kind)) { // density, Copernicus: one layer, a tile URL per choice
    for (const v of Object.keys(it.variants)) {
      assert.ok(style.layers.some((l) => l.metadata?.item === it.id && l.metadata.variant === v), `${it.id}/${v}: no layer`);
    }
  }
  assert.deepEqual(Object.keys(ITEMS.find((i) => i.id === 'depth').variants), Object.keys(DEPTH_SCHEMES));
});

test('satellite: EOX\'s yearly mosaics, newest first and the default, then Esri\'s with a key; credits and licences by year', () => {
  const sat = ITEMS.find((it) => it.id === 'sat');
  const key = (y) => `eox${String(y).slice(2)}`;
  assert.deepEqual(EOX_YEARS, [...EOX_YEARS].sort((a, b) => b - a), 'newest first');
  assert.deepEqual(Object.keys(sat.variants), [...EOX_YEARS.map(key), 'esri']);
  assert.equal(Object.keys(sat.variants)[0], key(Math.max(...EOX_YEARS)), 'the newest year is the default');
  assert.ok(Object.hasOwn(sat.variants, 'eox16') && Object.hasOwn(sat.variants, 'eox24'), 'the keys links have carried still read');
  for (const y of EOX_YEARS) {
    const src = style.sources[key(y)];
    assert.match(src.tiles[0], y === 2016 ? /\/s2cloudless_3857\// : new RegExp(`/s2cloudless-${y}_3857/`));
    assert.ok(src.attribution.includes(`EOxCloudless</a> ${y} `) && src.attribution.endsWith(y < 2018 ? 'CC BY 4.0' : 'CC BY-NC-SA 4.0'), `${y}: its credit names the year and its licence`);
    assert.equal(sat.variants[key(y)].endsWith('CC BY'), y < 2018, `${y}: the open years marked`);
  }
  assert.ok(!EOX_YEARS.includes(2017), '2017 is Europe-only');
  const imagery = Object.entries(style.sources).filter(([, s]) => (s.tiles || []).some((t) => /World_Imagery|arcgisonline/.test(t)));
  assert.deepEqual(imagery.map(([id]) => id), ['esri'], 'Esri\'s imagery: one source, the keyed one');
  assert.match(imagery[0][1].tiles[0], /^https:\/\/ibasemaps-api\.arcgis\.com\//, 'the keyed host, not the keyless one');
  assert.match(imagery[0][1].attribution, /^Powered by <a href="https:\/\/www\.esri\.com">Esri<\/a> · /);
});

test('every remote source host is allowed by the CSP', () => {
  // a host, or a host and path (CSP: a source ending in / allows what is under it)
  const ok = (u) => CSP_HOSTS.some((h) => (h.endsWith('/') ? u.startsWith(h) : new URL(u).origin === h));
  for (const [id, src] of Object.entries(style.sources)) {
    for (const u of [src.url, ...(src.tiles || [])].filter((x) => x && /^https?:/.test(x))) assert.ok(ok(u), `${id}: ${u} not in CSP_HOSTS (site/hosts.js)`);
  }
  assert.ok(ok(DEM_TILES), 'the DEM (clip.js) not allowed');
  assert.ok(ok(style.glyphs), 'glyph host not allowed');
});

const luminance = (hex) => {
  const [r, g, b] = hex.match(/[0-9a-f]{2}/gi).map((x) => parseInt(x, 16) / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
test('depth schemes: ascending depths; atlas darkens with depth, nautical lightens', () => {
  for (const [name, stops] of Object.entries(DEPTH_SCHEMES)) {
    for (let i = 1; i < stops.length; i++) assert.ok(stops[i][0] > stops[i - 1][0], `${name}: depths not ascending`);
  }
  const L = (name) => DEPTH_SCHEMES[name].map(([, c]) => luminance(c));
  assert.ok(L('atlas').every((v, i, a) => i === 0 || v < a[i - 1]), 'atlas must get darker with depth');
  assert.ok(L('nautical').every((v, i, a) => i === 0 || v > a[i - 1]), 'nautical must get lighter with depth');
  for (const name of DEPTH_BANDS) for (const [d] of DEPTH_SCHEMES[name].slice(1)) assert.ok(d === 2 || DEPTH_LEVELS.includes(d), `${name}: a band's edge at ${d} m, where no isobath is`);
});

test('depthRamp: elevations ascending, a band\'s edge where the isobath of its depth is traced, unknown water grey right above the surface and its hatch darker, land clear', () => {
  for (const [name, stops] of Object.entries(DEPTH_SCHEMES)) {
    const ramp = depthRamp(stops, DEPTH_BANDS.has(name)).slice(3), at = ramp.filter((_, i) => !(i % 2)), colour = Object.fromEntries(at.map((e, i) => [e, ramp[2 * i + 1]]));
    assert.ok(at.every((e, i) => !i || e > at[i - 1]), `${name}: ${at.join(' ')}`);
    assert.equal(colour[0], NO_DEPTH);
    assert.ok(colour[NO_DEPTH_M] === NO_DEPTH && colour[NO_DEPTH_HATCH_M] === NO_DEPTH_HATCH && colour[at.at(-1)] === 'rgba(255,255,255,0)', name);
    if (!DEPTH_BANDS.has(name)) for (const [d, c] of stops) { if (d) assert.equal(colour[-d], c, `${name} ${d}`); }
    else for (const [k, [d, c]] of stops.entries()) if (d) assert.deepEqual([colour[-(d + EDGE_M)], colour[-(d + EDGE_M) + d * 0.004]], [c, stops[k - 1][1]], `${name} ${d}`);
  }
});

test('density datasets: "all types" first, codes map to WMS layers and times, sensible defaults', async () => {
  for (const id of Object.keys(DENSITY)) {
    const it = ITEMS.find((i) => i.id === id);
    assert.equal(Object.keys(it.variants)[0], 'all', `${id}: the app's default variant is the first key`);
    assert.equal(it.on, undefined, `${id}: off by default`);
    assert.ok(DENSITY[id].periods.includes(DENSITY[id].defaultPeriod), `${id}: default period listed`);
  }
  assert.match(densityTiles('traffic', 't10', '2021')[0], /layers=vesseldensity_10avg&.*time=2021-01-01T/);
  assert.match(densityTiles('routes', 't04', '2026-07')[0], /layers=routedensity_04&.*time=2026-07-01T/);
  assert.equal(DENSITY.routes.defaultPeriod, DENSITY.routes.periods[0], 'routes: newest month by default');
  const months = DENSITY.routes.periods.map((p) => { const [y, m] = p.split('-').map(Number); return y * 12 + m; });
  assert.ok(months.every((m, i) => !i || m === months[i - 1] - 1), 'routes: every month, newest first, no gap');
  assert.equal(DENSITY.routes.periodLabel('2026-07'), 'Jul 2026');
});

test('GIBS: the newest date a layer has, from DescribeDomains', () => {
  assert.equal(domainEnd('<Domains><DimensionDomain><Domain>2026-08-20/2026-10-18/P1D</Domain></DimensionDomain></Domains>'), '2026-10-18');
  assert.equal(domainEnd('<Domain>2026-08-20/2026-09-01/P1D,2026-09-03/2026-10-19/P1D</Domain>'), '2026-10-19');
  assert.equal(domainEnd('<Domains></Domains>'), null);
  assert.match(gibsDomainUrl('terra', '2026-08-20', '2026-10-20'), /MODIS_Terra_CorrectedReflectance_TrueColor\/default\/GoogleMapsCompatible_Level9\/all\/2026-08-20--2026-10-20\.xml$/);
});

test('Copernicus: items, variants and parts agree; styles fix the range', () => {
  for (const it of ITEMS.filter((i) => i.kind === 'cmems')) {
    assert.ok(CMEMS[it.id], `${it.id} has datasets`);
    assert.ok(style.layers.some((l) => l.metadata?.item === it.id && l.source === `cmems-${it.id}`));
  }
  for (const v of Object.values(CMEMS).flatMap(Object.values)) {
    for (const p of v.parts) assert.equal(p.split('/').length, 3, `${p}: product/dataset/variable`);
    assert.ok(v.range[0] < v.range[1]);
  }
  assert.equal(cmemsStyle(CMEMS.currents.surface), 'cmap:speed,range:0/1.5,vectorStyle:solidAndVector');
});

test('Copernicus colours and arrows: what each draws, styles, arrows drawn over colours', () => {
  assert.deepEqual(drawsOf(CMEMS.currents.surface), ['colour', 'arrows']);
  assert.deepEqual(drawsOf(CMEMS.wind.observed), ['arrows']);
  assert.deepEqual(drawsOf(CMEMS.waves.height), ['colour']);
  assert.equal(cmemsStyle(CMEMS.currents.surface, 'arrows'), 'cmap:speed,range:0/1.5,vectorStyle:vector');
  assert.equal(cmemsStyle(CMEMS.currents.surface, 'colour'), 'cmap:speed,range:0/1.5');
  assert.equal(cmemsStyle(CMEMS.wind.observed, 'arrows'), 'cmap:thermal,range:0/25,vectorStyle:vector');
  const order = buildStyle({ seaUrls: {}, landDemUrl: 'x', contourUrl: 'x', date: '2026-10-21' }).layers.map((l) => l.id).filter((id) => id.startsWith('cmems-'));
  assert.deepEqual(order.slice(-3), ['cmems-currents', 'cmems-normalcurrents', 'cmems-wind'], `layers that draw arrows come last: ${order.join(' ')}`);
});

test('every overlay drawn in colours or symbols has a legend, and Europe-only layers say so', () => {
  for (const it of ITEMS.filter((i) => i.tiles || i.kind === 'classes')) {
    const legend = it.kind === 'classes' ? it.legend : null;
    assert.ok(legend, `${it.id}: no legend`);
    if (it.kind === 'classes') for (const v of Object.keys(it.variants || { all: 1 })) assert.ok(it.legend(v), `${it.id} ${v}: no legend`);
    if (it.tiles) for (const v of Object.keys(it.variants || { all: 1 })) assert.ok(it.tiles[v], `${it.id} ${v}: no tiles`);
  }
  // EMODnet's and EMSA's data cover European seas, but for the UKHO's wrecks (worldwide)
  for (const it of ITEMS) if (it.group !== 'labels' && it.info && /EMODnet|EMSA/.test(it.info.src) && !/worldwide/.test(it.info.res)) assert.match(it.label, /\(Europe\)$/, `${it.id}: Europe only, not in its name`);
  // and the page knows it (greyed out, no legend, with the view elsewhere): the flag and the name go together
  for (const it of ITEMS) assert.equal(!!it.europe, /\(Europe\)$/.test(it.label), `${it.id}: its name and its europe flag disagree`);
});

test('the isobaths\' pictures: what lies between the depth sources and the isobaths is a sea picture, ocean data or seagrass, and every sea picture is there', () => {
  const group = Object.fromEntries(ITEMS.map((it) => [it.id, it.group]));
  const ids = style.layers.map((l) => l.metadata?.item ?? null);
  const from = ids.lastIndexOf('depthsource'), to = style.layers.findIndex((l) => l.id.startsWith('isobaths'));
  const between = [...new Set(ids.slice(from + 1, to))];
  assert.deepEqual(between.filter((it) => !SEA_PICTURES.includes(it) && group[it] !== 'data' && it !== 'seagrass'), []);
  assert.deepEqual(SEA_PICTURES.filter((it) => !between.includes(it)), []);
});

test('every address on our data host is in DATA_HOST, which the weekly data check reads: none forgotten', async () => {
  const { HOSTS } = await import('../../site/hosts.js');
  const catalog = await import('../../site/catalog.js'), { COVERAGE } = await import('../../site/ortho.js');
  const listed = new Set([...catalog.DATA_HOST.map((d) => d.url), COVERAGE]); // the coverage: checked country by country
  const onHost = Object.entries(catalog).filter(([, v]) => typeof v === 'string' && v.startsWith(HOSTS.geodata));
  assert.ok(onHost.length >= 6);
  for (const [name, url] of onHost) assert.ok(listed.has(url), `catalog.js ${name} (${url}) is not in DATA_HOST`);
  for (const d of catalog.DATA_HOST) assert.ok(['zarr', 'tiles'].includes(d.kind) && d.name, `${d.url}: a name and a kind the check knows`);
});

test('a box to tick: one of its item\'s two variants', () => {
  for (const it of ITEMS.filter((i) => i.tick)) {
    const keys = Object.keys(it.variants);
    assert.deepEqual([keys.length, keys.includes(it.tick)], [2, true], it.id);
  }
});

test('GEBCO\'s type codes: each its class; land and no data none, a code nobody knows not stated', () => {
  assert.deepEqual([10, 11, 15, 17, 16, 40, 47, 48, 70, 72, 99, 0, 127, NaN].map(classOfCode), [MEASURED, MEASURED, MEASURED, MEASURED, SATELLITE, ESTIMATED, ESTIMATED, ESTIMATED, UNSTATED, UNSTATED, UNSTATED, 0, 0, 0]);
});
