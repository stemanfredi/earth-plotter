// Isobaths as vector tiles: the lines are traced from the depths as the data has them, uncut, at the
// zoom where the data has its last detail, and cut in vector space against the sea polygons the base
// map draws at the tile's own zoom (clip.js isobaths), so that a line ends on the shore as it is
// drawn, at any zoom, and never a pixel over it. The raster says how deep, the vector says where the
// sea is. Then each line is told apart where the depth it is drawn at was measured from where it was not
// (splitByKind), to be drawn solid and broken. Pure: no fetching, no worker. Coordinates are a tile's,
// 0…EXTENT across it, y down.
import mlcontour from './vendor/maplibre-contour.mjs';
import { EXTENT } from './geo.js';

const { generateIsolines, HeightTile } = mlcontour;
export { EXTENT }; // clip.js takes it from here, with the lines

// The lines of a tile of size × size pixels every `step` metres, from its elevation and that of the pixels
// round it (metres, row-major, buffer + 1 pixels more on every side), as maplibre-contour traces them:
// pixel centres averaged to a grid, a buffer (one pixel) so that the lines meet the neighbours' without
// a gap. → { level: [[x, y, x, y, …], …] }
export function traceLines(field, size, step, buffer = 1) {
  const m = buffer + 1, side = size + 2 * m, tile = new HeightTile(size, size, (x, y) => field[(y + m) * side + x + m]);
  return generateIsolines(step, tile.averagePixelCentersToGrid().materialize(buffer), EXTENT, buffer);
}

// Lines without their closed rings smaller than `size` both ways (a seamount a few pixels wide: at small zooms
// thousands of them, which read as grain), but those keep(x, y) says to keep, by their middle. Every tile a ring
// reaches into must drop it: traced with a buffer of its size
export const dropRings = (lines, size, keep = () => false) => lines.filter((l) => {
  if (l[0] !== l.at(-2) || l[1] !== l.at(-1)) return true;
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (let i = 0; i < l.length; i += 2) { x0 = Math.min(x0, l[i]); x1 = Math.max(x1, l[i]); y0 = Math.min(y0, l[i + 1]); y1 = Math.max(y1, l[i + 1]); }
  return x1 - x0 >= size || y1 - y0 >= size || keep((x0 + x1) / 2, (y0 + y1) / 2);
});

// The region bounded by rings ([[x, y, …], …], a polygon's outer rings and holes together, inside where
// the winding is not zero, as the base map fills water): { inside(x, y), across(ay, by): the edges a segment
// between those heights may cross, each once }, or null with no rings. Edges are indexed by bands of y, so that a tile's
// thousands of edges are not all tried for each segment.
export function regionOf(rings) {
  const edges = []; // [x1, y1, x2, y2]
  for (const r of rings) for (let i = 0; i < r.length; i += 2) edges.push([r[i], r[i + 1], r[(i + 2) % r.length], r[(i + 3) % r.length]]);
  if (!edges.length) return null;
  let lo = Infinity, hi = -Infinity;
  for (const [, y1, , y2] of edges) { lo = Math.min(lo, y1, y2); hi = Math.max(hi, y1, y2); }
  const BANDS = 64, band = (y) => Math.max(0, Math.min(BANDS - 1, Math.floor(((y - lo) / (hi - lo || 1)) * BANDS)));
  const bands = Array.from({ length: BANDS }, () => []);
  edges.forEach((e, k) => { for (let b = band(Math.min(e[1], e[3])); b <= band(Math.max(e[1], e[3])); b++) bands[b].push(k); });
  return {
    inside(px, py) {
      if (py < lo || py > hi) return false;
      let wn = 0;
      for (const k of bands[band(py)]) {
        const [x1, y1, x2, y2] = edges[k];
        if ((y1 <= py) === (y2 <= py)) continue;
        if (x1 + ((py - y1) * (x2 - x1)) / (y2 - y1) > px) wn += y2 > y1 ? 1 : -1;
      }
      return wn !== 0;
    },
    across(ay, by) {
      if (Math.max(ay, by) < lo || Math.min(ay, by) > hi) return [];
      const a = band(Math.min(ay, by)), b = band(Math.max(ay, by));
      return (a === b ? bands[a] : [...new Set(bands.slice(a, b + 1).flat())]).map((k) => edges[k]);
    },
  };
}
// The parts of lines ([[x, y, x, y, …], …]) inside a region (regionOf). Each segment is split where it
// crosses an edge, and each piece kept if its middle is inside; the pieces kept in a row make one line.
export function clipLines(lines, region) {
  if (!region) return [];
  const out = [];
  for (const line of lines) {
    let cur = null;
    for (let i = 0; i + 3 < line.length; i += 2) {
      const ax = line[i], ay = line[i + 1], bx = line[i + 2], by = line[i + 3], dx = bx - ax, dy = by - ay;
      const ts = [0, 1];
      for (const [x1, y1, x2, y2] of region.across(ay, by)) {
        const ex = x2 - x1, ey = y2 - y1, den = dx * ey - dy * ex;
        if (!den) continue;
        const t = ((x1 - ax) * ey - (y1 - ay) * ex) / den, u = ((x1 - ax) * dy - (y1 - ay) * dx) / den;
        if (t > 0 && t < 1 && u >= 0 && u <= 1) ts.push(t);
      }
      ts.sort((p, q) => p - q);
      for (let k = 0; k + 1 < ts.length; k++) {
        const t0 = ts[k], t1 = ts[k + 1];
        if (t1 - t0 < 1e-9) continue;
        const tm = (t0 + t1) / 2;
        if (!region.inside(ax + dx * tm, ay + dy * tm)) { cur = null; continue; }
        const x0 = ax + dx * t0, y0 = ay + dy * t0, x1 = ax + dx * t1, y1 = ay + dy * t1;
        if (!cur) { cur = [x0, y0]; out.push(cur); }
        cur.push(x1, y1);
      }
    }
  }
  return out;
}

// ---- measured or not, along a line -------------------------------------------------------------
// Drawn cell by cell the two kinds are noise: a line crosses from one to the other 57 times in 1000
// pixels, a third of its length in stretches too short to see. So, in one sentence: a line is solid where
// at least half of the cells in a square of WINDOW px round it were measured; stretches under SHORTEST px
// take their neighbours' kind. That leaves 2 changes in 1000 pixels (docs/depths.md: what it costs)
export const WINDOW_PX = 16, SHORTEST_PX = 24;

// the mean of a field of shares (side × side pixels, row-major; under 0 or NaN: no water, not counted) in a
// square of `size` pixels round a place (px, py, in its pixels): (px, py) → the mean, 0 with no water in it
export function windowMean(field, side, size) {
  const W = side + 1, sum = new Float64Array(W * W), n = new Float64Array(W * W), half = size / 2; // summed-area tables
  for (let j = 0; j < side; j++) {
    for (let i = 0, a = 0, b = 0; i < side; i++) {
      const v = field[j * side + i], k = (j + 1) * W + i + 1;
      if (v >= 0) { a += v; b++; }
      sum[k] = sum[k - W] + a; n[k] = n[k - W] + b;
    }
  }
  const at = (v) => Math.max(0, Math.min(side, Math.round(v)));
  return (px, py) => {
    const x0 = at(px - half), x1 = at(px + half), y0 = at(py - half) * W, y1 = at(py + half) * W, of = (t) => t[y1 + x1] - t[y0 + x1] - t[y1 + x0] + t[y0 + x0], c = of(n);
    return c ? of(sum) / c : 0;
  };
}
// lines cut where the kind changes: measured(x, y) at the middle of each segment says which it is; then the
// shortest stretch under `shortest` units is given its neighbours' kind, again and again, until none is left
// (a whole line that short keeps its own). → { measured: lines, other: lines }, the pieces of a line meeting end to end
export function splitByKind(lines, measured, shortest) {
  const out = { measured: [], other: [] };
  for (const l of lines) {
    const runs = []; // { is, from, to (indices in l), len }
    for (let i = 0; i + 3 < l.length; i += 2) {
      const is = measured((l[i] + l[i + 2]) / 2, (l[i + 1] + l[i + 3]) / 2), len = Math.hypot(l[i + 2] - l[i], l[i + 3] - l[i + 1]), last = runs.at(-1);
      if (last?.is === is) { last.to = i + 2; last.len += len; } else runs.push({ is, from: i, to: i + 2, len });
    }
    while (runs.length > 1) {
      const k = runs.reduce((m, r, i) => (r.len < runs[m].len ? i : m), 0);
      if (runs[k].len >= shortest) break;
      const a = Math.max(0, k - 1), joined = runs.slice(a, k + 2); // it and its neighbours: one stretch, of their kind
      runs.splice(a, joined.length, { is: !runs[k].is, from: joined[0].from, to: joined.at(-1).to, len: joined.reduce((s, r) => s + r.len, 0) });
    }
    for (const r of runs) out[r.is ? 'measured' : 'other'].push(l.slice(r.from, r.to + 2));
  }
  return out;
}

// the parts of lines in the water: in the sea, and in inland water (flat) where the grid has water of its own (own(x, y)). Water
// the base map has twice, as sea and as a river or a lagoon, holds a line once: twice, the dashes of the one fill
// the gaps of the other, and a broken line reads as solid
export const linesIn = (lines, sea, flat, own) => [...clipLines(lines, sea), ...(flat ? splitByKind(clipLines(lines, flat), (x, y) => own(x, y) && !sea?.inside(x, y), 0).measured : [])];

// ---- a minimal Mapbox Vector Tile writer: one layer of lines or points with integer properties ---
function writer() {
  let buf = new Uint8Array(1024), n = 0;
  const room = (k) => { if (n + k > buf.length) { const b = new Uint8Array(Math.max(buf.length * 2, n + k)); b.set(buf); buf = b; } };
  const w = {
    varint(v) { room(10); do { let b = v & 0x7f; v = Math.floor(v / 128); if (v) b |= 0x80; buf[n++] = b; } while (v); },
    bytes(field, b) { w.varint((field << 3) | 2); w.varint(b.length); room(b.length); buf.set(b, n); n += b.length; },
    message(field, fn) { const inner = writer(); fn(inner); w.bytes(field, inner.done()); },
    done: () => buf.slice(0, n), // its own buffer, exactly: MapLibre takes the buffer whole
  };
  return w;
}
const zz = (v) => (v << 1) ^ (v >> 31); // zigzag
// a vector tile holding layer `name`, a feature per entry of features: { props: { key: an integer, … } } and
// its lines, or its point [x, y]; coordinates rounded to integers
export function encodeLayer(name, features, extent = EXTENT) {
  const t = writer(), keys = [], values = [], indexOf = (list, v) => { const i = list.indexOf(v); return i < 0 ? list.push(v) - 1 : i; };
  t.message(3, (l) => {
    l.bytes(1, new TextEncoder().encode(name));
    for (const { props, lines, point } of features) {
      // each line as whole points, a point the same as the last dropped; a line under two points left
      // out, and a feature with no line left
      const parts = point ? [point.map(Math.round)] : lines.map((line) => {
        const pts = [];
        for (let i = 0; i < line.length; i += 2) { const x = Math.round(line[i]), y = Math.round(line[i + 1]); if (!pts.length || pts.at(-2) !== x || pts.at(-1) !== y) pts.push(x, y); }
        return pts;
      }).filter((pts) => pts.length >= 4);
      if (!parts.length) continue;
      l.message(2, (ft) => {
        ft.message(2, (tags) => { for (const [k, v] of Object.entries(props)) { tags.varint(indexOf(keys, k)); tags.varint(indexOf(values, v)); } });
        ft.varint((3 << 3) | 0); ft.varint(point ? 1 : 2); // type POINT or LINESTRING
        ft.message(4, (g) => {
          let cx = 0, cy = 0;
          for (const pts of parts) {
            g.varint((1 << 3) | 1); g.varint(zz(pts[0] - cx)); g.varint(zz(pts[1] - cy)); cx = pts[0]; cy = pts[1]; // MoveTo
            if (pts.length > 2) g.varint((pts.length / 2 - 1) << 3 | 2); // LineTo × n − 1
            for (let i = 2; i < pts.length; i += 2) { g.varint(zz(pts[i] - cx)); g.varint(zz(pts[i + 1] - cy)); cx = pts[i]; cy = pts[i + 1]; }
          }
        });
      });
    }
    for (const k of keys) l.bytes(3, new TextEncoder().encode(k));
    for (const v of values) l.message(4, (val) => { val.varint((6 << 3) | 0); val.varint(zz(v)); }); // sint_value
    l.varint((5 << 3) | 0); l.varint(extent);
    l.varint((15 << 3) | 0); l.varint(2);
  });
  return t.done();
}
