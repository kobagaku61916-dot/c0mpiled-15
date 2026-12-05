// Physics gate (F5; gaku): sampled near-miss, building, exclusion-zone and legacy layer checks.
// Usage: node factory/physics_gate.mjs factory/logs/run-1
// Output: <runDir>/physics.json { gate, status, duration_ms, violations, stats }.
// engine/physics.mjs samples every trip through trajectory.mjs positionAt.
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
// Check whether network.json was built from the current SPEC.md; rebuild if stale.
stats.spec_hash_match = network.spec_hash === createHash('sha1').update(readFileSync(specPath)).digest('hex');

const result = writeGate(runDir, {
  gate: 'physics',
  status,
  duration_ms: Math.round(performance.now() - t0),
  violations,
  stats,
});
if (!stats.spec_hash_match) console.warn('physics: network.json does not match the current SPEC.md; rerun npm run build');
console.log(`physics ${result.status} ${stats.violations_total} violations (${result.duration_ms}ms)`);
process.exit(result.status === 'FAIL' ? 1 : 0);
