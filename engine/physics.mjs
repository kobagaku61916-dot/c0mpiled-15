// Sampled physics checks (gaku), shared by factory/physics_gate.mjs and tests.
// checkPhysics(network, spec) -> { status: PASS|FAIL, violations, stats }
//
// Sample every flight through positionAt at DT-second intervals and check:
// near_miss: both horizontal and vertical thresholds violated; exclude pairs inside station zones.
// building: within building_clearance_m of the footprint and below roof plus clearance.
// no_fly: inside a SPEC exclusion circle/polygon, regardless of altitude.
// layer: outside station zones and more than LAYER_TOLERANCE_M from the line's height.
// Group repeated violations for the same pair/object and record the closest observed sample.
import { positionAt, tripSpan } from './trajectory.mjs';
import { zoneShape, pointInPolygon, distToPolygonEdge } from './nofly.mjs';

export const DT = 0.5; // Sampling interval in seconds; not a continuous-time separation guarantee.
const LAYER_TOLERANCE_M = 5;
const MAX_VIOLATIONS = 100; // Maximum reported records; stats.violations_total retains the count.
const TYPE_ORDER = { near_miss: 0, building: 1, no_fly: 2, layer: 3 };
const SLOWEST = 0.7; // Legacy line schedules use the slowest aircraft (nominal cruise x 0.7).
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
  // Check SPEC exclusions plus network.json zones added for OD mode.
  const noFly = [...(spec.no_fly ?? []), ...(network.no_fly ?? [])].map(zoneShape);
  const lineById = new Map(network.lines.map((l) => [l.id, l]));
  const headway = network.overrides?.headway_s ?? spec.service?.headway_s; // Headway used by the current schedule.

  const flights = [];
  for (const trip of network.trips) {
    const span = tripSpan(network, trip);
    if (!span) continue;
    const line = lineById.get(trip.line);
    // OD paths can change altitude, so skip legacy line-layer checks; graph design supplies their geometry.
    const layerAlt = Array.isArray(trip.path) ? null : spec.layers[spec.lines[trip.line]?.layer] ?? line?.altitude_m;
    flights.push({ trip, span, layerAlt });
  }
  const tStart = flights.length ? Math.min(...flights.map((f) => f.span.start)) : 0;
  const tEnd = flights.length ? Math.max(...flights.map((f) => f.span.end)) : 0;

  const events = new Map(); // Key -> violation record with the most severe observed sample.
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
  let closest = null; // Closest pair outside station zones, useful for reporting a sampled PASS margin.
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
            hint: `${id} (${f.trip.line}, ${f.trip.direction}) passes ${r1(d)}m from ${b.name} at height ${r1(p.y)}m; requires at least ${clearance}m horizontal clearance or height ${b.top}m. Review the candidate geometry and obstacle model; the suggested extra horizontal offset is at least ${Math.ceil(clearance - d) + 5}m.`,
          }));
        }
      }
      for (const z of noFly) {
        if (z.kind === 'poly') {
          if (p.x < z.x0 || p.x > z.x1 || p.z < z.z0 || p.z > z.z1 || !pointInPolygon(z.pts, p.x, p.z)) continue;
          const depth = distToPolygonEdge(z.pts, p.x, p.z); // Depth inside the polygon boundary.
          record(`no_fly|${id}|${z.name}`, t, -depth, () => ({
            type: 'no_fly', trips: [id], object: z.name, t, pos: p, distance_m: depth,
            hint: `${id} (${f.trip.line}, ${f.trip.direction}) enters exclusion ${z.name} by ${r1(depth)}m. Check the path against the ${z.pts.length}-vertex polygon, then rebuild with node engine/build.mjs after correcting the input or planner. Rebuilding alone does not prove this conflict is resolved.`,
          }));
          continue;
        }
        const d = Math.hypot(p.x - z.cx, p.z - z.cz);
        if (d < z.r) {
          record(`no_fly|${id}|${z.name}`, t, d - z.r, () => ({
            type: 'no_fly', trips: [id], object: z.name, t, pos: p, distance_m: d,
            hint: `${id} (${f.trip.line}, ${f.trip.direction}) enters exclusion ${z.name} by ${r1(z.r - d)}m. Check the circle centered at [${z.cx},${z.cz}] with radius ${z.r}m, then rebuild after correcting the input or planner. Rebuilding alone does not prove this conflict is resolved.`,
          }));
        }
      }
      if (!inZone && f.layerAlt != null) {
        const off = Math.abs(p.y - f.layerAlt);
        if (off > LAYER_TOLERANCE_M) {
          record(`layer|${id}`, t, -off, () => ({
            type: 'layer', trips: [id], t, pos: p, distance_m: off,
            hint: `${id} flies at ${r1(p.y)}m outside a station zone; line ${f.trip.line} expects ${f.layerAlt}m +/-${LAYER_TOLERANCE_M}m. Align the legacy path with that height and restrict vertical transitions to station locations.`,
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
      // Headway needed for catch-up conflicts only; null if none.
      suggested_headway_s: all.reduce((m, v) => (v.needs_headway_s > (m ?? 0) ? v.needs_headway_s : m), null),
      by_type: byType,
      closest_pair: closest && { trips: closest.trips, t: r1(closest.t), distance_m: r1(closest.distance_m) },
    },
  };
}

// Headway preventing the fastest follower catching the slowest leader on a legacy track.
export function safeHeadway(network, lineId, direction, { sepH, cruise }) {
  const track = network.lines.find((l) => l.id === lineId)?.tracks?.[direction] ?? [];
  // Use the longest station interval; arrivals reset timing at each station.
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

// Legacy same-track catch-up fix: departure spacing scales with headway_s.
// New headway = current headway x required spacing / current spacing; undefined for other conflicts.
function needHeadway(network, a, b, { sepH, cruise, headway }) {
  if (a.path || b.path) return undefined; // OD mode repairs departure times and paths rather than legacy line headways.
  if (a.line !== b.line || a.direction !== b.direction || !headway) return undefined;
  const gap = Math.abs(a.stops[0].dep - b.stops[0].dep);
  const need = safeHeadway(network, a.line, a.direction, { sepH, cruise });
  return gap > 0 ? Math.ceil((headway * need) / gap) : undefined;
}

function nearMissHint(network, a, b, dh, dv, { sepH, sepV, cruise, headway }) {
  const where = `horizontal ${r1(dh)}m, vertical ${r1(dv)}m (requires horizontal >=${sepH}m or vertical >=${sepV}m)`;
  if (a.path || b.path) {
    return `${a.id} (${a.stops[0].station}->${a.stops.at(-1).station}) approaches ${b.id} (${b.stops[0].station}->${b.stops.at(-1).station}): ${where}. Keep the airway network fixed and set headway_s in engine/overrides.json to enable reservation mode, delaying departures or choosing another path in the existing graph.`;
  }
  if (a.line === b.line && a.direction === b.direction) {
    const gap = Math.abs(a.stops[0].dep - b.stops[0].dep);
    const [lead, follow] = a.stops[0].dep <= b.stops[0].dep ? [a, b] : [b, a];
    const need = safeHeadway(network, a.line, a.direction, { sepH, cruise });
    const fix = needHeadway(network, a, b, { sepH, cruise, headway });
    const how = fix
      ? `Increase engine/overrides.json headway_s from ${headway} to at least ${fix}s, giving departure spacing of at least ${need}s.`
      : `Increase departure spacing to at least ${need}s.`;
    return `Follower ${follow.id} catches leader ${lead.id} on ${a.line} (${a.direction}): ${where}. Departure spacing is only ${r1(gap)}s, allowing the faster gust-affected aircraft to catch the slower one. ${how}`;
  }
  if (a.line === b.line) {
    return `Opposite-direction trips ${a.id} and ${b.id} on ${a.line} approach: ${where}. Review the legacy paired-track horizontal offset before changing its approved geometry.`;
  }
  return `${a.id} on ${a.line} crosses ${b.id} on ${b.line}: ${where}. Shift one line's initial departure by at least ${Math.ceil((sepH * 2) / (cruise * SLOWEST))}s via engine/overrides.json, or review the layer design for at least ${sepV}m separation before changing approved geometry.`;
}
