// SPEC.md の ```yaml kuro ブロックを読む（要件 F1・優矢）
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';

const REQUIRED = ['layers', 'safety', 'buildings', 'no_fly', 'service', 'chaos'];

export class SpecError extends Error {}

export function loadSpec(path = new URL('../SPEC.md', import.meta.url)) {
  const text = readFileSync(path, 'utf8');
  const m = text.match(/```yaml kuro\r?\n([\s\S]*?)\r?\n```/);
  if (!m) throw new SpecError('SPEC.md に ```yaml kuro ブロックがありません');
  let spec;
  try {
    spec = parse(m[1]);
  } catch (e) {
    throw new SpecError(`yaml kuro ブロックを読めません: ${e.message}`);
  }
  for (const key of REQUIRED) {
    if (spec?.[key] == null) throw new SpecError(`yaml kuro に ${key} がありません`);
  }
  return spec;
}
