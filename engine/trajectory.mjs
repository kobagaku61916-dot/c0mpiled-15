// Trip -> position at time t (gaku).
// Shared by physics and viewer. Metres from the Shibuya origin: x east, z north, y model height.
//
// positionAt(network, trip, t) -> { x, y, z } or null outside the trip's active interval.
// Legacy line trips travel between waypoints and climb/descend vertically at stations.
//
// Legacy schedule interpretation:
// arr: scheduled rooftop arrival time.
// dep: time at cruise height when horizontal travel starts; ascent immediately precedes it.
// Between stops: travel, descend immediately at the next stop, then wait on its roof for arr.
// Legacy gust variation changes per-leg speed by +/- speed_var; seed, trip ID and leg fix the result.
// Calls are deterministic; aircraft do not fall behind schedule and early arrivals wait on the roof.
// Thus arr is a latest rooftop-arrival time; the legacy model avoids airborne waiting.

export const VERTICAL_SPEED_MPS = 5; // Assumed vertical speed, inferred from the original hand-authored schedule; not aircraft validation.
export const ROOF_DWELL_S = 20; // Assumed rooftop dwell time used by legacy scheduling.
const DEFAULTS = { seed: 42, speed_var: 0.3, cruise_speed_mps: 15 }; // Fallback values when network.json omits them.

// Deterministic string hash in [0, 1): FNV-1a plus final mixing.
function hash01(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

// Legacy actual cruise speed for leg i, in m/s.
export function gustSpeed(network, trip, leg) {
  const seed = network.chaos?.seed ?? DEFAULTS.seed;
  const speedVar = network.chaos?.gust?.speed_var ?? DEFAULTS.speed_var;
  const cruise = network.safety?.cruise_speed_mps ?? DEFAULTS.cruise_speed_mps;
  return cruise * (1 + (hash01(`${seed}|${trip.id}|${leg}`) * 2 - 1) * speedVar);
}

// Match each station to a successive nearest track vertex; other vertices are pass-through points.
// stopIndices(track, [[x, z], ...]) returns indices, or null if there are too few track points.
export function stopIndices(track, positions) {
  const out = [];
  let from = 0;
  for (const pos of positions) {
    if (from >= track.length) return null;
    let best = from;
    let bestD = Infinity;
    for (let i = from; i < track.length; i++) {
      const d = Math.hypot(track[i][0] - pos[0], track[i][2] - pos[1]);
      if (d < bestD) { bestD = d; best = i; }
    }
    out.push(best);
    from = best + 1;
  }
  return out;
}

const cache = new WeakMap(); // trip -> { network, plan }

function buildPlan(network, trip) {
  const line = network.lines.find((l) => l.id === trip.line);
  const track = line?.tracks?.[trip.direction];
  const stops = trip.stops;
  if (!track || track.length === 0 || !Array.isArray(stops) || stops.length === 0) return null;
  const alt = line.altitude_m ?? track[0][1];
  const stationById = new Map(network.stations.map((s) => [s.id, s]));

  const sts = stops.map((stop) => stationById.get(stop.station));
  if (sts.some((st) => !st)) return null;
  const idx = stopIndices(track, sts.map((st) => st.pos));
  if (!idx) return null;
  const points = stops.map((stop, i) => ({
    idx: idx[i], x: track[idx[i]][0], z: track[idx[i]][2], roof: sts[i].roof_m ?? 0, arr: stop.arr, dep: stop.dep,
  }));

  const legs = [];
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i];
    const b = points[i + 1];
    const verts = track.slice(a.idx, b.idx + 1);
    const cum = [0];
    for (let k = 1; k < verts.length; k++) {
      cum.push(cum[k - 1] + Math.hypot(verts[k][0] - verts[k - 1][0], verts[k][2] - verts[k - 1][2]));
    }
    const length = cum[cum.length - 1];
    const descendAt = Math.max(a.dep, b.arr - Math.max(0, alt - b.roof) / VERTICAL_SPEED_MPS);
    const window = descendAt - a.dep; // Available horizontal-travel time.
    const planned = window > 0 ? length / window : Infinity;
    const speed = Math.max(gustSpeed(network, trip, i), planned); // Do not travel slower than the planned speed.
    const cruiseEnd = Number.isFinite(speed) && speed > 0 ? Math.min(descendAt, a.dep + length / speed) : a.dep;
    legs.push({ verts, cum, length, speed, cruiseEnd, descendAt });
  }
  return { alt, points, legs, start: points[0].arr, end: points[points.length - 1].arr };
}

function planFor(network, trip) {
  const hit = cache.get(trip);
  if (hit && hit.network === network) return hit.plan;
  const plan = buildPlan(network, trip);
  cache.set(trip, { network, plan });
  return plan;
}

// OD trip.path = [[x, y, z, time], ...]: piecewise constant-speed motion; null outside its interval.
// Pass t in the same time reference used by path, whether absolute or relative.
export function pathPosition(path, t) {
  const n = path.length;
  if (!n || !(t >= path[0][3] && t <= path[n - 1][3])) return null;
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (path[mid][3] <= t) lo = mid; else hi = mid;
  }
  const a = path[lo];
  const b = path[hi];
  const u = b[3] > a[3] ? (t - a[3]) / (b[3] - a[3]) : 0;
  return { x: a[0] + (b[0] - a[0]) * u, y: a[1] + (b[1] - a[1]) * u, z: a[2] + (b[2] - a[2]) * u };
}

// Active interval { start, end }, or null if the path/schedule cannot be read.
export function tripSpan(network, trip) {
  if (Array.isArray(trip.path)) return trip.path.length ? { start: trip.path[0][3], end: trip.path.at(-1)[3] } : null;
  const plan = planFor(network, trip);
  return plan ? { start: plan.start, end: plan.end } : null;
}

export function positionAt(network, trip, t) {
  if (Array.isArray(trip.path)) return pathPosition(trip.path, t); // OD mode follows the individual trip path instead of a legacy line.
  const plan = planFor(network, trip);
  if (!plan || !(t >= plan.start && t <= plan.end)) return null;
  const { alt, points, legs } = plan;

  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const leg = legs[i];
    // Wait on the rooftop, then climb to reach cruise height at dep.
    if (t <= p.dep || !leg) {
      const y = leg ? Math.max(p.roof, Math.min(alt, alt - (p.dep - t) * VERTICAL_SPEED_MPS)) : p.roof;
      return { x: p.x, y, z: p.z };
    }
    const next = points[i + 1];
    if (t > next.arr) continue;
    // Horizontal travel.
    if (t < leg.cruiseEnd) {
      const s = (t - p.dep) * leg.speed;
      let k = 1;
      while (k < leg.cum.length - 1 && leg.cum[k] < s) k++;
      const segLen = leg.cum[k] - leg.cum[k - 1];
      const u = segLen > 0 ? (s - leg.cum[k - 1]) / segLen : 0;
      const a = leg.verts[k - 1];
      const b = leg.verts[k];
      return { x: a[0] + (b[0] - a[0]) * u, y: alt, z: a[2] + (b[2] - a[2]) * u };
    }
    // Descend immediately after horizontal arrival, then wait on the rooftop until arr.
    return { x: next.x, y: Math.max(next.roof, alt - (t - leg.cruiseEnd) * VERTICAL_SPEED_MPS), z: next.z };
  }
  return null;
}
