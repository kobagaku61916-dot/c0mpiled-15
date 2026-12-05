// 差し戻し（優矢）: FAIL したゲートの出力から <runDir>/feedback.md を書く
// 使い方: node factory/feedback.mjs factory/logs/run-1
// 標準出力: timeline.log に載せる1行の要約（例: feedback near_miss×9）
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const runDir = process.argv[2];
if (!runDir) {
  console.error('使い方: node factory/feedback.mjs <runDir>');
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

const lines = [`# 差し戻し ${runDir.split('/').pop()}`, ''];
const summary = [];

const physics = readGate('physics');
if (physics?.status === 'FAIL') {
  const v = Array.isArray(physics.violations) ? physics.violations : [];
  const byType = {};
  for (const x of v) byType[x.type ?? '?'] = (byType[x.type ?? '?'] ?? 0) + 1;
  const counts = Object.entries(byType).map(([k, n]) => `${k}×${n}`).join(', ') || 'unknown';
  summary.push(counts);
  lines.push(`## 物理ゲート FAIL（${v.length} 件: ${counts}）`, '');
  lines.push('上位10件:', '');
  for (const x of v.slice(0, 10)) {
    const trips = Array.isArray(x.trips) ? x.trips.join(' と ') : (x.trip ?? '?');
    lines.push(`- **${x.type ?? '?'}** 便 ${trips}・t=${fmtNum(x.t, 's')}・位置 ${fmtPos(x.pos)}・距離 ${fmtNum(x.distance_m, 'm')}`);
    if (x.hint) lines.push(`  - hint: ${x.hint}`);
  }
  lines.push('');
}

const visual = readGate('visual');
if (visual?.status === 'FAIL') {
  const s = visual.scores ?? {};
  const scoreText = Object.entries(s).map(([k, n]) => `${k} ${n}`).join('・');
  summary.push(`visual ${scoreText.replaceAll('・', ', ')}`);
  lines.push('## 視覚ゲート FAIL（全項目 7 以上で PASS）', '', `- 点数: ${scoreText || '不明'}`);
  if (visual.notes) lines.push(`- notes: ${visual.notes}`);
  lines.push('');
}

lines.push('## 直してよい範囲', '', '- `engine/overrides.json` と `engine/` のコードだけ。SPEC.md・factory/・tests/ は触らない。検査を緩めて通すのは禁止。', '- 空路（経路・高度）は変えず、ダイヤ（運転間隔・発車時刻・増発・運休）で解く。', '');

writeFileSync(`${runDir}/feedback.md`, lines.join('\n'));
console.log(`feedback sent back to generator: ${summary.join(' / ') || 'no failed gate'}`);
