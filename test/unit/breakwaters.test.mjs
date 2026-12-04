import { test } from 'node:test';
import assert from 'node:assert/strict';
import { featureOf, geometryOf, KINDS } from '../../tools/breakwaters.mjs';

test('breakwaters: WKT as GeoJSON, lines, polygons with holes, multipolygons; a point nothing', () => {
  assert.deepEqual(geometryOf('LINESTRING(1 2,3 4)'), { type: 'LineString', coordinates: [[1, 2], [3, 4]] });
  assert.deepEqual(geometryOf('POLYGON((0 0,1 0,1 1,0 0),(0.2 0.1,0.3 0.1,0.3 0.2,0.2 0.1))').coordinates.length, 2, 'its hole kept');
  const mp = geometryOf('MULTIPOLYGON(((0 0,1 0,1 1,0 0)),((5 5,6 5,6 6,5 5),(5.2 5.1,5.3 5.1,5.3 5.2,5.2 5.1)))');
  assert.deepEqual([mp.type, mp.coordinates.length, mp.coordinates[1].length], ['MultiPolygon', 2, 2]);
  assert.deepEqual(geometryOf('MULTIPOLYGON(((0 0,1 0,1 1,0 0)))').coordinates[0][0][1], [1, 0]);
  assert.equal(geometryOf('POINT(23.06 60.37)'), null);
  // a relation whose ways do not close: its ways as lines
  assert.deepEqual(geometryOf('GEOMETRYCOLLECTION(LINESTRING(0 0,1 1),LINESTRING(1 1,2 0))'), { type: 'MultiLineString', coordinates: [[[0, 0], [1, 1]], [[1, 1], [2, 0]]] });
  assert.equal(geometryOf('GEOMETRYCOLLECTION(POINT(1 1))'), null);
});

test('breakwaters: a row as a feature: its kind, and a closed way tagged area=no a line; other kinds none', () => {
  const sq = 'POLYGON((0 0,1 0,1 1,0 1,0 0))';
  assert.equal(featureOf('breakwater', 'yes', sq).geometry.type, 'Polygon');
  assert.equal(featureOf('breakwater', '', sq).geometry.type, 'Polygon', 'a closed way: osm2rdf makes it an area');
  assert.deepEqual(featureOf('breakwater', 'no', sq).geometry, { type: 'LineString', coordinates: [[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]] });
  assert.deepEqual(featureOf('groyne', '', 'LINESTRING(0 0,0 1)').properties, { k: 'groyne' });
  assert.equal(featureOf('pier', '', 'LINESTRING(0 0,0 1)'), null, 'piers: the base map has them');
  assert.deepEqual(KINDS, ['breakwater', 'groyne']);
});
