// 風と日没でダイヤを動かす（engine/weather.mjs）の検証
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyWeather, applySunset, weatherNote, WIND_FREE_MPS, WIND_LIMIT_MPS } from '../engine/weather.mjs';

const base = { safety: { cruise_speed_mps: 15 }, chaos: {}, service: {} };
const withWind = (w) => ({ ...base, chaos: { wind_mps: w } });

test('風: しきい値以下なら何も変えない', () => {
  for (const spec of [base, withWind(0), withWind(WIND_FREE_MPS)]) {
    const r = applyWeather(spec);
    assert.equal(r.spec, spec);
    assert.equal(r.weather.slowed, false);
    assert.equal(r.weather.suspended, false);
    assert.equal(weatherNote(r.weather, 0), '');
  }
});

test('風: しきい値を超えると「巡航 + 風速」が一定になるまで減速する', () => {
  const r = applyWeather(withWind(8));
  assert.equal(r.weather.cruise_mps, 12);
  assert.equal(r.spec.safety.cruise_speed_mps + 8, 15 + WIND_FREE_MPS);
  assert.equal(r.weather.slowed, true);
  assert.match(weatherNote(r.weather, 0), /減速/);
});

test('風: 上限を超えると全便運休（速度は変えない）', () => {
  const r = applyWeather(withWind(WIND_LIMIT_MPS + 1));
  assert.equal(r.weather.suspended, true);
  assert.equal(r.spec.safety.cruise_speed_mps, 15);
  assert.match(weatherNote(r.weather, 0), /運休/);
});

test('日没: 着くのが日没を過ぎる便を外す。機体を受け取る便も一緒に外す', () => {
  const trip = (id, arr, from) => ({ id, through_from: from, stops: [{ station: 'a', arr: 0, dep: 0 }, { station: 'b', arr, dep: arr }] });
  const trips = [trip('A', 100), trip('B', 500), trip('C', 200, 'B'), trip('D', 300, 'C'), trip('E', 400)];
  const r = applySunset(trips, 450);
  assert.deepEqual(r.trips.map((t) => t.id), ['A', 'E']);
  assert.equal(r.cancelled, 3);
  assert.equal(applySunset(trips, null).trips.length, 5);
});
