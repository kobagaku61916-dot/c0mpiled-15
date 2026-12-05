// 車道上空の経路（てったさん）→ OD モードの空路グラフへの変換の検証
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { roadGraph, officialZones } from '../engine/od/roads.mjs';
import { loadGraph } from '../engine/od/graph.mjs';
import { planOD } from '../engine/od/plan.mjs';
import { loadSpec } from '../engine/spec.mjs';
import { checkPhysics } from '../engine/physics.mjs';

const routes = {
  routes: [
    { status: 'success', points: [[0, 100, 1000], [200, 100, 1000], [400, 100, 1000]] },
    { status: 'success', points: [[200, 100, 1000], [200, 100, 1200]] }, // 途中の点を共有する
    { status: 'failed', points: [[0, 100, 1000], [0, 100, 2000]] },
  ],
};
const ports = { ports: [{ id: 'P-A', route_attach_position: [0, 100, 1000] }, { id: 'P-B', route_attach_position: [400, 100, 1000] }, { id: 'P-X', route_attach_position: [9, 9, 9] }] };

test('roadGraph: 成功した経路だけを有向エッジにし、同じ点は1つのノードにまとめる', () => {
  const g = roadGraph(routes, ports);
  assert.equal(g.kind, 'kuro-airway-graph');
  assert.equal(g.nodes.length, 4);
  assert.equal(g.edges.length, 3);
  assert.deepEqual(g.nodes.filter((n) => n.pad).map((n) => n.id).sort(), ['P-A', 'P-B']); // 経路に無い接続点は pad にしない
  assert.ok(g.edges.some((e) => e.from === 'P-A'));
  assert.ok(!g.edges.some((e) => e.to === 'P-A'), '逆向きのエッジは足さない');
  loadGraph(g); // 読み込める形であること
});

test('roadGraph: SPEC の no_fly にかかるエッジを捨てる', () => {
  const spec = { safety: { building_clearance_m: 30 }, buildings: [], no_fly: [{ name: 'Z', center: [300, 1000], radius_m: 50 }] };
  const g = roadGraph(routes, ports, spec);
  assert.equal(g.dropped_edges, 1);
  assert.ok(!g.nodes.some((n) => n.id === 'P-B'));
});

test('officialZones: 緯度経度の多角形を、渋谷駅が原点のメートルに直す', () => {
  const coord = { origin_lat: 35.658, origin_lon: 139.7016, kx: 90000, kz: 111000 };
  const gj = { features: [{ properties: { facility_name: 'F', zone_type: 'red' }, geometry: { type: 'Polygon', coordinates: [[[139.7016, 35.658], [139.7026, 35.658], [139.7026, 35.659], [139.7016, 35.658]]] } }] };
  const [z] = officialZones(gj, coord);
  assert.equal(z.name, 'F');
  assert.deepEqual(z.polygon, [[0, 0], [90, 0], [90, 111]]);
});

const dir = new URL('../app/public/airspace-expanded/', import.meta.url);
test('実データ: 変換したグラフは区域・ビルの違反が無く、予約方式でニアミス 0', { skip: !existsSync(new URL('road-routes.json', dir)) }, () => {
  const read = (f) => JSON.parse(readFileSync(new URL(f, dir), 'utf8'));
  const spec = loadSpec();
  const r = read('road-routes.json');
  const g = roadGraph(r, read('road-ports.json'), spec);
  const zones = officialZones(read('official-zones.geojson'), r.coordinate_system);
  assert.ok(g.nodes.length > 1000 && zones.length > 10);
  const { trips } = planOD(spec, loadGraph(g, { cruise: spec.safety.cruise_speed_mps }), { headway_s: 180 }, { concurrent: 8, horizon: 300, minTrip: 1200 });
  assert.ok(trips.length > 5);
  const res = checkPhysics({ stations: [], lines: [], trips, no_fly: zones }, spec);
  assert.deepEqual(res.violations, []);
});

test('roadGraph: 60m / 140m の層と斜めの経路を足すと、エッジに layer が付く', () => {
  const altitudes = { routes: [
    { status: 'success', altitude_m: 60, points: [[0, 60, 1000], [400, 60, 1000]] },
    { status: 'success', altitude_m: 100, points: [[0, 100, 5000], [400, 100, 5000]] }, // 100m は主経路と同じなので読まない
  ] };
  const ramps = { routes: [{ status: 'success', cruise_altitude_m: 60, points: [[0, 100, 1000], [400, 60, 1000]] }] };
  const g = roadGraph(routes, ports, null, { altitudes, ramps });
  assert.deepEqual(g.layers, [60, 100]);
  assert.equal(g.edges.filter((e) => e.layer === 60).length, 2);
  assert.ok(!g.nodes.some((n) => n.pos[2] === 5000));
  assert.equal(loadGraph(g).out.flat().filter((e) => e.layer === 60).length, 2);
});

test('planOD: 層が複数あると、東向きは低い層・西向きは高い層を巡航し、予約方式でニアミス 0', () => {
  // 東西 2km の道を 60m / 100m / 140m の3層に。発着点は 100m の両端。端から 400m で斜めに上り下りする
  const xs = [0, 400, 800, 1200, 1600, 2000];
  const nodes = [];
  const edges = [];
  for (const y of [60, 100, 140]) {
    xs.forEach((x, i) => {
      nodes.push({ id: `${y}-${i}`, pos: [x, y, 3000], pad: y === 100 && (i === 0 || i === 5) });
      if (i > 0) edges.push({ from: `${y}-${i - 1}`, to: `${y}-${i}`, layer: y }, { from: `${y}-${i}`, to: `${y}-${i - 1}`, layer: y });
    });
  }
  for (const y of [60, 140]) {
    edges.push({ from: '100-0', to: `${y}-1`, layer: y }, { from: `${y}-4`, to: '100-5', layer: y }, { from: '100-5', to: `${y}-4`, layer: y }, { from: `${y}-1`, to: '100-0', layer: y });
  }
  const spec = loadSpec();
  const graph = loadGraph({ kind: 'kuro-airway-graph', version: 1, layers: [60, 100, 140], nodes, edges }, { cruise: spec.safety.cruise_speed_mps });
  const { trips } = planOD(spec, graph, { headway_s: 180 }, { concurrent: 6, horizon: 300, minTrip: 1000 });
  assert.ok(trips.length > 5);
  for (const t of trips) {
    const east = t.path.at(-1)[0] > t.path[0][0];
    assert.equal(t.line, east ? 'L60' : 'L140', `${t.id} の層`);
  }
  assert.deepEqual(checkPhysics({ stations: [], lines: [], trips }, spec).violations, []);
});
