// 経路作り（engine/router.mjs）と、イベントを入れたときの工場の出力
//   需要イベント … rush_hour_drones（tests/timetable.test.mjs）
//   空間イベント … no_fly（通行止め）の追加。経路が自動で迂回し、ダイヤが組み直されて PASS する（このファイル）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadSpec } from '../engine/spec.mjs';
import { routeLine, centerline, TRACK_OFFSET_M } from '../engine/router.mjs';
import { planTimetable } from '../engine/timetable.mjs';
import { checkPhysics } from '../engine/physics.mjs';
import { flightStats } from '../engine/metrics.mjs';

const CLOSURE = { name: '表参道〜青山一丁目 通行止め', center: [1600, 1000], radius_m: 250 }; // G 線の真上

function freshSpec({ rush, closure } = {}) {
  const spec = loadSpec();
  delete spec.chaos.rush_hour_drones;
  if (rush) spec.chaos.rush_hour_drones = rush;
  if (closure) spec.no_fly = [...spec.no_fly, closure];
  return spec;
}
// build.mjs と同じ手順: SPEC → 経路 → ダイヤ
function factory(spec, overrides = {}) {
  const stations = Object.entries(spec.stations).map(([id, s]) => ({ id, name: s.name, pos: s.pos, roof_m: s.roof_m }));
  const lines = Object.entries(spec.lines).map(([id, l]) => ({ id, layer: l.layer, altitude_m: spec.layers[l.layer], stations: l.stations, tracks: routeLine(spec, id) }));
  const plan = planTimetable(spec, { stations, lines }, overrides);
  return { plan, net: { stations, lines, overrides, trips: plan.trips } };
}
const length = (track) => track.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - track[i][0], p[2] - track[i][2]), 0);
function distToTrack(track, [cx, cz]) {
  let best = Infinity;
  for (let i = 1; i < track.length; i++) {
    const [ax, , az] = track[i - 1];
    const [bx, , bz] = track[i];
    const dx = bx - ax;
    const dz = bz - az;
    const t = Math.max(0, Math.min(1, ((cx - ax) * dx + (cz - az) * dz) / (dx * dx + dz * dz || 1)));
    best = Math.min(best, Math.hypot(ax + t * dx - cx, az + t * dz - cz));
  }
  return best;
}

test('どの路線も複線で、停車点は駅から 40m、高度はレイヤーどおり', () => {
  const spec = freshSpec();
  for (const [id, l] of Object.entries(spec.lines)) {
    const tr = routeLine(spec, id);
    const ends = { down: [l.stations[0], l.stations.at(-1)], up: [l.stations.at(-1), l.stations[0]] };
    for (const dir of ['down', 'up']) {
      assert.ok(tr[dir].length >= l.stations.length, `${id} ${dir}`);
      for (const p of tr[dir]) assert.equal(p[1], spec.layers[l.layer], `${id} ${dir} の高度`);
      for (const [st, p] of [[ends[dir][0], tr[dir][0]], [ends[dir][1], tr[dir].at(-1)]]) {
        const d = Math.hypot(p[0] - spec.stations[st].pos[0], p[2] - spec.stations[st].pos[1]);
        assert.ok(Math.abs(d - TRACK_OFFSET_M) < 1.5, `${id} ${dir} ${st}: ${d}m`);
      }
    }
    // 上りと下りは同じ場所を通らない
    assert.ok(Math.hypot(tr.down[0][0] - tr.up.at(-1)[0], tr.down[0][2] - tr.up.at(-1)[2]) > TRACK_OFFSET_M);
  }
});

test('ビルを自動で避ける（低いレイヤーほど避けるビルが増える）', () => {
  const spec = freshSpec();
  assert.ok(centerline(spec, 'G').length > spec.lines.G.stations.length, 'G 線はスクランブルスクエアを迂回する');
  const r = checkPhysics(factory(spec).net, spec);
  assert.equal(r.status, 'PASS', JSON.stringify(r.violations[0]));
  // ビルを路線の真上に建てると、経路が変わってそれでも PASS する
  const blocked = freshSpec();
  blocked.buildings = [...blocked.buildings, { name: '新しい高層ビル', pos: [-420, -1400], size: [80, 80], height: 200 }];
  assert.notDeepEqual(routeLine(blocked, 'T'), routeLine(spec, 'T'));
  assert.deepEqual(routeLine(blocked, 'F'), routeLine(spec, 'F'), '関係ない路線は変わらない');
  const r2 = checkPhysics(factory(blocked).net, blocked);
  assert.equal(r2.status, 'PASS', JSON.stringify(r2.violations[0]));
});

test('空間イベント: 通行止め（no_fly）を足すと、古い経路は no_fly で FAIL する', () => {
  const before = freshSpec();
  const after = freshSpec({ closure: CLOSURE });
  const stale = factory(before).net; // 通行止めの前に作った network.json
  const r = checkPhysics(stale, after);
  assert.equal(r.status, 'FAIL');
  assert.ok(r.stats.by_type.no_fly > 0);
  assert.ok(r.violations.filter((v) => v.type === 'no_fly').every((v) => v.trips[0].startsWith('G-')), '当たるのは G 線だけ');
  assert.match(r.violations.find((v) => v.type === 'no_fly').hint, /router\.mjs/);
});

test('空間イベント: 作り直すと G 線が自動で迂回し、ダイヤも延びて PASS（空中待機 0）', () => {
  const before = freshSpec();
  const after = freshSpec({ closure: CLOSURE });
  const a = factory(before);
  const b = factory(after);
  const g = (x) => x.net.lines.find((l) => l.id === 'G').tracks;
  for (const dir of ['down', 'up']) {
    assert.ok(distToTrack(g(a)[dir], CLOSURE.center) < CLOSURE.radius_m, '前は円の中を通っていた');
    assert.ok(distToTrack(g(b)[dir], CLOSURE.center) >= CLOSURE.radius_m, `G ${dir} が円の外を回る`);
    assert.ok(length(g(b)[dir]) > length(g(a)[dir]), '迂回で距離が延びる');
  }
  for (const id of ['F', 'T', 'H']) {
    assert.deepEqual(b.net.lines.find((l) => l.id === id).tracks, a.net.lines.find((l) => l.id === id).tracks, `${id} 線は変わらない`);
  }
  // 距離が延びたぶん、G 線の所要時間（終点の arr）が延びている
  const lastArr = (x) => x.net.trips.find((t) => t.id === 'G-001').stops.at(-1).arr;
  assert.ok(lastArr(b) > lastArr(a));
  const r = checkPhysics(b.net, after);
  assert.equal(r.status, 'PASS', JSON.stringify(r.violations[0]));
  assert.equal(flightStats(b.net).hover_s, 0);
});

test('空間イベント + 需要イベント: 通行止めの中でラッシュ → FAIL → 予約ダイヤで PASS', () => {
  const spec = freshSpec({ closure: CLOSURE, rush: 50 });
  const run1 = checkPhysics(factory(spec).net, spec);
  assert.equal(run1.status, 'FAIL');
  assert.equal(run1.stats.by_type.no_fly, 0, '経路は最初から迂回している');
  assert.ok(run1.stats.by_type.near_miss > 0);
  const fixed = factory(spec, { headway_s: 180 });
  assert.equal(fixed.plan.stats.mode, 'reserved');
  const run2 = checkPhysics(fixed.net, spec);
  assert.equal(run2.status, 'PASS', JSON.stringify(run2.violations[0]));
  assert.equal(flightStats(fixed.net).hover_s, 0);
  assert.equal(fixed.plan.stats.trips, factory(spec).plan.stats.trips, '便は減らさない');
});

test('同じ SPEC なら経路は毎回同じ。駅を覆う通行止めは、その駅の区間だけ無視して引く', () => {
  const spec = freshSpec({ closure: CLOSURE });
  assert.deepEqual(routeLine(spec, 'G'), routeLine(freshSpec({ closure: CLOSURE }), 'G'));
  const covered = freshSpec({ closure: { name: '青山一丁目を覆う', center: [2200, 1300], radius_m: 200 } });
  assert.doesNotThrow(() => routeLine(covered, 'G'));
});
