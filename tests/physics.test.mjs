// 物理ゲートの検査（engine/physics.mjs）: 経路つきの便（trips[].path）で、違反を1種類ずつ作って検出できるか確かめる
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadSpec } from '../engine/spec.mjs';
import { checkPhysics } from '../engine/physics.mjs';
import { positionAt, tripSpan } from '../engine/trajectory.mjs';

const spec = loadSpec();
// 2点を一定の速度で結ぶ便。高度は y
const flight = (id, from, to, t0, t1) => ({
  id, line: 'L' + from[1], direction: 'down', drone: 'D-' + id,
  stops: [{ station: 'a', arr: t0, dep: t0 }, { station: 'b', arr: t1, dep: t1 }],
  path: [[...from, t0], [...to, t1]],
});
const net = (trips, extra = {}) => ({ stations: [], lines: [], trips, ...extra });
const types = (r) => [...new Set(r.violations.map((v) => v.type))];
// ビルと禁止区域から離れた場所（北東）で試す
const Z = 4000;

test('positionAt: 出現前と消滅後は null、その間は経路の上', () => {
  const t = flight('A', [1000, 100, Z], [2000, 100, Z], 10, 110);
  const n = net([t]);
  assert.equal(positionAt(n, t, 9.5), null);
  assert.equal(positionAt(n, t, 110.5), null);
  assert.deepEqual(positionAt(n, t, 60), { x: 1500, y: 100, z: Z });
  assert.deepEqual(tripSpan(n, t), { start: 10, end: 110 });
});

test('離れて飛ぶ2機は PASS', () => {
  const r = checkPhysics(net([flight('A', [1000, 100, Z], [2000, 100, Z], 0, 100), flight('B', [1000, 100, Z + 60], [2000, 100, Z + 60], 0, 100)]), spec);
  assert.equal(r.status, 'PASS');
});

test('near_miss: 同じ高度で正面から向かい合うと FAIL', () => {
  const r = checkPhysics(net([flight('A', [1000, 100, Z], [2000, 100, Z], 0, 100), flight('B', [2000, 100, Z], [1000, 100, Z], 0, 100)]), spec);
  assert.equal(r.status, 'FAIL');
  assert.deepEqual(types(r), ['near_miss']);
  assert.ok(r.violations[0].hint);
});

test('near_miss: 高度が 40m 離れていれば、真上と真下ですれ違っても PASS', () => {
  const r = checkPhysics(net([flight('A', [1000, 60, Z], [2000, 60, Z], 0, 100), flight('B', [2000, 100, Z], [1000, 100, Z], 0, 100)]), spec);
  assert.equal(r.status, 'PASS');
});

test('building: ビルの余裕高より低く真上を通ると FAIL', () => {
  const b = spec.buildings[0];
  const y = b.height + spec.safety.building_clearance_m - 10;
  const r = checkPhysics(net([flight('A', [b.pos[0] - 500, y, b.pos[1]], [b.pos[0] + 500, y, b.pos[1]], 0, 100)]), spec);
  assert.ok(types(r).includes('building'));
});

test('no_fly: SPEC の円と、network.json の多角形のどちらに入っても FAIL', () => {
  const z = spec.no_fly.find((x) => x.center);
  const inCircle = checkPhysics(net([flight('A', [z.center[0] - 50, 100, z.center[1]], [z.center[0] + 50, 100, z.center[1]], 0, 20)]), spec);
  assert.ok(types(inCircle).includes('no_fly'));
  const poly = { name: 'P', polygon: [[1400, Z - 50], [1600, Z - 50], [1600, Z + 50], [1400, Z + 50]] };
  const inPoly = checkPhysics(net([flight('A', [1000, 100, Z], [2000, 100, Z], 0, 100)], { no_fly: [poly] }), spec);
  assert.ok(types(inPoly).includes('no_fly'));
});
