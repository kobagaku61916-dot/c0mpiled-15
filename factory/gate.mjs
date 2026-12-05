// ゲートの出力を契約の形で書く共通部品
import { mkdirSync, writeFileSync } from 'node:fs';

export function writeGate(runDir, result) {
  mkdirSync(runDir, { recursive: true });
  const out = { gate: result.gate, status: result.status, duration_ms: result.duration_ms, ...result };
  writeFileSync(`${runDir}/${result.gate}.json`, JSON.stringify(out, null, 2) + '\n');
  return out;
}
