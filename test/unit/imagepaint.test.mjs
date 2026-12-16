// Drawing the user's pictures (site/imagepaint.js, site/imagetiles.js): a perspective drawn in cells within
// a quarter of a pixel, the level and pieces a canvas needs, the tile's matrix, the cache's bound.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const P = await import('../../site/imagepaint.js');
const { tileMatrix, RENDER_PX } = await import('../../site/imagetiles.js');
const { fitOf, toMercator } = await import('../../site/draw/images.js');
const { PIECE } = await import('../../site/imagestore.js');
const { tileXY } = await import('../../site/geo.js');

const near = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} not within ${tol} of ${b}`);
// a keystone seen on a canvas: picture px → canvas px, close to a scale of 0.4 with a perspective term
const KEY = [0.4, 0.01, 30, -0.008, 0.41, 20, 2e-5, 1e-5, 1];
const REC = { width: 14400, height: 9336, levels: 5 };

test('tangent: the affine matching a perspective at a point: equal there, its derivatives too', () => {
  const p = [5000, 3000], t = P.tangent(KEY, p);
  const [u, v] = P.apply3(KEY, p), [a, b] = P.apply3(t, p);
  near(a, u, 1e-9, 'x'); near(b, v, 1e-9, 'y');
  const h = 1e-3, [u1] = P.apply3(KEY, [p[0] + h, p[1]]);
  near((u1 - u) / h, t[0], 1e-6, '∂x/∂x');
});

test('cellsOf: a perspective split until each cell\'s affine is within a quarter pixel at its corners; an affine one cell', () => {
  const box = [0, 0, 1024, 1024], cells = P.cellsOf(KEY, box);
  assert.ok(cells.length > 1, 'split');
  for (const { box: [x0, y0, x1, y1], t } of cells) {
    for (const p of [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [(x0 + x1) / 2, y1]]) {
      const [u, v] = P.apply3(KEY, p), [a, b] = P.apply3(t, p);
      assert.ok(Math.hypot(u - a, v - b) <= P.MAX_MISS + 1e-9, `${p}: ${Math.hypot(u - a, v - b)} px`);
    }
  }
  // the cells cover the box: their areas add up
  near(cells.reduce((s, { box: [x0, y0, x1, y1] }) => s + (x1 - x0) * (y1 - y0), 0), 1024 * 1024, 1e-6, 'area');
  const aff = [0.4, 0.01, 30, -0.008, 0.41, 20, 0, 0, 1];
  assert.equal(P.cellsOf(aff, box).length, 1);
});

test('piecesFor: the level as fine as the canvas needs, and only the pieces it shows', () => {
  // the whole picture on a 1440 px canvas: a tenth of a pixel each, level 3 (an eighth: 1800 × 1167 px),
  // its four pieces
  const whole = [0.1, 0, 0, 0, 0.1, 0, 0, 0, 1], a = P.piecesFor(REC, whole, 1440, 934);
  assert.equal(a.l, 3);
  assert.deepEqual(a.list, [[0, 0], [1, 0], [0, 1], [1, 1]]);
  // zoomed in at a canvas px a picture px, over its middle: level 0, the pieces round it
  const zoom = [1, 0, -7000, 0, 1, -4500, 0, 0, 1], b = P.piecesFor(REC, zoom, 800, 600);
  assert.equal(b.l, 0);
  assert.deepEqual(b.list, [[6, 4], [7, 4]]);
  for (const [i, j] of b.list) assert.ok(i * PIECE < 7800 && (i + 1) * PIECE > 7000 && j * PIECE < 5100 && (j + 1) * PIECE > 4500);
});

test('tileMatrix: a placement\'s pixel lands in the tile at its place in Web Mercator', () => {
  const pins = [{ px: [0, 0], at: [17.2, 40.46] }, { px: [1000, 0], at: [17.25, 40.46] }, { px: [0, 800], at: [17.2, 40.43] }];
  const fit = fitOf(pins), z = 15, px = [400, 300], [X, Y] = toMercator(fit, px);
  const lonlat = [X / 6378137 * 180 / Math.PI, (2 * Math.atan(Math.exp(Y / 6378137)) - Math.PI / 2) * 180 / Math.PI];
  const { x, y } = tileXY(lonlat[0], lonlat[1], z), tx = Math.floor(x), ty = Math.floor(y);
  const [u, v] = P.apply3(tileMatrix(fit, z, tx, ty), px);
  assert.ok(u >= 0 && u < RENDER_PX && v >= 0 && v < RENDER_PX, `${u}, ${v} in its tile`);
  // the next tile east: the same point a tile's width to the left
  const [u2] = P.apply3(tileMatrix(fit, z, tx + 1, ty), px);
  near(u2, u - RENDER_PX, 1e-6, 'one tile on');
});

test('pieceCache: at most max kept, the least used dropped and closed; a piece asked twice loaded once', async () => {
  const closed = [], made = [];
  const c = P.pieceCache(2), mk = (k) => async () => { made.push(k); return { k, close: () => closed.push(k) }; };
  await c.load('a', mk('a')); await c.load('b', mk('b'));
  c.get('a'); // a used: b is the least used
  await c.load('c', mk('c'));
  assert.equal(c.size, 2);
  assert.deepEqual(closed, ['b']);
  assert.equal(c.get('b'), undefined);
  await Promise.all([c.load('d', mk('d')), c.load('d', mk('d'))]);
  assert.deepEqual(made, ['a', 'b', 'c', 'd']);
});
