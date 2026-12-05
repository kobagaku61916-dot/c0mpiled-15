// 物理ゲート（要件 F5・gakuさん）: ニアミス・ビル・高度レイヤーを総当たりで検査する（飛行禁止区域は設けない）
// 使い方: node factory/physics_gate.mjs factory/logs/run-1
// 出力: <runDir>/physics.json  { gate, status: PASS|FAIL|SKIP, duration_ms, violations, stats }
// 検査の本体は engine/physics.mjs（trajectory.mjs の positionAt で全便をサンプリングする）。
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { writeGate } from './gate.mjs';
import { loadSpec } from '../engine/spec.mjs';
import { checkPhysics } from '../engine/physics.mjs';

const runDir = process.argv[2] ?? 'factory/logs/run-0';
const t0 = performance.now();
const network = JSON.parse(readFileSync('app/public/network.json', 'utf8'));
const specPath = new URL('../SPEC.md', import.meta.url);
const spec = loadSpec(specPath);

const { status, violations, stats } = checkPhysics(network, spec);
// network.json が今の SPEC.md から作られたものか（古いままなら build し直す）
stats.spec_hash_match = network.spec_hash === createHash('sha1').update(readFileSync(specPath)).digest('hex');

const result = writeGate(runDir, {
  gate: 'physics',
  status,
  duration_ms: Math.round(performance.now() - t0),
  violations,
  stats,
});
if (!stats.spec_hash_match) console.warn('physics: network.json が今の SPEC.md と合っていません（npm run build をやり直す）');
console.log(`physics ${result.status} ${stats.violations_total} violations (${result.duration_ms}ms)`);
process.exit(result.status === 'FAIL' ? 1 : 0);
