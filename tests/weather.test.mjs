// Test timetable adjustments for wind and sunset.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyWeather, applySunset, weatherNote, WIND_FREE_MPS, WIND_LIMIT_MPS } from '../engine/weather.mjs';

const base = { safety: { cruise_speed_mps: 15 }, chaos: {}, service: {} };
const withWind = (w) => ({ ...base, chaos: { wind_mps: w } });

test('Wind: no change at or below the threshold', () => {
  for (const spec of [base, withWind(0), withWind(WIND_FREE_MPS)]) {
    const r = applyWeather(spec);
    assert.equal(r.spec, spec);
    assert.equal(r.weather.slowed, false);
    assert.equal(r.weather.suspended, false);
    assert.equal(weatherNote(r.weather, 0), '');
  }
});

test('Wind: slow above the threshold to keep cruise speed plus wind constant', () => {
  const r = applyWeather(withWind(8));
  assert.equal(r.weather.cruise_mps, 12);
  assert.equal(r.spec.safety.cruise_speed_mps + 8, 15 + WIND_FREE_MPS);
  assert.equal(r.weather.slowed, true);
  assert.match(weatherNote(r.weather, 0), /slowed/);
});

test('Wind: suspend every trip above the limit without changing speed', () => {
  const r = applyWeather(withWind(WIND_LIMIT_MPS + 1));
  assert.equal(r.weather.suspended, true);
  assert.equal(r.spec.safety.cruise_speed_mps, 15);
  assert.match(weatherNote(r.weather, 0), /suspended/);
});

test('Sunset: remove late arrivals and dependent through-service trips', () => {
  const trip = (id, arr, from) => ({ id, through_from: from, stops: [{ station: 'a', arr: 0, dep: 0 }, { station: 'b', arr, dep: arr }] });
  const trips = [trip('A', 100), trip('B', 500), trip('C', 200, 'B'), trip('D', 300, 'C'), trip('E', 400)];
  const r = applySunset(trips, 450);
  assert.deepEqual(r.trips.map((t) => t.id), ['A', 'E']);
  assert.equal(r.cancelled, 3);
  assert.equal(applySunset(trips, null).trips.length, 5);
});
