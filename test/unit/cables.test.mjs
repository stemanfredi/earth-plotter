import { test } from 'node:test';
import assert from 'node:assert/strict';
import { coloursOf, featureOf, isPlanned } from '../../tools/cables.mjs';

test('cables: planned is the map\'s grey, but where its own lists say otherwise', () => {
  assert.equal(isPlanned({ id: 'medusa', color: '#939597' }), true);
  assert.equal(isPlanned({ id: 'ellalink', color: '#32499f' }), false);
  assert.equal(isPlanned({ id: 'jupiter', color: '#939597' }), false, 'grey, listed in service');
  assert.equal(isPlanned({ id: 'blue', color: '#32499f' }), true, 'coloured, listed planned');
});

test('cables: a feature keeps its line and its name, no more', () => {
  const geometry = { type: 'MultiLineString', coordinates: [[[0, 0], [1, 1]]] };
  assert.deepEqual(featureOf({ type: 'Feature', properties: { id: 'x', name: 'X', color: '#32499f', feature_id: 'x-0', coordinates: [0, 0] }, geometry }, new Map([['X', 3]])),
    { type: 'Feature', properties: { name: 'X', p: 0, c: 3 }, geometry });
});

test('cables: those that run together differ in colour, while there are colours enough; a cable in two parts has one', () => {
  const cable = (name, y, x0 = 0) => ({ properties: { name }, geometry: { type: 'MultiLineString', coordinates: [[[x0, y], [x0 + 20, y]]] } });
  const colours = coloursOf([cable('A', 0.2), cable('B', 0.5), cable('C', 0.8), cable('D', 1.2), cable('A', 0.2, 20), cable('far', 60)], 4);
  assert.equal(new Set(['A', 'B', 'C', 'D'].map((n) => colours.get(n))).size, 4);
  assert.equal(colours.size, 5, 'by cable, not by part');
});
