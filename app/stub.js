// Viewer-only trajectory stub, used only while engine/trajectory.mjs positionAt is unavailable (throws).
// Never copy this into engine/. The physics gate does not use it.
// Interpolate directional track polylines by arc length; use vertical roof-to-cruise transitions at stations.
// Coordinates: metres from Shibuya Station; x east, z north, y model height.

const VERTICAL_MPS = 5;

function nearestVertex(track, pos, from = 0) {
  let best = from, bestD = Infinity;
  for (let i = from; i < track.length; i++) {
    const d = Math.hypot(track[i][0] - pos[0], track[i][2] - pos[1]);
    if (d < bestD) { bestD = d; best = i; }
  }
  return best;
}

function alongPolyline(pts, f) {
  if (pts.length === 1) return pts[0];
  const seg = [];
  let total = 0;
  for (let i = 1; i < pts.length; i++) {
    const d = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][2] - pts[i - 1][2]);
    seg.push(d); total += d;
  }
  let s = f * total;
  for (let i = 0; i < seg.length; i++) {
    if (s <= seg[i] || i === seg.length - 1) {
      const k = seg[i] ? Math.min(1, s / seg[i]) : 1;
      const a = pts[i], b = pts[i + 1];
      return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
    }
    s -= seg[i];
  }
  return pts[pts.length - 1];
}

const cache = new WeakMap();
function prepare(network, trip) {
  let p = cache.get(trip);
  if (p) return p;
  const line = network.lines.find((l) => l.id === trip.line);
  const track = line.tracks[trip.direction];
  const st = Object.fromEntries(network.stations.map((s) => [s.id, s]));
  let from = 0;
  const idx = trip.stops.map((stop) => (from = nearestVertex(track, st[stop.station].pos, from)));
  p = { line, track, st, idx, alt: line.altitude_m };
  cache.set(trip, p);
  return p;
}

export function stubPositionAt(network, trip, t) {
  const stops = trip.stops;
  if (!stops?.length || t < stops[0].arr || t > stops[stops.length - 1].arr) return null;
  const { track, st, idx, alt } = prepare(network, trip);
  const roof = (i) => st[stops[i].station].roof_m ?? 0;
  for (let i = 0; i < stops.length; i++) {
    const s = stops[i];
    const v = track[idx[i]];
    if (t >= s.arr && t <= s.dep) return { x: v[0], y: roof(i), z: v[2] };
    const next = stops[i + 1];
    if (next && t > s.dep && t < next.arr) {
      const T = next.arr - s.dep;
      const up = Math.min(T * 0.25, Math.abs(alt - roof(i)) / VERTICAL_MPS);
      const down = Math.min(T * 0.25, Math.abs(alt - roof(i + 1)) / VERTICAL_MPS);
      const dt = t - s.dep;
      if (dt < up) return { x: v[0], y: roof(i) + (alt - roof(i)) * (dt / up), z: v[2] };
      if (dt > T - down) {
        const w = track[idx[i + 1]];
        const k = (T - dt) / down;
        return { x: w[0], y: roof(i + 1) + (alt - roof(i + 1)) * k, z: w[2] };
      }
      const f = (dt - up) / Math.max(1e-6, T - up - down);
      const [x, y, z] = alongPolyline(track.slice(idx[i], idx[i + 1] + 1), f);
      return { x, y, z };
    }
  }
  const last = track[idx[idx.length - 1]];
  return { x: last[0], y: roof(stops.length - 1), z: last[2] };
}
