// Images placed on the map (docs/drawing-format.md §7.7): a picture of the user's (a scanned chart, a
// photo) and its pins, each a pixel of the picture tied to a position. The drawing keeps the image's
// placement, not its pixels: those stay in this browser (imagestore.js), found again by the file's
// fingerprint. Pure: no map, no DOM.
//
// The placement is one affine fit in Web Mercator metres (the map's own plane): two pins a similarity
// (shift, scale, turn), three or more the least-squares affine (a scan's skew too). A chart on Mercator
// fits it exactly: the ellipsoid's Mercator differs from the map's sphere by a scale in y that is
// constant to a fraction of a pixel across a harbour chart.

import { mercator, unmercator, D2R } from '../geo.js';

export const MAX_IMAGES = 100; // in one drawing
export const MAX_PINS = 64;
export const IMAGE_D = Object.freeze({ opacity: 1, crop: true, visible: true });

// pins [{ px: [x, y], at: [lon, lat] }] → { a, b, c, d, e, f, err } with X = a·x + b·y + c,
// Y = d·x + e·y + f (Web Mercator metres; y down the picture), err the largest miss of a pin on the
// ground (m; 0 with two or three); null with fewer than two pins or pins in a line
export function fitOf(pins) {
  if (!pins || pins.length < 2) return null;
  const P = pins.map((p) => p.px), M = pins.map((p) => mercator(p.at));
  // about the pins' means: the sums stay small (metres near 2e7 squared would lose the fit's digits)
  const mean = (a, k) => a.reduce((s, p) => s + p[k], 0) / a.length;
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
  const fit = { a, b, c: X0 - a * px0 - b * py0, d, e, f: Y0 - d * px0 - e * py0 };
  // a miss in Mercator metres is cos(latitude) of that on the ground
  fit.err = pins.length < 4 ? 0 : Math.max(...pins.map((q) => {
    const [X, Y] = toMercator(fit, q.px), [Xp, Yp] = mercator(q.at);
    return Math.hypot(X - Xp, Y - Yp) * Math.cos(q.at[1] * D2R);
  }));
  return fit;
}
export const toMercator = (f, [x, y]) => [f.a * x + f.b * y + f.c, f.d * x + f.e * y + f.f];
export const toLonLat = (f, px) => unmercator(toMercator(f, px));
// Web Mercator metres → the picture's pixel
export function toPixel(f, [X, Y]) {
  const det = f.a * f.e - f.b * f.d, x = X - f.c, y = Y - f.f;
  return [(f.e * x - f.b * y) / det, (f.a * y - f.d * x) / det];
}
// metres of Web Mercator a pixel of the picture covers (its geometric mean)
export const metresPerPixel = (f) => Math.sqrt(Math.abs(f.a * f.e - f.b * f.d));

// the outline drawn: the pins' polygon (cropped to the frame, three pins or more), else the picture's
// corners; in pixels
export const outlinePx = (im) => (im.crop && im.pins.length >= 3 ? im.pins.map((p) => p.px) : [[0, 0], [im.width, 0], [im.width, im.height], [0, im.height]]);
// where it lies on the map: that outline's positions, or null while it is not placed
export function footprint(im) {
  const f = fitOf(im.pins);
  return f ? outlinePx(im).map((px) => toLonLat(f, px)) : null;
}

// a new image in the document, at the top of the list (drawn over the others): its file
// { name, size, sha256 }, its size in pixels; not placed yet
export function addImage(doc, id, { name, size, sha256 }, width, height) {
  const im = { id, name: name.replace(/\.[^.]+$/, ''), file: { name, size, sha256 }, width, height, pins: [], ...IMAGE_D };
  doc.images.unshift(im);
  return im;
}
export const imageOf = (doc, id) => doc.images.find((im) => im.id === id) ?? null;
