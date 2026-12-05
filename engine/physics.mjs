// 物理検査の本体（gakuさん）。factory/physics_gate.mjs とテストが使う。
// checkPhysics(network, spec) -> { status: PASS|FAIL, violations, stats }
//
// positionAt で全便を DT 秒刻みにサンプリングし、次の4つを総当たりで調べる。
//   near_miss … 2機が水平 min_separation_m 未満かつ垂直 min_vertical_m 未満（2機とも駅構内なら対象外）
//   building  … ビルの外周から building_clearance_m 未満、かつ屋上 + building_clearance_m より低い
//   no_fly    … SPEC の no_fly（飛行禁止区域。円か多角形）の内側。高度によらず違反
//   layer     … 駅構内の外で、高度が路線のレイヤーから LAYER_TOLERANCE_M を超えてずれている
// 違反は「同じ相手との一続きの出来事」を1件にまとめ、最も危なかった瞬間を記録する。
import { positionAt, tripSpan } from './trajectory.mjs';
import { zoneShape, pointInPolygon, distToPolygonEdge } from './nofly.mjs';

export const DT = 0.5; // サンプリング間隔（秒）。最大の相対速度 39 m/s でも 20m しか進まない
const LAYER_TOLERANCE_M = 5;
const MAX_VIOLATIONS = 100; // 出力に載せる上限（総数は stats.violations_total）
const TYPE_ORDER = { near_miss: 0, building: 1, no_fly: 2, layer: 3 };
const SLOWEST = 0.7; // ダイヤは最遅機（巡航 × 0.7）で組まれている
const FASTEST = 1.3;

const r1 = (v) => Math.round(v * 10) / 10;

export function checkPhysics(network, spec) {
  const safety = spec.safety;
  const sepH = safety.min_separation_m;
  const sepV = safety.min_vertical_m;
  const clearance = safety.building_clearance_m;
  const zone = safety.station_zone_m;
  const cruise = safety.cruise_speed_mps;
  const stations = network.stations.map((s) => s.pos);
  const buildings = (spec.buildings ?? []).map((b) => ({
    name: b.name, top: b.height + clearance,
    x0: b.pos[0] - b.size[0] / 2, x1: b.pos[0] + b.size[0] / 2,
    z0: b.pos[1] - b.size[1] / 2, z1: b.pos[1] + b.size[1] / 2,
  }));
  // SPEC の no_fly に加えて、network.json が持つ区域（OD モードで足した施設周辺の禁止区域）も検査する
  const noFly = [...(spec.no_fly ?? []), ...(network.no_fly ?? [])].map(zoneShape);
  const lineById = new Map(network.lines.map((l) => [l.id, l]));
  const headway = network.overrides?.headway_s ?? spec.service?.headway_s; // いまのダイヤの headway_s

  const flights = [];
  for (const trip of network.trips) {
    const span = tripSpan(network, trip);
    if (!span) continue;
    const line = lineById.get(trip.line);
    // OD モードの便（path つき）は層をまたいで昇降するので、layer の検査はしない（層の設計は空路グラフの側）
    const layerAlt = Array.isArray(trip.path) ? null : spec.layers[spec.lines[trip.line]?.layer] ?? line?.altitude_m;
    flights.push({ trip, span, layerAlt });
  }
  const tStart = flights.length ? Math.min(...flights.map((f) => f.span.start)) : 0;
  const tEnd = flights.length ? Math.max(...flights.map((f) => f.span.end)) : 0;

  const events = new Map(); // key -> 違反（最も危なかった瞬間）
  function record(key, t, severity, make) {
    const e = events.get(key);
    if (!e) {
      events.set(key, { ...make(), t_first: t, t_last: t, severity });
    } else {
      e.t_last = t;
      if (severity < e.severity) Object.assign(e, make(), { severity });
    }
  }

  let samples = 0;
  let closest = null; // 駅構内の外で最も近づいた2機（PASS のときの余裕を見る）
  const steps = Math.round((tEnd - tStart) / DT);
  const active = [];
  for (let step = 0; step <= steps; step++) {
    const t = tStart + step * DT;
    active.length = 0;
    for (const f of flights) {
      if (t < f.span.start || t > f.span.end) continue;
      const p = positionAt(network, f.trip, t);
      if (!p) continue;
      samples++;
      let inZone = false;
      for (const s of stations) {
        if (Math.hypot(p.x - s[0], p.z - s[1]) < zone) { inZone = true; break; }
      }
      active.push({ f, p, inZone });
      const id = f.trip.id;

      for (const b of buildings) {
        if (p.y >= b.top) continue;
        const dx = Math.max(b.x0 - p.x, 0, p.x - b.x1);
        const dz = Math.max(b.z0 - p.z, 0, p.z - b.z1);
        const d = Math.hypot(dx, dz);
        if (d < clearance) {
          record(`building|${id}|${b.name}`, t, d, () => ({
            type: 'building', trips: [id], object: b.name, t, pos: p, distance_m: d,
            hint: `${id}（${f.trip.line} 線 ${f.trip.direction}）が ${b.name} の外周から ${r1(d)}m を高度 ${r1(p.y)}m で通る（必要: ${clearance}m 以上、または高度 ${b.top}m 以上）。engine/router.mjs でこのビルを避ける通過点を外側へ ${Math.ceil(clearance - d) + 5}m 以上ずらす。`,
          }));
        }
      }
      for (const z of noFly) {
        if (z.kind === 'poly') {
          if (p.x < z.x0 || p.x > z.x1 || p.z < z.z0 || p.z > z.z1 || !pointInPolygon(z.pts, p.x, p.z)) continue;
          const depth = distToPolygonEdge(z.pts, p.x, p.z); // 外周からどれだけ入り込んだか
          record(`no_fly|${id}|${z.name}`, t, -depth, () => ({
            type: 'no_fly', trips: [id], object: z.name, t, pos: p, distance_m: depth,
            hint: `${id}（${f.trip.line} 線 ${f.trip.direction}）が飛行禁止区域 ${z.name} に ${r1(depth)}m 入り込む。経路が古い。node engine/build.mjs で作り直すと engine/router.mjs が多角形（${z.pts.length} 点）の外を回る経路を引く。`,
          }));
          continue;
        }
        const d = Math.hypot(p.x - z.cx, p.z - z.cz);
        if (d < z.r) {
          record(`no_fly|${id}|${z.name}`, t, d - z.r, () => ({
            type: 'no_fly', trips: [id], object: z.name, t, pos: p, distance_m: d,
            hint: `${id}（${f.trip.line} 線 ${f.trip.direction}）が飛行禁止区域 ${z.name} に ${r1(z.r - d)}m 入り込む。経路が古い。node engine/build.mjs で作り直すと engine/router.mjs が円（中心 [${z.cx},${z.cz}]、半径 ${z.r}m）の外を回る経路を引く。`,
          }));
        }
      }
      if (!inZone && f.layerAlt != null) {
        const off = Math.abs(p.y - f.layerAlt);
        if (off > LAYER_TOLERANCE_M) {
          record(`layer|${id}`, t, -off, () => ({
            type: 'layer', trips: [id], t, pos: p, distance_m: off,
            hint: `${id} が駅構内の外で高度 ${r1(p.y)}m を飛んでいる（${f.trip.line} 線のレイヤーは ${f.layerAlt}m、許容 ±${LAYER_TOLERANCE_M}m）。経路の高度を ${f.layerAlt}m にそろえ、昇降は駅の真上だけで行う。`,
          }));
        }
      }
    }

    for (let i = 0; i < active.length; i++) {
      const a = active[i];
      for (let j = i + 1; j < active.length; j++) {
        const b = active[j];
        if (a.inZone && b.inZone) continue;
        const dv = Math.abs(a.p.y - b.p.y);
        if (dv >= sepV) continue;
        const dh = Math.hypot(a.p.x - b.p.x, a.p.z - b.p.z);
        if (!closest || dh < closest.distance_m) closest = { trips: [a.f.trip.id, b.f.trip.id], t, distance_m: dh };
        if (dh >= sepH) continue;
        record(`near_miss|${a.f.trip.id}|${b.f.trip.id}`, t, dh, () => ({
          type: 'near_miss', trips: [a.f.trip.id, b.f.trip.id], t,
          pos: { x: (a.p.x + b.p.x) / 2, y: (a.p.y + b.p.y) / 2, z: (a.p.z + b.p.z) / 2 },
          distance_m: dh, vertical_m: dv,
          hint: nearMissHint(network, a.f.trip, b.f.trip, dh, dv, { sepH, sepV, cruise, headway }),
          needs_headway_s: needHeadway(network, a.f.trip, b.f.trip, { sepH, cruise, headway }),
        }));
      }
    }
  }

  const all = [...events.values()]
    .sort((p, q) => TYPE_ORDER[p.type] - TYPE_ORDER[q.type] || p.severity - q.severity || p.t - q.t)
    .map(({ severity, t_first, t_last, ...v }) => ({
      ...v,
      t: r1(v.t),
      pos: { x: r1(v.pos.x), y: r1(v.pos.y), z: r1(v.pos.z) },
      distance_m: r1(v.distance_m),
      ...(v.vertical_m != null ? { vertical_m: r1(v.vertical_m) } : {}),
      t_first: r1(t_first),
      duration_s: r1(t_last - t_first + DT),
    }));
  const byType = { near_miss: 0, building: 0, no_fly: 0, layer: 0 };
  for (const v of all) byType[v.type]++;

  return {
    status: all.length ? 'FAIL' : 'PASS',
    violations: all.slice(0, MAX_VIOLATIONS),
    stats: {
      drones: new Set(network.trips.map((t) => t.drone ?? t.id)).size,
      trips: flights.length,
      samples,
      dt_s: DT,
      t_start: tStart,
      t_end: tEnd,
      violations_total: all.length,
      headway_s: headway ?? null,
      // near_miss をすべて解くのに要る headway_s（追いつきが原因のものだけ。無ければ null）
      suggested_headway_s: all.reduce((m, v) => (v.needs_headway_s > (m ?? 0) ? v.needs_headway_s : m), null),
      by_type: byType,
      closest_pair: closest && { trips: closest.trips, t: r1(closest.t), distance_m: r1(closest.distance_m) },
    },
  };
}

// 同じ線路で、最速の後続機が最遅の先行機に追いつかないために要る運転間隔（秒）
export function safeHeadway(network, lineId, direction, { sepH, cruise }) {
  const track = network.lines.find((l) => l.id === lineId)?.tracks?.[direction] ?? [];
  // 最長の駅間距離で見積もる（駅に着くたびにダイヤへ戻るので、差が開くのは1駅間ぶんだけ）
  const atStation = (v) => network.stations.some((s) => Math.hypot(v[0] - s.pos[0], v[2] - s.pos[1]) < 60);
  let leg = 0;
  let run = 0;
  for (let k = 1; k < track.length; k++) {
    run += Math.hypot(track[k][0] - track[k - 1][0], track[k][2] - track[k - 1][2]);
    leg = Math.max(leg, run);
    if (atStation(track[k])) run = 0;
  }
  const slow = cruise * SLOWEST;
  const fast = cruise * FASTEST;
  return Math.ceil(leg / slow - leg / fast + sepH / slow);
}

// 同じ線路の2便の追いつきを解くのに要る headway_s。発車間隔は headway_s に比例するので、
// いまの headway_s × （要る発車間隔 ÷ いまの発車間隔）。追いつきでなければ undefined
function needHeadway(network, a, b, { sepH, cruise, headway }) {
  if (a.path || b.path) return undefined; // OD モードは運転間隔ではなく、出現時刻と経路で直す
  if (a.line !== b.line || a.direction !== b.direction || !headway) return undefined;
  const gap = Math.abs(a.stops[0].dep - b.stops[0].dep);
  const need = safeHeadway(network, a.line, a.direction, { sepH, cruise });
  return gap > 0 ? Math.ceil((headway * need) / gap) : undefined;
}

function nearMissHint(network, a, b, dh, dv, { sepH, sepV, cruise, headway }) {
  const where = `水平 ${r1(dh)}m・垂直 ${r1(dv)}m（必要: 水平 ${sepH}m 以上または垂直 ${sepV}m 以上）`;
  if (a.path || b.path) {
    return `${a.id}（${a.stops[0].station}→${a.stops.at(-1).station}）と ${b.id}（${b.stops[0].station}→${b.stops.at(-1).station}）が接近。${where}。空路は変えず、engine/overrides.json に headway_s を書いて予約方式に切り替える（後から出る便の出現時刻を遅らせるか、別経路へ回す）。`;
  }
  if (a.line === b.line && a.direction === b.direction) {
    const gap = Math.abs(a.stops[0].dep - b.stops[0].dep);
    const [lead, follow] = a.stops[0].dep <= b.stops[0].dep ? [a, b] : [b, a];
    const need = safeHeadway(network, a.line, a.direction, { sepH, cruise });
    const fix = needHeadway(network, a, b, { sepH, cruise, headway });
    const how = fix
      ? `engine/overrides.json の headway_s を ${headway} → ${fix} 秒以上に延ばす（発車間隔が ${need} 秒以上になる）。`
      : `発車間隔を ${need} 秒以上に延ばす。`;
    return `${a.line} 線 ${a.direction} で後続 ${follow.id} が先行 ${lead.id} に追いついた。${where}。発車間隔が ${r1(gap)} 秒しかなく、突風で速い機体が遅い機体に追いつく。${how}`;
  }
  if (a.line === b.line) {
    return `${a.line} 線の上りと下り（${a.id} と ${b.id}）が近づいた。${where}。engine/router.mjs で複線の左右のずらし幅を広げる。`;
  }
  return `${a.line} 線の ${a.id} と ${b.line} 線の ${b.id} が交差した。${where}。engine/overrides.json でどちらかの路線の始発を ${Math.ceil((sepH * 2) / (cruise * SLOWEST))} 秒以上ずらすか、2路線のレイヤーを ${sepV}m 以上離す。`;
}
