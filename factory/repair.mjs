// 決定的な修復（優矢）: claude が使えないときに、運転間隔を計算で延ばす
// 使い方: node factory/repair.mjs factory/logs/run-1   （FAIL した run の physics.json を読む）
// engine/overrides.json の headway_s だけを書き換える。空路は変えない。
// 標準出力: timeline.log に載せる1行（例: repair headway_s 120→180（near_miss×9））
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { loadSpec } from '../engine/spec.mjs';

const prevDir = process.argv[2];
const OVERRIDES = new URL('../engine/overrides.json', import.meta.url);

const spec = loadSpec();
const base = spec.service?.headway_s ?? 120;
const overrides = existsSync(OVERRIDES) ? JSON.parse(readFileSync(OVERRIDES, 'utf8') || '{}') : {};
const current = overrides.headway_s ?? base;

let violations = [];
const physicsPath = prevDir && `${prevDir}/physics.json`;
if (physicsPath && existsSync(physicsPath)) {
  violations = JSON.parse(readFileSync(physicsPath, 'utf8')).violations ?? [];
}
const nearMiss = violations.filter((v) => v.type === 'near_miss').length;
const others = violations.length - nearMiss;

if (nearMiss === 0) {
  console.log(`repair nothing to do (no near_miss${others ? `; ${others} other violations need a route fix, not a headway change` : ''})`);
  process.exit(0);
}

const cap = base * 4;
const next = Math.min(cap, Math.ceil((current * 1.5) / 10) * 10);
if (next <= current) {
  console.log(`repair headway already at the cap (${cap}s), cannot lengthen`);
  process.exit(1);
}
overrides.headway_s = next;
writeFileSync(OVERRIDES, JSON.stringify(overrides, null, 2) + '\n');
console.log(`repair headway ${current}s → ${next}s to clear ${nearMiss} near misses (timetable only, airspace unchanged)`);
