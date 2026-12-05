// ダイヤ作り（engine/timetable.mjs）: 平常 PASS → ラッシュ FAIL → 運転間隔を延ばして PASS を seed 固定で再現する
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadSpec } from '../engine/spec.mjs';
import { planTimetable, THROUGH_TRANSFER_S } from '../engine/timetable.mjs';
import { flightStats } from '../engine/metrics.mjs';
import { checkPhysics } from '../engine/physics.mjs';
import { positionAt } from '../engine/trajectory.mjs';

const hw = JSON.parse(readFileSync(new URL('./fixtures/network.handwritten.json', import.meta.url), 'utf8'));

// SPEC の駅と手書きの経路（空路は固定）に、作ったダイヤを載せた network
function build({ rush, headway } = {}) {
  const spec = loadSpec();
  delete spec.chaos.rush_hour_drones; // SPEC.md でデモ用の行が有効になっていても、テストは自分で決める
  if (rush) spec.chaos.rush_hour_drones = rush;
  const overrides = headway ? { headway_s: headway } : {};
  const stations = Object.entries(spec.stations).map(([id, s]) => ({ id, name: s.name, pos: s.pos, roof_m: s.roof_m }));
  const lines = structuredClone(hw.lines).map((l) => ({ ...l, stations: spec.lines[l.id].stations, altitude_m: spec.layers[spec.lines[l.id].layer] }));
  const plan = planTimetable(spec, { stations, lines }, overrides);
  return { spec, plan, net: { stations, lines, overrides, trips: plan.trips } };
}
const onTrack = (net, line, direction) => net.trips.filter((t) => t.line === line && t.direction === direction);

test('平常時: 1方向 4 本を 120 秒おきに出し、物理ゲートは PASS', () => {
  const { spec, net } = build();
  assert.equal(net.trips.length, 4 * 2 * spec.service.trips_per_track);
  for (const l of net.lines) {
    for (const dir of ['down', 'up']) {
      const list = onTrack(net, l.id, dir);
      assert.equal(list.length, 4, `${l.id} ${dir}`);
      for (let k = 1; k < list.length; k++) {
        assert.equal(list[k].stops[0].arr - list[k - 1].stops[0].arr, 120, `${l.id} ${dir} の間隔`);
      }
    }
  }
  assert.equal(new Set(net.trips.map((t) => t.id)).size, net.trips.length, '便 ID が重ならない');
  const r = checkPhysics(net, spec);
  assert.equal(r.status, 'PASS', JSON.stringify(r.violations[0]));
});

test('時刻は整数で前へ進み、最遅機でも定時に着ける', () => {
  const { spec, net } = build();
  const slow = spec.safety.cruise_speed_mps * (1 - spec.chaos.gust.speed_var);
  for (const trip of net.trips) {
    let prev = -Infinity;
    for (const s of trip.stops) {
      assert.ok(Number.isInteger(s.arr) && Number.isInteger(s.dep), trip.id);
      assert.ok(s.arr >= prev && s.dep >= s.arr, trip.id);
      prev = s.dep;
    }
    // 巡航中の速さが最遅機の速さを超えない = ダイヤが最遅機に無理をさせていない
    for (let i = 0; i + 1 < trip.stops.length; i++) {
      const t0 = trip.stops[i].dep;
      const a = positionAt(net, trip, t0 + 1);
      const b = positionAt(net, trip, t0 + 2);
      const v = Math.hypot(b.x - a.x, b.z - a.z);
      assert.ok(v >= slow - 1e-6, `${trip.id} 区間 ${i}: ${v} m/s`);
    }
  }
});

test('直通: G 線で渋谷に着いた機体が、そのまま T 線の便になる', () => {
  const { net } = build();
  const through = net.trips.filter((t) => t.through_from);
  assert.equal(through.length, 4);
  for (const t of through) {
    const from = net.trips.find((x) => x.id === t.through_from);
    assert.equal(from.line, 'G');
    assert.equal(t.line, 'T');
    assert.equal(t.drone, from.drone);
    assert.equal(from.stops.at(-1).station, 'SBY');
    assert.equal(t.stops[0].station, 'SBY');
    assert.equal(t.stops[0].arr, from.stops.at(-1).arr + THROUGH_TRANSFER_S);
  }
});

test('ラッシュ 50 機を足すと near_miss で FAIL し、hint は headway_s を何秒にするかを言う', () => {
  const normal = build();
  const { spec, net } = build({ rush: 50 });
  const drones = (n) => new Set(n.trips.map((t) => t.drone)).size;
  assert.equal(drones(net), drones(normal.net) + 50);
  const t0 = performance.now();
  const r = checkPhysics(net, spec);
  assert.ok(performance.now() - t0 < 1000, '検査は 1 秒以内');
  assert.equal(r.status, 'FAIL');
  assert.ok(r.violations.every((v) => v.type === 'near_miss'), '空路は変えていないので near_miss だけ');
  assert.match(r.violations[0].hint, /headway_s を 120 → \d+ 秒以上/);
  assert.ok(r.stats.suggested_headway_s > 120);
});

test('修復: overrides に headway_s が書かれると予約方式になり、必ず PASS する', () => {
  assert.equal(build({ rush: 50 }).plan.stats.mode, 'naive');
  const bad = build({ rush: 50 });
  const suggested = checkPhysics(bad.net, bad.spec).stats.suggested_headway_s;
  // fallback の 180 秒でも、hint の値でも、延ばし足りない 60 秒でも通る（足りないぶんは地上で待たせる）
  for (const headway of [60, 180, suggested]) {
    const { spec, net, plan } = build({ rush: 50, headway });
    assert.equal(plan.stats.mode, 'reserved');
    const r = checkPhysics(net, spec);
    assert.equal(r.status, 'PASS', `headway_s ${headway}: ${JSON.stringify(r.violations[0])}`);
    assert.equal(r.stats.headway_s, headway);
    assert.equal(flightStats(net).hover_s, 0, '空中待機 0 秒');
    assert.equal(new Set(net.trips.map((t) => t.drone)).size, 78, '便は減らさない');
  }
});

test('予約方式: 同じ線路の発車間隔は「追いつかない間隔」以上で、待つのは始発の屋上だけ', () => {
  const { net, plan } = build({ rush: 50, headway: 180 });
  assert.ok(plan.stats.ground_wait_total_s > 0);
  for (const l of net.lines) {
    for (const dir of ['down', 'up']) {
      const list = onTrack(net, l.id, dir);
      const gap = plan.stats.min_gap_s[`${l.id}|${dir}`];
      for (let k = 1; k < list.length; k++) {
        assert.ok(list[k].stops[0].arr - list[k - 1].stops[0].arr >= gap, `${l.id} ${dir} ${k}`);
        // 途中駅の停車時間はどの便も同じ = 途中では待たせていない
        assert.deepEqual(list[k].stops.map((s) => s.dep - s.arr), list[0].stops.map((s) => s.dep - s.arr));
      }
    }
  }
});

test('高密度: 200 機・400 機でも予約方式は PASS し、ダイヤ生成と検査で 1 秒以内', () => {
  for (const rush of [170, 370]) {
    const t0 = performance.now();
    const { spec, net, plan } = build({ rush, headway: 180 });
    const r = checkPhysics(net, spec);
    const ms = performance.now() - t0;
    assert.equal(r.status, 'PASS', `${rush}: ${JSON.stringify(r.violations[0])}`);
    assert.equal(plan.stats.drones, rush + 28);
    assert.ok(ms < 1000, `${rush} 機で ${Math.round(ms)}ms`);
  }
});

test('同じ SPEC と overrides なら、ダイヤも検査結果も毎回同じ', () => {
  for (const opt of [{ rush: 50 }, { rush: 50, headway: 180 }]) {
    const a = build(opt);
    const b = build(opt);
    assert.deepEqual(a.net.trips, b.net.trips);
    assert.deepEqual(checkPhysics(a.net, a.spec), checkPhysics(b.net, b.spec));
  }
});
