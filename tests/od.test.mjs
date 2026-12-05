// OD mode: aircraft follow the graph with individual origins, destinations and departure times.
//   Reproduce normal PASS, dense initial FAIL, and reserved PASS with a fixed seed.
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

test('Sample network: avoids buildings and no-fly zones and includes attachment points', () => {
  assert.ok(graph.nodes.length > 500 && graph.pads.length > 50);
  for (const z of spec.no_fly) {
    if (!z.center) continue;
    assert.ok(graph.nodes.every((n) => Math.hypot(n.x - z.center[0], n.z - z.center[1]) >= z.radius_m), z.name);
  }
});

test('Invalid graph schemas fail with an explanation', () => {
  assert.throws(() => loadGraph({ nodes: [] }), /nodes and edges/);
  assert.throws(() => loadGraph({ nodes: [{ id: 'a', pos: [0, 0] }], edges: [] }), /pos must be \[x, y, z\]/);
  assert.throws(() => loadGraph({ nodes: [{ id: 'a', pos: [0, 0, 0] }], edges: [{ from: 'a', to: 'b' }] }), /missing node/);
});

test('Lifecycle: null outside the time span, moving from origin to destination within it', () => {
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
    assert.ok(Math.hypot(gx - sx, gz - sz) >= 800, 'Do not generate trips below the minimum distance');
    // No airborne stops: position changes at every one-second sample.
    for (let t = start; t + 1 <= end; t += 1) {
      const a = positionAt(net, trip, t);
      const b = positionAt(net, trip, t + 1);
      assert.ok(Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) > 1, `${trip.id} t=${t}`);
    }
  }
});

test('Normal scenario with concurrent target 8 PASSES using initial shortest paths', () => {
  const { net, plan } = run({}, { concurrent: 8 });
  assert.equal(plan.stats.mode, 'naive');
  const r = checkPhysics(net, spec);
  assert.equal(r.status, 'PASS', JSON.stringify(r.violations[0]));
});

test('Dense scenario with target 58: initial near misses FAIL; reservations PASS without hovering', () => {
  const run1 = run({}, { concurrent: 58 });
  const r1 = checkPhysics(run1.net, spec);
  assert.equal(r1.status, 'FAIL');
  assert.ok(r1.stats.by_type.near_miss > 0);
  assert.deepEqual({ ...r1.stats.by_type, near_miss: 0 }, { near_miss: 0, building: 0, no_fly: 0, layer: 0 }, 'No violation types other than near misses');
  assert.match(r1.violations[0].hint, /reservation mode/);

  const run2 = run({ headway_s: 180 }, { concurrent: 58 });
  assert.equal(run2.plan.stats.mode, 'reserved');
  const r2 = checkPhysics(run2.net, spec);
  assert.equal(r2.status, 'PASS', JSON.stringify(r2.violations[0]));
  assert.equal(flightStats(run2.net).hover_s, 0);
  assert.equal(run2.plan.stats.drones, run1.plan.stats.drones, 'Retain the same number of aircraft');
  assert.ok(run2.plan.stats.delayed_trips > 0, 'Some aircraft have delayed departures');
  // Keep initial origins and destinations; only departure times and paths may change.
  assert.deepEqual(run2.net.trips.map((t) => t.stops.map((s) => s.station)), run1.net.trips.map((t) => t.stops.map((s) => s.station)));
  // Maintain near-target steady concurrency rather than a single simultaneous burst.
  assert.ok(run2.plan.stats.concurrent_steady >= 58 * 0.8, `steady concurrency: ${run2.plan.stats.concurrent_steady} aircraft`);
});

test('Concurrent target 150: reservations PASS within 3 seconds of planning and checking', () => {
  const cpu0 = process.cpuUsage(); // Measure this process CPU time to limit interference from parallel tests.
  const { net, plan } = run({ headway_s: 180 }, { concurrent: 150 });
  const r = checkPhysics(net, spec);
  const used = process.cpuUsage(cpu0);
  const ms = (used.user + used.system) / 1000;
  assert.equal(r.status, 'PASS', JSON.stringify(r.violations[0]));
  assert.ok(plan.stats.concurrent_peak >= 120);
  assert.ok(ms < 3000, `${Math.round(ms)}ms`);
});

test('Matching SPEC, graph and overrides produce identical trips', () => {
  for (const ov of [{}, { headway_s: 180 }]) {
    assert.deepEqual(run(ov, { concurrent: 30 }).net.trips, run(ov, { concurrent: 30 }).net.trips);
  }
});

test('Minimal graph: the second aircraft delays departure to share one corridor', () => {
  // Equal-length paths from A and B meet at M before C; simultaneous departures conflict at M.
  const g = loadGraph({
    nodes: [
      { id: 'A', pos: [-600, 60, 1300], pad: true }, { id: 'B', pos: [-600, 60, 700], pad: true },
      { id: 'M', pos: [0, 60, 1000] }, { id: 'C', pos: [900, 60, 1000], pad: true },
    ],
    edges: [{ from: 'A', to: 'M' }, { from: 'B', to: 'M' }, { from: 'M', to: 'C' }],
  });
  const opts = { concurrent: 30, horizon: 60, minTrip: 500 };
  const naive = run({}, opts, g);
  assert.ok(naive.net.trips.every((t) => t.stops[1].station === 'C'), 'C is the only reachable destination');
  assert.equal(checkPhysics(naive.net, spec).status, 'FAIL');
  const fixed = run({ scheduler: 'reserved' }, opts, g);
  const r = checkPhysics(fixed.net, spec);
  assert.equal(r.status, 'PASS', JSON.stringify(r.violations[0]));
  assert.ok(fixed.plan.stats.ground_wait_total_s > 0);
});

test('Radial-ring network, 4 km radius: normal PASS, dense FAIL, reserved PASS', async () => {
  const { radialRingGraph, RADIAL_LAYERS } = await import('../engine/od/graph.mjs');
  const json = radialRingGraph(spec);
  const g = loadGraph(json, { cruise: spec.safety.cruise_speed_mps });
  // Cover the 4 km radius with columns; all model layers are below 150 m.
  assert.ok(g.nodes.some((n) => Math.hypot(n.x, n.z) > 3990));
  assert.ok(g.nodes.every((n) => Math.hypot(n.x, n.z) <= 4001 && n.y < 150));
  assert.deepEqual(json.layers.map((l) => l.alt_m), RADIAL_LAYERS.map((l) => l.alt));
  // One-way topology: no reverse edge on the same layer.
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

test('Additional OD facility circles: graph avoids zones and gate checks network.no_fly', async () => {
  const { radialRingGraph } = await import('../engine/od/graph.mjs');
  // Facility-style circles in metres from the Shibuya origin, with a radius.
  const zones = [
    { name: 'Hypothetical facility A', center: [2166.8, 591.6], radius_m: 1100 },
    { name: 'Hypothetical facility B', center: [-1562, -1541], radius_m: 1250 },
    { name: 'Hypothetical facility C', center: [2041.4, 2040.2], radius_m: 1500 },
  ];
  const plain = loadGraph(radialRingGraph(spec), { cruise: 15 });
  const avoid = loadGraph(radialRingGraph({ ...spec, no_fly: [...spec.no_fly, ...zones] }), { cruise: 15 });
  assert.ok(avoid.nodes.length < plain.nodes.length);
  for (const z of zones) assert.ok(avoid.nodes.every((n) => Math.hypot(n.x - z.center[0], n.z - z.center[1]) >= z.radius_m), z.name);
  const opts = { concurrent: 60, minTrip: 1500 };
  // The gate rejects paths generated without the additional network.no_fly zones.
  const stale = run({ headway_s: 180 }, opts, plain);
  const bad = checkPhysics({ ...stale.net, no_fly: zones }, spec);
  assert.equal(bad.status, 'FAIL');
  assert.ok(bad.stats.by_type.no_fly > 0 && bad.stats.by_type.near_miss === 0);
  assert.equal(checkPhysics(stale.net, spec).status, 'PASS', 'Passes when only SPEC zones apply');
  // Dense reserved scheduling passes when the graph avoids the zones.
  const ok = run({ headway_s: 180 }, opts, avoid);
  const r = checkPhysics({ ...ok.net, no_fly: zones }, spec);
  assert.equal(r.status, 'PASS', JSON.stringify(r.violations[0]));
  assert.equal(checkPhysics({ ...run({}, opts, avoid).net, no_fly: zones }, spec).status, 'FAIL', 'Initial run fails on near misses');
});
