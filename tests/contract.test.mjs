// Check the network.json contract; the physics gate checks its contents.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('network.json schema', () => {
  const n = JSON.parse(readFileSync(new URL('../app/public/network.json', import.meta.url), 'utf8'));
  for (const key of ['spec_hash', 'stations', 'lines', 'through_service', 'trips']) assert.ok(key in n, key);
  for (const l of n.lines) assert.ok(l.tracks && 'down' in l.tracks && 'up' in l.tracks, `${l.id}.tracks`);
  for (const t of n.trips) assert.ok(Array.isArray(t.stops), `${t.id}.stops`);
});
