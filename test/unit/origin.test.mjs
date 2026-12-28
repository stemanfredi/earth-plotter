import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shareTile, viewShares, classAt, ownWater } from '../../site/origin.js';
import { ORIGIN, GEBCO_TID, MEASURED, ESTIMATED } from '../../site/catalog.js';
import { TILE } from '../../site/geo.js';
import { classOf, kindOf, pct } from '../../tools/origin.mjs';

// GEBCO's store of shares as a world of 1° cells (level 1: the finest that has shares; its cells, the type codes, half as wide, say the same): west of 0° all measured; east of it 60 % estimated and 30 % from
// satellite images; no water north of 45° N
async function withShares(fn) {
  const H = 180, W2 = 360, md = {}, chunks = {};
  for (const [kind, west, east] of [['measured', 100, 0], ['estimated', 0, 60], ['satellite', 0, 30]]) {
    md[`1/${kind}/.zarray`] = { shape: [H, W2], chunks: [H, W2], dtype: '|i1', compressor: null, fill_value: -1, filters: null };
    md[`1/${kind}/.zattrs`] = { cell_size_degrees: 1, north: 90, west: -180 };
    chunks[`1/${kind}/0.0`] = Int8Array.from({ length: H * W2 }, (_, k) => (k < 45 * W2 ? -1 : k % W2 < 180 ? west : east));
  }
  const tid = { '0/tid/.zarray': { shape: [2 * H, 2 * W2], chunks: [2 * H, 2 * W2], dtype: '|i1', compressor: null, fill_value: 0, filters: null }, '0/tid/.zattrs': { cell_size_degrees: 0.5, north: 90, west: -180 } };
  const codes = Int8Array.from({ length: 4 * H * W2 }, (_, k) => (k < 90 * 2 * W2 ? 0 : k % (2 * W2) < 360 ? 11 : 40));
  const was = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const own = String(url).startsWith(ORIGIN.gebco), name = String(url).slice((own ? ORIGIN.gebco : GEBCO_TID).length + 1), body = own ? chunks[name] : name === '0/tid/0.0' ? codes : null;
    return name === '.zmetadata' ? Response.json({ metadata: own ? md : tid }) : new Response(body, { status: body ? 200 : 404 });
  };
  try { await fn(); } finally { globalThis.fetch = was; }
}
const SEA = async () => new Float32Array(TILE * TILE).fill(-10);
test('shares of a view: of its sea alone, by kind, what is left not stated; across the antimeridian; none with no sea', () => withShares(async () => {
  const whole = (s) => s && Object.fromEntries(Object.entries(s).map(([k, v]) => [k, Math.round(v)])), half = { measured: 50, estimated: 30, satellite: 15, unstated: 5 };
  assert.deepEqual(whole(await viewShares([-10, -10, 10, 10], 1, 'gebco', SEA)), half);
  assert.deepEqual(whole(await viewShares([170, -10, 190, 10], 1, 'gebco', SEA)), half);
  assert.deepEqual(whole(await viewShares([-20, 30, -10, 60], 1, 'gebco', SEA)), { measured: 100, estimated: 0, satellite: 0, unstated: 0 });
  assert.equal(await viewShares([-10, 60, 10, 70], 1, 'gebco', SEA), null);
  // counted only where the map draws a depth: land west of 0° (a polder the grid has water in) leaves the east's shares alone
  const eastOnly = async (z, x) => new Float32Array(TILE * TILE).fill(x >= 2 ** (z - 1) ? -10 : 1);
  assert.deepEqual(whole(await viewShares([-10, -10, 10, 10], 1, 'gebco', eastOnly)), { measured: 0, estimated: 60, satellite: 30, unstated: 10 });
}));
test('shareTile: a tile with a margin, going round the world', () => withShares(async () => {
  const t = await shareTile('measured', 0, 0, 0, 'gebco', 4), side = TILE + 8, at = (i, j) => t[(j + 4) * side + i + 4];
  assert.equal(t.length, side * side);
  assert.deepEqual([at(10, 200), at(200, 200), at(10, 20), at(-3, 200), at(TILE + 2, 200)], [100, 0, -1, 0, 100]);
}));
test('close in, the shares are the cells\' own classes: all or none', () => withShares(async () => {
  const t = await shareTile('measured', 9, 255, 255, 'gebco'), e = await shareTile('estimated', 9, 256, 255, 'gebco');
  assert.ok(t.every((v) => v === 100) && e.every((v) => v === 100));
  assert.ok((await shareTile('measured', 9, 256, 255, 'gebco')).every((v) => v === 0));
}));
test('classAt: whose the depth is and how it was obtained, by the type code of its cell', () => withShares(async () => {
  assert.deepEqual([await classAt(-10, 0), await classAt(10, 0), await classAt(10, 60, 'gebco')], [{ by: 'gebco', cls: MEASURED }, { by: 'gebco', cls: ESTIMATED }, { by: 'gebco', cls: 0 }]);
}));
test('the rule (tools/origin.mjs): a survey is measured unless flagged with no value in the cell; a grid of others\' is what GEBCO\'s code says, but estimated where flagged with none', () => {
  const survey = kindOf('SDN:CDI:LOCAL:145_x'), old = kindOf('SDN:CPRD:LOCAL:GEBCO2024'), other = kindOf('SDN:CPRD:LOCAL:543_IBCAO_5');
  assert.equal(new Set([survey, old, other]).size, 3);
  assert.deepEqual([classOf(survey, false, 0, 40), classOf(survey, true, 3, 40), classOf(survey, true, 0, 11), classOf(other, false, 9, 40), classOf(other, true, 0, 11), classOf(other, true, 2, 11), classOf(old, true, 0, 11), classOf(other, false, 0, 0), classOf(0, false, 5, 11)], [1, 1, 3, 3, 3, 1, 1, 4, 4]);
  assert.deepEqual([pct(0, 0), pct(0, 9), pct(9, 9), pct(1, 9999), pct(9998, 9999)], [-1, 0, 100, 1, 99]);
});
test('EMODnet\'s store says both how a depth was obtained and whose it is: its own water is not GEBCO\'s', async () => {
  // cells of 1° from 90° N, 36° W: west of 5° E EMODnet's measured, east of it GEBCO's, estimated; no water north of 60° N
  const H = 75, W = 79, base = { chunks: [H, W], dtype: '|i1', compressor: null, fill_value: 0, filters: null }, was = globalThis.fetch;
  const cells = Int8Array.from({ length: H * W }, (_, k) => (k < 30 * W ? 0 : k % W < 41 ? 1 : 7));
  globalThis.fetch = async (url) => (/zmetadata$/.test(url) ? Response.json({ metadata: { '0/class/.zarray': { ...base, shape: [H, W] }, '0/class/.zattrs': { cell_size_degrees: 1, north: 90, west: -36 } } })
    : new Response(/0\/class\/0\.0$/.test(url) ? cells : null, { status: /0\/class\/0\.0$/.test(url) ? 200 : 404 }));
  try {
    assert.deepEqual([await classAt(0.5, 45.5), await classAt(10.5, 45.5), await classAt(10.5, 70.5)], [{ by: 'emodnet', cls: MEASURED }, { by: 'gebco', cls: ESTIMATED }, { by: 'emodnet', cls: 0 }]);
    assert.ok((await ownWater(9, 256, 180)).every((v) => v === 1) && (await ownWater(9, 272, 180)).every((v) => v === 0)); // 0° and 11° E, 47° N
    assert.ok((await shareTile('estimated', 9, 272, 180)).every((v) => v === 100));
  } finally { globalThis.fetch = was; }
});
