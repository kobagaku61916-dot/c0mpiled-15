// 物理ゲート（要件 F5・gakuさん）: ニアミス・ビル・飛行禁止区域・高度レイヤーを総当たりで検査する
// 使い方: node factory/physics_gate.mjs factory/logs/run-1
// 出力: <runDir>/physics.json  { gate, status: PASS|FAIL|SKIP, duration_ms, violations, stats }
import { readFileSync } from 'node:fs';
import { writeGate } from './gate.mjs';

const runDir = process.argv[2] ?? 'factory/logs/run-0';
const t0 = performance.now();
const network = JSON.parse(readFileSync('app/public/network.json', 'utf8'));

// TODO(gaku): trajectory.mjs の positionAt で全便をサンプリングし、violations を作る
const result = writeGate(runDir, {
  gate: 'physics',
  status: 'SKIP',
  duration_ms: Math.round(performance.now() - t0),
  violations: [],
  stats: { drones: network.trips.length, samples: 0 },
  note: '未実装',
});
console.log(`physics ${result.status} ${result.violations.length} violations (${result.duration_ms}ms)`);
process.exit(result.status === 'FAIL' ? 1 : 0);
