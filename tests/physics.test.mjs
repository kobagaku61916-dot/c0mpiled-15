// 物理検査（engine/physics.mjs）が違反を見つけ、直し方の hint を返すか
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadSpec } from '../engine/spec.mjs';
import { checkPhysics, safeHeadway } from '../engine/physics.mjs';
import { VERTICAL_SPEED_MPS, ROOF_DWELL_S } from '../engine/trajectory.mjs';

const spec = loadSpec();
const hw = JSON.parse(readFileSync(new URL('./fixtures/network.handwritten.json', import.meta.url), 'utf8'));

// 手書きの経路・便に SPEC の駅を足した network（毎回作り直すので、テストごとに書き換えてよい）
function baseNetwork() {
  const copy = structuredClone(hw);
  return {
    stations: Object.entries(spec.stations).map(([id, s]) => ({ id, name: s.name, pos: s.pos, roof_m: s.roof_m })),
    lines: copy.lines.map((l) => ({ ...l, altitude_m: spec.layers[spec.lines[l.id].layer] })),
    trips: copy.trips,
  };
}

// 通過点の無い路線に、headway 秒おきの便を count 本並べる（ダイヤは最遅機 10.5 m/s で組む）
function tripsOn(net, lineId, direction, headway, count) {
  const line = net.lines.find((l) => l.id === lineId);
  const track = line.tracks[direction];
  const ids = direction === 'down' ? line.stations : [...line.stations].reverse();
  const roof = (id) => net.stations.find((s) => s.id === id).roof_m;
  const slow = spec.safety.cruise_speed_mps * (1 - spec.chaos.gust.speed_var);
  const trips = [];
  for (let n = 0; n < count; n++) {
    let t = n * headway;
    const stops = ids.map((id, i) => {
      if (i > 0) {
        const d = Math.hypot(track[i][0] - track[i - 1][0], track[i][2] - track[i - 1][2]);
        t += Math.ceil(d / slow + (line.altitude_m - roof(id)) / VERTICAL_SPEED_MPS);
      }
      const arr = t;
      if (i < ids.length - 1) t += ROOF_DWELL_S + Math.ceil((line.altitude_m - roof(id)) / VERTICAL_SPEED_MPS);
      return { station: id, arr, dep: t };
    });
    trips.push({ id: `${lineId}-R${String(n + 1).padStart(2, '0')}`, line: lineId, direction, drone: `R-${n + 1}`, stops });
  }
  return trips;
}

function assertShape(v) {
  assert.ok(['near_miss', 'building', 'no_fly', 'layer'].includes(v.type), v.type);
  assert.ok(Array.isArray(v.trips) && v.trips.length >= 1);
  assert.equal(typeof v.t, 'number');
  for (const k of ['x', 'y', 'z']) assert.equal(typeof v.pos[k], 'number');
  assert.equal(typeof v.distance_m, 'number');
  assert.ok(v.hint.length > 20, 'hint が具体的');
}

test('平常時（手書きの路線4本・便10本）は PASS', () => {
  const r = checkPhysics(baseNetwork(), spec);
  assert.equal(r.status, 'PASS');
  assert.deepEqual(r.violations, []);
  assert.equal(r.stats.trips, 10);
  assert.ok(r.stats.samples > 1000);
});

test('ビルの迂回をやめると building で FAIL', () => {
  const net = baseNetwork();
  net.lines.find((l) => l.id === 'G').tracks.down.splice(1, 1); // 通過点を消して直進させる
  const r = checkPhysics(net, spec);
  assert.equal(r.status, 'FAIL');
  const v = r.violations.filter((x) => x.type === 'building');
  // 直進するとスクランブルスクエアとヒカリエの両方に当たる
  for (const name of ['渋谷スクランブルスクエア', '渋谷ヒカリエ']) {
    assert.deepEqual(v.filter((x) => x.object === name).map((x) => x.trips[0]).sort(), ['G-001', 'G-002'], name);
  }
  assert.match(v[0].hint, /router\.mjs/);
  v.forEach(assertShape);
});

test('飛行禁止区域（no_fly）に入ると no_fly で FAIL', () => {
  const net = baseNetwork();
  net.lines.find((l) => l.id === 'F').tracks.down.splice(2, 0, [0, 140, 2000]);
  const r = checkPhysics(net, spec);
  const v = r.violations.filter((x) => x.type === 'no_fly');
  assert.deepEqual(v.map((x) => x.trips[0]).sort(), ['F-001', 'F-002']);
  assert.match(v[0].hint, /明治神宮/);
  v.forEach(assertShape);
});

test('レイヤーから外れた高度で飛ぶと layer で FAIL', () => {
  const net = baseNetwork();
  net.lines.find((l) => l.id === 'F').altitude_m = 120; // SPEC は 140
  const r = checkPhysics(net, spec);
  const v = r.violations.filter((x) => x.type === 'layer');
  assert.equal(v.length, 3);
  assert.equal(v[0].distance_m, 20);
  v.forEach(assertShape);
});

test('50 機: 間隔が短いと near_miss で FAIL し、safeHeadway まで延ばすと PASS', () => {
  const rush = baseNetwork();
  rush.trips = tripsOn(rush, 'F', 'down', 20, 50);
  const t0 = performance.now();
  const bad = checkPhysics(rush, spec);
  const ms = performance.now() - t0;
  assert.equal(bad.status, 'FAIL');
  assert.equal(bad.stats.drones, 50);
  assert.ok(bad.stats.by_type.near_miss > 0);
  assert.ok(ms < 1000, `50 機の検査が ${Math.round(ms)}ms かかった`);
  bad.violations.forEach(assertShape);
  const v = bad.violations[0];
  assert.equal(v.type, 'near_miss');
  assert.equal(v.trips.length, 2);
  assert.ok(v.distance_m < spec.safety.min_separation_m);
  assert.match(v.hint, /発車間隔が 20 秒しかなく/);

  const need = safeHeadway(rush, 'F', 'down', { sepH: 50, cruise: 15 });
  assert.match(v.hint, new RegExp(`発車間隔が ${need} 秒以上`));
  const fixed = baseNetwork();
  fixed.trips = tripsOn(fixed, 'F', 'down', need, 50);
  const good = checkPhysics(fixed, spec);
  assert.equal(good.status, 'PASS', JSON.stringify(good.violations[0]));
});

test('同じ入力なら結果も同じ（seed 固定）', () => {
  const make = () => { const n = baseNetwork(); n.trips = tripsOn(n, 'F', 'down', 20, 50); return checkPhysics(n, spec); };
  assert.deepEqual(make(), make());
});
