// Images placed on the map (docs/drawing-format.md §7.7): a picture of the user's (a scanned chart, a
// photo), placed by its pins (each a pixel of the picture tied to a position) or, until two pins hold
// it, roughly by eye. The drawing keeps the placement, not the pixels: those stay in this browser
// (imagestore.js), found again by the file's fingerprint. Pure: no map, no DOM.
//
// A placement maps the picture's pixels to Web Mercator metres (the map's own plane):
// - affine (the default): two pins a similarity (shift, scale, turn), three or more the least-squares
//   affine (a scan's skew, a paper shrunk unevenly). A chart on Mercator fits it exactly: the
//   ellipsoid's Mercator differs from the map's sphere by a scale in y constant to a fraction of a
//   pixel across a harbour chart.
// - perspective, chosen by the user with five pins or more (four fix it: the fifth is the check): a
//   keystone too (a scan fed askew, a photo taken at an angle).
// - rough: a similarity set by eye (centre, scale, turn), with no pin or with one (the pin then says
//   where, the rough scale and turn the rest).

import { mercator, unmercator, D2R, norm360 } from '../geo.js';

export const MAX_IMAGES = 100; // in one drawing
export const MAX_PINS = 64;
export const FITS = ['affine', 'perspective'];
export const PERSPECTIVE_PINS = 5; // the least a perspective is chosen with: one more than fixes it
export const IMAGE_D = Object.freeze({ opacity: 0.6, visible: true, fit: 'affine' });

// ---- placements ---------------------------------------------------------------------------------
// { kind: 'affine', a, b, c, d, e, f }: X = a·x + b·y + c, Y = d·x + e·y + f (y down the picture)
// { kind: 'perspective', h: [9] }: X = (h0·x + h1·y + h2) / (h6·x + h7·y + h8), Y likewise with h3…h5
export function toMercator(t, [x, y]) {
  if (t.kind !== 'perspective') return [t.a * x + t.b * y + t.c, t.d * x + t.e * y + t.f];
  const h = t.h, w = h[6] * x + h[7] * y + h[8];
  return [(h[0] * x + h[1] * y + h[2]) / w, (h[3] * x + h[4] * y + h[5]) / w];
}
export const toLonLat = (t, px) => unmercator(toMercator(t, px));
// Web Mercator metres → the picture's pixel
export function toPixel(t, [X, Y]) {
  if (t.kind !== 'perspective') {
    const det = t.a * t.e - t.b * t.d, x = X - t.c, y = Y - t.f;
    return [(t.e * x - t.b * y) / det, (t.a * y - t.d * x) / det];
  }
  const g = invert3(t.h), w = g[6] * X + g[7] * Y + g[8];
  return [(g[0] * X + g[1] * Y + g[2]) / w, (g[3] * X + g[4] * Y + g[5]) / w];
}
// metres of Web Mercator a pixel covers at px (the geometric mean of its sides; anywhere for an affine)
export function metresPerPixel(t, px = [0, 0]) {
  if (t.kind !== 'perspective') return Math.sqrt(Math.abs(t.a * t.e - t.b * t.d));
  const [X, Y] = toMercator(t, px), [Xx, Yx] = toMercator(t, [px[0] + 1, px[1]]), [Xy, Yy] = toMercator(t, [px[0], px[1] + 1]);
  return Math.sqrt(Math.abs((Xx - X) * (Yy - Y) - (Xy - X) * (Yx - Y)));
}
// the affine that matches t near px (for what draws only affines: imagetiles.js until it draws in cells)
export function affineNear(t, px) {
  if (t.kind !== 'perspective') return t;
  const [X, Y] = toMercator(t, px), [Xx, Yx] = toMercator(t, [px[0] + 1, px[1]]), [Xy, Yy] = toMercator(t, [px[0], px[1] + 1]);
  const a = Xx - X, b = Xy - X, d = Yx - Y, e = Yy - Y;
  return { kind: 'affine', a, b, c: X - a * px[0] - b * px[1], d, e, f: Y - d * px[0] - e * px[1] };
}

// the similarity that puts pixel ap at am (Web Mercator), s metres a pixel, turned t° clockwise (the
// picture's up from north)
export function similarity(ap, am, s, t) {
  const c = Math.cos(t * D2R), si = Math.sin(t * D2R), a = s * c, b = -s * si, d = -s * si, e = -s * c;
  return { kind: 'affine', a, b, c: am[0] - a * ap[0] - b * ap[1], d, e, f: am[1] - d * ap[0] - e * ap[1] };
}
// a similarity's (or near one's) turn, degrees clockwise, and scale, metres of Web Mercator a pixel
export const turnOf = (t) => norm360(Math.atan2(-t.b, t.a) / D2R);
export const scaleOf = (t) => Math.hypot(t.a, t.b);

// pins [{ px: [x, y], at: [lon, lat] }] → the least-squares placement of that kind, or null (fewer pins
// than fix it, or pins in a line)
export function fitOf(pins, kind = 'affine') {
  if (!pins || pins.length < 2) return null;
  if (kind === 'perspective') return pins.length >= 4 ? perspectiveOf(pins) : null;
  const P = pins.map((p) => p.px), M = pins.map((p) => mercator(p.at));
  // about the pins' means: the sums stay small (metres near 2e7 squared would lose the fit's digits)
  const mean = (arr, k) => arr.reduce((s, p) => s + p[k], 0) / arr.length;
  const px0 = mean(P, 0), py0 = mean(P, 1), X0 = mean(M, 0), Y0 = mean(M, 1);
  const p = P.map(([x, y]) => [x - px0, y - py0]), m = M.map(([x, y]) => [x - X0, y - Y0]);
  let a, b, d, e;
  if (pins.length === 2) {
    // a similarity: (X + iY) = A · (x − iy) (the picture's y runs down, the map's up)
    const zx = p[1][0] - p[0][0], zy = -(p[1][1] - p[0][1]), Zx = m[1][0] - m[0][0], Zy = m[1][1] - m[0][1];
    const n = zx * zx + zy * zy;
    if (!n) return null;
    const ar = (Zx * zx + Zy * zy) / n, ai = (Zy * zx - Zx * zy) / n;
    [a, b, d, e] = [ar, ai, ai, -ar];
  } else {
    let sxx = 0, sxy = 0, syy = 0, sxX = 0, syX = 0, sxY = 0, syY = 0;
    p.forEach(([x, y], i) => { sxx += x * x; sxy += x * y; syy += y * y; sxX += x * m[i][0]; syX += y * m[i][0]; sxY += x * m[i][1]; syY += y * m[i][1]; });
    const det = sxx * syy - sxy * sxy;
    if (Math.abs(det) <= 1e-9 * (sxx * syy || 1)) return null; // in a line: no plane to fit
    [a, b] = [(sxX * syy - syX * sxy) / det, (syX * sxx - sxX * sxy) / det];
    [d, e] = [(sxY * syy - syY * sxy) / det, (syY * sxx - sxY * sxy) / det];
  }
  if (!Number.isFinite(a * e - b * d) || !(a * e - b * d)) return null;
  return { kind: 'affine', a, b, c: X0 - a * px0 - b * py0, d, e, f: Y0 - d * px0 - e * py0 };
}
// the homography through four pins or more, least squares (the linear form, h8 = 1), both sides
// moved to their means and scaled to about 1 first (Hartley's normalisation: without it the
// equations mix 1e4 pixels and 2e7 metres, and lose the fit's digits)
function perspectiveOf(pins) {
  const norm = (pts) => {
    const mx = pts.reduce((s, p) => s + p[0], 0) / pts.length, my = pts.reduce((s, p) => s + p[1], 0) / pts.length;
    const r = pts.reduce((s, p) => s + Math.hypot(p[0] - mx, p[1] - my), 0) / pts.length || 1, k = Math.SQRT2 / r;
    return { T: [k, 0, -k * mx, 0, k, -k * my, 0, 0, 1], pts: pts.map(([x, y]) => [k * (x - mx), k * (y - my)]) };
  };
  const A = norm(pins.map((p) => p.px)), B = norm(pins.map((p) => mercator(p.at)));
  const N = Array.from({ length: 8 }, () => new Array(9).fill(0)); // the normal equations, augmented
  A.pts.forEach(([x, y], i) => {
    const [X, Y] = B.pts[i];
    for (const [row, rhs] of [[[x, y, 1, 0, 0, 0, -x * X, -y * X], X], [[0, 0, 0, x, y, 1, -x * Y, -y * Y], Y]]) {
      for (let r = 0; r < 8; r++) { for (let c = 0; c < 8; c++) N[r][c] += row[r] * row[c]; N[r][8] += row[r] * rhs; }
    }
  });
  const hn = solve(N);
  if (!hn) return null;
  const h = mul3(invert3(B.T), mul3([...hn, 1], A.T)); // back from the scaled sides
  return h.every(Number.isFinite) && Math.abs(h[8]) > 1e-300 ? { kind: 'perspective', h: h.map((v) => v / h[8]) } : null;
}
// Gaussian elimination with partial pivoting of an n × (n + 1) system; null if singular
function solve(M) {
  const n = M.length;
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-12) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const k = M[r][c] / M[c][c];
      for (let k2 = c; k2 <= n; k2++) M[r][k2] -= k * M[c][k2];
    }
  }
  return M.map((row, i) => row[n] / row[i]);
}
const mul3 = (a, b) => [0, 1, 2].flatMap((r) => [0, 1, 2].map((c) => a[3 * r] * b[c] + a[3 * r + 1] * b[3 + c] + a[3 * r + 2] * b[6 + c]));
function invert3(m) {
  const [a, b, c, d, e, f, g, h, i] = m, A = e * i - f * h, B = f * g - d * i, C = d * h - e * g, det = a * A + b * B + c * C;
  return [A, c * h - b * i, b * f - c * e, B, a * i - c * g, c * d - a * f, C, b * g - a * h, a * e - b * d].map((v) => v / det);
}

// ---- how well the pins agree ---------------------------------------------------------------------
// Each pin's miss, in metres on the ground: with enough pins, measured against the placement the others
// make without it (a pin wrongly placed stands out, its error not spread over the rest); with fewer,
// against the placement all make (marked: it is pulled towards each pin). { misses, without } or null
// while nothing checks them (no more pins than fix the placement).
export function missesOf(pins, kind = 'affine') {
  const n = pins.length, need = kind === 'perspective' ? 4 : 3;
  if (n <= need || (kind !== 'perspective' && n < 4)) return null;
  const miss = (t, p) => { if (!t) return NaN; const [x, y] = toMercator(t, p.px), [X, Y] = mercator(p.at); return Math.hypot(x - X, y - Y) * Math.cos(p.at[1] * D2R); };
  if (n >= need + 2) return { misses: pins.map((p, i) => miss(fitOf(pins.filter((_, k) => k !== i), kind), p)), without: true };
  const all = fitOf(pins, kind);
  return { misses: pins.map((p) => miss(all, p)), without: false };
}

// ---- an image's placement --------------------------------------------------------------------------
// the fit it is drawn with: perspective only as chosen and with the pins for it
export const fitKind = (im) => (im.fit === 'perspective' && im.pins.length >= PERSPECTIVE_PINS ? 'perspective' : 'affine');
// where its pixels go: by its pins (two or more), else by eye (its rough placement, about its one pin
// if it has one); null while not placed
export function placementOf(im) {
  if (im.pins.length >= 2) return fitOf(im.pins, fitKind(im));
  const r = im.rough;
  if (!r) return null;
  const s = r.scale / Math.cos(r.center[1] * D2R); // ground metres a pixel at its centre → the map's plane
  return im.pins.length ? similarity(im.pins[0].px, mercator(im.pins[0].at), s, r.turn) : similarity([im.width / 2, im.height / 2], mercator(r.center), s, r.turn);
}
// a rough placement from a similarity: its centre, ground metres a pixel there, its turn
export function roughOf(t, width, height) {
  const center = toLonLat(t, [width / 2, height / 2]);
  return { center, scale: scaleOf(t) * Math.cos(center[1] * D2R), turn: turnOf(t) };
}

// ---- its crop ------------------------------------------------------------------------------------------
// the outline drawn, in pixels: its crop, else the whole picture
export const outlinePx = (im) => im.crop ?? [[0, 0], [im.width, 0], [im.width, im.height], [0, im.height]];
// where it lies on the map: that outline's positions, or null while it is not placed
export function footprint(im) {
  const t = placementOf(im);
  return t ? outlinePx(im).map((px) => toLonLat(t, px)) : null;
}
// Crop to the pins: the outline around them (their convex hull, in order round it, whatever order they
// were placed in), or null with fewer than three not in a line
export function cropToPins(pins) {
  const pts = [...new Map(pins.map((p) => [`${p.px[0]} ${p.px[1]}`, p.px])).values()].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (pts.length < 3) return null;
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (list) => { const h = []; for (const p of list) { while (h.length >= 2 && cross(h.at(-2), h.at(-1), p) <= 0) h.pop(); h.push(p); } h.pop(); return h; };
  const hull = [...half(pts), ...half([...pts].reverse())];
  return hull.length >= 3 ? hull.map((p) => [...p]) : null;
}

// ---- the document --------------------------------------------------------------------------------------
// a new image in the document, at the top of the list (drawn over the others): its file
// { name, size, sha256 }, its size in pixels; not placed yet
export function addImage(doc, id, { name, size, sha256 }, width, height) {
  const im = { id, name: name.replace(/\.[^.]+$/, ''), file: { name, size, sha256 }, width, height, pins: [], rough: null, crop: null, ...IMAGE_D };
  doc.images.unshift(im);
  return im;
}
export const imageOf = (doc, id) => doc.images.find((im) => im.id === id) ?? null;
