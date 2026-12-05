// Deterministic, elapsed-time camera choreography. Coordinates here are Three.js coordinates.
const DURATION = 60;
const clamp01 = (x) => Math.max(0, Math.min(1, x));
const ease = (x) => { const u = clamp01(x); return u * u * (3 - 2 * u); };
const mix = (a, b, u) => a + (b - a) * u;
const blend = (a, b, u) => a.map((v, i) => mix(v, b[i], u));

function intersection(a, b, c, d) {
  const ax = b[0] - a[0], az = b[2] - a[2];
  const bx = d[0] - c[0], bz = d[2] - c[2];
  const det = ax * bz - az * bx;
  if (Math.abs(det) < 1e-9) return null;
  const cx = c[0] - a[0], cz = c[2] - a[2];
  const u = (cx * bz - cz * bx) / det;
  const v = (cx * az - cz * ax) / det;
  if (u < -1e-9 || u > 1 + 1e-9 || v < -1e-9 || v > 1 + 1e-9) return null;
  return [a[0] + u * ax, a[2] + u * az];
}

function crossingOf(network) {
  const g = network.lines?.find((line) => line.id === 'G');
  const f = network.lines?.find((line) => line.id === 'F');
  if (!g || !f) throw new Error('Tour requires G and F in network.lines');
  const points = [];
  for (const ga of Object.values(g.tracks ?? {})) for (const fa of Object.values(f.tracks ?? {})) {
    for (let i = 1; i < ga.length; i++) for (let j = 1; j < fa.length; j++) {
      const p = intersection(ga[i - 1], ga[i], fa[j - 1], fa[j]);
      if (p && !points.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < 2)) points.push(p);
    }
  }
  if (!points.length) throw new Error('G and F have no planar crossing');
  // A shared station is also a mathematical crossing. Prefer a crossing outside its safety zone.
  const stations = network.stations ?? [];
  const away = points.filter(([x, z]) => stations.every((s) => Math.hypot(x - s.pos[0], z - s.pos[1]) > 150));
  return (away.length ? away : points).sort((a, b) => Math.hypot(...a) - Math.hypot(...b))[0];
}

function routeCenter(network) {
  const pts = network.lines.flatMap((line) => Object.values(line.tracks ?? {}).flat());
  if (!pts.length) return [0, 0];
  const xs = pts.map((p) => p[0]), zs = pts.map((p) => p[2]);
  return [(Math.min(...xs) + Math.max(...xs)) / 2, -(Math.min(...zs) + Math.max(...zs)) / 2];
}

export function createTour({ THREE, camera, controls, network, getDronePosition }) {
  const [crossX, crossZ] = crossingOf(network);
  const crossing = [crossX, 120, -crossZ];
  const [centerX, centerZ] = routeCenter(network);
  const iso = { pos: [crossX - 760, 470, -crossZ + 560], target: crossing };
  const opening = { pos: [-1100, 1500, 900], target: [0, 0, 0] };
  const angle0 = Math.atan2(560, -760);
  const radius = Math.hypot(760, 560);
  const orbit = (t) => {
    const u = ease((t - 10) / 12);
    const a = angle0 + u * 1.35;
    return { pos: [crossX + radius * Math.cos(a), 470, -crossZ + radius * Math.sin(a)], target: crossing };
  };
  const droneAt = (t) => {
    const p = getDronePosition?.(t);
    return p && [p.x, p.y, p.z].every(Number.isFinite) ? [p.x, p.y, p.z] : null;
  };
  const follow = (t) => {
    const p = droneAt(t);
    if (!p) return { pos: [crossX - 280, 260, -crossZ + 300], target: [0, 0, 0] };
    const before = droneAt(Math.max(22, t - 0.4));
    const after = droneAt(Math.min(40, t + 0.4));
    const dx = (after?.[0] ?? p[0]) - (before?.[0] ?? p[0]);
    const dz = (after?.[2] ?? p[2]) - (before?.[2] ?? p[2]);
    const length = Math.hypot(dx, dz);
    const vx = length > 0.01 ? dx / length : 1;
    const vz = length > 0.01 ? dz / length : 0;
    return { pos: [p[0] - vx * 170 - vz * 35, p[1] + 65, p[2] - vz * 170 + vx * 35],
      target: [p[0] + vx * 35, p[1] + 5, p[2] + vz * 35] };
  };
  const top = { pos: [centerX, 7000, centerZ], target: [centerX, 0, centerZ] };
  const district = { pos: [centerX, 12000, centerZ], target: [centerX, 0, centerZ] };
  const interpolate = (a, b, u) => ({ pos: blend(a.pos, b.pos, u), target: blend(a.target, b.target, u) });

  function update(tSec) {
    const t = Math.max(0, Math.min(DURATION, Number.isFinite(tSec) ? tSec : 0));
    let pose;
    if (t < 10) pose = interpolate(opening, iso, ease(t / 10));
    else if (t < 22) pose = orbit(t);
    else if (t < 40) pose = t < 25 ? interpolate(orbit(22), follow(t), ease((t - 22) / 3)) : follow(t);
    else if (t < 52) pose = interpolate(follow(40), top, ease((t - 40) / 12));
    else pose = interpolate(top, district, ease((t - 52) / 8));

    const topBlend = t < 40 ? 0 : ease((t - 40) / 12);
    camera.up.set(0, 1 - topBlend, -topBlend).normalize();
    camera.position.set(...pose.pos);
    controls.target.set(...pose.target);
    camera.lookAt(controls.target);
    controls.update();
  }

  return { update, duration: DURATION };
}
