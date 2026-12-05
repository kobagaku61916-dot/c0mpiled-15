// 実在のビル（PLATEAU）に対して、手書きの経路がビル余裕高 30m を守っているか
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadPlateau, buildingClearanceViolations } from '../engine/plateau.mjs';

const plateau = loadPlateau();
const net = JSON.parse(readFileSync(new URL('../app/public/network.json', import.meta.url), 'utf8'));

test('PLATEAU の建物データがある', { skip: !plateau && 'app/public/plateau_buildings.json が無い' }, () => {
  assert.ok(plateau.buildings.length > 30000);
});

test('どの路線もビル余裕高 30m を守る（PLATEAU）', { skip: !plateau && 'app/public/plateau_buildings.json が無い' }, () => {
  for (const l of net.lines)
    for (const dir of ['down', 'up']) {
      const v = buildingClearanceViolations(plateau, l.tracks[dir], { clearance: 30 });
      assert.equal(v.length, 0, `${l.id} ${dir}: ${JSON.stringify(v.slice(0, 3))}`);
    }
});
