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
  console.log(`repair 何もしない（near_miss なし${others ? `・ほか ${others} 件は運転間隔では直らない` : ''}）`);
  process.exit(0);
}

const cap = base * 4;
const next = Math.min(cap, Math.ceil((current * 1.5) / 10) * 10);
if (next <= current) {
  console.log(`repair headway_s ${current}s が上限（${cap}s）なので延ばせない`);
  process.exit(1);
}
overrides.headway_s = next;
writeFileSync(OVERRIDES, JSON.stringify(overrides, null, 2) + '\n');
console.log(`repair headway_s ${current}→${next}s（near_miss×${nearMiss} を運転間隔で解消）`);
