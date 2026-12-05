// SPEC.md → app/public/network.json（生成エージェントが直したあとに必ず実行する）
import { writeFileSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { loadSpec } from './spec.mjs';
import { routeLine } from './router.mjs';
import { planTimetable } from './timetable.mjs';
import { flightStats } from './metrics.mjs';

const specPath = new URL('../SPEC.md', import.meta.url);
const outPath = new URL('../app/public/network.json', import.meta.url);
const spec = loadSpec(specPath);
const overrides = JSON.parse(readFileSync(new URL('./overrides.json', import.meta.url), 'utf8'));

// router.mjs ができるまでは、手書きの経路を使う（便は timetable.mjs が SPEC から作る）
const handwritten = JSON.parse(readFileSync(new URL('../tests/fixtures/network.handwritten.json', import.meta.url), 'utf8'));
function tracksFor(id) {
  try {
    return routeLine(spec, id);
  } catch (e) {
    if (!String(e.message).startsWith('TODO')) throw e;
    return handwritten.lines.find((l) => l.id === id)?.tracks ?? { down: [], up: [] };
  }
}

const stations = Object.entries(spec.stations).map(([id, s]) => ({ id, name: s.name, pos: s.pos, roof_m: s.roof_m }));
const lines = Object.entries(spec.lines).map(([id, l]) => ({
  id, name: l.name, color: l.color, operator: l.operator,
  layer: l.layer, altitude_m: spec.layers[l.layer], stations: l.stations,
  tracks: tracksFor(id),
}));
const plan = planTimetable(spec, { stations, lines }, overrides);
const network = {
  spec_hash: createHash('sha1').update(readFileSync(specPath)).digest('hex'),
  stations,
  lines,
  through_service: (spec.through_service ?? []).map((t) => ({ from_line: t.from, to_line: t.to, hub: t.hub })),
  trips: plan.trips,
  overrides,
};

writeFileSync(outPath, JSON.stringify(network, null, 2) + '\n');
// 最後の1行が timeline.log に載る。全体を薄めたのではなく組み直したことを数字で言う
const t = plan.stats;
const flight = flightStats(network);
const how = t.mode === 'reserved'
  ? `予約方式（地上待機 計 ${t.ground_wait_total_s}s・最大 ${t.ground_wait_max_s}s・${t.delayed_trips} 便）`
  : 'SPEC どおり';
console.log(`network.json: 駅 ${network.stations.length}・路線 ${network.lines.length}・便 ${t.trips}・機体 ${t.drones}・headway_s ${t.headway_s}・${how}・空中待機 ${flight.hover_s}s・毎時 ${t.trips_per_hour} 便`);
