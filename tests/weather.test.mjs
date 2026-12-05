// 風と日没（engine/weather.mjs）: 空路は変えず、速度・運休・最終便だけを変える
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadSpec } from '../engine/spec.mjs';
import { routeLine } from '../engine/router.mjs';
import { planTimetable } from '../engine/timetable.mjs';
import { checkPhysics } from '../engine/physics.mjs';
import { flightStats } from '../engine/metrics.mjs';
import { applyWeather, applySunset, weatherNote, WIND_FREE_MPS, WIND_LIMIT_MPS } from '../engine/weather.mjs';

// build.mjs と同じ手順: SPEC → 経路 → 天候 → ダイヤ → 日没
function build({ wind, sunset, rush, headway } = {}) {
  const spec = loadSpec();
  delete spec.chaos.rush_hour_drones;
  if (rush) spec.chaos.rush_hour_drones = rush;
  if (wind != null) spec.chaos.wind_mps = wind;
  if (sunset != null) spec.service.sunset_s = sunset;
  const overrides = headway ? { headway_s: headway } : {};
  const stations = Object.entries(spec.stations).map(([id, s]) => ({ id, name: s.name, pos: s.pos, roof_m: s.roof_m }));
  const lines = Object.entries(spec.lines).map(([id, l]) => ({ id, layer: l.layer, altitude_m: spec.layers[l.layer], stations: l.stations, tracks: routeLine(spec, id) }));
  const { spec: planSpec, weather } = applyWeather(spec);
  const plan = planTimetable(planSpec, { stations, lines }, overrides);
  const kept = applySunset(weather.suspended ? [] : plan.trips, weather.sunset_s);
  const net = { stations, lines, overrides, trips: kept.trips };
  if (weather.slowed) net.safety = { cruise_speed_mps: weather.cruise_mps };
  return { spec, weather, plan, net, cancelled: plan.trips.length - kept.trips.length };
}
const lastArr = (net) => Math.max(...net.trips.map((t) => t.stops.at(-1).arr));

test('風: 5 m/s までは平常どおり。SPEC に書かなければ何も変えない', () => {
  const calm = build();
  assert.deepEqual(calm.weather, { wind_mps: null, cruise_mps: 15, slowed: false, suspended: false, sunset_s: null });
  assert.deepEqual(build({ wind: WIND_FREE_MPS }).net.trips, calm.net.trips);
  assert.equal(weatherNote(calm.weather, 0), '');
});

test('風: 5〜10 m/s は「巡航 + 風速」を保つように減速し、空路は同じまま所要時間が延びて PASS', () => {
  const calm = build();
  const windy = build({ wind: 8 });
  assert.equal(windy.weather.cruise_mps, 12);
  assert.equal(windy.weather.cruise_mps + 8, 15 + WIND_FREE_MPS, '巡航 + 風速は一定');
  assert.deepEqual(windy.net.lines.map((l) => l.tracks), calm.net.lines.map((l) => l.tracks), '空路は変えない');
  assert.equal(windy.net.trips.length, calm.net.trips.length, '便は減らさない');
  assert.ok(lastArr(windy.net) > lastArr(calm.net), '所要時間が延びる');
  const r = checkPhysics(windy.net, windy.spec);
  assert.equal(r.status, 'PASS', JSON.stringify(r.violations[0]));
  assert.equal(flightStats(windy.net).hover_s, 0);
  assert.match(weatherNote(windy.weather, 0), /風 8m\/s で巡航 12m\/s に減速/);
});

test('風 + ラッシュ: 減速していても run-1 FAIL → 予約方式で PASS', () => {
  const run1 = build({ wind: 8, rush: 50 });
  assert.equal(checkPhysics(run1.net, run1.spec).status, 'FAIL');
  const run2 = build({ wind: 8, rush: 50, headway: 180 });
  const r = checkPhysics(run2.net, run2.spec);
  assert.equal(r.status, 'PASS', JSON.stringify(r.violations[0]));
  assert.equal(flightStats(run2.net).hover_s, 0);
});

test('風: 10 m/s を超えたら全便運休（空路は動かさない）', () => {
  const storm = build({ wind: WIND_LIMIT_MPS + 2 });
  assert.equal(storm.weather.suspended, true);
  assert.equal(storm.net.trips.length, 0);
  assert.equal(checkPhysics(storm.net, storm.spec).status, 'PASS');
  assert.match(weatherNote(storm.weather, 0), /全便運休/);
  assert.equal(build({ wind: WIND_LIMIT_MPS }).weather.suspended, false, 'ちょうど上限なら飛ぶ');
});

test('日没: 終点に着くのが日没を過ぎる便だけ運休し、残りは PASS', () => {
  const all = build();
  const sunset = 600;
  const cut = build({ sunset });
  assert.ok(cut.cancelled > 0 && cut.cancelled < all.net.trips.length, `運休 ${cut.cancelled} 便`);
  assert.ok(cut.net.trips.every((t) => t.stops.at(-1).arr <= sunset));
  assert.equal(cut.cancelled, all.net.trips.length - cut.net.trips.length);
  // 残った便の時刻は変えない
  const byId = new Map(all.net.trips.map((t) => [t.id, t]));
  for (const t of cut.net.trips) assert.deepEqual(t, byId.get(t.id));
  const r = checkPhysics(cut.net, cut.spec);
  assert.equal(r.status, 'PASS', JSON.stringify(r.violations[0]));
  assert.match(weatherNote(cut.weather, cut.cancelled), new RegExp(`日没 600s で ${cut.cancelled} 便運休`));
  assert.equal(build({ sunset: 1e9 }).cancelled, 0);
});

test('日没: 直通で機体を渡す便が運休なら、受ける便も運休する', () => {
  const trips = [
    { id: 'G-1', stops: [{ arr: 0 }, { arr: 700 }] },
    { id: 'T-1', through_from: 'G-1', stops: [{ arr: 720 }, { arr: 900 }] },
    { id: 'T-2', through_from: 'T-1', stops: [{ arr: 100 }, { arr: 200 }] },
    { id: 'H-1', stops: [{ arr: 0 }, { arr: 300 }] },
  ];
  const { trips: left, cancelled } = applySunset(trips, 600);
  assert.deepEqual(left.map((t) => t.id), ['H-1']);
  assert.equal(cancelled, 3);
});
