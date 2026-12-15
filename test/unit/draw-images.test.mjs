// Images placed on the map (site/draw/images.js; docs/drawing-format.md §7.7): the fit of their pins,
// and the file's image features written and read back.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { emptyDoc, idsOf } = await import('../../site/draw/document.js');
const { parse, serialise, toFile } = await import('../../site/draw/file.js');
const { fitOf, toLonLat, toPixel, toMercator, addImage, footprint, outlinePx, metresPerPixel } = await import('../../site/draw/images.js');
// a frame's pins: its corners (top left, top right, bottom right, bottom left) tied to its edges
const framePins = (px, { north, south, west, east }) => [[west, north], [east, north], [east, south], [west, south]].map((at, i) => ({ px: [...px[i]], at }));
const { mercator } = await import('../../site/geo.js');

const SHA = 'ab'.repeat(32);
// a chart's frame: 40°26.4′N to 40°27.5′N, 17°12.9′E to 17°15.8′E, its corners scanned a little turned
const EDGES = { north: 40 + 27.5 / 60, south: 40 + 26.4 / 60, west: 17 + 12.9 / 60, east: 17 + 15.8 / 60 };
const CORNERS = [[1000, 500], [13300, 420], [13360, 8700], [1060, 8780]];
const near = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} not within ${tol} of ${b}`);

test('fitOf: a frame\'s four corners fit exactly back to their positions; a pixel maps back', () => {
  const pins = framePins(CORNERS, EDGES), f = fitOf(pins);
  assert.ok(f.err < 0.01, `corners of a true affine: no miss (${f.err} m)`);
  pins.forEach((p) => { const at = toLonLat(f, p.px); near(at[0], p.at[0], 1e-9, 'lon'); near(at[1], p.at[1], 1e-9, 'lat'); });
  const px = [7000, 4000], back = toPixel(f, toMercator(f, px));
  near(back[0], px[0], 1e-6, 'x'); near(back[1], px[1], 1e-6, 'y');
});

test('fitOf: one corner clicked 50 px off shows as a miss in metres; two pins a similarity; too few or in a line: none', () => {
  const off = framePins(CORNERS.map((c, i) => (i === 2 ? [c[0] + 50, c[1]] : c)), EDGES), f = fitOf(off);
  const ground = metresPerPixel(f) * Math.cos(40.45 * Math.PI / 180);
  assert.ok(f.err > 5 * ground && f.err < 50 * ground, `the miss (${f.err} m) is some tens of pixels (${ground} m each)`);
  // two pins: scale and turn only, the y axis down
  const two = fitOf([{ px: [0, 0], at: [0, 0] }, { px: [100, 0], at: [0.001, 0] }]);
  near(two.a, -two.e, 1e-12, 'same scale in x and y'); near(two.b, 0, 1e-12, 'not turned');
  assert.ok(toLonLat(two, [0, 100])[1] < 0, 'down the picture is south');
  assert.equal(fitOf([{ px: [0, 0], at: [0, 0] }]), null);
  assert.equal(fitOf([{ px: [0, 0], at: [0, 0] }, { px: [1, 1], at: [1, 1] }, { px: [2, 2], at: [2, 2] }]), null, 'in a line');
  assert.equal(fitOf([{ px: [0, 0], at: [0, 0] }, { px: [0, 0], at: [1, 1] }]), null, 'one pixel twice');
});

test('fitOf: a Mercator chart is affine in Web Mercator to well under a pixel', () => {
  // the ellipsoid's Mercator y (a chart's) against the sphere's (the map's) across a 1:20 000 chart's span
  const e = 0.0818191908426, R = 6378137, yEll = (lat) => { const p = lat * Math.PI / 180; return R * Math.log(Math.tan(Math.PI / 4 + p / 2) * ((1 - e * Math.sin(p)) / (1 + e * Math.sin(p))) ** (e / 2)); };
  const lats = [40.38, 40.42, 40.46, 40.5, 40.54], ys = lats.map(yEll), Y = lats.map((l) => mercator([0, l])[1]);
  // the scan's rows linear in the ellipsoid's y; fit the sphere's y on them from the ends, see the middle
  const k = (Y[4] - Y[0]) / (ys[4] - ys[0]), miss = Math.max(...ys.map((y, i) => Math.abs(Y[0] + k * (y - ys[0]) - Y[i])));
  assert.ok(miss * Math.cos(40.46 * Math.PI / 180) < 0.5, `${miss} m`); // a scanned pixel there is above 1 m
});

test('an image written and read back: its file, size, pins, opacity, crop, visible; its outline for other tools', () => {
  const doc = emptyDoc(Date.parse('2026-12-15T10:00:00Z'));
  const im = addImage(doc, 'im1', { name: '153 chart.jpg', size: 1234, sha256: SHA }, 14400, 9336);
  im.pins = framePins(CORNERS, EDGES);
  Object.assign(im, { opacity: 0.6, visible: false });
  assert.equal(im.name, '153 chart');
  assert.ok(idsOf(doc).has('im1'));
  const f = toFile(doc).features.find((x) => x.id === 'im1');
  assert.equal(f.geometry.type, 'Polygon');
  assert.equal(f.geometry.coordinates[0].length, 5, 'the frame: four corners, closed');
  assert.deepEqual(f.properties.earthplotter.pixels, [14400, 9336]);
  assert.equal(f.properties.earthplotter.crop, undefined, 'a default left out');
  const r = parse(serialise(doc));
  assert.deepEqual(r.report.warnings, []);
  const back = r.doc.images[0];
  assert.deepEqual({ ...back, pins: null }, { ...im, pins: null });
  back.pins.forEach((p, i) => { assert.deepEqual(p.px, im.pins[i].px); near(p.at[0], im.pins[i].at[0], 1e-7, 'lon'); near(p.at[1], im.pins[i].at[1], 1e-7, 'lat'); });
  assert.equal(r.doc.points.length, 0, 'not read as an area');
});

test('an image not placed: no geometry, read back; uncropped its outline is the picture\'s corners', () => {
  const doc = emptyDoc();
  const im = addImage(doc, 'im2', { name: 'x.png', size: 1, sha256: SHA }, 400, 300);
  assert.equal(footprint(im), null);
  assert.equal(toFile(doc).features[0].geometry, null);
  assert.equal(parse(serialise(doc)).doc.images.length, 1);
  im.pins = [{ px: [0, 0], at: [10, 50] }, { px: [400, 0], at: [10.1, 50] }];
  im.crop = true; // two pins: nothing to crop to
  assert.deepEqual(outlinePx(im), [[0, 0], [400, 0], [400, 300], [0, 300]]);
});

test('an image feature read: no fingerprint or size skipped; a bad pin dropped; opacity clamped', () => {
  const F = (id, mine) => ({ type: 'Feature', id, geometry: null, properties: { name: id, earthplotter: { kind: 'image', ...mine } } });
  const ok = { file: { name: 'a.jpg', size: 10, sha256: SHA }, pixels: [10, 10] };
  const r = parse(JSON.stringify({ type: 'FeatureCollection', earthplotter: { version: 1 }, features: [
    F('a', { ...ok, file: { name: 'a.jpg' } }), F('b', { ...ok, pixels: [10] }),
    F('c', { ...ok, pins: [{ pixel: [1, 2], at: [3, 4] }, { pixel: [1], at: [3, 4] }, { pixel: [1, 2], at: [3, 95] }], opacity: 3 })] }));
  assert.deepEqual(r.report.skipped.map((s) => s.id), ['a', 'b']);
  assert.equal(r.doc.images.length, 1);
  assert.deepEqual(r.doc.images[0].pins, [{ px: [1, 2], at: [3, 4] }]);
  assert.equal(r.doc.images[0].opacity, 1);
  assert.equal(r.report.warnings.length, 2);
});
