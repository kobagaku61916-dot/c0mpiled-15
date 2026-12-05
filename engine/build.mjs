// SPEC.md → app/public/network.json（生成エージェントが直したあとに必ず実行する）
import { writeFileSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { loadSpec } from './spec.mjs';
import { routeLine } from './router.mjs';
import { makeTrips } from './timetable.mjs';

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
const network = {
  spec_hash: createHash('sha1').update(readFileSync(specPath)).digest('hex'),
  stations,
  lines,
  through_service: (spec.through_service ?? []).map((t) => ({ from_line: t.from, to_line: t.to, hub: t.hub })),
  trips: makeTrips(spec, { stations, lines }, overrides),
  overrides,
};

writeFileSync(outPath, JSON.stringify(network, null, 2) + '\n');
const droneCount = new Set(network.trips.map((t) => t.drone)).size;
const headway = overrides.headway_s ?? spec.service.headway_s;
console.log(`network.json: 駅 ${network.stations.length}・路線 ${network.lines.length}・便 ${network.trips.length}・機体 ${droneCount}・headway_s ${headway}`);
