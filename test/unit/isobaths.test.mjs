import { test } from 'node:test';
import assert from 'node:assert/strict';
import { traceLines, dropRings, regionOf, clipLines, linesIn, windowMean, splitByKind, encodeLayer, EXTENT } from '../../site/isobaths.js';

// a small vector tile reader for what encodeLayer writes: { name, extent, features: [{ type, props, lines }] }
function readTile(buf) {
  let p = 0;
  const varint = () => { let v = 0, s = 0, b; do { b = buf[p++]; v += (b & 0x7f) * 2 ** s; s += 7; } while (b & 0x80); return v; };
  const bytes = () => { const n = varint(), out = buf.subarray(p, p + n); p += n; return out; };
  const zz = (n) => (n >>> 1) ^ -(n & 1);
  assert.equal(varint(), (3 << 3) | 2);
  const layer = bytes();
  p = 0; buf = layer;
  const out = { features: [], keys: [], values: [] };
  while (p < layer.length) {
    const f = varint() >> 3;
    if (f === 1) out.name = new TextDecoder().decode(bytes());
    else if (f === 3) out.keys.push(new TextDecoder().decode(bytes()));
    else if (f === 5) out.extent = varint();
    else if (f === 15) varint();
    else if (f === 4) { const v = bytes(), save = [buf, p]; buf = v; p = 0; assert.equal(varint(), (6 << 3) | 0); out.values.push(zz(varint())); [buf, p] = save; }
    else if (f === 2) {
      const fb = bytes(), save = [buf, p]; buf = fb; p = 0;
      const ft = { lines: [] };
      while (p < fb.length) {
        const k = varint() >> 3;
        if (k === 2) { const t = bytes(), s2 = [buf, p]; buf = t; p = 0; ft.tags = []; while (p < t.length) ft.tags.push([varint(), varint()]); [buf, p] = s2; }
        else if (k === 3) ft.type = varint();
        else if (k === 4) {
          const g = bytes(), s2 = [buf, p]; buf = g; p = 0;
          let x = 0, y = 0, cur = null;
          while (p < g.length) { const c = varint(), id = c & 7, n = c >> 3; for (let i = 0; i < n; i++) { x += zz(varint()); y += zz(varint()); if (id === 1) { cur = [x, y]; ft.lines.push(cur); } else cur.push(x, y); } }
          [buf, p] = s2;
        }
      }
      out.features.push(ft); [buf, p] = save;
    }
  }
  for (const ft of out.features) ft.props = Object.fromEntries(ft.tags.map(([k, v]) => [out.keys[k], out.values[v]]));
  return out;
}

const cutTo = (lines, rings) => clipLines(lines, regionOf(rings));
test('clipLines: the parts of lines inside the rings, nonzero winding (a hole cut out), pieces in a row one line', () => {
  const square = [0, 0, 100, 0, 100, 100, 0, 100], hole = [40, 40, 40, 60, 60, 60, 60, 40]; // the hole wound the other way
  const across = cutTo([[-10, 50, 110, 50]], [square, hole]);
  assert.deepEqual(across.map((l) => l.map(Math.round)), [[0, 50, 40, 50], [60, 50, 100, 50]]);
  const inside = cutTo([[10, 10, 30, 10, 30, 30]], [square]);
  assert.deepEqual(inside, [[10, 10, 30, 10, 30, 30]]); // never crossing: one line, as it was
  assert.deepEqual(cutTo([[-5, -5, -1, -1]], [square]), []); // outside: nothing
  assert.deepEqual(cutTo([[10, 10, 90, 90]], []), []); // no sea: nothing
  const diag = cutTo([[-50, 50, 150, 50]], [[0, 0, 100, 0, 100, 100, 0, 100], [200, 0, 300, 0, 300, 100, 200, 100]]);
  assert.deepEqual(diag.map((l) => l.map(Math.round)), [[0, 50, 100, 50]]); // two separate polygons: inside one of them
});

test('linesIn: water the base map has twice, as sea and as a river, holds a line once; inland, only where the grid has water of its own', () => {
  const line = Array.from({ length: 21 }, (_, i) => [i * 10, 50]).flat(), box = (x0, x1) => regionOf([[x0, 0, x1, 0, x1, 100, x0, 100]]), len = (ls) => ls.reduce((s, l) => s + l.at(-2) - l[0], 0);
  const sea = box(0, 120), river = box(80, 200); // both have 80 to 120
  assert.deepEqual(linesIn([line], sea, river, () => true).map((l) => [l[0], l.at(-2)]), [[0, 120], [120, 200]]);
  assert.equal(len(linesIn([line], sea, river, (x) => x < 160)), 160);
  assert.equal(len(linesIn([line], null, river, () => true)), 120, 'a lagoon with no sea in the tile');
  assert.equal(len(linesIn([line], sea, null, null)), 120);
});

test('encodeLayer: a vector tile MapLibre reads: one layer, lines and points with their properties, coordinates whole', () => {
  const tile = readTile(encodeLayer('contours', [{ props: { ele: -5, measured: 1 }, lines: [[0.4, 1.6, 10, 10, 20, 10]] }, { props: { ele: -20 }, lines: [] }, { props: { ele: -30 }, lines: [[5.2, 5.2, 4.9, 4.8]] }, { props: { ele: -10, measured: 0 }, lines: [[3, 3, 3, 3, 4, 4]] }]));
  assert.equal(tile.name, 'contours'); assert.equal(tile.extent, EXTENT);
  assert.deepEqual(tile.features.map((f) => [f.type, f.props, f.lines]), [[2, { ele: -5, measured: 1 }, [[0, 2, 10, 10, 20, 10]]], [2, { ele: -10, measured: 0 }, [[3, 3, 4, 4]]]]); // a repeated point dropped; a feature with no line, or none of two points once rounded, left out
  const points = readTile(encodeLayer('points', [{ props: { depth: 12 }, point: [100.4, 7.6] }, { props: { depth: 1 }, point: [0, 0] }]));
  assert.deepEqual(points.features.map((f) => [f.type, f.props, f.lines]), [[1, { depth: 12 }, [[100, 8]]], [1, { depth: 1 }, [[0, 0]]]]);
});

test('dropRings: a closed ring smaller than the size both ways goes; an open line as short, and a long thin ring, stay', () => {
  const ring = (x, y, w, h) => [x, y, x + w, y, x + w, y + h, x, y + h, x, y];
  const small = ring(0, 0, 10, 10), long = ring(0, 0, 50, 4), open = [0, 0, 5, 0, 5, 5];
  assert.deepEqual(dropRings([small, long, open], 20), [long, open]);
  assert.deepEqual(dropRings([small, ring(100, 0, 10, 10)], 20, (x, y) => x === 5 && y === 5), [small], 'one kept by its middle: measured there');
});

test('windowMean: the mean share of the water in a square round a place, land not counted, 0 with no water at all', () => {
  const side = 8, field = Float32Array.from({ length: 64 }, (_, k) => (k % 8 < 4 ? 100 : 0)); // measured to the west, not to the east
  const mean = windowMean(field, side, 4);
  assert.equal(mean(2, 4), 100); assert.equal(mean(4, 4), 50); assert.equal(mean(6, 4), 0);
  assert.equal(mean(0, 0), 100, 'at a corner: the part inside');
  for (let k = 0; k < 64; k++) if (k % 8 >= 4 && k % 2) field[k] = -1; // half of the east is land: it does not make the sea less, or more, measured
  assert.equal(windowMean(field, side, 4)(4, 4), 100 * 8 / 12);
  assert.equal(windowMean(new Float32Array(64).fill(-1), side, 4)(4, 4), 0);
});

// a level line of 100 steps of one unit, whose kind at each x is what `is` says
const steps = (n) => Array.from({ length: n + 1 }, (_, i) => [i, 0]).flat(), ends = (ls) => ls.map((l) => [l[0], l.at(-2)]);
test('splitByKind: cut where the kind changes, the pieces meeting end to end', () => {
  const { measured, other } = splitByKind([steps(100)], (x) => x < 40, 24);
  assert.deepEqual([ends(measured), ends(other)], [[[0, 40]], [[40, 100]]]);
  assert.deepEqual(splitByKind([steps(100)], () => true, 24), { measured: [steps(100)], other: [] }, 'one kind: the line as it was');
});
test('splitByKind: a stretch under the shortest takes its neighbours\' kind, whichever that is, at an end too', () => {
  const seam = splitByKind([steps(100)], (x) => x < 40 || x > 50, 24); // a survey's seam: 10 units not measured
  assert.deepEqual([ends(seam.measured), seam.other], [[[0, 100]], []]);
  const track = splitByKind([steps(100)], (x) => x > 40 && x < 50, 24); // a ship's track across it: as short, the other way
  assert.deepEqual([track.measured, ends(track.other)], [[], [[0, 100]]]);
  assert.deepEqual(ends(splitByKind([steps(100)], (x) => x < 10, 24).other), [[0, 100]]);
  assert.deepEqual(ends(splitByKind([steps(100)], (x) => x > 40 && x < 64, 24).measured), [[40, 64]], 'as long as the shortest: kept');
});
test('splitByKind: the shortest stretch goes first; a whole line that is short keeps its own kind', () => {
  // 0–30 measured, then 6 not, 14 measured, 50 not: the 6 joins the two measured, and what is left is long enough
  const { measured, other } = splitByKind([steps(100)], (x) => x < 30 || (x > 36 && x < 50), 24);
  assert.deepEqual([ends(measured), ends(other)], [[[0, 50]], [[50, 100]]]);
  assert.deepEqual(ends(splitByKind([steps(8)], () => true, 24).measured), [[0, 8]]);
});

test('traceLines: a slope traced every 10 m, the lines where the depth crosses, across the tile and the pixels round it', () => {
  const S = 8, W = S + 4, field = Float32Array.from({ length: W * W }, (_, k) => -((k % W) - 2) * 5); // 5 m deeper per column, two pixels more on every side continuing it
  const lines = traceLines(field, S, 10);
  const levels = Object.keys(lines).map(Number).sort((a, b) => a - b);
  assert.deepEqual(levels, [-40, -30, -20, -10, 0]); // −35 … 0 within the tile, −40 in the buffer beyond its east edge
  const xOf = (lv) => { const l = lines[lv][0]; for (let i = 2; i < l.length; i += 2) assert.ok(Math.abs(l[i] - l[0]) < 1, `${lv}: a vertical`); return l[0]; };
  assert.ok(xOf(-10) < xOf(-20) && xOf(-20) < xOf(-30), 'deeper to the east');
  const ten = lines[-10][0];
  const ys = ten.filter((_, i) => i % 2);
  assert.ok(Math.min(...ys) < 0 && Math.max(...ys) > EXTENT, 'runs through the tile, buffer to buffer'); // vertical: y from the buffer above to below
});
