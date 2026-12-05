import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadSpec } from '../engine/spec.mjs';

test('SPEC.md parses successfully', () => {
  const spec = loadSpec();
  assert.deepEqual(Object.values(spec.layers), [60, 100, 140]);
  assert.equal(spec.safety.min_separation_m, 50);
  assert.equal(spec.safety.min_vertical_m, 30);
  assert.ok(spec.buildings.length >= 1 && spec.no_fly.length >= 1);
  assert.equal(spec.chaos.seed, 42);
});
