// SPEC.md → app/public/network.json（生成エージェントが直したあとに必ず実行する）
import { writeFileSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { loadSpec } from './spec.mjs';
import { routeLine } from './router.mjs';
import { planTimetable } from './timetable.mjs';
import { flightStats } from './metrics.mjs';
import { applyWeather, applySunset, weatherNote } from './weather.mjs';

// KURO_MODE=od なら、路線ではなく空路グラフの上に個別の OD 便を流す（engine/od/）。出力先と形は同じ
if (process.env.KURO_MODE === 'od') {
  await import('./od/build.mjs');
  process.exit(0);
}

const specPath = new URL('../SPEC.md', import.meta.url);
const outPath = new URL('../app/public/network.json', import.meta.url);
const spec = loadSpec(specPath);
const overrides = JSON.parse(readFileSync(new URL('./overrides.json', import.meta.url), 'utf8'));

// 経路は router.mjs が SPEC から引く（ビルと no_fly を避けた複線）。便は timetable.mjs が作る
const tracksFor = (id) => routeLine(spec, id);

const stations = Object.entries(spec.stations).map(([id, s]) => ({ id, name: s.name, pos: s.pos, roof_m: s.roof_m }));
const lines = Object.entries(spec.lines).map(([id, l]) => ({
  id, name: l.name, color: l.color, operator: l.operator,
  layer: l.layer, altitude_m: spec.layers[l.layer], stations: l.stations,
  tracks: tracksFor(id),
}));
// 風と日没（SPEC に書いてあるときだけ）: 空路はそのまま、速度・運休・最終便だけを変える
const { spec: planSpec, weather } = applyWeather(spec);
const plan = planTimetable(planSpec, { stations, lines }, overrides);
const kept = applySunset(weather.suspended ? [] : plan.trips, weather.sunset_s);
const network = {
  spec_hash: createHash('sha1').update(readFileSync(specPath)).digest('hex'),
  stations,
  lines,
  through_service: (spec.through_service ?? []).map((t) => ({ from_line: t.from, to_line: t.to, hub: t.hub })),
  trips: kept.trips,
  overrides,
};
// 減速したときは、位置の計算（positionAt）が同じ巡航速度を使えるように書いておく
if (weather.slowed) network.safety = { cruise_speed_mps: weather.cruise_mps };
if (weather.wind_mps != null || weather.sunset_s != null) network.weather = { ...weather, cancelled_trips: plan.trips.length - kept.trips.length };

writeFileSync(outPath, JSON.stringify(network, null, 2) + '\n');
// 最後の1行が timeline.log に載る。全体を薄めたのではなく組み直したことを数字で言う
const t = plan.stats;
const flight = flightStats(network);
const how = t.mode === 'reserved'
  ? `予約方式（地上待機 計 ${t.ground_wait_total_s}s・最大 ${t.ground_wait_max_s}s・${t.delayed_trips} 便）`
  : 'SPEC どおり';
console.log(`network.json: 駅 ${network.stations.length}・路線 ${network.lines.length}・便 ${kept.trips.length}・機体 ${new Set(kept.trips.map((x) => x.drone)).size}・headway_s ${t.headway_s}・${how}・空中待機 ${flight.hover_s}s・毎時 ${t.trips_per_hour} 便${weatherNote(weather, plan.trips.length - kept.trips.length)}`);
