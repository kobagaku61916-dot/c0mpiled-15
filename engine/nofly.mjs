// 飛行禁止区域（SPEC の no_fly）の形と、平面上の距離の計算（gakuさん）。router.mjs と physics.mjs で共用する
// no_fly の1件は、次のどちらか:
//   円     … { name, center: [x, z], radius_m }
//   多角形 … { name, polygon: [[x, z], [x, z], ...] }   3点以上。向き（時計回り・反時計回り）は問わない。へこんだ形でもよい
// 座標は渋谷駅が原点のメートル（x = 東、z = 北）。

export function zoneShape(z) {
  if (Array.isArray(z.polygon)) {
    const pts = z.polygon.map((p) => [Number(p[0]), Number(p[1])]);
    if (pts.length < 3 || pts.some((p) => !Number.isFinite(p[0]) || !Number.isFinite(p[1]))) {
      throw new Error(`no_fly ${z.name}: polygon は [x, z] を3点以上`);
    }
    const xs = pts.map((p) => p[0]);
    const zs = pts.map((p) => p[1]);
    return { kind: 'poly', name: z.name, pts, x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) };
  }
  if (Array.isArray(z.center) && Number.isFinite(z.radius_m)) {
    return { kind: 'circle', name: z.name, cx: z.center[0], cz: z.center[1], r: z.radius_m };
  }
  throw new Error(`no_fly ${z.name}: center + radius_m（円）か polygon（多角形）のどちらかが要る`);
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

// 点から多角形の外周までの距離（内側でも外側でも正の値）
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

// 線分 a-b から多角形（内側を含む）までの距離。多角形に触れる・内側を通るなら 0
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
