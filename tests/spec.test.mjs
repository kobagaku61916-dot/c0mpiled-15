import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadSpec } from '../engine/spec.mjs';

test('SPEC.md の初版が読める', () => {
  const spec = loadSpec();
  assert.equal(Object.keys(spec.stations).length, 8);
  assert.deepEqual(Object.keys(spec.lines), ['G', 'F', 'T', 'H']);
  assert.equal(spec.safety.min_separation_m, 50);
});

test('手書きの経路と便が SPEC と合っている', async () => {
  const { readFileSync } = await import('node:fs');
  const spec = loadSpec();
  const hw = JSON.parse(readFileSync(new URL('./fixtures/network.handwritten.json', import.meta.url), 'utf8'));
  assert.equal(hw.lines.length, 4);
  assert.equal(hw.trips.length, 10);
  for (const l of hw.lines) {
    const alt = spec.layers[spec.lines[l.id].layer];
    for (const p of [...l.tracks.down, ...l.tracks.up]) assert.equal(p[1], alt, `${l.id} の高度が SPEC と違う`);
  }
});
