// SPEC.md → app/public/network.json（生成エージェントが直したあとに必ず実行する）
import { writeFileSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { loadSpec } from './spec.mjs';

const specPath = new URL('../SPEC.md', import.meta.url);
const outPath = new URL('../app/public/network.json', import.meta.url);
const spec = loadSpec(specPath);
const overrides = JSON.parse(readFileSync(new URL('./overrides.json', import.meta.url), 'utf8'));

const network = {
  spec_hash: createHash('sha1').update(readFileSync(specPath)).digest('hex'),
  stations: Object.entries(spec.stations).map(([id, s]) => ({ id, name: s.name, pos: s.pos, roof_m: s.roof_m })),
  lines: Object.entries(spec.lines).map(([id, l]) => ({
    id, name: l.name, color: l.color, operator: l.operator,
    layer: l.layer, altitude_m: spec.layers[l.layer], stations: l.stations,
    tracks: { down: [], up: [] }, // TODO(gaku): router.mjs で経路を入れる
  })),
  through_service: (spec.through_service ?? []).map((t) => ({ from_line: t.from, to_line: t.to, hub: t.hub })),
  trips: [], // TODO(gaku): ダイヤ（運転間隔・時差・余裕時分）を入れる
  overrides,
};

writeFileSync(outPath, JSON.stringify(network, null, 2) + '\n');
console.log(`network.json: 駅 ${network.stations.length}・路線 ${network.lines.length}・便 ${network.trips.length}`);
