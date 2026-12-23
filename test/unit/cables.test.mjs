import { test } from 'node:test';
import assert from 'node:assert/strict';
import { featureOf, isPlanned } from '../../tools/cables.mjs';

test('cables: planned is the map\'s grey, but where its own lists say otherwise', () => {
  assert.equal(isPlanned({ id: 'medusa', color: '#939597' }), true);
  assert.equal(isPlanned({ id: 'ellalink', color: '#32499f' }), false);
  assert.equal(isPlanned({ id: 'jupiter', color: '#939597' }), false, 'grey, listed in service');
  assert.equal(isPlanned({ id: 'blue', color: '#32499f' }), true, 'coloured, listed planned');
});

test('cables: a feature keeps its line and its name, no more', () => {
  const geometry = { type: 'MultiLineString', coordinates: [[[0, 0], [1, 1]]] };
  assert.deepEqual(featureOf({ type: 'Feature', properties: { id: 'x', name: 'X', color: '#32499f', feature_id: 'x-0', coordinates: [0, 0] }, geometry }),
    { type: 'Feature', properties: { name: 'X', p: 0 }, geometry });
});
