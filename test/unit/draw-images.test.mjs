// Images placed on the map (site/draw/images.js; docs/drawing-format.md §7.7): the fits of their pins
// (affine, perspective), each pin measured against the others, the placement by eye, the crop, and
// the file's image features written and read back.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { emptyDoc, idsOf } = await import('../../site/draw/document.js');
const { parse, serialise, toFile } = await import('../../site/draw/file.js');
const I = await import('../../site/draw/images.js');
const { moveImage } = I;
const { fitOf, toLonLat, toPixel, toMercator, addImage, footprint, outlinePx, metresPerPixel, missesOf, placementOf, roughOf, similarity, turnOf, scaleOf, cropToPins, fitKind } = I;
const { mercator, unmercator } = await import('../../site/geo.js');

const SHA = 'ab'.repeat(32);
// a chart's frame: 40°26.4′N to 40°27.5′N, 17°12.9′E to 17°15.8′E, its corners scanned a little turned
const EDGES = { north: 40 + 27.5 / 60, south: 40 + 26.4 / 60, west: 17 + 12.9 / 60, east: 17 + 15.8 / 60 };
const CORNERS = [[1000, 500], [13300, 420], [13360, 8700], [1060, 8780]];
// a frame's pins: its corners (top left, top right, bottom right, bottom left) tied to its edges
const framePins = (px, { north, south, west, east }) => [[west, north], [east, north], [east, south], [west, south]].map((at, i) => ({ px: [...px[i]], at }));
const near = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} not within ${tol} of ${b}`);
const nearAt = (a, b, tol, what) => { near(a[0], b[0], tol, `${what} lon`); near(a[1], b[1], tol, `${what} lat`); };
// pins made by a placement: pixels, and where it puts them
const pinsBy = (t, pxs) => pxs.map((px) => ({ px: [...px], at: toLonLat(t, px) }));
// a keystoned scan: the chart's affine with a small perspective term along x (the right side a little
// longer than the left)
const KEYSTONE = [...fitOf(framePins(CORNERS, EDGES)).slice(0, 6), 3e-7, 0, 1];
const isAffine = (t) => t[6] === 0 && t[7] === 0;

// ---- fits -----------------------------------------------------------------------------------------

test('fitOf affine: a frame\'s four corners fit exactly back to their positions; a pixel maps back', () => {
  const pins = framePins(CORNERS, EDGES), f = fitOf(pins);
  assert.ok(isAffine(f));
  pins.forEach((p) => nearAt(toLonLat(f, p.px), p.at, 1e-9, 'corner'));
  const px = [7000, 4000], back = toPixel(f, toMercator(f, px));
  near(back[0], px[0], 1e-6, 'x'); near(back[1], px[1], 1e-6, 'y');
});

test('fitOf: two pins a similarity (y down the picture is south); too few, in a line or one pixel twice: none', () => {
  const two = fitOf([{ px: [0, 0], at: [0, 0] }, { px: [100, 0], at: [0.001, 0] }]);
  near(two[0], -two[4], 1e-12, 'same scale in x and y'); near(two[1], 0, 1e-12, 'not turned');
  assert.ok(toLonLat(two, [0, 100])[1] < 0, 'down the picture is south');
  assert.equal(fitOf([{ px: [0, 0], at: [0, 0] }]), null);
  assert.equal(fitOf([{ px: [0, 0], at: [0, 0] }, { px: [1, 1], at: [1, 1] }, { px: [2, 2], at: [2, 2] }]), null, 'in a line');
  assert.equal(fitOf([{ px: [0, 0], at: [0, 0] }, { px: [0, 0], at: [1, 1] }]), null, 'one pixel twice');
});

test('fitOf perspective: a keystone recovered from its pins to a millimetre; three pins fix none; its inverse maps back', () => {
  const pxs = [[1000, 500], [13300, 420], [13360, 8700], [1060, 8780], [7000, 4500], [3000, 7000]];
  const pins = pinsBy(KEYSTONE, pxs), t = fitOf(pins, 'perspective');
  assert.ok(!isAffine(t));
  for (const px of [[0, 0], [14400, 9336], [7200, 100]]) {
    const [x, y] = toMercator(t, px), [X, Y] = toMercator(KEYSTONE, px);
    assert.ok(Math.hypot(x - X, y - Y) < 1e-3, `${px}: ${Math.hypot(x - X, y - Y)} m`);
  }
  const back = toPixel(t, toMercator(t, [5000, 6000]));
  near(back[0], 5000, 1e-5, 'x'); near(back[1], 6000, 1e-5, 'y');
  assert.equal(fitOf(pins.slice(0, 3), 'perspective'), null);
  // an affine through the same pins misses the keystone by metres
  const aff = fitOf(pins), [x, y] = toMercator(aff, [14400, 9336]), [X, Y] = toMercator(KEYSTONE, [14400, 9336]);
  assert.ok(Math.hypot(x - X, y - Y) > 1, 'the keystone is beyond an affine');
});

test('fitOf: a Mercator chart is affine in Web Mercator to well under a pixel', () => {
  // the ellipsoid's Mercator y (a chart's) against the sphere's (the map's) across a 1:20 000 chart's span
  const e = 0.0818191908426, R = 6378137, yEll = (lat) => { const p = lat * Math.PI / 180; return R * Math.log(Math.tan(Math.PI / 4 + p / 2) * ((1 - e * Math.sin(p)) / (1 + e * Math.sin(p))) ** (e / 2)); };
  const lats = [40.38, 40.42, 40.46, 40.5, 40.54], ys = lats.map(yEll), Y = lats.map((l) => mercator([0, l])[1]);
  // the scan's rows linear in the ellipsoid's y; fit the sphere's y on them from the ends, see the middle
  const k = (Y[4] - Y[0]) / (ys[4] - ys[0]), miss = Math.max(...ys.map((y, i) => Math.abs(Y[0] + k * (y - ys[0]) - Y[i])));
  assert.ok(miss * Math.cos(40.46 * Math.PI / 180) < 0.5, `${miss} m`); // a scanned pixel there is above 1 m
});

// ---- how well the pins agree -------------------------------------------------------------------------

test('missesOf: none until a pin checks the others; four pins against the fit of all; five or more each against the others', () => {
  const t = fitOf(framePins(CORNERS, EDGES)), good = pinsBy(t, [[1000, 500], [13300, 420], [13360, 8700], [1060, 8780], [7000, 4500], [3000, 7000]]);
  assert.equal(missesOf(good.slice(0, 3)), null, 'three pins fix an affine: nothing checks them');
  assert.equal(missesOf(good.slice(0, 4)).without, false);
  assert.equal(missesOf(good.slice(0, 5)).without, true);
  assert.ok(missesOf(good).misses.every((m) => m < 1e-6), 'pins of one placement agree');
  // one pin 30 m off: against the others it stands out; against a fit of all, its error is spread
  const bad = good.map((p, i) => (i === 4 ? { ...p, at: unmercator([mercator(p.at)[0] + 30 / Math.cos(40.45 * Math.PI / 180), mercator(p.at)[1]]) } : p));
  const out = missesOf(bad).misses, all = fitOf(bad), spread = bad.map((p) => { const [x, y] = toMercator(all, p.px), [X, Y] = mercator(p.at); return Math.hypot(x - X, y - Y) * Math.cos(p.at[1] * Math.PI / 180); });
  near(out[4], 30, 1, 'the wrong pin, against the others');
  // the others' too are larger (each fit without one of them keeps the wrong pin), but less: the wrong
  // one is the worst, and only its miss is the error it has
  assert.equal(out.indexOf(Math.max(...out)), 4, `it is the worst: ${out.map((m) => m.toFixed(1))}`);
  assert.ok(spread[4] < out[4] - 3, `a fit of all pulls towards it: ${spread[4]} m`);
  // a wrong corner: its miss still its error, but the opposite corner, checked by a fit that keeps the
  // wrong one, nearly as large: with six pins one wrong pin cannot always be told from another
  const badCorner = good.map((p, i) => (i === 2 ? { ...p, at: unmercator([mercator(p.at)[0] + 30 / Math.cos(40.45 * Math.PI / 180), mercator(p.at)[1]]) } : p));
  const oc = missesOf(badCorner).misses;
  near(oc[2], 30, 1, 'the wrong corner');
  assert.equal(oc.indexOf(Math.max(...oc)), 2);
  // perspective: five pins plain, six each against the others
  const kp = pinsBy(KEYSTONE, [[1000, 500], [13300, 420], [13360, 8700], [1060, 8780], [7000, 4500], [3000, 7000]]);
  assert.equal(missesOf(kp.slice(0, 4), 'perspective'), null);
  assert.equal(missesOf(kp.slice(0, 5), 'perspective').without, false);
  assert.equal(missesOf(kp, 'perspective').without, true);
  assert.ok(missesOf(kp, 'perspective').misses.every((m) => m < 0.01));
});

// ---- placement by eye ------------------------------------------------------------------------------

test('a similarity: its turn and scale read back; a rough placement round trip; one pin holds it there', () => {
  const at = mercator([17.24, 40.45]), s = similarity([7200, 4668], at, 0.42, 33.5);
  near(turnOf(s), 33.5, 1e-9, 'turn'); near(scaleOf(s), 0.42, 1e-12, 'scale');
  nearAt(toMercator(s, [7200, 4668]), at, 1e-6, 'the anchor');
  const im = { width: 14400, height: 9336, pins: [], rough: roughOf(s, 14400, 9336), crop: null, fit: 'affine' };
  near(im.rough.scale, 0.42 * Math.cos(40.45 * Math.PI / 180), 1e-6, 'ground metres a pixel at its centre');
  const back = placementOf(im);
  for (const px of [[0, 0], [14400, 9336]]) nearAt(toLonLat(back, px), toLonLat(s, px), 1e-9, `${px}`);
  // one pin: the pin says where, the rough scale and turn the rest
  const pin = { px: [100, 200], at: [17.3, 40.5] }, one = placementOf({ ...im, pins: [pin] });
  nearAt(toLonLat(one, pin.px), pin.at, 1e-9, 'the pin');
  near(turnOf(one), 33.5, 1e-6, 'turn kept'); near(scaleOf(one), scaleOf(s), 1e-9, 'scale kept');
  assert.equal(placementOf({ ...im, rough: null }), null, 'neither pins nor rough: not placed');
});

test('fitKind: perspective only as chosen and with five pins', () => {
  const pins = pinsBy(KEYSTONE, [[1000, 500], [13300, 420], [13360, 8700], [1060, 8780], [7000, 4500]]);
  assert.equal(fitKind({ fit: 'perspective', pins: pins.slice(0, 4) }), 'affine');
  assert.equal(fitKind({ fit: 'perspective', pins }), 'perspective');
  assert.equal(fitKind({ fit: 'affine', pins }), 'affine');
  assert.ok(!isAffine(placementOf({ fit: 'perspective', pins, width: 1, height: 1 })));
});

// ---- crop ---------------------------------------------------------------------------------------------

test('cropToPins: the outline round the pins, whatever order they were placed in; an inner pin left out', () => {
  const p = (x, y) => ({ px: [x, y], at: [0, 0] });
  const crop = cropToPins([p(0, 0), p(100, 100), p(100, 0), p(0, 100), p(50, 50)]); // a bow-tie order, and one inside
  assert.equal(crop.length, 4);
  // a simple polygon: its signed area is the square's
  const area = crop.reduce((a, q, i) => { const r = crop[(i + 1) % crop.length]; return a + q[0] * r[1] - r[0] * q[1]; }, 0) / 2;
  near(Math.abs(area), 10000, 1e-9, 'area');
  assert.equal(cropToPins([p(0, 0), p(1, 1), p(2, 2)]), null, 'in a line');
  assert.equal(cropToPins([p(0, 0), p(1, 0)]), null);
});

// ---- the file -----------------------------------------------------------------------------------------

test('an image written and read back: file, size, pins, fit, crop, opacity, visible; its outline the crop for other tools', () => {
  const doc = emptyDoc(Date.parse('2026-12-15T10:00:00Z'));
  const im = addImage(doc, 'im1', { name: '153 chart.jpg', size: 1234, sha256: SHA }, 14400, 9336);
  im.pins = pinsBy(KEYSTONE, [[1000, 500], [13300, 420], [13360, 8700], [1060, 8780], [7000, 4500]]);
  Object.assign(im, { fit: 'perspective', crop: cropToPins(im.pins.slice(0, 4)), opacity: 0.8, visible: false });
  assert.equal(im.name, '153 chart');
  assert.ok(idsOf(doc).has('im1'));
  const mine = toFile(doc).features.find((x) => x.id === 'im1');
  assert.equal(mine.geometry.type, 'Polygon');
  assert.equal(mine.geometry.coordinates[0].length, 5, 'the crop: four corners, closed');
  const e = mine.properties.earthplotter;
  assert.deepEqual(e.pixels, [14400, 9336]);
  assert.equal(e.fit, 'perspective');
  assert.equal(e.rough, undefined, 'pins place it: no rough placement');
  const r = parse(serialise(doc));
  assert.deepEqual(r.report.warnings, []);
  const back = r.doc.images[0];
  assert.deepEqual({ ...back, pins: null }, { ...im, pins: null });
  back.pins.forEach((p, i) => { assert.deepEqual(p.px, im.pins[i].px); nearAt(p.at, im.pins[i].at, 1e-7, 'pin'); });
  assert.equal(r.doc.points.length + r.doc.lines.length, 0, 'not read as a point or an area');
  // the defaults left out: opacity 0.6, affine, no crop, shown
  Object.assign(im, { fit: 'affine', crop: null, opacity: 0.6, visible: true });
  const lean = toFile(doc).features[0].properties.earthplotter;
  for (const k of ['fit', 'crop', 'opacity', 'visible']) assert.equal(lean[k], undefined, k);
});

test('an image placed by eye: its rough placement written, read back, placed as it was; dropped once two pins place it', () => {
  const doc = emptyDoc();
  const im = addImage(doc, 'im2', { name: 'x.png', size: 1, sha256: SHA }, 400, 300);
  assert.equal(footprint(im), null);
  assert.equal(toFile(doc).features[0].geometry, null, 'not placed: no geometry');
  im.rough = roughOf(similarity([200, 150], mercator([10, 50]), 2, 12), 400, 300);
  const e = toFile(doc).features[0].properties.earthplotter;
  assert.deepEqual(Object.keys(e.rough), ['center', 'scale', 'turn']);
  const back = parse(serialise(doc)).doc.images[0];
  for (const px of [[0, 0], [400, 300]]) nearAt(toLonLat(placementOf(back), px), toLonLat(placementOf(im), px), 1e-6, `${px}`);
  assert.deepEqual(outlinePx(im), [[0, 0], [400, 0], [400, 300], [0, 300]], 'no crop: the whole picture');
  im.pins = [{ px: [0, 0], at: [10, 50] }, { px: [400, 0], at: [10.1, 50] }];
  assert.equal(toFile(doc).features[0].properties.earthplotter.rough, undefined, 'two pins: the rough placement not written');
  assert.equal(toFile(doc).features[0].properties.earthplotter.credit, undefined, 'no credit: none written');
  im.credit = '© Someone, chart 1';
  assert.equal(parse(serialise(doc)).doc.images[0].credit, '© Someone, chart 1', 'its credit read back');
});

test('an image feature read: no fingerprint or size skipped; bad pins, fit, crop, rough repaired with a warning', () => {
  const F = (id, mine) => ({ type: 'Feature', id, geometry: null, properties: { name: id, earthplotter: { kind: 'image', ...mine } } });
  const ok = { file: { name: 'a.jpg', size: 10, sha256: SHA }, pixels: [10, 10] };
  const read = (features) => parse(JSON.stringify({ type: 'FeatureCollection', earthplotter: { version: 1 }, features }));
  const r = read([F('a', { ...ok, file: { name: 'a.jpg' } }), F('b', { ...ok, pixels: [10] }),
    F('c', { ...ok, pins: [{ pixel: [1, 2], at: [3, 4] }, { pixel: [1], at: [3, 4] }, { pixel: [1, 2], at: [3, 95] }], opacity: 3 })]);
  assert.deepEqual(r.report.skipped.map((s) => s.id), ['a', 'b']);
  assert.deepEqual(r.doc.images[0].pins, [{ px: [1, 2], at: [3, 4] }]);
  assert.equal(r.doc.images[0].opacity, 1);
  assert.equal(r.report.warnings.length, 2);
  // a fit unknown, or perspective without its five pins; a crop of two corners; a rough without a scale
  const r2 = read([F('d', { ...ok, fit: 'rubber' }), F('e', { ...ok, fit: 'perspective' }), F('f', { ...ok, crop: [[0, 0], [1, 1]] }), F('g', { ...ok, rough: { center: [1, 2], turn: 3 } }),
    F('h', { ...ok, rough: { center: [1, 2], scale: 0.5, turn: -30 } })]);
  assert.deepEqual(r2.doc.images.map((im) => im.fit), ['affine', 'affine', 'affine', 'affine', 'affine']);
  assert.equal(r2.doc.images[2].crop, null);
  assert.equal(r2.doc.images[3].rough, null);
  assert.deepEqual(r2.doc.images[4].rough, { center: [1, 2], scale: 0.5, turn: 330 }, 'a turn read in [0, 360)');
  assert.equal(r2.report.warnings.length, 4, r2.report.warnings.join(' | '));
  assert.equal(r2.doc.images[0].opacity, 0.6, 'the default opacity');
});

test('metresPerPixel: an affine\'s anywhere; a perspective\'s where asked', () => {
  const t = fitOf(framePins(CORNERS, EDGES));
  near(metresPerPixel(t), metresPerPixel(t, [9000, 9000]), 1e-12, 'affine');
  assert.ok(metresPerPixel(KEYSTONE, [14000, 4000]) !== metresPerPixel(KEYSTONE, [100, 4000]), 'a keystone: larger on one side');
  void outlinePx;
});

test('moveImage: an image put at a place in the list (the first drawn on top); out of range: at an end', () => {
  const doc = emptyDoc();
  for (const id of ['c', 'b', 'a']) addImage(doc, id, { name: id, size: 1, sha256: SHA }, 10, 10); // each new one on top: a, b, c
  const order = () => doc.images.map((im) => im.id).join('');
  assert.equal(order(), 'abc');
  moveImage(doc, 'c', 0); assert.equal(order(), 'cab');
  moveImage(doc, 'c', 1); assert.equal(order(), 'acb');
  moveImage(doc, 'a', 9); assert.equal(order(), 'cba');
  moveImage(doc, 'x', 0); assert.equal(order(), 'cba', 'unknown: nothing');
  assert.equal(parse(serialise(doc)).doc.images.map((im) => im.id).join(''), 'cba', 'the file keeps the order');
});

test('missesOf: a pin whose leaving out puts the rest in a line: all measured against all', () => {
  const t = similarity([0, 0], mercator([17, 40]), 1, 0);
  const pins = pinsBy(t, [[0, 0], [100, 0], [200, 0], [300, 0], [150, 120]]);
  const m = missesOf(pins);
  assert.equal(m.without, false);
  assert.ok(m.misses.every(Number.isFinite));
});
