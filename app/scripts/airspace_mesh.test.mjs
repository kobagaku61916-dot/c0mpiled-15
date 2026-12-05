import test from 'node:test';
import assert from 'node:assert/strict';
import { circleIntersectsCell, polygonNearCell, strictOffsets, makeLayer, fallDistance, polygonWithHolesIntersectsCell, officialZoneMask, makeConditionalLayer, facilitiesWithoutOfficialVicinity } from './airspace_mesh.mjs';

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

test('official polygon respects holes, edge contact and corner-only overlap', () => {
  const outer = [-100, -100, 100, -100, 100, 100, -100, 100, -100, -100];
  const hole = [-30, -30, 30, -30, 30, 30, -30, 30, -30, -30];
  assert.equal(polygonWithHolesIntersectsCell([outer, hole], -10, -10, 20), false);
  assert.equal(polygonWithHolesIntersectsCell([outer, hole], 30, 0, 20), true);
  assert.equal(polygonWithHolesIntersectsCell([outer, hole], 100, 100, 20), true);
  assert.equal(polygonWithHolesIntersectsCell([outer, hole], 99, 99, 20), true);
  assert.equal(polygonWithHolesIntersectsCell([outer, hole], 101, 101, 20), false);
});

test('MultiPolygon raster includes both components, excludes gap', () => {
  const kx = 111319.49 * Math.cos(35.6580 * Math.PI / 180);
  const xy = (x, z) => [139.7016 + x / kx, 35.6580 + z / 110940];
  const ring = x => [xy(x, 2), xy(x + 10, 2), xy(x + 10, 20), xy(x, 20), xy(x, 2)];
  const collection = { features: [{ geometry: { type: 'MultiPolygon', coordinates: [[ring(2)], [ring(52)]] } }] };
  assert.deepEqual([...officialZoneMask(collection, { x0: 0, z0: 0, nx: 3, nz: 1, cell_m: 25 })], [1, 0, 1]);
});

test('conditional mode differentiates collisions, design margins and city candidates, retaining reasons', () => {
  const grid = { x0: 0, z0: 0, nx: 1, nz: 1, cell_m: 25 };
  const run = (land = 11, solid = 0, clearance = 0, facilities = [], official = 0) => makeConditionalLayer(60, grid, [land], [solid], [clearance], facilities, [official], [3]);
  assert.equal(run().layer[0], 4);
  assert.ok(run().reasons[0] & 1024);
  assert.equal(run(11, 60, 60).layer[0], 2);
  assert.equal(run(11, 0, 40).layer[0], 3);
  assert.equal(run(31).layer[0], 0);
  const circle = { x: 12, z: 12, radius_m: 20 };
  assert.equal(run(11, 0, 0, [circle]).layer[0], 3);
  const multiple = run(31, 60, 60, [circle], 1);
  assert.equal(multiple.layer[0], 1);
  for (const bit of [1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 1024]) assert.ok(multiple.reasons[0] & bit);
});

test('only matching official vicinity suppresses approximate circle', () => {
  const facilities = [{ name: 'A' }, { name: 'B' }];
  const collection = { features: [
    { properties: { facility_name: 'A', zone_type: 'yellow' } },
    { properties: { facility_name: 'B', zone_type: 'red' } },
  ] };
  assert.deepEqual(facilitiesWithoutOfficialVicinity(facilities, collection), [{ name: 'B' }]);
});
