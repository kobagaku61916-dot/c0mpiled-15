// Read the SPEC.md yaml kuro block (requirement F1; Yuya).
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';

const REQUIRED = ['layers', 'safety', 'buildings', 'no_fly', 'service', 'chaos'];

export class SpecError extends Error {}

export function loadSpec(path = new URL('../SPEC.md', import.meta.url)) {
  const text = readFileSync(path, 'utf8');
  const m = text.match(/```yaml kuro\r?\n([\s\S]*?)\r?\n```/);
  if (!m) throw new SpecError('SPEC.md is missing a ```yaml kuro block');
  let spec;
  try {
    spec = parse(m[1]);
  } catch (e) {
    throw new SpecError(`Cannot read yaml kuro block: ${e.message}`);
  }
  for (const key of REQUIRED) {
    if (spec?.[key] == null) throw new SpecError(`yaml kuro is missing ${key}`);
  }
  return spec;
}
