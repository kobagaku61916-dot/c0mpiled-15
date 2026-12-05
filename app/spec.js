// Read the SPEC.md yaml kuro block in the browser with the engine parser regex; no Node-only imports.
// Read building, no-fly, and layer settings from SPEC.
import { parse } from 'yaml';
import specText from '../SPEC.md?raw';

export function loadSpecInBrowser(text = specText) {
  const m = text.match(/```yaml kuro\n([\s\S]*?)\n```/);
  if (!m) return { layers: {}, buildings: [], no_fly: [] };
  try {
    const spec = parse(m[1]) ?? {};
    return { ...spec, buildings: spec.buildings ?? [], no_fly: spec.no_fly ?? [], layers: spec.layers ?? {} };
  } catch (e) {
    console.warn('Could not parse the SPEC.md yaml kuro block', e);
    return { layers: {}, buildings: [], no_fly: [] };
  }
}
