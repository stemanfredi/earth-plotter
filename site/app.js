import * as maplibregl from './vendor/maplibre-gl.mjs';
import mlcontour from './vendor/maplibre-contour.mjs';
import { GROUPS, ITEMS, isBase, EOX_YEARS, eoxKey, GIBS, DEM_TILES, DEM_SEA_MAX, DEPTH_DATA_MAX, DEM_LAND_MAX, OMT_TILEJSON, DEPTH_SCHEMES, DEPTH_BANDS, CLASS_WORDS, UNSTATED, KINDS_MIN, PAPER, LAND_BY_PAPER, NO_DEPTH, NO_DEPTH_HATCH, NO_DEPTH_WORDS, DENSITY, gibsTiles, gibsDomainUrl, domainEnd, densityTiles, CMEMS, CMEMS_DEPTHS, CLASS_LABELS, EMODNET_AREA, EUROPE, GRIDS, SEAGRASS, BREAKWATERS, CABLES } from './catalog.js';
import { buildStyle, depthRamp, OPACITY_PROP, SEA_PICTURES, LOCATION_LAYERS, INK, ATTR_EMODNET, SEA_SOURCES, ISOBATH_DASH, coastWidth, FILL_EDGE_PX, cableWidth, CABLE_CASING_PX } from './style.js';
import { cmemsTile, partTimes, partLevels, domainOf, cmemsLegend, partIn } from './cmems.js';
import { workerClipper } from './clip.js';
import { drawRamp, drawColormap, drawClasses, wmsClasses } from './legend.js';
import { fmtAngle, fmtPos, fmtDepth, mercatorVariation, NOTE_AT, exportName, monthOf, normalWords } from './format.js';
import { Drawing } from './draw/drawing.js';
import { isoNow } from './draw/document.js';
import { DRAW_LAYERS } from './draw/layers.js';
import { savedView } from './draw/saving.js';
import { drawView } from './draw/panel.js';
import { profileOf } from './draw/profile.js';
import { circle } from './geodesy.js';
import { norm360, norm180, tileXY, TILE, D2R } from './geo.js';
import { fetchOk, lru, listedTiles } from './net.js';
import * as esri from './esri.js';
import { orthoTile, covers } from './ortho.js';
import { imageTile } from './imagetiles.js';
import { createImages } from './draw/imagepanel.js';
import { $, h, typing, NARROW, COMPACT, store, animate } from './dom.js';
import { keyEntry, openKey, keyList } from './keys.js';
import { note } from './menu.js';
import { createFrame } from './frame.js';
import { select } from './fields.js';
import { search } from './search.js';
import { gisExport } from './gis.js';
import { chartCanvas, chartPng } from './png.js';
import { cmemsValues, emodnetValues, gebcoValues } from './values.js';
import { classAt } from './origin.js';
import { offlineDialog, KEPT_SOURCES, noConnection, onConnection, glyphsAsked } from './offline.js';
import { icon, UI_ICON } from './icons.js';
import { byId, DATA, variantsOf, entryOf, ENTRIES, hour, defaultsOf, initialState, readAddress, viewToAddress, hashOf, KNOWN } from './address.js';

const dayOf = (t) => new Date(t).toISOString().slice(0, 10); // its day (UTC)
const today = () => dayOf(Date.now());
const shiftDay = (d, n) => dayOf(Date.parse(`${d}T00:00:00Z`) + n * 864e5); // day d (YYYY-MM-DD) n days on

// ---- state (mirrored in the URL hash: address.js) ----------------------------
const state = initialState(Date.now());
// the display's units and each leg's bearing beside its length (the switch beside the scale, the
// drawing's inspector): the drawing's lengths and values, labels and exports follow them
const display = { units: 'km', bearings: false, spread: false };

let hashTimer = 0;
let ready = false; // until map load, the URL still holds state not yet applied: leave it alone
function writeHash() {
  clearTimeout(hashTimer);
  if (ready) hashTimer = setTimeout(writeHashNow, 250);
}
// the address: the view as a drawing's file has it (viewOf, written by viewToAddress: one grammar), the
// time and the depth only while a layer uses them; nothing of the page's own (the panels, the groups
// open: kept in this browser)
function writeHashNow() {
  clearTimeout(hashTimer);
  if (!ready) return;
  const q = new URLSearchParams();
  viewToAddress(viewOf(), q, here());
  drawing.saving.viewChanged(); // saved with the drawing, for a page opened without a view
  setHash(q);
}
const setHash = (q) => history.replaceState(null, '', hashOf(q));

// The drawing's saved view comes back only when the address has none (docs/drawing-ui.md §10):
// written into the address before anything reads it, so the page loads once with it
if (!new URLSearchParams(location.hash.slice(1)).has('v')) {
  const v = savedView(KNOWN);
  if (v?.center && v.zoom !== null) { const q = new URLSearchParams(location.hash.slice(1)); viewToAddress(v, q, v); setHash(q); }
}
const view = readAddress(location.hash, state, display) ?? { zoom: 4, center: [12, 41], bearing: 0 };
let gibsDay = dayOf(state.time); // NASA daily: the day its sources draw (gibs.show moves it with the time)

// ---- map --------------------------------------------------------------------
// Elevation goes through clip.js (cut to the OSM coastline). worker: false keeps
// maplibre-contour's tile manager on this thread, where its getTile/decodeImage can be
// replaced; the shaded rasters (clip-* protocols) and the contours share the worker's tile cache.
// Its own caches hold copies of those tiles (256 KB each): enough for a screen's contours and
// their neighbours (a contour tile reads 3 × 3 DEM tiles), not hundreds (200 per source: 100 MB)
const demOpts = { url: DEM_TILES, encoding: 'terrarium', worker: false, cacheSize: 64 };
const landDem = new mlcontour.DemSource({ ...demOpts, id: 'land', maxzoom: DEM_LAND_MAX });
// the sea from each grid the depths can be read from (catalog.js GRIDS, chosen at the head of the Sea group):
// EMODnet's in European seas, or GEBCO's everywhere. A tile's address names its grid, so a change of
// choice asks for new tiles
const seaClips = { emodnet: workerClipper({ mode: 'sea', omtTileJson: OMT_TILEJSON }), gebco: workerClipper({ mode: 'sea', grid: 'gebco', name: 'sea-gebco', omtTileJson: OMT_TILEJSON }) };
const seaGrid = () => state.grid;
const seaOf = (url) => seaClips[/^[\w-]+:\/\/(\w+)\//.exec(url)[1]];
const seaClip = { metres: (...zxy) => seaClips[seaGrid()].metres(...zxy) }; // the grid chosen now: a depth asked for, an export
const seaUrls = () => Object.fromEntries([['dem-sea', 'clip-sea'], ['relief-sea', 'relief-sea'], ['depth-paper', 'depth-paper'], ['isobaths', 'isobath']].map(([source, protocol]) => [source, `${protocol}://${seaGrid()}/{z}/{x}/{y}`]));
const landClip = workerClipper({ template: DEM_TILES, mode: 'land', omtTileJson: OMT_TILEJSON });
for (const [dem, clip] of [[landDem, landClip]]) { // the land contours; the isobaths are the sea clipper's own tiles (isobath://)
  dem.manager.getTile = clip.getTile;
  dem.manager.decodeImage = clip.decodeImage;
  dem.setupMaplibre(maplibregl); // registers the contour protocol
}
for (const [protocol, op] of [['clip-sea', 'protocol'], ['relief-sea', 'relief'], ['isobath', 'isobaths']]) {
  maplibregl.addProtocol(protocol, (params, ac) => seaOf(params.url)[op](params, ac));
}
// the paper of Only what was measured: where how the depths were obtained cannot be read, all paper meanwhile, and asked again (a
// failed tile would leave the depths' colours, which say measured)
maplibregl.addProtocol('depth-paper', async (params, ac) => {
  try { return await seaOf(params.url).paper(params, ac); } catch (e) {
    if (ac.signal.aborted) throw e;
    originsUnread('paper');
    return seaOf(params.url).blankPaper(params, ac);
  }
});
maplibregl.addProtocol('clip-land', landClip.protocol);
maplibregl.addProtocol('cmems', cmemsTile);
maplibregl.addProtocol('ortho', orthoTile);
maplibregl.addProtocol('image', imageTile); // the user's images, from this browser (draw/imagepanel.js)
// Tiles of our own data host that exist only where there is something (the seagrass's, tools/seagrass.mjs;
// the breakwaters', tools/breakwaters.mjs; the world's cables', tools/cables.mjs): an index lists them, and a tile not listed is empty, asked of
// nobody (a 404 would be logged as an error). name://z/x/y, read from base/z/x/y.pbf
function indexedTiles(name, base) {
  const index = lru(1); // promise of zoom → Set of x · 2^z + y
  const listed = () => index('index', () => fetchOk(`${base}/index.json`).then((r) => r.json())
    .then(({ tiles }) => Object.fromEntries(Object.entries(tiles).map(([z, xy]) => [z, listedTiles(+z, xy)]))));
  maplibregl.addProtocol(name, async ({ url }, ac) => {
    const [z, x, y] = url.slice(name.length + 3).split('/').map(Number);
    if (!(await listed())[z]?.has(x * 2 ** z + y)) return { data: new ArrayBuffer(0) };
    const r = await fetchOk(`${base}/${z}/${x}/${y}.pbf`, { signal: ac.signal });
    return { data: await r.arrayBuffer() };
  });
}
indexedTiles('seagrass', SEAGRASS);
indexedTiles('breakwaters', BREAKWATERS);
indexedTiles('worldcables', CABLES);
const contourOpts = { contourLayer: 'contours', elevationKey: 'ele', levelKey: 'level', extent: 4096, buffer: 1 };
const style = buildStyle({
  seaUrls: seaUrls(),
  landDemUrl: 'clip-land://{z}/{x}/{y}',
  // zoom → [interval] in metres
  contourUrl: landDem.contourProtocolUrl({ ...contourOpts, thresholds: { 9: [100, 500], 11: [50, 250], 12: [20, 100] } }),
  date: gibsDay,
  density: Object.fromEntries(Object.keys(DENSITY).map((id) => [id, [state.variant[id], state.period[id]]])),
});
style.layers.push(...DRAW_LAYERS, ...LOCATION_LAYERS); // the drawing above the map, its values on top; the device's location over all

const map = new maplibregl.Map({
  container: 'map', style, ...view,
  maxPitch: 0, pitchWithRotate: false, dragRotate: true, touchPitch: false,
  attributionControl: false, fadeDuration: 150,
  // MapLibre's workers set the page address as the referrer explicitly, past the page's
  // no-referrer meta tag: ask for none on every request it makes, but Esri's tiles, which carry
  // the visitor's key and the page's origin (esri.js). Its fonts' files noted, for an offline area
  // to keep (offline.js)
  transformRequest: (url, type) => {
    if (type === 'Glyphs') glyphsAsked.add(new URL(url).href);
    return esri.request(url) ?? { url, referrerPolicy: 'no-referrer' };
  },
});
map.touchZoomRotate.disableRotation();
$('#nostart').remove(); // started (index.html)

// ---- bottom row: credits; time shown, cursor position, the scale
// One scale bar, in the display's units (the switch beside it); the PNG export draws a double
// one, km and NM (png.js). Credits are always on screen (OpenStreetMap asks for its
// credit to be seen), on one line: what does not fit fades at its end and is scrolled sideways.
const statusEl = $('#status');
const posEl = h('div', { class: 'pos', id: 'pos', 'aria-live': 'off' });
// the time the layers show: a chip that is the date field, the field covering it unseen (so every
// browser hangs its calendar from the chip itself)
const whenIn = h('input', { type: 'datetime-local', step: '3600', required: true, 'aria-label': 'Time shown' });
const shownText = h('span');
const shownEl = h('div', { class: 'pos shown', id: 'shown', hidden: true }, shownText, whenIn);
// the depth they show, a chip of its own beside it: a click opens its list (ocean data at a depth only)
const depthEl = h('select', { class: 'pos depthchip', id: 'depth', 'aria-label': 'Depth below the surface', title: 'Depth shown: each model at its level nearest it', hidden: true });
const scale = new maplibregl.ScaleControl({ maxWidth: 100, unit: 'metric' });
const scaleEl = scale.onAdd(map);
scaleEl.id = 'scale';
const scaleMark = h('span', { class: 'scalemark', hidden: true }, '≈');
const creditsText = h('span', { class: 'credits-text' });
const credits = h('div', { class: 'credits' }, creditsText);
// the fade at its end only while some of it is out of sight (cut, and not scrolled to its end)
const fadeCredits = () => credits.classList.toggle('cut', credits.scrollLeft + credits.clientWidth < credits.scrollWidth - 1);
credits.addEventListener('scroll', fadeCredits, { passive: true });
new ResizeObserver(fadeCredits).observe(credits);
// credits on the left; the time shown, cursor position and scale on the right (not for navigation:
// About and the exports say it)
statusEl.append(credits, h('div', { class: 'readout' }, shownEl, depthEl, posEl, scaleMark, scaleEl));
// the legends sit above the bottom row, whose height follows its credits
new ResizeObserver(() => { document.documentElement.style.setProperty('--status-h', `${statusEl.offsetHeight}px`); snapLegends(); }).observe(statusEl);

// ---- the compass (it only appears when the map is rotated) -------------------------------------
const compass = $('#compass');
compass.addEventListener('click', () => map.resetNorth());
$('#zoom-in').addEventListener('click', () => map.zoomIn());
$('#zoom-out').addEventListener('click', () => map.zoomOut());
function renderCompass() {
  const b = map.getBearing();
  compass.hidden = Math.abs(b) < 0.5;
  compass.firstElementChild.style.transform = `rotate(${-b}deg)`;
}
map.on('rotate', renderCompass);

// ---- my location: off until pressed (the browser asks permission the first time). Where the device says
// it is, a circle of its accuracy round it, kept in this page: nothing of it is sent. The first fix
// brings the map there; later ones move the dot only, so a map panned away stays put. Off, or the page
// hidden: the device is no longer asked.
const locate = $('#locate');
let watching = null, located = false;
const showLocation = (fix) => map.getSource('mylocation')?.setData({ type: 'FeatureCollection', features: fix ? [
  { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [circle(fix.at, Math.max(fix.accuracy, 1), 64)] } },
  { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: fix.at } }] : [] });
function watchLocation(on) {
  if (watching != null) navigator.geolocation.clearWatch(watching);
  watching = null;
  if (!on) return;
  let warned = false; // one note per watch: a watch not answered yet reports again and again
  watching = navigator.geolocation.watchPosition(({ coords }) => {
    const at = [coords.longitude, coords.latitude];
    showLocation({ at, accuracy: coords.accuracy });
    if (!located) { located = true; map.flyTo({ center: at, zoom: Math.max(map.getZoom(), 13), padding: 0, animate: animate() }); }
  }, (e) => {
    const denied = e.code === e.PERMISSION_DENIED;
    if (denied) setLocating(false); // else it keeps trying (not found yet, or too slow): the button stays on
    if (!located && !warned) note(denied ? 'Location not available: this site is not allowed to know it (the browser\'s site settings)' : 'Location not available yet');
    warned = true;
  }, { enableHighAccuracy: true, maximumAge: 10000 });
}
function setLocating(on) {
  locate.setAttribute('aria-pressed', String(on)); // its name stays "Show my location" (index.html): pressed says it is on
  locate.title = on ? 'Hide my location' : 'Show my location';
  located = false;
  if (!on) showLocation(null);
  watchLocation(on);
}
const locating = () => locate.getAttribute('aria-pressed') === 'true';
if (!('geolocation' in navigator)) locate.hidden = true;
locate.addEventListener('click', () => setLocating(!locating()));
document.addEventListener('visibilitychange', () => { if (locating()) watchLocation(document.visibilityState === 'visible'); });

function setDisplay(changes) {
  Object.assign(display, changes);
  renderUnits();
  writeHash();
  drawing.render(); // the labels with it (their units)
  drawPanel.render('doc');
}

// ---- the drawing (draw/drawing.js, draw/document.js; its panel view: draw/panel.js) ---------------------
// the map's view and layers, in the drawing file's terms (docs/drawing-format.md §4): of each layer what
// differs from its default, the time and the depth only while a layer uses them (as the address)
// an Ocean data entry as the view has it: { id, variant }, its opacity where not its default
const dataEntry = (key) => { const e = entryOf(key); return e && (state.opacity[e.id] !== defaultsOf(byId[e.id]).opacity ? { ...e, opacity: state.opacity[e.id] } : e); };
// the map's camera, where a view has none
const here = () => ({ center: [map.getCenter().lng, map.getCenter().lat], zoom: map.getZoom() });
function viewOf() {
  const c = map.getCenter();
  const own = { variant: state.variant, opacity: state.opacity, period: state.period };
  return {
    center: [+c.lng.toFixed(7), +c.lat.toFixed(7)], zoom: map.getZoom(), bearing: norm360(map.getBearing()),
    layers: [...state.on].filter((id) => byId[id].group !== 'data').map((id) => { // the data layers: data below
      const d = defaultsOf(byId[id]), l = { id };
      for (const k of ['variant', 'opacity', 'period']) if (id in own[k] && own[k][id] !== d[k]) l[k] = own[k][id];
      return l;
    }),
    data: { colour: dataEntry(state.colour), arrows: dataEntry(state.arrows), time: timeOn().length ? isoNow(state.time) : null, depth: depthOn().length ? state.depth : null },
    units: display.units, bearings: display.bearings, spread: display.spread, grid: state.grid,
  };
}
// Apply a file's view (null: left as it is): as the address the app writes, then a reload, so the
// app's own checked reading of the address applies it (no second way of applying layers). A view
// that differs from the page's in its camera alone (the same layers, time, depth and units: a
// drawing opened where it was) moves the map instead. The drawing is saved first: it comes back
// after the reload. One the browser would not keep (storage full) would not: the camera alone moves.
function applyView(v) {
  const q = new URLSearchParams(location.hash.slice(1)), was = new URLSearchParams(q);
  viewToAddress(v, q, here());
  const butCamera = (p) => { const r = new URLSearchParams(p); r.delete('v'); return r.toString(); };
  const move = () => { map.jumpTo({ center: v.center || map.getCenter(), zoom: v.zoom ?? map.getZoom(), bearing: v.bearing ?? 0 }); writeHashNow(); };
  if (butCamera(q) === butCamera(was)) { move(); return; } // the address says it at once
  drawing.saving.now();
  if (drawing.saving.failed) { move(); note('The drawing is not kept in this browser (storage full or turned off): its layers are not applied, as a reload would lose it'); return; }
  setHash(q);
  location.reload();
}
let images = null; // the drawing's images: their group in Layers and their map layers (made with the panel, below)
const drawing = new Drawing(map, {
  known: KNOWN, getView: viewOf, units: () => display.units, bearings: () => display.bearings, spread: () => display.spread,
  onChange: (what) => { drawPanel.render(what); if (what === 'doc') { images?.changed(); if (ready) renderCredits(); } }, // a picture's credit or visibility
});

// ---- applying the state to the map ------------------------------------------
const layersOf = {};
for (const l of style.layers) if (l.metadata?.item) (layersOf[l.metadata.item] ||= []).push(l);
// the base a layer is drawn only over: its own (depth shading: the chart), or its item's overlay's (aerial photos: Satellite)
const baseOf = (l) => l.metadata.base ?? byId[l.metadata.item]?.overlay;
const baseDependent = Object.keys(layersOf).filter((k) => layersOf[k].some(baseOf));

// the variant drawn: the one chosen, unless its kind draws another (KINDS.imagery)
const drawnVariant = (id) => kindOf(id)?.drawn?.(id) ?? state.variant[id];
// the world's cable a click picked, by name (null: none): wider, the others faded and without their names
let pickedCable = null;
function paintCables() {
  const own = state.opacity.worldcables, faded = (others) => (pickedCable === null ? own : ['case', ['==', ['get', 'name'], pickedCable], 1, others]);
  for (const l of layersOf.worldcables) {
    map.setPaintProperty(l.id, OPACITY_PROP[l.type], faded(l.type === 'symbol' ? 0 : own * 0.25)); // the others' names left out
    if (l.type === 'line') map.setPaintProperty(l.id, 'line-width', cableWidth(l.id.endsWith('-casing') ? CABLE_CASING_PX : 0, pickedCable));
  }
}
function pickCable(name) {
  if (name === pickedCable) return;
  pickedCable = name;
  paintCables();
}
function applyItem(id) {
  const it = byId[id];
  const on = state.on.has(id);
  for (const l of layersOf[id] || []) {
    const vis = on && (!l.metadata.variant || l.metadata.variant === drawnVariant(id))
      && (!baseOf(l) || state.on.has(baseOf(l))); // e.g. depth shading only over the chart base
    map.setLayoutProperty(l.id, 'visibility', vis ? 'visible' : 'none');
    if (l.id.startsWith('isobaths-broken')) map.setPaintProperty(l.id, 'line-dasharray', state.variant.isobaths === 'kinds' ? ISOBATH_DASH : undefined); // else solid, as the others
    const prop = OPACITY_PROP[l.type];
    if (it.opacity != null && prop) map.setPaintProperty(l.id, prop, state.opacity[id] * (l.metadata.opacity ?? 1)); // a layer drawn lighter than its item
  }
  if (id === 'worldcables') paintCables();
}
function setOn(id, on) {
  const it = byId[id];
  if (on && isBase(it)) {
    for (const other of ITEMS) if (other.group === it.group && other.id !== id && isBase(other) && state.on.delete(other.id)) applyItem(other.id);
  }
  on ? state.on.add(id) : state.on.delete(id);
  refresh(id);
  if (it.group === 'base') { for (const k of baseDependent) applyItem(k); renderLegends(); }
  if (id === 'graticule') updateGraticule();
  if (id === 'depth' || id === 'depthsource') shoreFill();
  if (id === 'worldcables' && !on && pickedCable !== null) depthPopup.remove(); // the cable it names no longer drawn
  labelPaint(); // the isobaths' colour follows what is under them
  renderMenu();
  writeHash();
}
// Under depth shading the water fill takes the shallowest band's colour: the tint stops a
// fraction of a pixel short of the shore (clip.js), and that sliver must not read as white; under Only
// what was measured, the paper's. Lakes and other inland water: grey, as their tint (no depth). But only once every depth in view
// has come: until then, and where one failed, the sea is grey too, or an ocean waited for reads as 0 to 2 m
let depthsIn = false, depthsLate = 0, depthSeen = false; // depthSeen: a depth tile has come at all. A source that has asked for nothing yet calls itself loaded too
function shoreFill() {
  const measured = state.on.has('depthsource'), sliver = ['match', ['get', 'class'], ['ocean', 'dock'], !depthsIn ? NO_DEPTH : measured ? PAPER : depthStops()[0][1], NO_DEPTH];
  map.setPaintProperty('water', 'fill-color', state.on.has('depth') ? sliver : '#ffffff'); // the shading hidden: white
  map.setPaintProperty('bg', 'background-color', measured ? LAND_BY_PAPER : chartLand); // paper beside land of its own colour reads as land
}
const chartLand = style.layers.find((l) => l.id === 'bg').paint['background-color'];
// asked at every tile of the depths that comes, fails or is asked for: in at once; no longer in after a moment, so that a short pan does not blink
function depthsCame() {
  const all = () => depthSeen && map.isSourceLoaded('dem-sea') && !health['dem-sea'], set = (v) => { depthsLate = 0; if (depthsIn !== v) { depthsIn = v; shoreFill(); } };
  if (all()) { clearTimeout(depthsLate); set(true); } else if (depthsIn && !depthsLate) depthsLate = setTimeout(() => set(all()), 400);
}
for (const type of ['sourcedata', 'sourcedataloading']) map.on(type, (e) => { if (e.sourceId !== 'dem-sea') return; depthSeen ||= e.tile?.state === 'loaded'; if (ready) depthsCame(); });
// the depth colour scheme is the Depth shading item's variant
const depthStops = () => DEPTH_SCHEMES[state.variant.depth];
const depthPaint = () => depthRamp(depthStops(), DEPTH_BANDS.has(state.variant.depth));
// Isobaths and their labels in what reads on what is under them: the topmost picture decides.
//   a colour picture (Ocean data, densities, Only what was measured): dark ink, the one colour that
//     reads across their scales, which run from dark blue to yellow and red
//   satellite: light, on a dark halo
//   atlas shading: navy over its blues down to 1000 m, white from 2000 m
//   nautical shading, all pale in the deep: the quiet blue-grey
//   white water: the style's blue
const LIGHT_HALO = 'rgba(255,255,255,0.9)', SOFT_HALO = 'rgba(255,255,255,0.55)', DARK_HALO = 'rgba(8,16,24,0.85)';
const byDepth = (shallow, ...steps) => ['step', ['abs', ['get', 'ele']], shallow, ...steps]; // from each depth its own
const ISOBATH_INK = {
  picture: { line: 'rgba(43,58,70,0.7)', text: INK, halo: LIGHT_HALO },
  sat: { line: '#bfe0ff', text: '#cfe6ff', halo: DARK_HALO },
  atlas: { line: byDepth('#41637c', 200, '#22436a', 2000, '#ffffff'), text: byDepth('#22436a', 2000, '#ffffff'), halo: byDepth(SOFT_HALO, 2000, 'rgba(20,45,80,0.7)') },
  nautical: { line: '#5f7f99', text: '#3f5d78', halo: SOFT_HALO },
};
const PICTURES = new Set(SEA_PICTURES); // drawn above the depths' layers (style.js)
const isPicture = (id) => state.on.has(id) && (PICTURES.has(id) || (byId[id].group === 'data' && drawnAs(id) !== 'arrows'));
function isobathInk() {
  if (ITEMS.some((it) => isPicture(it.id))) return ISOBATH_INK.picture;
  if (state.on.has('depthsource')) return ISOBATH_INK.picture;
  if (state.on.has('sat')) return ISOBATH_INK.sat;
  if (state.on.has('depth')) return ISOBATH_INK[state.variant.depth];
  return { line: chartLineColour[LINE_IDS[0]], text: chartLabelPaint[LABEL_IDS[0]]['text-color'], halo: LIGHT_HALO }; // on white
}
function depthColours() {
  for (const id of ['depth', 'depthsource-depth']) map.setPaintProperty(id, 'color-relief-color', depthPaint());
  labelPaint();
  shoreFill();
  renderLegends();
}
// Over satellite, labels flip to light text on a dark halo (dark-on-white reads badly on imagery).
const SAT_LABELS = {
  places: '#ffffff', islands: '#ffffff', 'graticule-labels': '#ffffff',
  'sea-names': '#cfe6ff', 'sea-names-line': '#cfe6ff',
};
const LABEL_IDS = style.layers.filter((l) => l.id.startsWith('isobath-labels')).map((l) => l.id);
const chartLabelPaint = {};
for (const l of style.layers) if (SAT_LABELS[l.id] || LABEL_IDS.includes(l.id)) chartLabelPaint[l.id] = { ...l.paint };
function labelPaint() {
  const sat = state.on.has('sat');
  for (const [id, colour] of Object.entries(SAT_LABELS)) {
    const p = chartLabelPaint[id];
    map.setPaintProperty(id, 'text-color', sat ? colour : p['text-color']);
    map.setPaintProperty(id, 'text-halo-color', sat ? DARK_HALO : p['text-halo-color']);
    map.setPaintProperty(id, 'text-halo-width', sat ? 1.4 : p['text-halo-width']);
  }
  map.setPaintProperty('coastline', 'line-color', sat ? INK : chartCoastColour);
  map.setPaintProperty('coastline', 'line-width', coastWidth(sat ? 0 : FILL_EDGE_PX)); // over Satellite both its halves are seen
  const ink = isobathInk();
  for (const id of LABEL_IDS) {
    map.setPaintProperty(id, 'text-color', ink.text);
    map.setPaintProperty(id, 'text-halo-color', ink.halo);
    map.setPaintProperty(id, 'text-halo-width', ink === ISOBATH_INK.sat ? 1.4 : chartLabelPaint[id]['text-halo-width']);
  }
  for (const id of LINE_IDS) map.setPaintProperty(id, 'line-color', ink.line);
}
const LINE_IDS = style.layers.filter((l) => l.metadata?.item === 'isobaths' && l.type === 'line').map((l) => l.id);
const chartCoastColour = style.layers.find((l) => l.id === 'coastline').paint['line-color'];
const chartLineColour = Object.fromEntries(LINE_IDS.map((id) => [id, style.layers.find((l) => l.id === id).paint['line-color']]));
// ---- layers from a data service, by kind (catalog.js item.kind) ------------------------------
// A kind points its item's source at the map's state and says what of that state the item uses;
// the rest of the app asks the kind, never the item's id:
//   show(id)       draws the item as the state says: its source, then its layers' visibility
//   time(id)       'hour', 'day' or 'month' (a normal: the calendar month) if it changes with the map's time; depth(id): drawn at the map's depth
//   range(id)      promise of its datasets' spans, [[start, end]] in ms (null where not known)
//   controls(it)   what goes under its row, built with the state's values (its own changes keep them)
//   values(it, box) promise of its values as GeoTIFF over [west, south, east, north], or null:
//                  in the pictures only
//   legend(id)     what its legend is now, or null: { key (drawn again only when it changes), ready
//                  (what it needs first, a promise or a value), paint(el, data) → its aria text }

// NASA publishes each layer after its own delay (true colour within a day): GIBS says the newest
// date of the layer shown, the last day the map's time can take while it is on
const gibsEnd = lru(Infinity, 864e5); // GIBS key → promise of its newest date, or null if unknown; asked again after a day
function latestGibs(key) {
  return gibsEnd(key, () => fetchOk(gibsDomainUrl(key, shiftDay(today(), -60), today())).then((r) => r.text()).then(domainEnd)).catch(() => null);
}

// Copernicus: each dataset at its own step for the hour shown, its time resolution (cmems.js draws
// the tiles)
const cmemsDepth = (id) => !!CMEMS[id][state.variant[id]].depth;
const cmemsUrl = {}; // item → the tiles' address its source has now
// the time and level the item draws at over box [w, s, e, n]: { variant, t, depth } as captured: the
// part drawn on top there (a regional one where the view meets its area, else the global one). A part
// whose steps could not be read (partTimes: undefined) is drawn all the same, at no known time: none
// said for it, rather than another part's
async function cmemsDrawn(id, at, box) {
  const [times, levels] = await Promise.all([partTimes(id, at.variant, at.t), partLevels(id, at.variant, at.depth)]);
  const v = CMEMS[id][at.variant], parts = v.parts;
  const k = parts.map((p, i) => i).reverse().find((i) => times[i] !== null && partIn(parts[i], box)) ?? -1;
  if (k < 0) return { time: null, level: null, month: null };
  // a climatology's step is a month of its stand-in year, not a time: said as its month
  return v.month ? { time: null, level: levels[k], month: times[k] == null ? null : monthOf(times[k], 'en') } : { time: times[k], level: levels[k], month: null };
}

// a classed layer's classes, from its services' JSON legends (legend.js wmsClasses): a class drawn
// by several (an area, and a point where it is too small) once, with its fill and its symbol; the
// symbols loaded as pictures (one that does not load is left out, its class kept)
const classLegends = lru(Infinity), icons = lru(Infinity);
const iconOf = (url) => icons(url, () => fetchOk(url).then((r) => r.blob()).then(createImageBitmap));
function classesOf(urls) {
  return classLegends(urls.join(' '), async () => {
    const all = (await Promise.all(urls.map((url) => fetchOk(url).then((r) => r.json()).then(wmsClasses)))).flat();
    const byLabel = new Map();
    for (const c of all) {
      const label = (Object.hasOwn(CLASS_LABELS, c.label) && CLASS_LABELS[c.label]) || c.label, had = byLabel.get(label);
      if (!had) byLabel.set(label, { ...c, label }); else if (c.icon && !had.icon) had.icon = c.icon;
    }
    return Promise.all([...byLabel.values()].map(async ({ icon, ...c }) => ({ ...c, ...(icon && { image: await iconOf(icon).catch(() => undefined) }) })));
  });
}

// the grids the depth shading draws in view: EMODnet's too where the view meets its area
// two boxes [west, south, east, north] meet; the view's box
const meets = ([w1, s1, e1, n1], [w, s, e, n]) => w1 < e && e1 > w && s1 < n && n1 > s;
// (a view on another copy of the world, a link's or one panned round it: moved by whole turns into this one)
const viewBox = () => { const b = map.getBounds(), turn = 360 * Math.round((b.getWest() + b.getEast()) / 720); return [b.getWest() - turn, b.getSouth(), b.getEast() - turn, b.getNorth()]; };
// whether EMODnet's grid is read in the view: its grid the one chosen, and the view meeting its area
const emodnetRead = () => seaGrid() !== 'gebco' && EMODNET_AREA.some((a) => meets(viewBox(), a));
// what the legend names: what the depths drawn in view are. EMODnet's alone with the view wholly in its
// area (GEBCO's water where EMODnet has none near, a port, a lagoon, is the exception a click names);
// both on the area's edge; GEBCO's beyond it, and wherever its grid is the one chosen
function depthGrids() {
  if (!emodnetRead()) return 'GEBCO 2026';
  const [w, s, e, n] = viewBox();
  return EMODNET_AREA.some(([bw, bs, be, bn]) => w >= bw && e <= be && s >= bs && n <= bn) ? 'EMODnet 2024' : 'GEBCO 2026 · EMODnet 2024';
}

const shares = lru(4); // a view → promise of its shares (KINDS.origin)
// How the depths were obtained, not to be read just now: said by the isobaths' legend (their tiles' −1, looked at whenever the map
// is still), by the paper (above) and by its legend's shares. None of these is a tile that failed, so asked again here, as askAgain does:
// after 5 s, 10, 20… up to a minute; without a connection, once it is back
const unread = new Set(); // of 'lines', 'paper', 'shares'
let originsTimer = 0, originsTries = 0, originsAsked = 0;
function originsUnread(what) {
  if (!unread.has(what)) { unread.add(what); if (ready) { renderStatus(); if (what === 'lines') renderLegends(); } }
  if (!originsTimer && !noConnection()) originsTimer = setTimeout(readOrigins, Math.min(60, 5 * 2 ** originsTries++) * 1000 * (1 + Math.random()));
}
function readOrigins() {
  clearTimeout(originsTimer); originsTimer = 0;
  if (noConnection() || !unread.size) return;
  const was = [...unread];
  unread.clear(); originsAsked++;
  if (was.includes('lines')) map.refreshTiles('isobaths');
  if (was.includes('paper')) map.refreshTiles('depth-paper');
  renderStatus(); renderLegends();
}
onConnection(readOrigins);
map.on('idle', () => {
  depthsCame();
  const lines = state.on.has('isobaths') && map.getZoom() >= KINDS_MIN && map.querySourceFeatures('isobaths', { sourceLayer: 'contours', filter: ['==', ['get', 'measured'], -1] }).length > 0;
  if (lines) originsUnread('lines'); else if (unread.delete('lines')) renderLegends();
  if (!unread.size && !originsTimer) originsTries = 0;
});
const KINDS = {
  // Satellite: EOX's yearly mosaics, or Esri's imagery with the visitor's key, its panel under the
  // choice (esri.js); EOX's newest drawn until a key is accepted
  imagery: {
    drawn: (id) => (state.variant[id] === 'esri' && !esri.usable() ? eoxKey(EOX_YEARS[0]) : state.variant[id]),
    controls: () => esriBox.el,
    show(id) { esriBox.show(state.variant[id] === 'esri'); applyItem(id); },
  },
  // GEBCO's depths, drawn by the depth shading (clip.js); its values from its Zarr store
  gebco: {
    // the depth shading's legend: while the chart is under it
    legend: () => (state.on.has('chart') ? { key: `${state.variant.depth}|${depthGrids()}`,
      paint: (el) => drawRamp(el, 'Depth shading', `m · ${depthGrids()}`, depthStops(), 'metres', { colour: NO_DEPTH, hatch: NO_DEPTH_HATCH, label: NO_DEPTH_WORDS }, DEPTH_BANDS.has(state.variant.depth)) } : null),
    // the grids it draws: GEBCO's cells, and the depths as drawn in European seas (the page's store of
    // EMODnet's grid) where the view meets its area and its grid is the one read there; each left out on its own
    values: (it, box) => [gebcoValues(box), ...(it.at.grid !== 'gebco' && EMODNET_AREA.some((a) => meets(box, a)) ? [emodnetValues(box)] : [])],
  },
  // the isobaths: what their two kinds of line say, from the zoom they say it. A line is never measured, the depths it is traced on
  // are or are not: the broken one is what charts call an approximate contour
  isobaths: {
    legend() {
      if (map.getZoom() < KINDS_MIN || state.variant.isobaths !== 'kinds') return null;
      const ink = isobathInk(), first = (c) => (typeof c === 'string' ? c : first(c[2])); // an ink that changes with the zoom or the depth: the shallows'
      const sample = { line: true, colour: first(ink.line), width: 1, ...(ink === ISOBATH_INK.sat && { casing: '#3a4c5c' }) }; // Satellite's light ink, on the dark it is drawn over
      const rows = [{ label: 'on measured depths', ...sample }, { label: 'approximate', ...sample, dash: ISOBATH_DASH.map((d) => d * 0.8) }]; // (the lines are about 0.8 px wide)
      const foot = unread.has('lines') ? 'How the depths were obtained: not read here' : '';
      return { key: JSON.stringify([rows, foot]), paint: (el) => drawClasses(el, 'Isobaths', '', rows, foot) };
    },
  },
  // how the depths were obtained: colour where measured, paper where not (clip.js paper), and how much of the
  // sea in view is which (origin.js viewShares, counted in the worker), of the paper by kind in words: it has one look; GEBCO's codes in the GIS export
  origin: {
    legend: () => {
      const box = viewBox(), z = map.getZoom(), colour = depthStops().find(([d]) => d >= 200)[1];
      const view = [seaGrid(), z.toFixed(1), ...box.map((v) => v.toFixed(3))].join('|');
      return { key: `${state.variant.depth}|${view}|${originsAsked}`, ready: shares(view, () => seaClips[seaGrid()].shares(box, z)).catch(() => { originsUnread('shares'); return null; }), // the legend says so meanwhile
        paint(el, of) {
          if (!of?.length) return drawClasses(el, 'Depths', of ? 'no sea in view' : 'how measured: not read here', [{ label: 'measured', colour }, { label: 'not measured', colour: PAPER }]);
          const [measured, ...others] = [...of].map(Math.round), not = 100 - measured, kinds = others.map((v, k) => [['estimated', 'satellite image', 'not stated'][k], v]);
          kinds.reduce((a, b) => (b[1] > a[1] ? b : a))[1] += not - others.reduce((a, b) => a + b, 0); // whole per cents that add up
          return drawClasses(el, 'Depths', 'share of the sea in view', [{ label: `measured ${measured} %`, colour }, { label: `not measured ${not} %`, colour: PAPER }],
            kinds.filter(([, v]) => v > 0).map(([k, v]) => `${k} ${v} %`).join(', '));
        } };
    },
    values: (it, box) => gebcoValues(box, 'tid'),
  },
  // a classed layer its service draws (seabed substrate): its legend, the service's classes and colours
  classes: {
    legend(id) {
      // the URL of its service's legend, the URLs of several, or the classes themselves
      const src = byId[id].legend(state.variant[id]), urls = typeof src === 'string' ? [src] : typeof src[0] === 'string' ? src : null;
      // (its variant named where it is other data, tiles of its own; not where it is the names written or not)
      return { key: urls ? urls.join(' ') : `${id}:${state.variant[id]}`, ready: urls ? classesOf(urls) : src,
        paint: (el, cls) => drawClasses(el, byId[id].label, [byId[id].tiles && byId[id].variants?.[state.variant[id]], byId[id].legendSub].filter(Boolean).join(' · '), cls) };
    },
  },
  // EMODnet and EMSA density: a period of its own (a year or a month), not the map's time
  density: {
    show(id) {
      map.getSource(id).setTiles(densityTiles(id, state.variant[id], state.period[id]));
      applyItem(id);
    },
    controls: (it) => select(`${it.label} period`, DENSITY[it.id].periods.map((p) => [p, DENSITY[it.id].periodLabel(p)]), state.period[it.id],
      (p) => { state.period[it.id] = p; refresh(it.id); writeHash(); renderMenu(); }, { class: 'period' }),
    legend(id) {
      const d = DENSITY[id];
      return { key: `${state.variant[id]}|${state.period[id]}`, paint: (el) => drawRamp(el, byId[id].label, `${d.unit} · ${d.types[state.variant[id]]} · ${d.periodLabel(state.period[id])}`, d.stops, d.unit) };
    },
  },
  // NASA daily: the day of the time shown (UTC). Drawn only once its newest day is known, and not
  // after it (the time is brought within it), so it never asks for a day not published yet
  gibs: {
    time: () => 'day',
    async show(id) {
      const key = state.variant[id], end = await latestGibs(key), day = dayOf(state.time);
      if (key !== state.variant[id] || !state.on.has(id) || (end && day > end)) return; // switched meanwhile, or not published yet
      if (day !== gibsDay) {
        gibsDay = day;
        for (const k of Object.keys(GIBS)) map.getSource(`gibs-${k}`).setTiles(gibsTiles(k, day));
      }
      applyItem(id);
    },
    range: (id) => latestGibs(state.variant[id]).then((end) => [[null, end && Date.parse(`${end}T23:00:00Z`)]]),
  },
  // Copernicus Marine: the hour shown (daily means: its day; a normal: its month; a still map: no
  // time), at the depth shown for variables with depth
  cmems: {
    time: (id) => { const v = CMEMS[id][state.variant[id]]; return v.still ? null : v.month ? 'month' : v.daily ? 'day' : 'hour'; },
    depth: cmemsDepth,
    show(id) {
      const v = CMEMS[id][state.variant[id]], depth = cmemsDepth(id) ? state.depth : 0; // no new tiles for a depth change it ignores
      // a normal at its month's first hour, a still map at none: no new tiles for a time that draws the same
      const d = new Date(state.time), t = v.still ? 0 : v.month ? Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) : state.time;
      const url = `cmems://${id}/${state.variant[id]}/${drawnAs(id) || 'both'}/${t}/${depth}/{z}/{x}/{y}`;
      if (cmemsUrl[id] !== url) { cmemsUrl[id] = url; map.getSource(`cmems-${id}`).setTiles([url]); }
      applyItem(id);
    },
    // each dataset from its first step to the end of its last (a daily mean covers its day, a
    // 3-hourly step three hours); a normal holds every time (its months are of no year)
    range: (id) => (CMEMS[id][state.variant[id]].month ? Promise.resolve([]) : Promise.all(CMEMS[id][state.variant[id]].parts.map((p) => domainOf(p).then(({ time }) =>
      [Math.min(...time.map((r) => r.start)), Math.max(...time.map((r) => r.end + Math.max(0, r.step - 36e5)))], () => null)))),
    // the colours and unit: the time and depth are the map's, said once beside the coordinates
    legend(id) {
      const v = CMEMS[id][state.variant[id]];
      // '<' below the scale only where values go on below it (not under 0 m, 0 m/s)
      return { key: state.variant[id], ready: cmemsLegend(id, state.variant[id]), paint: (el, cm) => drawColormap(el, v.label, v.unit, cm, [v.log || v.range[0] + (v.offset || 0) < 0, true], v.log) };
    },
    values: (it, box) => cmemsValues(it.id, it.at, box), // from its datasets' Zarr stores
  },
};
// every item's kind is one of them: a gap is an error on the console, which fails the browser tests
for (const it of ITEMS) if (it.kind && !KINDS[it.kind]) console.error(`${it.id}: kind ${it.kind} is not one of KINDS`);
const kindOf = (id) => KINDS[byId[id].kind];
// draws an item as the state says; a kind with a show() of its own asks its service, only while the item is on
const refresh = (id) => (state.on.has(id) && kindOf(id)?.show ? kindOf(id).show(id) : applyItem(id));
const timeOn = () => ITEMS.filter((it) => state.on.has(it.id) && kindOf(it.id)?.time?.(it.id));
const depthOn = () => ITEMS.filter((it) => state.on.has(it.id) && kindOf(it.id)?.depth?.(it.id));
const hourly = () => timeOn().some((it) => kindOf(it.id).time(it.id) === 'hour');
const monthly = () => timeOn().length > 0 && timeOn().every((it) => kindOf(it.id).time(it.id) === 'month'); // only normals change with the time

// ---- Ocean data: one entry drawing colours, one drawing arrows --------------------------------
// The menus' entries switch their items on at their variants, drawing colours, arrows, or both
// (currents chosen in both menus); the group's other items go off. Two colour layers cannot be
// read together, nor two sets of arrows: the menus hold one of each.
// what a data item draws now: 'colour', 'arrows', 'both' or '' (off), from the two slots
const drawnAs = (id) => { const c = entryOf(state.colour)?.id === id, a = entryOf(state.arrows)?.id === id; return c && a ? 'both' : c ? 'colour' : a ? 'arrows' : ''; };
const dataShown = {}; // item → 'draws:variant' as its source is set now ('' off): refreshed only when that changes
function applyData() {
  const { id: ci, variant: cv } = entryOf(state.colour) ?? {}, { variant: av } = entryOf(state.arrows) ?? {};
  for (const it of DATA) {
    const look = drawnAs(it.id);
    // switched off: its tiles' address forgotten, so that switching it on again asks its tiles anew
    // (tiles that failed are asked again)
    if (look) { state.on.add(it.id); state.variant[it.id] = it.id === ci ? cv : av; } else { state.on.delete(it.id); delete cmemsUrl[it.id]; }
    const key = look && `${look}:${state.variant[it.id]}`;
    if (key !== (dataShown[it.id] ?? '')) { dataShown[it.id] = key; refresh(it.id); }
  }
}

function setDepth(d) {
  state.depth = d;
  for (const it of depthOn()) kindOf(it.id).show(it.id);
  writeHash();
  renderWhen(); // nothing else says the depth
}
function setTime(t) {
  state.time = within(t); // on the hour, at a time every layer on has
  for (const it of timeOn()) kindOf(it.id).show(it.id);
  writeHash();
  renderWhen(); // nothing else says the time
}
// ---- the map's settings: the time and the depth, for every layer that uses them -------------
// Set in the time chip at the map's foot, read beside the coordinates. The time is a
// datetime-local field in local time, on the hour (step 3600 s), within the times every layer on
// has (min, max: the browser's calendar greys out the rest, the field's tooltip names them); the
// chip opens the calendar itself. Every layer draws the time shown at its own time resolution:
// that hour, the 3-hour step holding it, that day.
const pad = (n) => String(n).padStart(2, '0');
const depthWords = (d) => (d ? `${d} m deep` : 'surface'); // each model at its level nearest the depth chosen
const fmtDate = (t) => new Date(t).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
const local = (t) => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const RANGE = [Date.UTC(2000, 0, 1), Date.UTC(2099, 11, 31, 23)]; // until the layers' own dates are known
let range = RANGE, rangeKey = '';
// the times every layer on has: from the latest first step to the earliest last one of their
// datasets (NASA: to its newest day), on UTC hours, so the field's steps (counted from min) stay
// on the hour. A time outside it (a layer switched on, a link, now) is brought within it.
async function updateRange() {
  const key = timeOn().map((it) => `${it.id}:${state.variant[it.id] || ''}`).join(',');
  if (key === rangeKey) return;
  rangeKey = key;
  const all = (await Promise.all(timeOn().map((it) => kindOf(it.id).range(it.id).catch(() => [null])))).flat();
  if (key !== rangeKey) return; // the layers changed meanwhile
  const spans = all.filter(Boolean), starts = spans.map((s) => s[0]).filter(Number.isFinite), ends = spans.map((s) => s[1]).filter(Number.isFinite);
  const end = ends.length ? hour(Math.min(...ends)) : RANGE[1];
  range = [Math.min(end, starts.length ? hour(Math.max(...starts)) : RANGE[0]), end];
  if (state.time !== within(state.time)) setTime(state.time); else renderWhen();
  // a span not read (a provider down, no connection: null, or no end) is asked again at the next
  // change; forgotten only now, or the render above would ask again at once, and again
  if (all.some((s) => s?.[1] == null)) rangeKey = '';
}
const within = (t) => Math.min(range[1], Math.max(range[0], hour(t)));
// the page shown again (a tab come back to, a phone woken, the next day): the dates the layers have asked
// again (each provider's answer is kept a day: lru maxAge), not only at the next touch of a control
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && timeOn().length) { rangeKey = ''; updateRange(); } });
// taken as it changes (a day clicked in the calendar, not when the calendar closes). A time typed
// in the field changes with each key (year 0002, 0020, 0202, 2026): only a whole time within the
// field's range is taken
whenIn.addEventListener('input', () => {
  const v = whenIn.validity;
  if (!(v.valueMissing || v.badInput || v.rangeUnderflow || v.rangeOverflow)) setTime(new Date(whenIn.value).getTime());
});
depthEl.append(...CMEMS_DEPTHS.map((d) => h('option', { value: d }, d ? depthWords(d) : 'Surface')));
depthEl.addEventListener('change', (e) => setDepth(+e.target.value));
function renderWhen() {
  const on = timeOn().length > 0, deep = depthOn().length > 0;
  shownEl.hidden = !on;
  depthEl.hidden = !(on && deep);
  if (!on) return;
  updateRange();
  const d = new Date(state.time), hr = hourly();
  whenIn.min = local(range[0]);
  whenIn.max = local(range[1]);
  whenIn.title = `Data: ${fmtDate(range[0])} – ${fmtDate(range[1])}`;
  if (document.activeElement !== whenIn) whenIn.value = local(state.time); // not while a time is typed in it
  depthEl.value = state.depth;
  // beside the coordinates: "Today 18:00", or "Wed 21 Oct" when only daily layers are on: their day,
  // in UTC as the products have it (the depth: its own chip)
  if (monthly()) { // normals alone: their month, of no year (the products' months are UTC)
    shownText.textContent = monthOf(state.time);
    shownEl.title = `Normals shown: ${shownText.textContent}. A click: the calendar`;
    return;
  }
  const tz = hr ? undefined : 'UTC', same = (a) => a.toLocaleDateString('en', { timeZone: tz }) === d.toLocaleDateString('en', { timeZone: tz });
  const part = (o) => d.toLocaleDateString([], { ...o, timeZone: tz });
  const day = same(new Date()) ? 'Today' // "Wed 21 Oct", in this order in every locale
    : `${part({ weekday: 'short' })} ${d.toLocaleDateString('en', { day: 'numeric', timeZone: tz })} ${part({ month: 'short' })}`;
  shownText.textContent = [day, hr ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''].filter(Boolean).join(' ');
  shownEl.title = `Time shown: ${d.toLocaleString([], hr ? { dateStyle: 'full', timeStyle: 'short' } : { dateStyle: 'full', timeZone: 'UTC' })}. A click: the calendar`;
}
// ---- graticule (WGS 84 lat/lon grid; spacing adapts to the view) -------------
const STEPS = [30, 20, 10, 5, 2, 1, 30 / 60, 20 / 60, 10 / 60, 5 / 60, 2 / 60, 1 / 60];
function updateGraticule() {
  if (!state.on.has('graticule')) return;
  const b = map.getBounds();
  const span = Math.max(b.getNorth() - b.getSouth(), (b.getEast() - b.getWest()) * Math.cos(map.getCenter().lat * D2R));
  const step = STEPS.find((s) => span / s >= 3) || STEPS[STEPS.length - 1];
  const f = [];
  const s = Math.max(-85, b.getSouth()), n = Math.min(85, b.getNorth());
  const w = b.getWest(), e = b.getEast();
  const k0 = (x) => Math.round(x * 3600) / 3600;
  // edge labels: meridians along the top, parallels along the left (the controls and the panel
  // are on the right); only when north-up, where a screen edge is a parallel or a meridian.
  // The bottom edge is busy with legends, credits and the scale.
  const W = map.getContainer().clientWidth, H = map.getContainer().clientHeight;
  const edges = Math.abs(map.getBearing()) < 0.5;
  const latTop = map.unproject([W / 2, 64]).lat, lonLeft = map.unproject([8, H / 2]).lng;
  const label = (coord, text, anchor) => f.push({ type: 'Feature', properties: { label: text, anchor }, geometry: { type: 'Point', coordinates: coord } });
  for (let lon = Math.ceil(w / step) * step; lon <= e; lon += step) {
    const L = norm180(k0(lon));
    f.push({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [[lon, s], [lon, n]] } });
    if (edges) label([lon, latTop], fmtAngle(L, 'E', 'W', step), 'top');
  }
  for (let lat = Math.ceil(s / step) * step; lat <= n; lat += step) {
    const coords = [];
    for (let x = w; x < e; x += (e - w) / 32) coords.push([x, lat]);
    coords.push([e, lat]);
    f.push({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: coords } });
    if (edges) label([lonLeft, lat], fmtAngle(k0(lat), 'N', 'S', step), 'left');
  }
  map.getSource('graticule').setData({ type: 'FeatureCollection', features: f });
}

// ---- source status: errors per menu item -----------------------------------
const itemsOfSource = {};
for (const l of style.layers) if (l.metadata?.item && l.source) (itemsOfSource[l.source] ||= new Set()).add(l.metadata.item);
const health = {}; // source → {tiles: those that failed (MapLibre's Tile), msg, tries, timer; err: the source itself failed}
const stillFailed = (s) => { for (const t of s.tiles) if (t.state !== 'errored' || !t.uses) s.tiles.delete(t); return s.tiles.size; }; // come since, or out of view: forgotten
map.on('error', (e) => {
  const src = e.sourceId || e.source?.id;
  if (!src || !itemsOfSource[src]) return console.warn(e.error || e);
  const s = (health[src] ||= { tiles: new Set(), tries: 0, timer: 0, err: false });
  if (e.tile) s.tiles.add(e.tile); else s.err = true;
  if (e.tile && typeof e.tile.uses !== 'number') console.error('MapLibre: Tile.uses missing; a failed tile is not told from one out of view'); // private: an upgrade may rename it
  s.msg = (e.error?.message || 'request failed').replace(/\?\S*/g, ''); // an address's query cut: Esri's carries the visitor's key
  if (!s.timer) askAgain(src, s);
  renderStatus();
});
// MapLibre never asks again for a tile that failed while it stays in view (a pan does not either): asked
// again here after 5 s, 10, 20… up to a minute, spread at random so that many pages refused together do
// not come back together; the first after more than the data host's 10 s block would have been over
function askAgain(src, s) {
  s.timer = setTimeout(() => {
    s.timer = 0;
    if (!stillFailed(s) && !s.err) { delete health[src]; renderStatus(); return; }
    s.tries++;
    if (!noConnection() && s.err) { const u = map.getSource(src).url; delete health[src]; if (u) map.getSource(src).setUrl(u); return; } // the source's own description (OpenFreeMap's TileJSON)
    if (!noConnection()) {
      const failed = [...s.tiles];
      map.refreshTiles(src, failed.map((t) => t.tileID.canonical));
      // MapLibre calls a tile asked for again "expired", to be drawn meanwhile as it was: a picture that never
      // came has nothing to draw, and drawing it threw at every frame until it did
      if (map.getSource(src).type === 'raster') for (const t of failed) if (!t.texture) t.state = 'loading';
    }
    askAgain(src, s);
  }, Math.min(60, 5 * 2 ** s.tries) * 1000 * (1 + Math.random()));
}
map.on('data', (e) => {
  const s = e.dataType === 'source' && e.tile && health[e.sourceId];
  if (!s) return;
  if (!stillFailed(s) && !s.err) { clearTimeout(s.timer); delete health[e.sourceId]; }
  renderStatus();
});
// the connection gone (or never there): said once, beyond a saved area the map is blank
let wasOff = false;
const connection = () => {
  if (noConnection() && !wasOff) note('No connection: the map shows only what offline areas keep (Download › Offline areas)');
  wasOff = noConnection();
};
onConnection(() => { connection(); renderStatus(); });
connection();
function itemStatus(id) {
  for (const l of layersOf[id] || []) {
    if (l.metadata.variant && l.metadata.variant !== drawnVariant(id)) continue;
    const s = health[l.source];
    // without a connection: the layers saved areas keep fail only beyond them; the others say why
    if (s && noConnection()) { if (KEPT_SOURCES.has(l.source)) continue; return { cls: 'error', msg: 'No connection: not kept in offline areas' }; }
    if (s) return { cls: s.err ? 'error' : 'partial', msg: s.err ? `not loading: ${s.msg}` : `some tiles failed, asked again by themselves: ${s.msg}` };
  }
  if (id === 'depthsource' && (unread.has('paper') || unread.has('shares')) && !noConnection()) return { cls: 'partial', msg: 'how some depths were obtained could not be read: blank there, asked again by itself' };
  return null;
}

// ---- small builders ---------------------------------------------------------
// the page's own buttons name their icon: <i data-icon="…">
for (const el of document.querySelectorAll('[data-icon]')) el.replaceWith(icon(...UI_ICON[el.dataset.icon]));
// the frame (frame.js): the bar, the left panel (Layers, Elements, Draw), the right one (Properties)
let drawPanel = null; // the drawing's view (below): told when the frame changes
const frame = createFrame({ left: $('#side'), right: $('#props'), onChange: () => drawPanel?.render('tool'),
  tabs: [{ id: 'layers', label: 'Layers', paths: UI_ICON.layers, badge: h('span', { class: 'spin', 'aria-hidden': 'true' }), body: $('#menu') },
    { id: 'elements', label: 'Elements', paths: UI_ICON.elements, body: $('#dview') },
    { id: 'draw', label: 'Draw', paths: UI_ICON.draw, body: $('#drawtab') }] });
// ---- layers panel -----------------------------------------------------------
const menu = $('#menu');
const rows = {};
// Esri's imagery with the visitor's own key (esri.js, docs/esri-key.md): its panel, under Satellite's
// choice while it is chosen (KINDS.imagery). A key accepted or forgotten: Esri's tiles asked for
// again (with the key, or EOX's newest drawn instead), what draws them refreshed, the ⋯ and the row
const esriBox = esri.keyBox({ fallback: `Sentinel-2 ${EOX_YEARS[0]}`, onChange: () => {
  map.getSource('esri')?.setTiles([esri.ESRI_TILES]);
  for (const id of itemsOfSource.esri || []) refresh(id);
  renderMenu();
} });
function setVariant(id, v) {
  state.variant[id] = v;
  refresh(id);
  if (id === 'depth') depthColours();
  writeHash();
  renderMenu();
}

// The panel's controls are built with the state's values and kept so by their own changes: the
// opacity, the variants, the periods and the menus are written by their controls alone (readHash
// runs before this, a view applied reloads the page); renderMenu follows what changes beside them.
// provenance (and the opacity slider) behind an item's ⋯; one whose source follows its variant
// (Satellite: EOX's year, or Esri's with a key) written again by renderMenu
const variantInfos = [];
// The grid the sea's depths are read from in European seas, chosen at the head of the Sea group
// (gridRow). Every source drawn from the depths asks for its tiles anew; a depth shown, a line's profile
// shown (the inspector built again reads it anew) are the other grid's
function setGrid(g) {
  if (g === state.grid) return;
  state.grid = g;
  depthAsked++; // a click still being read was the other grid's: not shown
  map.getContainer().removeAttribute('aria-busy');
  for (const [source, url] of Object.entries(seaUrls())) map.getSource(source).setTiles([url]);
  depthPopup.remove();
  drawPanel?.render('sel');
  gridFill();
  renderLegends();
  writeHash();
}
// its one control, at the head of the Sea group (not a layer's: the shading, the isobaths, the depth
// sources, a click and a profile all follow it, whichever of them is on)
const gridBox = h('div', { class: 'gridpick' }), gridFill = () => gridBox.replaceChildren(select('Depths in European seas from', GRIDS, state.grid, setGrid, { id: 'grid' }));
const gridRow = () => { gridFill(); return h('li', { class: 'item pick' }, h('div', { class: 'line' }, h('label', { class: 'name', for: 'grid', title: 'The grid the sea\'s depths are read from in European seas: EMODnet\'s (about 115 m), or GEBCO\'s (about 460 m) as everywhere else' }, 'Depths in Europe'), gridBox)); };
const sliders = {}; // item → its opacity sliders
function infoBlock(it) {
  // (an item of both Ocean data menus has a block under each: their sliders move together)
  const slider = it.opacity != null ? h('input', { type: 'range', min: 0, max: 1, step: 0.05, value: state.opacity[it.id],
    oninput: (e) => { state.opacity[it.id] = +e.target.value; for (const o of sliders[it.id]) o.value = e.target.value; applyItem(it.id); writeHash(); } }) : null;
  if (slider) (sliders[it.id] ||= []).push(slider);
  const opacity = slider ? h('label', { class: 'opacity' }, h('span', {}, /relief$/.test(it.id) ? 'Strength' : 'Opacity'), slider) : null;
  const text = h('div', {});
  const fill = () => {
    const info = it.infoOf?.(drawnVariant(it.id)) ?? it.info;
    text.replaceChildren(...[
      h('p', {}, h('b', {}, 'Source '), info.src),
      h('p', {}, h('b', {}, 'Licence '), info.lic),
      h('p', {}, h('b', {}, 'Resolution '), info.res),
      info.url ? h('p', {}, h('a', { href: info.url, target: '_blank', rel: 'noopener noreferrer' }, info.url.replace(/^https:\/\/(www\.)?/, '').replace(/\/.*$/, ''))) : null,
      info.more ? h('p', {}, h('a', { href: info.more[1], target: '_blank', rel: 'noopener noreferrer' }, info.more[0])) : null].filter(Boolean)); // the long account, in the project's documents
  };
  fill();
  if (it.infoOf) variantInfos.push(fill);
  return h('div', { class: 'info', hidden: true }, opacity, text);
}
// a row's ⋯: what else it has, behind it (not an ⓘ, which is About's: there is a setting here too)
const moreTitle = (it) => (it?.opacity != null ? 'Opacity, source and licence' : 'Source and licence');
function moreButton(label, onclick, it = null) {
  return h('button', { class: 'more', type: 'button', title: moreTitle(it), 'aria-label': `More on ${label}`, 'aria-expanded': 'false', onclick }, icon(...UI_ICON.more));
}
// a ⋯'s click: its block shown or hidden
const toggles = (info) => (e) => { info.hidden = !info.hidden; e.currentTarget.setAttribute('aria-expanded', String(!info.hidden)); };
// Items that show one at a time (the bases; the entries of an Ocean data menu): one ⋯ for whichever
// is chosen (chosen(): its item, or null), as any row's; its block follows as that changes (renderMenu).
// Returns { more, infos (the blocks, to put under the row) }
const sourceRows = [];
function chosenMore(items, chosen, what) {
  const infos = items.map((it) => [it.id, infoBlock(it)]);
  const render = () => {
    const it = chosen();
    more.hidden = !it; // none chosen (a menu at None): nothing to show
    more.title = moreTitle(it);
    for (const [id, el] of infos) el.hidden = !(more.getAttribute('aria-expanded') === 'true' && it?.id === id);
  };
  const more = moreButton(what, (e) => { e.currentTarget.setAttribute('aria-expanded', String(e.currentTarget.getAttribute('aria-expanded') !== 'true')); render(); });
  sourceRows.push(render);
  render();
  return { more, infos: infos.map(([, el]) => el) };
}
// what the item shows (scheme, source, its kind's controls) sits under its row while it is on; none
// for an item without them
function controlsOf(it) {
  const kind = kindOf(it.id)?.controls;
  if (!it.variants && !kind) return null;
  return h('div', { class: 'controls', hidden: !state.on.has(it.id) }, // the time and depth: at the panel's head
    it.tick ? tickOf(it) : it.variants ? select(`${it.label} variant`, Object.entries(it.variants), state.variant[it.id], (v) => setVariant(it.id, v), { class: 'variant' }) : null, kind?.(it));
}
// its variant that only adds to the other, as a box to tick
function tickOf(it) {
  const other = Object.keys(it.variants).find((v) => v !== it.tick);
  return h('label', { class: 'fcheck' }, h('input', { type: 'checkbox', checked: state.variant[it.id] === it.tick, onchange: (e) => setVariant(it.id, e.target.checked ? it.tick : other) }), it.variants[it.tick]);
}
function itemRow(it) {
  const input = h('input', { type: 'checkbox', role: 'switch', class: 'switch', id: `i-${it.id}`, checked: state.on.has(it.id), onchange: (e) => setOn(it.id, e.target.checked) });
  const info = infoBlock(it), controls = controlsOf(it), more = moreButton(it.label, toggles(info), it);
  const row = h('li', { class: 'item' },
    h('div', { class: 'line' }, h('label', { class: 'name', for: input.id }, it.label, h('span', { class: 'hint' })), more, input),
    controls, info);
  rows[it.id] = { row, controls };
  return row;
}
// Base: two cards (a radio group); the satellite source and the provenance below them
function baseBlock(all) {
  const items = all.filter(isBase), overlays = all.filter((it) => !isBase(it)); // the choices; what goes over one of them
  const cards = items.map((it) => {
    const card = h('button', { type: 'button', class: 'basecard', 'data-base': it.id, id: `i-${it.id}`, 'aria-pressed': String(state.on.has(it.id)), onclick: () => setOn(it.id, true) },
      h('div', { class: 'thumb' }), h('span', {}, it.label));
    rows[it.id] = { row: card, card, controls: controlsOf(it) };
    return card;
  });
  // under the cards the base chosen as a row like any other, but for its switch: its name, its ⋯, its controls
  const name = h('span', { class: 'name' }), src = chosenMore(items, () => { const it = items.find((x) => state.on.has(x.id)); name.textContent = it?.label ?? ''; return it; }, 'this base');
  return h('div', {},
    h('div', { class: 'bases', role: 'group', 'aria-label': 'Base map' }, cards),
    h('ul', {}, h('li', { class: 'item' }, h('div', { class: 'line' }, name, src.more), ...items.map((it) => rows[it.id].controls), ...src.infos), ...overlays.map(itemRow)));
}
// Ocean data: two menus, colours and arrows, their entries under the sections' headings; the
// source, licence and opacity of what each menu has chosen behind its ⋯, as a row's (the time and the depth: chips at the map's foot)
const picks = {}; // slot → its menu
function dataBlock(items, sections) {
  const pick = (slot, label) => {
    picks[slot] = h('select', { id: `pick-${slot}`, 'aria-label': label, onchange: (e) => { state[slot] = e.target.value; applyData(); labelPaint(); writeHash(); renderMenu(); } },
      h('option', { value: '' }, 'None'),
      sections.map((sec) => {
        const es = ENTRIES[slot].filter((e) => e.it.section === sec);
        return es.length ? h('optgroup', { label: sec }, es.map((e) => h('option', { value: e.key, selected: e.key === state[slot] }, e.label))) : null;
      }));
    const src = chosenMore(items, () => byId[entryOf(state[slot])?.id] ?? null, `the ${label.toLowerCase()} shown`);
    return h('li', { class: 'item pick' }, h('div', { class: 'line' }, h('label', { class: 'name', for: picks[slot].id }, label, h('span', { class: 'hint' })), picks[slot], src.more), ...src.infos);
  };
  return h('ul', {}, pick('colour', 'Colours'), pick('arrows', 'Arrows'));
}
// the Layers groups open: kept in this browser, as the panel's tab (frame.js), not in the link
const GROUPS_OPEN = 'earthplotter.groups.open', keptOpen = store.json(GROUPS_OPEN);
const groupsOpen = new Set(Array.isArray(keptOpen) ? keptOpen.filter((g) => GROUPS.some((x) => x.id === g)) : ['base', 'sea']);
function groupBlock(g) {
  const items = ITEMS.filter((it) => it.group === g.id);
  const det = h('details', { 'data-group': g.id, open: groupsOpen.has(g.id),
    ontoggle: (e) => { e.target.open ? groupsOpen.add(g.id) : groupsOpen.delete(g.id); store.set(GROUPS_OPEN, JSON.stringify([...groupsOpen])); } },
    h('summary', {}, h('span', { class: 'gname' }, g.label), h('span', { class: 'count', title: 'Layers shown' })),
    g.sections ? dataBlock(items, g.sections) : g.exclusive ? baseBlock(items) : h('ul', {}, g.id === 'sea' ? gridRow() : null, items.map(itemRow)));
  det._items = items;
  det._exclusive = g.exclusive;
  return det;
}
const groupEls = GROUPS.map(groupBlock);
menu.append(...groupEls);
images = createImages(map, drawing, maplibregl.Marker, frame);
menu.append(images.block); // the user's own, after the catalogue's groups (on the map: over the base, under the rest)

// the panel and what follows the state (the time line, status marks, legends), after a change of
// what is on or how it is drawn; a step of the time or the depth renders the time line alone, a
// zoom the rows' zoom hints and the legends (renderZoom)
function renderMenu() {
  for (const it of ITEMS) {
    const r = rows[it.id], on = state.on.has(it.id);
    r?.card?.setAttribute('aria-pressed', String(on)); // a base: another chosen turns it off
    if (r?.controls) r.controls.hidden = !on;
    if (it.overlay && r) r.row.hidden = !state.on.has(it.overlay); // shown while what it goes over is
  }
  for (const render of sourceRows) render();
  for (const fill of variantInfos) fill();
  renderWhen();
  renderStatus();
  renderZoom();
}
// Why a layer, on or not, draws nothing in this view: out of its zoom range ("zoom 9+"), over a base
// it is not drawn over ("chart only": the depth shading over Satellite), or (europe) with the view
// outside European seas (true: its name says "(Europe)", no more is written). '' where it draws.
const onlyOver = (it) => { const ls = layersOf[it.id] || [], base = ls.length && ls.every((l) => l.metadata.base) ? ls[0].metadata.base : null; return base && !state.on.has(base) ? base : null; };
function notDrawn(it, z = map.getZoom()) {
  if (it.minzoom && z < it.minzoom) return `zoom ${it.minzoom}+`;
  if (onlyOver(it)) return `${byId[onlyOver(it)].label.toLowerCase()} only`;
  return it.europe && !meets(viewBox(), EUROPE);
}
// after a move (a zoom, a pan; the depth shading's legend says the grids in view): each row's hint, there before the layer is switched on; a layer on
// that draws nothing greyed out; each group's count of the layers on that draw; the legends (a
// Europe-only layer's goes outside Europe)
function renderZoom() {
  const z = map.getZoom();
  for (const it of ITEMS) {
    const r = rows[it.id];
    if (!r) continue;
    const why = notDrawn(it, z);
    r.row.classList.toggle('dim', !!(state.on.has(it.id) && why));
    const hint = r.row.querySelector('.hint');
    if (hint) hint.textContent = typeof why === 'string' ? why : '';
  }
  for (const g of groupEls) {
    const n = g._items.filter((it) => state.on.has(it.id) && !notDrawn(it, z)).length;
    g.querySelector('.count').textContent = g._exclusive || !n ? '' : String(n);
  }
  renderLegends();
}

// ---- legends: stacked bottom left, one per drawn colour layer (the Legends switch shows them) ----
// The canvases are drawn whenever their layer is (the PNG copies them, switch or not).
const legends = $('#legends');
const legendEls = {};
let legendWant = [];
// shown once painted, its aria text set (style.css): a bare canvas is 300 × 150 px of nothing
function legendEl(id) {
  return (legendEls[id] ||= h('canvas', { role: 'img', 'data-legend': id }));
}
// a legend painted when what it shows changed (its key); one that needs data first is painted when
// that comes, if still wanted, and the stack laid out again with its size
async function paintLegend(id, el, spec) {
  if (el.dataset.key === spec.key) return;
  el.dataset.key = spec.key;
  const later = !!spec.ready?.then;
  try {
    const data = await spec.ready;
    if (el.dataset.key !== spec.key) return; // switched meanwhile
    el.setAttribute('aria-label', spec.paint(el, data));
    later ? renderLegends() : snapLegends(); // painted after the stack was laid out (await): its size may have changed
  } catch (e) { el.dataset.key = ''; el.removeAttribute('aria-label'); console.warn(`${byId[id].label} legend:`, e.message); } // not shown (style.css): what it held is not what is drawn
}
function renderLegends() {
  const want = [];
  for (const it of ITEMS) {
    const spec = state.on.has(it.id) && !(it.europe && notDrawn(it) === true) && kindOf(it.id)?.legend?.(it.id);
    if (spec) { paintLegend(it.id, legendEl(it.id), spec); want.push(it.id); }
  }
  legendWant = want;
  legends.replaceChildren(...(state.on.has('legend') ? want.map((id) => legendEls[id]) : []));
  snapLegends();
}
// the stack on whole screen pixels: gaps of whole pixels, and moved by the fraction its place
// falls on (at a display scale of 125% the canvases would otherwise start between two pixels)
function snapLegends() {
  const d = window.devicePixelRatio || 1;
  legends.style.setProperty('--legend-gap', `${Math.round(6 * d) / d}px`);
  legends.style.translate = '';
  const r = legends.getBoundingClientRect();
  legends.style.translate = `${(Math.round(r.left * d) - r.left * d) / d}px ${(Math.round(r.top * d) - r.top * d) / d}px`;
}
window.addEventListener('resize', snapLegends);
// a new display scale (the browser zoomed, a screen of another density): the canvases drawn again for it
(function onScale() {
  matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`).addEventListener('change', () => {
    for (const el of Object.values(legendEls)) el.dataset.key = '';
    renderLegends();
    onScale();
  }, { once: true });
})();
function renderStatus() {
  const mark = (row, st) => {
    row.classList.toggle('error', st?.cls === 'error');
    row.classList.toggle('partial', st?.cls === 'partial');
    row.title = st ? st.msg : '';
  };
  for (const it of ITEMS) if (rows[it.id]) mark(rows[it.id].row, state.on.has(it.id) ? itemStatus(it.id) : null);
  for (const slot in picks) mark(picks[slot].closest('li'), state[slot] ? itemStatus(entryOf(state[slot]).id) : null);
  // said over the map too: the panel is closed on a phone, and a sea without its depths reads as shallow
  const again = noConnection() ? 'no connection' : 'asked again by itself';
  const down = health.omt ? `The base map is not loading (OpenFreeMap): ${again}` : health['dem-sea'] ? `Part of the depths is missing (grey sea): ${again}` : '';
  if (troubleEl.textContent !== down) troubleEl.textContent = down;
  troubleEl.hidden = !down;
  if (ready) depthsCame();
}
const troubleEl = $('#trouble');

// ---- the distance units for the whole app ----------------------------------------------------
// the units the drawing's lengths and values, its labels and the exports use: a click on the scale
// switches them
scaleEl.addEventListener('click', () => setDisplay({ units: display.units === 'km' ? 'nm' : 'km' }));
Object.assign(scaleEl, { tabIndex: 0 }); // a button, as the time chip: reached by keyboard too
scaleEl.setAttribute('role', 'button');
scaleEl.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); scaleEl.click(); } });
// the time chip: a click (Enter, Space) opens the browser's calendar from the field in it; a browser
// without a picker shows the field itself, in the chip's place
shownEl.addEventListener('click', () => { try { whenIn.showPicker(); } catch { whenIn.classList.add('raw'); whenIn.focus(); } });
whenIn.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && !whenIn.classList.contains('raw')) { e.preventDefault(); shownEl.click(); } });
function renderUnits() {
  scale.setUnit(display.units === 'nm' ? 'nautical' : 'metric');
  scaleText();
}

// ---- the view's outputs, in the bar's Download menu: each says "Preparing…" on itself meanwhile, and
// how it went in the note (onFrame)
const output = (id, iconName, text, title, run, more = {}) => h('button', { type: 'button', role: 'menuitem', id, title, onclick: (e) => run(e.currentTarget), ...more }, icon(...UI_ICON[iconName]), h('span', {}, text));
const outputs = [output('png', 'png', 'Picture (PNG)', 'Download the view as a picture', (b) => exportPng(b)),
  output('zip', 'zip', 'GIS data (ZIP)', 'Download the view as GIS data: a georeferenced picture, GeoJSON, GeoTIFF', (b) => exportZip(b))];
// last in Download, apart: not a file, the areas kept in this browser
const offlineItem = output('offline', 'offline', 'Offline areas…', 'Save this view in this browser, to open it without a connection; the areas saved', () => offline.open(), { 'data-closes': '' }); // its dialog: the menu closed
// Offline areas (offline.js): the dialog that saves the view and lists the areas saved
const offline = offlineDialog({ map, fit: ([w, s, e, n]) => map.fitBounds([[w, s], [e, n]], { padding: free() }), download });

// ---- the drawing (draw/panel.js): its tools in the bar, the tree, its properties -------------------
drawPanel = drawView($('#dview'), {
  drawing, display, setDisplay, map,
  free: () => free(), bar: $('#bar'), props: $('#props'), foot: $('#footl'), dock: $('#dock'), frame, drawTab: $('#drawtab'),
  // the bar's file group (draw/files.js): the view's outputs in Download, Copy link, About (a phone's ☰)
  outputs, offlineItem, copyLink: () => copyLink(), about: () => openAbout(),
  // a drawing imported, or one of the list, opened with its view: where it was, its layers, time,
  // depth and units
  onImport: (doc, view) => { drawing.saving.add(doc); if (view) applyView(view); },
  openDrawing: (id) => { const v = drawing.saving.open(id); if (v) applyView(v); },
  openArea: (f) => offline.openFile(f),
  download: (text, name, type = 'application/geo+json') => download(new Blob([text], { type }), name),
  profile: (trace) => profileFor(trace),
  surface: seaGrid, // what a profile's depths are read from: one shown is read again when it changes
});

// ---- find a place, about ------------------------------------------------------------------------
// The padding that keeps what the map is fitted to (Zoom to, a place found) in the part not under the
// bar and the panels (a phone's sheet); 60 px of margin all round. Only for fitting: the map itself
// does not move.
function free() {
  const p = { top: 60 + $('#bar').offsetHeight, right: 60, bottom: 60, left: 60 };
  const side = $('#side'), props = $('#props');
  if (NARROW.matches) p.bottom += Math.max($('#dock').offsetHeight, ...[side, props].map((e) => (e.hidden ? 0 : innerHeight - e.getBoundingClientRect().top)));
  else {
    if (!side.hidden) p.left += side.getBoundingClientRect().right;
    if (!props.hidden) p.right += innerWidth - props.getBoundingClientRect().left;
  }
  p.bottom = Math.min(p.bottom, innerHeight - p.top - 120); // at least 120 px of map, else MapLibre fits nothing
  return p;
}
// find a place: a field in the bar, before About and Properties (/ goes to it; a phone: after ☰, its
// tools being in the dock); where the bar has no room (a tablet's), behind a lens with the map's
// controls, shown while it is used, gone when left
const findBtn = $('#b-find'), searchBox = $('#search'); // the lens: first of the map's controls (index.html)
const openAbout = () => { about.showModal(); showVersion(); };
const aboutBtn = h('button', { type: 'button', class: 'aboutbtn', 'aria-label': 'About', title: 'About', onclick: openAbout }, icon(...UI_ICON.info));
frame.rightBtn.before(aboutBtn);
const placeFind = () => (COMPACT.matches && !NARROW.matches ? document.body.insertBefore(searchBox, $('#bar')) : aboutBtn.before(searchBox));
COMPACT.addEventListener?.('change', placeFind);
NARROW.addEventListener?.('change', placeFind);
placeFind();
const setFinding = (on) => { document.body.classList.toggle('finding', on); findBtn.setAttribute('aria-expanded', String(on)); if (on) $('#q').focus(); };
findBtn.addEventListener('click', () => setFinding(!document.body.classList.contains('finding')));
$('#q').addEventListener('blur', () => setTimeout(() => { if (!$('#search').contains(document.activeElement)) setFinding(false); }, 250));

const mapBox = map.getContainer();
mapBox.addEventListener('dragover', (e) => { if (e.dataTransfer?.types.includes('Files')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } });
mapBox.addEventListener('drop', (e) => {
  const fs = [...(e.dataTransfer?.files ?? [])], pics = fs.filter((f) => /^image\//.test(f.type));
  if (!fs.length) return;
  e.preventDefault();
  if (pics.length) images.add(pics); else drawPanel.importFile(fs[0]); // pictures: each of them; else the first file
});
async function copyLink() {
  writeHashNow(); // the link must be the view as it is now
  try { await navigator.clipboard.writeText(location.href); note(drawing.isEmpty() ? 'Link copied' : 'Link copied: the view and its layers, not the drawing (Download › Drawing for that)'); } catch { prompt('Copy this link', location.href); }
}
const about = $('#about');
// The service worker (sw.js) keeps the page's own files in this browser, so that the page opens
// without a connection. A new version, once fetched, waits for the page: the chip says it is ready,
// and a Reload (the chip's, or About's) applies it; closing every tab of the page does too.
let waiting = null; // the new version's worker, ready
function offerUpdate(w) { waiting = w; $('#update').hidden = false; }
function watchUpdates() {
  navigator.serviceWorker.register('sw.js').then((reg) => {
    if (reg.waiting && navigator.serviceWorker.controller) offerUpdate(reg.waiting);
    reg.addEventListener('updatefound', () => {
      const w = reg.installing; // a first install (no controller yet) is no update
      w?.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) offerUpdate(w); });
    });
  }).catch((e) => console.warn('the page\'s files are not kept for use without a connection:', e.message));
}
// after the page has loaded: its own requests first, the worker's copies of the same files after
if ('serviceWorker' in navigator) { if (document.readyState === 'complete') watchUpdates(); else window.addEventListener('load', watchUpdates, { once: true }); }
// a new version taking over (applied here or in another tab): this page reloads, so that it never runs
// its old scripts with the new version's files. A first install (no controller at load) takes the page
// over once: that one is no new version, the next is
if ('serviceWorker' in navigator) {
  let had = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (had) location.reload(); had = true; });
}
function reload() {
  if (waiting?.state === 'installed' && navigator.serviceWorker.controller) waiting.postMessage('apply'); // the reload follows the takeover
  else location.reload();
}
for (const b of document.querySelectorAll('[data-reload]')) b.addEventListener('click', reload);
// About's version: the one published, version.json, written by the deploy (ci.yml; none on a
// development copy, which says so), read when About first opens. Not in the page's HTML, so that
// what a crawler reads is not "a development copy"
let versionShown = null;
const showVersion = () => (versionShown ||= fetch('version.json', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null).then((v) => {
  if (!/^[0-9a-f]{40}$/.test(v?.commit)) return $('#version').replaceChildren(' · a development copy');
  $('#version').replaceChildren(' · version ', h('a', { href: `https://github.com/stemanfredi/earth-plotter/commit/${v.commit}`, target: '_blank', rel: 'noopener' }, v.commit.slice(0, 7)), v.date ? ` of ${String(v.date).slice(0, 10)}` : '');
}));
// Report an issue: a new GitHub issue with this view's link (the area and the layers; never the
// measurements or the drawing), editable before it is submitted
$('#issue').addEventListener('click', (e) => {
  writeHashNow();
  const body = `What happened, and what you expected:\n\n\nThe view (its link shows the area viewed and the layers; delete it if you prefer):\n${location.href}\n`;
  e.currentTarget.href = `https://github.com/stemanfredi/earth-plotter/issues/new?body=${encodeURIComponent(body)}`;
});
about.querySelector('[data-close]').addEventListener('click', () => about.close());

// the single keys (keys.js), from anywhere: search, the panels, or a tool
// (draw/drawing.js handles the keys of what is being drawn; draw/panel.js the drawing's own)
window.addEventListener('keydown', (e) => {
  if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || document.querySelector('dialog[open]') || typing(e.target) || e.target.closest?.('#side, #props')) return; // from a panel's control (a button, a box ticked): its own (WCAG 2.1.4)
  const k = keyEntry(e.key);
  if (!k?.open && !k?.tool) return;
  if (k.tool && drawing.suspended) return; // an image being placed: no tool meanwhile
  if (k.open === 'search') { e.preventDefault(); setFinding(true); }
  else if (['layers', 'elements', 'draw'].includes(k.open)) frame.toggleTab(k.open);
  else if (k.open === 'props') frame.setProps(!frame.props);
  else drawPanel.press(k.tool); // on, or off
});
// the tooltips and About say the keys
$('#about .keys').replaceChildren(...keyList());
findBtn.title = `Find a place (${openKey('search')})`;

search(map, maplibregl.Marker, free); // the search box (find a place)

// ---- depth at a point: a click on the sea says its depth and where it comes from --------------
// As the depth shading has it (the sea's clipped tile: GEBCO, cut to the OSM coastline, the
// Caspian from its own surface), rounded towards shallower (16.6 m reads 16 m), the place beside it; while the depth
// shading or the isobaths are on, and not while measuring (a click there adds a point)
const depthPopup = new maplibregl.Popup({ className: 'depthpop', maxWidth: '240px', focusAfterOpen: false, padding: { top: 48, right: 0, bottom: 0, left: 0 } }); // clear of the bar, which lies over the map
// The elevation profiles read (a line's Elevation profile pressed), by trace: the GIS export's surface
// lengths come from these only, so that an export reads no tiles along lines nobody asked about
// Each grid the sea's depths can be read from has its own (seaGrid): a profile read from one is not the other's
const profiledOf = Object.fromEntries(Object.keys(seaClips).map((grid) => [grid, lru(64)])); // grid → JSON of the trace's coordinates → promise of its profile
const profiled = { peek: (key) => profiledOf[seaGrid()].peek(key) }; // the chosen grid's, for the export
// one with places that could not be read (tiles that failed) is shown, not kept: read again at the next ask, and not the export's
const profileFor = (trace) => {
  const kept = profiledOf[seaGrid()], key = JSON.stringify(trace.coords), p = kept(key, () => profileOf(trace, elevationAt, Math.max(DEPTH_DATA_MAX, DEM_LAND_MAX)));
  p.then((prof) => { if (prof.unread && kept.peek(key) === p) kept.drop(key); }, () => {});
  return p;
};
// What a clipper's tiles say at p ([lng, lat]), read at zoom z (at most its last, maxZoom): metres;
// NaN where its shading shows nothing of its own; what 'shown', as the shading draws them. Many places of few tiles: each tile read once.
function metresOf(clip, maxZoom, what = 'metres') {
  const tiles = lru(16); // a profile reads along its line: few tiles at a time (the worker keeps its own)
  return async ([lng, lat], zoom) => {
    const z = Math.min(zoom, maxZoom), { x: X, y: Y } = tileXY(lng, lat, z), tx = Math.floor(X), ty = Math.floor(Y);
    const m = await tiles(`${z}/${tx}/${ty}`, () => clip[what](z, tx, ty));
    return m[Math.floor((Y % 1) * TILE) * TILE + Math.floor((X % 1) * TILE)];
  };
}
// the depth as the depth shading has it: negative below the sea surface; NaN on land, lakes, no data (shownAt: its own pixel; depthAt: at the detail asked for)
const seaAt = (what) => { const of = Object.fromEntries(Object.entries(seaClips).map(([grid, clip]) => [grid, metresOf(clip, DEM_SEA_MAX, what)])); return (p, z) => of[seaGrid()](p, z); };
const depthAt = seaAt('metres'), shownAt = seaAt('shown');
// the land's height as the relief shading has it (lakes their surface); NaN at sea
const heightAt = metresOf(landClip, DEM_LAND_MAX);
// the elevation at p: the sea's depth, else the land's height; a place fails (a gap in the profile,
// not the whole profile failed) only when the source that would have said it could not be read
const elevationAt = async (p, z) => {
  const d = await depthAt(p, z).catch(() => undefined);
  if (Number.isFinite(d)) return d;
  const height = await heightAt(p, z);
  if (!Number.isFinite(height) && d === undefined) throw new Error('the depth could not be read');
  return height;
};
// ---- a click on the map: the world's cables under it, else what is known of the depth there ------------
// free for it: no tool on, nothing being placed or attached
const clickFree = () => !(drawing.tool || drawing.picking || drawing.repointing || drawing.suspended);
const depthClicks = () => clickFree() && (state.on.has('depth') || state.on.has('isobaths'));
// the world's cables within a few pixels of a point (a finger's: more), each once: name → planned
const CABLE_PAD = matchMedia('(pointer: coarse)').matches ? 12 : 5;
function cablesAt({ x, y }) {
  if (!state.on.has('worldcables')) return new Map();
  const fs = map.queryRenderedFeatures([[x - CABLE_PAD, y - CABLE_PAD], [x + CABLE_PAD, y + CABLE_PAD]], { layers: ['worldcables', 'worldcables-planned'] });
  return new Map(fs.map((f) => [f.properties.name, !!f.properties.p]).sort(([a], [b]) => a.localeCompare(b)));
}
drawing.clickable = (point) => cablesAt(point).size > 0; // the hand over one (draw/drawing.js pointer)
// what the popup says of them: one, picked at once; several, a list to pick from
function cablesSaid(found) {
  const status = (planned) => (planned ? 'cable, planned in 2022' : 'cable, in service in 2022');
  if (found.size === 1) { const [[name, planned]] = found; pickCable(name); return h('div', { class: 'cable' }, h('b', {}, name), h('small', {}, status(planned))); }
  const rows = [...found].map(([name, planned]) => h('button', { type: 'button', class: 'linkbtn', 'aria-pressed': 'false', title: status(planned),
    onclick: (e) => { pickCable(name); for (const b of rows) b.setAttribute('aria-pressed', String(b === e.currentTarget)); } }, name));
  return h('div', { class: 'cable' }, h('small', {}, `${found.size} cables here: choose one`), ...rows);
}
depthPopup.on('close', () => pickCable(null));
// the depth asked of the latest click only, and only while it still would be (no tool on, a depth layer on)
let depthAsked = 0;
map.on('click', async (e) => {
  if (!clickFree()) return;
  if (e.cleared || drawing.hitAt(e.point).length) return; // a click on a drawing selects it; one that cleared the selection does only that
  const found = cablesAt(e.point), asked = ++depthAsked, box = map.getContainer();
  const open = (...said) => { depthPopup.setLngLat(e.lngLat).setDOMContent(h('div', {}, ...said)); if (!depthPopup.isOpen()) depthPopup.addTo(map); }; // (adding it again would close it, and drop the cable)
  if (found.size) { // a cable: what was asked about, not the depth under it
    box.removeAttribute('aria-busy'); // a depth still being read is not shown
    await null; // the last click's popup closes on this one first (its own listener), and with it its cable
    open(cablesSaid(found));
    return;
  }
  if (!depthClicks()) return;
  const { lng, lat } = e.lngLat, z = Math.min(DEM_SEA_MAX, Math.floor(map.getZoom()) + 1); // 256 px DEM tiles at z show at map zoom z − 1
  box.setAttribute('aria-busy', 'true'); // the depth being looked up (said done before its popup, if any)
  // whose depth it is and how it was obtained (origin.js), by its publisher's own cell. Asked with the depth, said after it: the
  // depth shown as soon as it is read. Not to be read (an offline area saved before the page read it): no grid named, rather than the wrong one
  const lon = norm180(lng), still = () => asked === depthAsked && depthClicks(); // no other click since, no tool or layer switched meanwhile
  const said = classAt(lon, lat, seaGrid()).catch(() => null);
  const v = await shownAt([lon, lat], z).catch(() => null);
  const done = () => { if (asked === depthAsked) box.removeAttribute('aria-busy'); };
  if (!still() || !Number.isFinite(v)) done();
  if (!still()) return;
  if (v === null) { open(h('b', {}, 'Depth not available'), h('small', {}, 'the depths could not be read')); return; }
  if (v === Infinity) { open(h('b', {}, 'Depth not known'), h('span', { class: 'at' }, fmtPos(lat, lng))); return; } // hatched: a lake, a harbour, a flat that dries
  if (!Number.isFinite(v)) { depthPopup.remove(); return; } // land
  // −1: a metre or less (clip.js)
  const depth = fmtDepth(v).replace(/^u/, 'U'), from = h('small', {});
  open(h('b', {}, depth), h('span', { class: 'at' }, fmtPos(lat, lng)), from);
  const origin = await said;
  done();
  if (!still() || !origin) return;
  from.textContent = `${{ emodnet: 'EMODnet 2024', gebco: 'GEBCO 2026' }[origin.by]} · ${origin.cls ? (origin.cls === UNSTATED ? 'origin ' : '') + CLASS_WORDS[origin.cls] : 'none here: from the water beside it'}`;
});
// cursor position readout
map.on('mousemove', (e) => { posEl.textContent = fmtPos(e.lngLat.lat, e.lngLat.lng); });

// ---- the scale bar: exact only at the centre latitude (Mercator) ---------------------------------
// relative change of the Mercator scale (∝ 1/cos lat) across the view: from the lowest to the
// highest |lat| in view, the lowest being 0 when the view crosses the equator
function scaleVariation() {
  const b = map.getBounds();
  return mercatorVariation(b.getSouth(), b.getNorth());
}
// its length as MapLibre writes it, with NM for its "nm" (the nanometre's symbol), as on charts and in
// Measure; where the scale varies across the view, "≈" beside it (outside the bar: its length stays
// what it says), by how much in their tooltips
let scaleSaid = '';
function scaleText() {
  const v = scaleVariation(), varies = v > NOTE_AT, why = varies ? `The scale varies ${(v * 100).toFixed(0)}% across the view: this length is the centre's. ` : '';
  scaleEl.textContent = scaleEl.textContent.replace(/\snm$/, '\u00a0NM');
  if (`${why}${scaleEl.textContent}` === scaleSaid) return; // as said: nothing to write (this runs every move frame)
  scaleSaid = `${why}${scaleEl.textContent}`;
  scaleEl.classList.toggle('varies', varies);
  scaleEl.title = `${why}Distance units: a click switches km and NM`;
  scaleEl.setAttribute('aria-label', `Scale ${varies ? 'about ' : ''}${scaleEl.textContent}. ${scaleEl.title}`);
  scaleMark.hidden = !varies;
  scaleMark.title = why;
}

// ---- credits, and the exports (PNG: png.js; GIS: below) ----------------------------------------
// the credits of what is drawn: each shown source's own (catalog.js), once, the base map's first
// (OpenStreetMap asks for its own to be seen, and a line that does not fit scrolls from its start)
const baseSources = new Set(ITEMS.filter((it) => it.group === 'base').flatMap((it) => (layersOf[it.id] || []).map((l) => l.source)));
// a style layer drawn at this zoom: shown, and within its zoom range (the seamarks from 9 …)
function drawn(l, z) { return map.getLayoutProperty(l.id, 'visibility') !== 'none' && z >= (l.minzoom ?? 0) && z < (l.maxzoom ?? 24); }
// a national imagery source is credited only while its country's coverage is in view (ortho.js)
const shownHere = (src) => !src.startsWith('ortho-') || covers(src.slice(6), map.getBounds().toArray().flat());
function creditParts() {
  const srcs = [], z = map.getZoom();
  for (const l of style.layers) if (l.source && drawn(l, z) && !srcs.includes(l.source) && shownHere(l.source)) srcs.push(l.source);
  srcs.sort((a, b) => baseSources.has(b) - baseSources.has(a));
  // the depths: GEBCO's credit (read everywhere: inland water is classified from it), and EMODnet's while its grid is read here
  const credit = (s) => { const a = map.getSource(s)?.attribution; return a && SEA_SOURCES.includes(s) && emodnetRead() ? `${a} · ${ATTR_EMODNET}` : a; };
  // the user's pictures shown in the view: their own credits, after the map's
  const parts = [...new Set([...srcs.map(credit).filter(Boolean), ...images.credits((b) => meets(viewBox(), b))])];
  return parts.filter((p) => !parts.some((q) => q !== p && q.includes(p))); // a credit another holds: once
}
// a credit's markup, parsed in an inert document (no image loads, no handlers run)
const parsed = (html) => new DOMParser().parseFromString(html, 'text/html').body;
// as text, for the exports
const attributionText = () => creditParts().map((p) => parsed(p).textContent).join(' · ');
// on screen: their text, and their links (https only) as new links; no other markup is kept, so
// a credit never adds anything to the page but text and links, whoever wrote it
function creditNodes(html) {
  return [...parsed(html).childNodes].map((n) => (n.nodeName === 'A' && /^https:\/\//.test(n.getAttribute('href'))
    ? h('a', { href: n.getAttribute('href'), target: '_blank', rel: 'noopener noreferrer' }, n.textContent) : n.textContent));
}
// once a frame at most, as the layers and sources change
let creditsRaf = 0, creditsKey = null;
function renderCredits() {
  cancelAnimationFrame(creditsRaf);
  creditsRaf = requestAnimationFrame(() => {
    const parts = creditParts(), key = parts.join(' | ');
    if (key === creditsKey) return;
    creditsKey = key;
    creditsText.replaceChildren(...parts.flatMap((p, i) => [...(i ? [' | '] : []), ...creditNodes(p)]));
    fadeCredits();
  });
}
map.on('styledata', renderCredits);
map.on('sourcedata', (e) => { if (!e.tile) renderCredits(); });
map.on('moveend', renderCredits); // a layer's zoom range entered or left, a country's imagery come into view or gone
map.on('idle', renderCredits); // a country's coverage read (by its first tiles)
// An export from button b: after before() (a library to load), the map's next frame, after pending
// tiles (so a layer switched on a moment ago is in the picture). fn(canvas) runs while the canvas
// still holds it, and must read it before awaiting; it returns what it left out, if anything. The
// button says "Preparing…" meanwhile; a failure, or what was left out, is said in the note (read out).
let exporting = false; // one export at a time, however often the buttons are clicked
async function onFrame(b, fn, before = async () => {}) {
  if (exporting) { if (!b.hasAttribute('aria-busy')) note('Another export is being prepared: wait for it to finish'); return; } // the other button: told; the one preparing: left saying so
  exporting = true;
  const label = b.querySelector('span'), own = label.textContent;
  b.setAttribute('aria-busy', 'true');
  label.textContent = 'Preparing…';
  const done = (text) => {
    b.removeAttribute('aria-busy');
    label.textContent = own;
    exporting = false;
    if (text) note(`${own}: ${text}`);
  };
  const failed = (e) => { console.error('export failed:', e.message); done(`export failed: ${e.message}`); };
  try { await before(); } catch (e) { failed(e); return; }
  // a provider that never answers: the map never idles; after a while the export fails instead of
  // saying "Preparing…" for ever (and dropping every later click)
  const deadline = setTimeout(() => { map.off('idle', go); failed(new Error('the map did not finish loading')); }, 30000);
  const go = () => {
    clearTimeout(deadline);
    drawing.showMarks(false); // the selection's highlight is not part of the picture, nor the device's location
    for (const id of LOCATION_LAYERS.map((l) => l.id)) map.setLayoutProperty(id, 'visibility', 'none');
    map.once('render', async () => {
      // fn (async) reads the canvas before its first await (exportPng, gis.js): what it hid comes
      // back then, not when a GIS export has read its data, seconds later
      const reading = fn(map.getCanvas());
      drawing.showMarks(true);
      for (const id of LOCATION_LAYERS.map((l) => l.id)) map.setLayoutProperty(id, 'visibility', 'visible');
      try {
        const left = await reading;
        done(left?.length ? `saved without ${left.join('; ')}` : '');
      } catch (e) { failed(e); }
    });
    map.triggerRepaint();
  };
  if (map.loaded() && map.areTilesLoaded()) go(); else map.once('idle', go);
}
function download(blob, name) {
  const a = h('a', { href: URL.createObjectURL(blob), download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
// ---- what the map shows, read once for an export -------------------------------------------
// The only source of what an export says: the view, the time and depth as the reading beside the
// coordinates states them, the credits, each layer drawn with the state it is drawn in (it.at, for
// its kind's values). Read at the moment of capture, so nothing is read after an await.
function snapshot(src) {
  writeHashNow(); // the link is the view as it is now
  const when = new Date(), c = map.getCenter(), W = src.clientWidth, H = src.clientHeight;
  const timed = timeOn().length > 0, hr = hourly(), mo = monthly(), depth = depthOn().length ? state.depth : null, t = state.time;
  // each layer with what it is drawn with: at (its variant, the time and depth: its values are read at these), and for
  // item.json its period (density), its day (NASA daily), what it draws (colours, arrows: Copernicus)
  const layers = drawnItems().map((it) => ({ ...it, assets: [], at: { variant: state.variant[it.id], t, depth: state.depth, grid: state.grid },
    period: DENSITY[it.id] ? state.period[it.id] : undefined, date: it.kind === 'gibs' ? gibsDay : undefined, draws: it.kind === 'cmems' ? drawnAs(it.id) : undefined }));
  return {
    when, name: exportName(when, c.lat, c.lng), at: fmtPos(c.lat, c.lng), lat: c.lat,
    zoom: map.getZoom(), bearing: map.getBearing(), link: location.href, credits: attributionText(), layers, legends: state.on.has('legend') ? legendWant.map((id) => legendEls[id]) : [], // as on screen: none with Legends off
    scaleVariation: scaleVariation(),
    corners: [[0, 0], [W, 0], [W, H], [0, H]].map((p) => { const ll = map.unproject(p); return [ll.lng, ll.lat]; }),
    time: timed && !mo ? (hr ? { at: t } : { day: dayOf(t) }) : null, depth, // normals alone: a month of no year, no time
    // in words: as the reading gives them, with the date and time zone (a daily product's day in UTC)
    timeText: !timed ? '' : mo ? normalWords(t) : hr ? new Date(t).toLocaleString([], { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZoneName: 'short' })
      : new Date(t).toLocaleDateString([], { dateStyle: 'medium', timeZone: 'UTC' }),
    depthText: depth == null ? '' : depthWords(depth),
    drawText: [drawing.offset().length ? 'lines drawn offset' : '', drawing.scaled().length ? 'shapes drawn at another size' : ''].filter(Boolean).join(', ').replace(/.+/, '$&, not to scale'), // what the picture shows not where it is
    // for files read elsewhere: in UTC
    dataText: !timed ? '' : mo ? `${normalWords(t, 'en')}${depth == null ? '' : `, ${depthWords(depth)}`}` : `data ${hr ? `at ${new Date(t).toISOString().slice(0, 16).replace('T', ' ')} UTC` : `of ${dayOf(t)} (UTC)`}${depth == null ? '' : `, ${depthWords(depth)}`}`,
  };
}
function exportPng(b) {
  onFrame(b, async (src) => {
    const s = snapshot(src);
    download(await chartPng(chartCanvas(src, s)), `${s.name}.png`);
  });
}

// ---- GIS export: the view as a zip of GIS data (export.js, zip.js) --------------------------------
// the menu items the view draws: switched on, over their base, in their zoom range
function drawnItems() {
  const z = map.getZoom();
  return ITEMS.filter((it) => (layersOf[it.id] || []).some((l) => drawn(l, z)))
    .map((it) => ({ ...it, info: it.infoOf?.(drawnVariant(it.id)) ?? it.info, variant: variantsOf(it) && drawnVariant(it.id) })); // the variant drawn, its key as the file's view and item.json's at.variant, and its provider
}
const exportZip = gisExport({ map, layersOf, layerDrawn: drawn, kindOf, drawing, display, profiled, clips: { sea: seaClip, land: landClip }, cmemsDrawn, snapshot, onFrame, download });

// ---- go ---------------------------------------------------------------------
map.on('load', () => {
  // Raster sources round the zoom when picking tiles; the vector basemap floors it. Floor
  // here too, so the clipped elevation tiles are cut with the coastline the basemap draws
  // (clip.js seaMask). roundZoom is a property of MapLibre's raster tile sources.
  for (const id of ['dem-sea', 'relief-sea', 'depth-paper', 'dem']) {
    const src = map.getSource(id);
    // private MapLibre property: if an upgrade renames it, say so (the smoke test fails on this)
    if (typeof src.roundZoom !== 'boolean') console.error(`MapLibre: ${id}.roundZoom missing; elevation tiles may not match the coastline`);
    src.roundZoom = false;
  }
  applyData();
  for (const it of ITEMS) refresh(it.id);
  depthColours(); // the labels' paint with it
  drawing.addIcons();
  drawing.saving.restore(); // its view, if the address had none, is already in it
  drawing.render();
  drawPanel.render('doc');
  updateGraticule();
  renderMenu();
  renderUnits();
  ready = true;
  writeHash(); // the URL, now with everything applied
  scaleText();
  renderCompass();
});
map.on('moveend', writeHash);
let moveRaf = 0; // once per frame while moving: the graticule's edge labels follow the frame, the scale bar the view
map.on('move', () => { cancelAnimationFrame(moveRaf); moveRaf = requestAnimationFrame(() => { updateGraticule(); scaleText(); }); });
map.on('moveend', renderZoom); // a zoom, and a pan: into or out of European seas
// the Layers tab's spinner: the map's layers loading for longer than a moment (the sources set here,
// the drawing's, the graticule, my location, as the pointer or the map moves, load nothing: they
// blinked it)
let loadingSoon = 0;
const setHere = (id) => !id || id.startsWith('draw') || id === 'graticule' || id === 'mylocation';
map.on('dataloading', (e) => { if (!setHere(e.sourceId) && !loadingSoon) loadingSoon = setTimeout(() => document.body.classList.add('loading'), 400); });
map.on('idle', () => { clearTimeout(loadingSoon); loadingSoon = 0; document.body.classList.remove('loading'); });
window.addEventListener('hashchange', () => location.reload());
window.map = map; // the browser tests drive the map through it; handy from the console too
window.drawing = drawing; // likewise the drawing
