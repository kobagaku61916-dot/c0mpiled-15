// SPEC exclusion shapes and planar distances (gaku), shared by graph planning and physics.
// Each no_fly item has one of these forms:
// Circle: { name, center: [x, z], radius_m }.
// Polygon: { name, polygon: [[x, z], ...] }; at least three points, either winding, may be concave.
// Metres from the Shibuya origin: x east, z north.

export function zoneShape(z) {
  if (Array.isArray(z.polygon)) {
    const pts = z.polygon.map((p) => [Number(p[0]), Number(p[1])]);
    if (pts.length < 3 || pts.some((p) => !Number.isFinite(p[0]) || !Number.isFinite(p[1]))) {
      throw new Error(`no_fly ${z.name}: polygon requires at least three [x, z] points`);
    }
    const xs = pts.map((p) => p[0]);
    const zs = pts.map((p) => p[1]);
    return { kind: 'poly', name: z.name, pts, x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) };
  }
  if (Array.isArray(z.center) && Number.isFinite(z.radius_m)) {
    return { kind: 'circle', name: z.name, cx: z.center[0], cz: z.center[1], r: z.radius_m };
  }
  throw new Error(`no_fly ${z.name}: requires center + radius_m (circle) or polygon`);
}

export function pointInPolygon(pts, x, z) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, zi] = pts[i];
    const [xj, zj] = pts[j];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

function distPointSeg(px, pz, a, b) {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const len2 = dx * dx + dz * dz;
  let t = len2 ? ((px - a[0]) * dx + (pz - a[1]) * dz) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(a[0] + t * dx - px, a[1] + t * dz - pz);
}

// Point-to-polygon-boundary distance, nonnegative both inside and outside.
export function distToPolygonEdge(pts, x, z) {
  let best = Infinity;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) best = Math.min(best, distPointSeg(x, z, pts[j], pts[i]));
  return best;
}

const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
function segmentsCross(a, b, c, d) {
  const d1 = cross(c, d, a);
  const d2 = cross(c, d, b);
  const d3 = cross(a, b, c);
  const d4 = cross(a, b, d);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

// Segment a-b distance to the polygon including its interior; zero for touching or crossing.
export function segPolygonDistance(pts, a, b) {
  if (pointInPolygon(pts, a[0], a[1]) || pointInPolygon(pts, b[0], b[1])) return 0;
  let best = Infinity;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const c = pts[j];
    const d = pts[i];
    if (segmentsCross(a, b, c, d)) return 0;
    best = Math.min(best, distPointSeg(a[0], a[1], c, d), distPointSeg(b[0], b[1], c, d), distPointSeg(c[0], c[1], a, b), distPointSeg(d[0], d[1], a, b));
  }
  return best;
}
