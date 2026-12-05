import test from 'node:test';
import assert from 'node:assert/strict';
import { circleIntersectsCell, polygonNearCell, strictOffsets, makeLayer, fallDistance } from './airspace_mesh.mjs';

test('facility circle clips cell corner even when centre is outside; tangent included', () => {
  assert.equal(circleIntersectsCell({ x: -3, z: -4, radius_m: 5 }, 0, 0, 25), true);
  assert.equal(circleIntersectsCell({ x: -3, z: -4, radius_m: 4.99 }, 0, 0, 25), false);
});

test('building intersection includes contained footprint, enclosing polygon and edge clearance', () => {
  assert.equal(polygonNearCell([1, 1, 2, 1, 2, 2, 1, 2], 0, 0, 25, 0), true);
  assert.equal(polygonNearCell([-10, -10, 40, -10, 40, 40, -10, 40], 0, 0, 25, 0), true);
  assert.equal(polygonNearCell([55, 0, 60, 0, 60, 25, 55, 25], 0, 0, 25, 30), true);
  assert.equal(polygonNearCell([56, 0, 60, 0, 60, 25, 56, 25], 0, 0, 25, 30), false);
});

test('buffer includes cells intersecting expanded full cell even if centres are farther', () => {
  const offsets = strictOffsets(25, 25);
  assert.ok(offsets.some(([x, z]) => x === 2 && z === 0));
  assert.ok(!offsets.some(([x, z]) => x === 2 && z === 2));
});

test('unknown stays unknown; known exclusion takes priority; boundary cannot pass buffer', () => {
  const grid = { x0: 0, z0: 0, nx: 1, nz: 1, cell_m: 25 };
  assert.equal(makeLayer(60, grid, [0], [0], [])[0], 0);
  assert.equal(makeLayer(60, grid, [31], [0], [])[0], 0);
  assert.equal(makeLayer(60, grid, [0], [40], [])[0], 2);
  assert.equal(makeLayer(60, grid, [0], [0], [{ x: -3, z: -4, radius_m: 5 }])[0], 1);
  assert.equal(makeLayer(60, grid, [16], [0], [])[0], 4);
});

test('wind expansion cannot create new buffer-qualified cells', () => {
  const grid = { x0: 0, z0: 0, nx: 15, nz: 15, cell_m: 25 };
  const luse = new Uint8Array(225).fill(16), heights = new Float32Array(225);
  luse[7 * 15 + 7] = 0;
  const calm = makeLayer(60, grid, luse, heights, [], fallDistance(60, 0));
  const windy = makeLayer(60, grid, luse, heights, [], fallDistance(60, 10));
  assert.ok(calm.some(c => c === 5));
  windy.forEach((c, i) => { if (c === 5) assert.equal(calm[i], 5); });
  assert.ok(Math.abs(fallDistance(60, 5) - 69.96) < 0.1);
});
