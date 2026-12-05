// ビルド（gakuさん）: SPEC.md + 空路グラフ → app/public/network.json
// 使い方: node engine/build.mjs（npm run build）。工場ラインは npm run factory
// 空路グラフは app/public/airways.json（てったさんの出力）。無ければこちらで作り、airways.sample.json に書き出す:
//   既定は、てったさんの車道上空の経路（app/public/airspace-expanded/road-routes.json）から変換したグラフ（KURO_GRAPH=roads）。
//   KURO_GRAPH=radial で放射 + 環状（半径 4km）、KURO_GRAPH=grid で碁盤目（同じ範囲・500m 間隔）。
//   車道のグラフは 60m / 100m / 140m の3層（road-route-altitudes.json と road-route-ramps.json があるとき。KURO_LAYERS=1 で 100m の1層だけ）。
//   発着点はすべて 100m にあり、東向きの便は 60m、西向きの便は 140m へ斜めに移って巡航する。密度は ROADS_* の値を使う。
// 禁止区域: SPEC の no_fly に加えて、app/public/airspace/manifest.json（てったさんの空域メッシュ）の施設周辺の円を
//           足す（KURO_GRAPH=radial / grid のとき）。足した区域は network.json の no_fly に書き、物理ゲートも同じ区域を検査する。
//           SPEC.md には反映しない。円は未検証の概略（代表点 + 仮定の半径）。
// 密度: 平常時は同時 NORMAL_CONCURRENT 機。SPEC の chaos.rush_hour_drones があれば、そのぶん同時機体数を足す。
//       SPEC に od: { concurrent, horizon_s, min_trip_m } があればそちらを使う（無くてもよい）。
import { writeFileSync, readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { loadSpec } from '../spec.mjs';
import { flightStats } from '../metrics.mjs';
import { loadGraph, sampleGraph, radialRingGraph } from './graph.mjs';
import { planOD } from './plan.mjs';
import { applyWeather, applySunset, weatherNote } from '../weather.mjs';
import { roadGraph, officialZones } from './roads.mjs';

export const NORMAL_CONCURRENT = 10;
const MIN_TRIP_M = 1500; // これより近いスタートとゴールの組は作らない
// 車道のグラフ用: 平常時の同時機体数、ラッシュの rush_hour_drones のうち同時に飛ばす割合、短すぎる便の下限
// 平常時の同時機体数は、素直組みのままで物理ゲートを通る密度にしてある（経路データが変わったら測り直す）。
// ラッシュ時は ROADS_RUSH_BASE + rush_hour_drones × ROADS_RUSH_SHARE 機を同時に飛ばす
export const ROADS_NORMAL_CONCURRENT = 2;
export const ROADS_RUSH_BASE = 3;
export const ROADS_RUSH_SHARE = 0.4;
const ROADS_MIN_TRIP_M = 1200;
const COLORS = ['#14a89a', '#e0961f', '#7464e8', '#e04f86', '#4c9be8', '#8fbf3f'];
// 車道の3層は、便がいなくても凡例と空路の線に出す。色と呼び名は高度で固定する
const ROAD_LAYERS = { 60: { color: '#14a89a', name: 'eastbound cruise' }, 100: { color: '#7464e8', name: 'ports and short hops' }, 140: { color: '#e0961f', name: 'westbound cruise' } };

const specPath = new URL('../../SPEC.md', import.meta.url);
const outPath = new URL('../../app/public/network.json', import.meta.url);
const graphPath = new URL('../../app/public/airways.json', import.meta.url);
const samplePath = new URL('../../app/public/airways.sample.json', import.meta.url);
const spec = loadSpec(specPath);
const overrides = JSON.parse(readFileSync(new URL('../overrides.json', import.meta.url), 'utf8'));

const roadsDir = new URL('../../app/public/airspace-expanded/', import.meta.url);
const facilityPath = new URL('../../app/public/airspace/manifest.json', import.meta.url);
const readJson = (url) => JSON.parse(readFileSync(url, 'utf8'));
const hasRoads = existsSync(new URL('road-routes.json', roadsDir));
const kind = existsSync(graphPath) ? 'file' : process.env.KURO_GRAPH ?? (hasRoads ? 'roads' : 'radial');

let graphFile = 'airways.json';
let graphJson;
let extraZones = []; // SPEC には無い、OD モードだけの禁止区域（network.json の no_fly に書き、物理ゲートも検査する）
if (kind === 'file') {
  graphJson = readJson(graphPath);
} else if (kind === 'roads') {
  // 車道上空の経路。公式参考区域（多角形）は元の経路がすでに避けているので、検査用に network.json へ書く
  const routes = readJson(new URL('road-routes.json', roadsDir));
  // 60m / 140m の層と、層の間を斜めにつなぐ経路があれば足す（3層）
  const optional = (f) => (existsSync(new URL(f, roadsDir)) ? readJson(new URL(f, roadsDir)) : null);
  graphJson = roadGraph(routes, readJson(new URL('road-ports.json', roadsDir)), spec, {
    altitudes: process.env.KURO_LAYERS === '1' ? null : optional('road-route-altitudes.json'),
    ramps: process.env.KURO_LAYERS === '1' ? null : optional('road-route-ramps.json'),
  });
  extraZones = officialZones(readJson(new URL('official-zones.geojson', roadsDir)), routes.coordinate_system);
  graphFile = 'airways.sample.json';
} else {
  // こちらで作る空路。施設周辺の概略の円（てったさんの空域メッシュ）を避けて作る
  extraZones = existsSync(facilityPath)
    ? (readJson(facilityPath).facilities ?? [])
      .filter((f) => Number.isFinite(f.x) && Number.isFinite(f.z) && Number.isFinite(f.radius_m))
      .map((f) => ({ name: f.name, center: [f.x, f.z], radius_m: f.radius_m }))
    : [];
  const odSpec = { ...spec, no_fly: [...(spec.no_fly ?? []), ...extraZones] };
  graphJson = kind === 'grid' ? sampleGraph(odSpec, { half: 4000, pitch: 500, radius: 4000 }) : radialRingGraph(odSpec);
  graphFile = 'airways.sample.json';
}
if (kind !== 'file') writeFileSync(samplePath, JSON.stringify(graphJson) + '\n');
const { spec: planSpec, weather } = applyWeather(spec); // 風で減速するときは、グラフの所要時間ごと遅くする
const graph = loadGraph(graphJson, { cruise: planSpec.safety.cruise_speed_mps });

const rush = Number.isFinite(spec.chaos?.rush_hour_drones) ? spec.chaos.rush_hour_drones : 0;
const plan = planOD(planSpec, graph, overrides, {
  concurrent: spec.od?.concurrent ?? (kind === 'roads' ? (rush > 0 ? ROADS_RUSH_BASE + Math.round(rush * ROADS_RUSH_SHARE) : ROADS_NORMAL_CONCURRENT) : NORMAL_CONCURRENT + rush),
  horizon: spec.od?.horizon_s,
  minTrip: spec.od?.min_trip_m ?? (kind === 'roads' ? ROADS_MIN_TRIP_M : MIN_TRIP_M),
});
const kept = applySunset(weather.suspended ? [] : plan.trips, weather.sunset_s);
const cancelled = plan.trips.length - kept.trips.length;

// 色分け用の「路線」= 水平に飛ぶ高度ごとに1本（線路は持たない。空路そのものは graph を見る）
const alts = [...new Set([...graph.layers, ...kept.trips.map((t) => Number(t.line.slice(1)))])].sort((a, b) => a - b);
const lines = alts.map((alt, i) => ({ id: `L${alt}`, name: (kind === 'roads' && ROAD_LAYERS[alt]?.name) || `${alt}m layer`, color: (kind === 'roads' && ROAD_LAYERS[alt]?.color) || COLORS[i % COLORS.length], operator: 'OD', layer: null, altitude_m: alt, stations: [], tracks: { down: [], up: [] } }));

const network = {
  spec_hash: createHash('sha1').update(readFileSync(specPath)).digest('hex'),
  mode: 'od',
  graph: { kind, file: graphFile, nodes: graph.nodes.length, edges: graph.edgeCount },
  no_fly: extraZones, // SPEC には無い、OD モードだけの禁止区域（物理ゲートが SPEC のぶんと合わせて検査する）
  stations: [],
  lines,
  through_service: [],
  trips: kept.trips,
  overrides,
};
if (weather.wind_mps != null || weather.sunset_s != null) network.weather = { ...weather, cancelled_trips: cancelled };
writeFileSync(outPath, JSON.stringify(network) + '\n');

const t = plan.stats;
const flight = flightStats(network);
const how = t.mode === 'reserved'
  ? `予約方式（出現待ち 計 ${t.ground_wait_total_s}s・最大 ${t.ground_wait_max_s}s・${t.delayed_trips} 機、別経路 ${t.rerouted_trips} 機）`
  : '最短経路・希望時刻のまま';
console.log(`network.json: OD モード（${kind}）・禁止区域 ${(spec.no_fly ?? []).length + extraZones.length}・ノード ${graph.nodes.length}・エッジ ${graph.edgeCount}・機体 ${kept.trips.length}・同時 ${t.concurrent_steady} 機（最大 ${t.concurrent_peak}）・${how}・空中待機 ${flight.hover_s}s・毎時 ${t.trips_per_hour} 便${weatherNote(weather, cancelled)}`);
