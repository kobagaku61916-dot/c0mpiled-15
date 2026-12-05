// OD モード（engine/od/）: 空路グラフの上を、個別のスタート・ゴール・出発時刻を持つ機体が飛ぶ
//   平常（低密度）PASS → 高密度で run-1 FAIL（near_miss）→ 予約方式の run-2 で PASS、を seed 固定で再現する
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadSpec } from '../engine/spec.mjs';
import { loadGraph, sampleGraph } from '../engine/od/graph.mjs';
import { planOD } from '../engine/od/plan.mjs';
import { checkPhysics } from '../engine/physics.mjs';
import { flightStats } from '../engine/metrics.mjs';
import { positionAt, tripSpan } from '../engine/trajectory.mjs';

const spec = loadSpec();
const graphJson = sampleGraph(spec);
const graph = loadGraph(graphJson, { cruise: spec.safety.cruise_speed_mps });
const run = (overrides, opts, g = graph) => {
  const plan = planOD(spec, g, overrides, opts);
  return { plan, net: { stations: [], lines: [], overrides, trips: plan.trips } };
};
const nodeAt = new Map(graphJson.nodes.map((n) => [n.id, n.pos]));

test('試験用ネットワーク: ビルと no_fly を避け、発着点がある', () => {
  assert.ok(graph.nodes.length > 500 && graph.pads.length > 50);
  for (const z of spec.no_fly) {
    if (!z.center) continue;
    assert.ok(graph.nodes.every((n) => Math.hypot(n.x - z.center[0], n.z - z.center[1]) >= z.radius_m), z.name);
  }
});

test('空路グラフの形がおかしければ、理由を言って止まる', () => {
  assert.throws(() => loadGraph({ nodes: [] }), /nodes と edges/);
  assert.throws(() => loadGraph({ nodes: [{ id: 'a', pos: [0, 0] }], edges: [] }), /pos は \[x, y, z\]/);
  assert.throws(() => loadGraph({ nodes: [{ id: 'a', pos: [0, 0, 0] }], edges: [{ from: 'a', to: 'b' }] }), /ノードが無い/);
});

test('ライフサイクル: startTime の前と endTime の後は null、その間はスタートからゴールへ動く', () => {
  const { net } = run({}, { concurrent: 8 });
  for (const trip of net.trips.slice(0, 10)) {
    const { start, end } = tripSpan(net, trip);
    assert.equal(start, trip.stops[0].dep);
    assert.equal(end, trip.stops[1].arr);
    assert.equal(positionAt(net, trip, start - 0.5), null);
    assert.equal(positionAt(net, trip, end + 0.5), null);
    const [sx, sy, sz] = nodeAt.get(trip.stops[0].station);
    const [gx, gy, gz] = nodeAt.get(trip.stops[1].station);
    assert.deepEqual(positionAt(net, trip, start), { x: sx, y: sy, z: sz });
    assert.deepEqual(positionAt(net, trip, end), { x: gx, y: gy, z: gz });
    assert.notEqual(trip.stops[0].station, trip.stops[1].station);
    assert.ok(Math.hypot(gx - sx, gz - sz) >= 800, '短すぎる便は作らない');
    // 途中で止まらない: 1秒ごとに必ず動いている
    for (let t = start; t + 1 <= end; t += 1) {
      const a = positionAt(net, trip, t);
      const b = positionAt(net, trip, t + 1);
      assert.ok(Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) > 1, `${trip.id} t=${t}`);
    }
  }
});

test('平常（同時 8 機）は最短経路のままで PASS', () => {
  const { net, plan } = run({}, { concurrent: 8 });
  assert.equal(plan.stats.mode, 'naive');
  const r = checkPhysics(net, spec);
  assert.equal(r.status, 'PASS', JSON.stringify(r.violations[0]));
});

test('高密度（同時 58 機）: run-1 は near_miss で FAIL、予約方式の run-2 は空中待機 0 で PASS', () => {
  const run1 = run({}, { concurrent: 58 });
  const r1 = checkPhysics(run1.net, spec);
  assert.equal(r1.status, 'FAIL');
  assert.ok(r1.stats.by_type.near_miss > 0);
  assert.deepEqual({ ...r1.stats.by_type, near_miss: 0 }, { near_miss: 0, building: 0, no_fly: 0, layer: 0 }, 'ぶつかる以外の違反は無い');
  assert.match(r1.violations[0].hint, /予約方式/);

  const run2 = run({ headway_s: 180 }, { concurrent: 58 });
  assert.equal(run2.plan.stats.mode, 'reserved');
  const r2 = checkPhysics(run2.net, spec);
  assert.equal(r2.status, 'PASS', JSON.stringify(r2.violations[0]));
  assert.equal(flightStats(run2.net).hover_s, 0);
  assert.equal(run2.plan.stats.drones, run1.plan.stats.drones, '機体は減らさない');
  assert.ok(run2.plan.stats.delayed_trips > 0, '出現を遅らせた機体がある');
  // スタートとゴールは run-1 と同じ（変えるのは出現時刻と経路だけ）
  assert.deepEqual(run2.net.trips.map((t) => t.stops.map((s) => s.station)), run1.net.trips.map((t) => t.stops.map((s) => s.station)));
  // 一斉に出て消えるのではなく、定常的に目標に近い数が飛んでいる
  assert.ok(run2.plan.stats.concurrent_steady >= 58 * 0.8, `定常 ${run2.plan.stats.concurrent_steady} 機`);
});

test('同時 150 機でも予約方式は PASS し、計画と検査で 3 秒以内', () => {
  const cpu0 = process.cpuUsage(); // 並列で走る他のテストに左右されないよう、このプロセスが使った CPU 時間で測る
  const { net, plan } = run({ headway_s: 180 }, { concurrent: 150 });
  const r = checkPhysics(net, spec);
  const used = process.cpuUsage(cpu0);
  const ms = (used.user + used.system) / 1000;
  assert.equal(r.status, 'PASS', JSON.stringify(r.violations[0]));
  assert.ok(plan.stats.concurrent_peak >= 120);
  assert.ok(ms < 3000, `${Math.round(ms)}ms`);
});

test('同じ SPEC・グラフ・overrides なら、毎回同じ便になる', () => {
  for (const ov of [{}, { headway_s: 180 }]) {
    assert.deepEqual(run(ov, { concurrent: 30 }).net.trips, run(ov, { concurrent: 30 }).net.trips);
  }
});

test('最小の形のグラフ: 1本道を取り合う2機は、後の機体が出現を遅らせて通る', () => {
  // 発着点 A・B から合流点 M を通って C へ。A→M と B→M は同じ長さなので、同時に出ると M でぶつかる
  const g = loadGraph({
    nodes: [
      { id: 'A', pos: [-600, 60, 1300], pad: true }, { id: 'B', pos: [-600, 60, 700], pad: true },
      { id: 'M', pos: [0, 60, 1000] }, { id: 'C', pos: [900, 60, 1000], pad: true },
    ],
    edges: [{ from: 'A', to: 'M' }, { from: 'B', to: 'M' }, { from: 'M', to: 'C' }],
  });
  const opts = { concurrent: 30, horizon: 60, minTrip: 500 };
  const naive = run({}, opts, g);
  assert.ok(naive.net.trips.every((t) => t.stops[1].station === 'C'), '行けるゴールは C だけ');
  assert.equal(checkPhysics(naive.net, spec).status, 'FAIL');
  const fixed = run({ scheduler: 'reserved' }, opts, g);
  const r = checkPhysics(fixed.net, spec);
  assert.equal(r.status, 'PASS', JSON.stringify(r.violations[0]));
  assert.ok(fixed.plan.stats.ground_wait_total_s > 0);
});

test('放射 + 環状ネットワーク（半径 4km）: 平常 PASS → 高密度 FAIL → 予約方式で PASS', async () => {
  const { radialRingGraph, RADIAL_LAYERS } = await import('../engine/od/graph.mjs');
  const json = radialRingGraph(spec);
  const g = loadGraph(json, { cruise: spec.safety.cruise_speed_mps });
  // 全域を覆う: 半径 4km の円周まで柱があり、どの高度も 150m 未満
  assert.ok(g.nodes.some((n) => Math.hypot(n.x, n.z) > 3990));
  assert.ok(g.nodes.every((n) => Math.hypot(n.x, n.z) <= 4001 && n.y < 150));
  assert.deepEqual(json.layers.map((l) => l.alt_m), RADIAL_LAYERS.map((l) => l.alt));
  // 一方通行: 同じ高度に逆向きのエッジが無い
  const has = new Set(json.edges.map((e) => `${e.from}>${e.to}`));
  const level = (id) => id.split('-')[0];
  assert.ok(json.edges.every((e) => level(e.from) !== level(e.to) || !has.has(`${e.to}>${e.from}`)));
  const opts = { minTrip: 1500 };
  assert.equal(checkPhysics(run({}, { ...opts, concurrent: 10 }, g).net, spec).status, 'PASS');
  const r1 = checkPhysics(run({}, { ...opts, concurrent: 60 }, g).net, spec);
  assert.equal(r1.status, 'FAIL');
  assert.ok(r1.stats.by_type.near_miss > 0 && r1.stats.by_type.no_fly === 0 && r1.stats.by_type.building === 0);
  const fixed = run({ headway_s: 180 }, { ...opts, concurrent: 60 }, g);
  const r2 = checkPhysics(fixed.net, spec);
  assert.equal(r2.status, 'PASS', JSON.stringify(r2.violations[0]));
  assert.equal(flightStats(fixed.net).hover_s, 0);
});

test('施設周辺の禁止区域（円）を OD モードにだけ足す: 空路は区域を避け、ゲートは network.no_fly も検査する', async () => {
  const { radialRingGraph } = await import('../engine/od/graph.mjs');
  // てったさんの空域メッシュにある施設の形（渋谷駅原点のメートル + 半径）
  const zones = [
    { name: '施設A（仮）', center: [2166.8, 591.6], radius_m: 1100 },
    { name: '施設B（仮）', center: [-1562, -1541], radius_m: 1250 },
    { name: '施設C（仮）', center: [2041.4, 2040.2], radius_m: 1500 },
  ];
  const plain = loadGraph(radialRingGraph(spec), { cruise: 15 });
  const avoid = loadGraph(radialRingGraph({ ...spec, no_fly: [...spec.no_fly, ...zones] }), { cruise: 15 });
  assert.ok(avoid.nodes.length < plain.nodes.length);
  for (const z of zones) assert.ok(avoid.nodes.every((n) => Math.hypot(n.x - z.center[0], n.z - z.center[1]) >= z.radius_m), z.name);
  const opts = { concurrent: 60, minTrip: 1500 };
  // 区域を知らずに作った空路を飛ぶと、network.no_fly を見るゲートが no_fly で落とす
  const stale = run({ headway_s: 180 }, opts, plain);
  const bad = checkPhysics({ ...stale.net, no_fly: zones }, spec);
  assert.equal(bad.status, 'FAIL');
  assert.ok(bad.stats.by_type.no_fly > 0 && bad.stats.by_type.near_miss === 0);
  assert.equal(checkPhysics(stale.net, spec).status, 'PASS', 'SPEC の区域だけなら通る（4 路線のモードには影響しない）');
  // 区域を避けた空路なら、高密度でも予約方式で PASS
  const ok = run({ headway_s: 180 }, opts, avoid);
  const r = checkPhysics({ ...ok.net, no_fly: zones }, spec);
  assert.equal(r.status, 'PASS', JSON.stringify(r.violations[0]));
  assert.equal(checkPhysics({ ...run({}, opts, avoid).net, no_fly: zones }, spec).status, 'FAIL', 'run-1 は near_miss で落ちる');
});
