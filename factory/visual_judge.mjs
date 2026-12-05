// 視覚ゲート（要件 F6・てった）: ?cam=top / iso / street を Playwright で撮り、VLM が採点する
// 使い方: node factory/visual_judge.mjs factory/logs/run-1
// 出力: <runDir>/visual.json  { gate, status, duration_ms, scores: { building_clearance, crossing_visible, ui_readable }, notes }
// 全項目 7 以上で PASS。ANTHROPIC_API_KEY が無ければ SKIP にして工場を止めない。
import { writeGate } from './gate.mjs';

const runDir = process.argv[2] ?? 'factory/logs/run-0';
const t0 = performance.now();

// TODO(てった): 撮影と採点
const result = writeGate(runDir, {
  gate: 'visual',
  status: 'SKIP',
  duration_ms: Math.round(performance.now() - t0),
  scores: {},
  notes: process.env.ANTHROPIC_API_KEY ? '未実装' : 'API キーが無いので SKIP',
});
console.log(`visual ${result.status} (${result.duration_ms}ms)`);
process.exit(result.status === 'FAIL' ? 1 : 0);
