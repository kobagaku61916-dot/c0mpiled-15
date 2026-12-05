import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadSpec } from '../engine/spec.mjs';

test('SPEC.md の初版が読める', () => {
  const spec = loadSpec();
  assert.equal(Object.keys(spec.stations).length, 8);
  assert.deepEqual(Object.keys(spec.lines), ['G', 'F', 'T', 'H']);
  assert.equal(spec.safety.min_separation_m, 50);
});
