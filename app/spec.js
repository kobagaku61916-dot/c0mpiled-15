// SPEC.md の ```yaml kuro ブロックをブラウザで読む（engine/spec.mjs と同じ正規表現。node 専用コードは持ち込まない）
// ビル・飛行禁止区域・レイヤーは network.json に無いので、ここから取る。
import { parse } from 'yaml';
import specText from '../SPEC.md?raw';

export function loadSpecInBrowser(text = specText) {
  const m = text.match(/```yaml kuro\n([\s\S]*?)\n```/);
  if (!m) return { layers: {}, buildings: [], no_fly: [] };
  try {
    const spec = parse(m[1]) ?? {};
    return { ...spec, buildings: spec.buildings ?? [], no_fly: spec.no_fly ?? [], layers: spec.layers ?? {} };
  } catch (e) {
    console.warn('SPEC.md の yaml kuro を読めません', e);
    return { layers: {}, buildings: [], no_fly: [] };
  }
}
