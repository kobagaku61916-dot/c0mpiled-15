// Feedback (Yuya): write <runDir>/feedback.md from failed gate outputs.
// Usage: node factory/feedback.mjs factory/logs/run-1
// Stdout: one timeline summary, e.g. feedback near_miss x9.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const runDir = process.argv[2];
if (!runDir) {
  console.error('Usage: node factory/feedback.mjs <runDir>');
  process.exit(2);
}

function readGate(name) {
  const p = `${runDir}/${name}.json`;
  if (!existsSync(p)) return null;
  try {
    return JSON.parse(readFileSync(p, 'utf8'));
  } catch {
    return null;
  }
}

const fmtNum = (v, unit = '') => (typeof v === 'number' ? `${Math.round(v * 10) / 10}${unit}` : '?');
const fmtPos = (p) => {
  if (Array.isArray(p)) return `(${p.map((v) => fmtNum(v)).join(', ')})`;
  if (p && typeof p === 'object') return `(${['x', 'y', 'z'].map((k) => fmtNum(p[k])).join(', ')})`;
  return '?';
};

const lines = [`# Revision request ${runDir.split('/').pop()}`, ''];
const summary = [];

const physics = readGate('physics');
if (physics?.status === 'FAIL') {
  const v = Array.isArray(physics.violations) ? physics.violations : [];
  const byType = {};
  for (const x of v) byType[x.type ?? '?'] = (byType[x.type ?? '?'] ?? 0) + 1;
  const counts = Object.entries(byType).map(([k, n]) => `${k}×${n}`).join(', ') || 'unknown';
  summary.push(counts);
  lines.push(`## Physics gate FAIL (${v.length} records: ${counts})`, '');
  lines.push('First 10 reported violations:', '');
  for (const x of v.slice(0, 10)) {
    const trips = Array.isArray(x.trips) ? x.trips.join(' and ') : (x.trip ?? '?');
    lines.push(`- **${x.type ?? '?'}** trips ${trips}; t=${fmtNum(x.t, 's')}; position ${fmtPos(x.pos)}; distance ${fmtNum(x.distance_m, 'm')}`);
    if (x.hint) lines.push(`  - hint: ${x.hint}`);
  }
  lines.push('');
}

const visual = readGate('visual');
if (visual?.status === 'FAIL') {
  const s = visual.scores ?? {};
  const scoreText = Object.entries(s).map(([k, n]) => `${k} ${n}`).join('・');
  summary.push(`visual ${scoreText.replaceAll('・', ', ')}`);
  lines.push('## Visual gate FAIL (every score must be at least 7 to PASS)', '', `- Scores: ${scoreText || 'unknown'}`);
  if (visual.notes) lines.push(`- notes: ${visual.notes}`);
  lines.push('');
}

lines.push('## Allowed changes', '', '- Only engine/overrides.json and engine/ source. Do not edit SPEC.md, factory/ or tests/. Never weaken checks to obtain a PASS.', '- Keep airway geometry and altitude layers fixed; repair the timetable through headways, departure times, additional service or cancellations.', '');

writeFileSync(`${runDir}/feedback.md`, lines.join('\n'));
console.log(`feedback sent back to generator: ${summary.join(' / ') || 'no failed gate'}`);
