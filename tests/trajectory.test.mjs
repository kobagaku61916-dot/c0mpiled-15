// positionAt が手書きのダイヤどおりに動くか（ビューアと物理ゲートが共用する関数）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadSpec } from '../engine/spec.mjs';
import { positionAt, tripSpan, gustSpeed, VERTICAL_SPEED_MPS } from '../engine/trajectory.mjs';
import { flightStats } from '../engine/metrics.mjs';

// 手書きの経路・便に SPEC の駅を足した network（build.mjs の出力に左右されないようにする）
function loadNetwork() {
  const spec = loadSpec();
  const hw = JSON.parse(readFileSync(new URL('./fixtures/network.handwritten.json', import.meta.url), 'utf8'));
  return {
    stations: Object.entries(spec.stations).map(([id, s]) => ({ id, name: s.name, pos: s.pos, roof_m: s.roof_m })),
    lines: hw.lines.map((l) => ({ ...l, altitude_m: spec.layers[spec.lines[l.id].layer] })),
    trips: hw.trips,
  };
}

const net = loadNetwork();
const station = (id) => net.stations.find((s) => s.id === id);
const line = (id) => net.lines.find((l) => l.id === id);
const near = (a, b, eps, msg) => assert.ok(Math.abs(a - b) <= eps, `${msg}: ${a} と ${b}`);

test('便の時間帯の外は null', () => {
  for (const trip of net.trips) {
    const first = trip.stops[0];
    const last = trip.stops.at(-1);
    assert.deepEqual(tripSpan(net, trip), { start: first.arr, end: last.arr });
    assert.equal(positionAt(net, trip, first.arr - 0.01), null, trip.id);
    assert.equal(positionAt(net, trip, last.arr + 0.01), null, trip.id);
    assert.ok(positionAt(net, trip, first.arr), trip.id);
    assert.ok(positionAt(net, trip, last.arr), trip.id);
  }
});

test('arr で屋上、dep で巡航高度。停車点は駅から 40m の経路上', () => {
  for (const trip of net.trips) {
    const alt = line(trip.line).altitude_m;
    trip.stops.forEach((stop, i) => {
      const st = station(stop.station);
      const atArr = positionAt(net, trip, stop.arr);
      near(atArr.y, st.roof_m, 1e-6, `${trip.id} ${stop.station} arr の高度`);
      near(Math.hypot(atArr.x - st.pos[0], atArr.z - st.pos[1]), 40, 1.5, `${trip.id} ${stop.station} 駅からの距離`);
      if (i < trip.stops.length - 1) {
        const atDep = positionAt(net, trip, stop.dep);
        near(atDep.y, alt, 1e-6, `${trip.id} ${stop.station} dep の高度`);
        assert.equal(atDep.x, atArr.x);
        assert.equal(atDep.z, atArr.z);
      }
    });
  }
});

test('駅では垂直にだけ動き、駅間は巡航高度で動く', () => {
  for (const trip of net.trips) {
    const alt = line(trip.line).altitude_m;
    const { start, end } = tripSpan(net, trip);
    let prev = positionAt(net, trip, start);
    for (let t = start + 0.5; t <= end; t += 0.5) {
      const p = positionAt(net, trip, t);
      const dh = Math.hypot(p.x - prev.x, p.z - prev.z);
      const dv = Math.abs(p.y - prev.y);
      if (dh > 1e-9) {
        // 着いた瞬間に降り始めるので、刻みの中で降りたぶん（0.5 秒ぶん）だけは許す
        near(p.y, alt, VERTICAL_SPEED_MPS * 0.5 + 1e-9, `${trip.id} t=${t} 水平移動中の高度`);
        near(prev.y, alt, 1e-9, `${trip.id} t=${t} 水平移動を始める高度`);
        assert.ok(dh <= 15 * 1.3 * 0.5 + 1e-6, `${trip.id} t=${t} 速すぎる: ${dh * 2} m/s`);
      }
      assert.ok(dv <= VERTICAL_SPEED_MPS * 0.5 + 1e-6, `${trip.id} t=${t} 昇降が速すぎる`);
      prev = p;
    }
  }
});

test('G 線の下りはビルを迂回する通過点を通る', () => {
  const trip = net.trips.find((t) => t.id === 'G-001');
  const [wx, , wz] = line('G').tracks.down[1];
  let best = Infinity;
  for (let t = trip.stops[0].dep; t <= trip.stops[1].arr; t += 0.1) {
    const p = positionAt(net, trip, t);
    best = Math.min(best, Math.hypot(p.x - wx, p.z - wz));
  }
  assert.ok(best < 2, `通過点から ${best}m 離れている`);
});

test('早着した機体は上空で待たず、すぐ降りて屋上で arr を待つ（空中待機 0 秒）', () => {
  assert.equal(flightStats(net).hover_s, 0);
  // 速い機体は arr より前に屋上へ降りている
  let early = 0;
  for (const trip of net.trips) {
    for (let i = 1; i < trip.stops.length; i++) {
      const st = station(trip.stops[i].station);
      if (positionAt(net, trip, trip.stops[i].arr - 5).y === st.roof_m) early++;
    }
  }
  assert.ok(early > 0, '早着して屋上で待つ便がある');
});

test('突風は ±30% の範囲で、ダイヤより遅れない', () => {
  for (const trip of net.trips) {
    for (let i = 0; i + 1 < trip.stops.length; i++) {
      const v = gustSpeed(net, trip, i);
      assert.ok(v >= 15 * 0.7 && v <= 15 * 1.3, `${trip.id} 区間 ${i}: ${v}`);
    }
  }
  const speeds = new Set(net.trips.map((t) => gustSpeed(net, t, 0).toFixed(3)));
  assert.ok(speeds.size > 5, '便ごとに速度がばらつく');
});

test('同じ seed なら何度呼んでも、読み直しても同じ位置になる', () => {
  const again = loadNetwork();
  for (let k = 0; k < net.trips.length; k++) {
    const { start, end } = tripSpan(net, net.trips[k]);
    for (let t = end; t >= start; t -= 7.3) { // 逆順に呼んでも変わらない
      assert.deepEqual(positionAt(again, again.trips[k], t), positionAt(net, net.trips[k], t));
    }
  }
  const trip = net.trips[0];
  const other = { ...net, chaos: { seed: 7, gust: { speed_var: 0.3 } } };
  assert.notEqual(gustSpeed(other, trip, 0), gustSpeed(net, trip, 0));
});
