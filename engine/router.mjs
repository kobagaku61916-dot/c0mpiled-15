// 路線・高度レイヤー・迂回の計算（gakuさん）
// routeLine(spec, lineId) -> { down: [[x, y, z], ...], up: [[x, y, z], ...] }
//
// 入力は SPEC の stations / lines / layers / buildings / no_fly だけ。駅や路線、障害物が増えても同じ形で渡せば引ける。
// 引き方:
//   1. 駅から駅へ、障害物を避ける最短の中心線を引く（障害物の角を節点にした可視グラフ + ダイクストラ法）
//      ・ビル     … その路線の高度が「高さ + building_clearance_m」より低いビルだけを避ける
//      ・no_fly   … 飛行禁止区域（円か多角形。形は nofly.mjs）。高度によらず避ける。SPEC に足せば、次の build で自動的に迂回する
//   2. 中心線を進行方向の右へ TRACK_OFFSET_M ずらして複線にする（下りと上りで左右に分かれる）
// 障害物は「余裕高 + 複線のずらし幅 + ROUTE_MARGIN_M」だけ太らせて避けるので、ずらした後の線路も余裕を保つ。
// 乱数は使わない。同じ SPEC なら毎回同じ経路になる。
import { zoneShape, pointInPolygon, distToPolygonEdge, segPolygonDistance } from './nofly.mjs';
import { loadPlateau } from './plateau.mjs';

export const TRACK_OFFSET_M = 40; // 中心線から各線路まで（上りと下りは 80m 離れる）
const ROUTE_MARGIN_M = 10;
const CIRCLE_SIDES = 16; // 円を何角形で近似するか
const EPS = 1e-6;

// ---- 障害物（太らせた形）----
function obstaclesFor(spec, altitude, plateau) {
  const clearance = spec.safety.building_clearance_m;
  const grow = TRACK_OFFSET_M + ROUTE_MARGIN_M;
  const out = [];
  for (const b of spec.buildings ?? []) {
    if (altitude >= b.height + clearance) continue; // 上を越えられる
    const g = clearance + grow;
    out.push({ kind: 'rect', name: b.name, x0: b.pos[0] - b.size[0] / 2 - g, x1: b.pos[0] + b.size[0] / 2 + g, z0: b.pos[1] - b.size[1] / 2 - g, z1: b.pos[1] + b.size[1] / 2 + g });
  }
  // 実測データは高度ごとに必要な棟だけ採用する。凸包の外接矩形を
  // 複線幅とビル余裕高の分だけ広げるので、丸めた線路も安全側になる。
  for (const [i, b] of (plateau?.buildings ?? []).entries()) {
    if (altitude >= b.h + clearance) continue;
    const g = clearance + grow;
    out.push({ kind: 'rect', name: `PLATEAU-${i}`, x0: b.minX - g, x1: b.maxX + g, z0: b.minZ - g, z1: b.maxZ + g });
  }
  for (const z of spec.no_fly ?? []) {
    const s = zoneShape(z);
    out.push(s.kind === 'circle' ? { ...s, r: s.r + grow } : { ...s, grow }); // 多角形は「外周から grow 以内」を障害物とする
  }
  return out;
}

function contains(o, [x, z]) {
  if (o.kind === 'rect') return x > o.x0 + EPS && x < o.x1 - EPS && z > o.z0 + EPS && z < o.z1 - EPS;
  if (o.kind === 'poly') return pointInPolygon(o.pts, x, z) || distToPolygonEdge(o.pts, x, z) < o.grow - EPS;
  return Math.hypot(x - o.cx, z - o.cz) < o.r - EPS;
}

// 線分 a-b が障害物の内側を通るか（縁に触れるだけなら通らない扱い）
function blocks(o, a, b) {
  if (o.kind === 'poly') return segPolygonDistance(o.pts, a, b) < o.grow - EPS;
  if (o.kind === 'circle') {
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const len2 = dx * dx + dz * dz;
    let t = len2 ? ((o.cx - a[0]) * dx + (o.cz - a[1]) * dz) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(a[0] + t * dx - o.cx, a[1] + t * dz - o.cz) < o.r - EPS;
  }
  // 長方形: 線分を内側に切り詰めて、長さが残れば通っている
  let t0 = 0;
  let t1 = 1;
  const d = [b[0] - a[0], b[1] - a[1]];
  const lo = [o.x0 + EPS, o.z0 + EPS];
  const hi = [o.x1 - EPS, o.z1 - EPS];
  for (let i = 0; i < 2; i++) {
    if (Math.abs(d[i]) < 1e-12) {
      if (a[i] <= lo[i] || a[i] >= hi[i]) return false;
    } else {
      let u0 = (lo[i] - a[i]) / d[i];
      let u1 = (hi[i] - a[i]) / d[i];
      if (u0 > u1) [u0, u1] = [u1, u0];
      t0 = Math.max(t0, u0);
      t1 = Math.min(t1, u1);
      if (t0 >= t1) return false;
    }
  }
  return t1 - t0 > 1e-9;
}

// 障害物の外側を回るときに通る点
function cornersOf(o) {
  if (o.kind === 'rect') {
    return [[o.x0 - 1, o.z0 - 1], [o.x1 + 1, o.z0 - 1], [o.x1 + 1, o.z1 + 1], [o.x0 - 1, o.z1 + 1]];
  }
  // 円は外接する多角形の頂点。多角形は各頂点のまわりに同じ輪を置く（太らせた形の角が丸くなるため）
  const ring = (cx, cz, radius) => {
    const r = radius / Math.cos(Math.PI / CIRCLE_SIDES) + 1; // 輪の辺が円の外に出る半径
    return Array.from({ length: CIRCLE_SIDES }, (_, i) => {
      const a = (2 * Math.PI * i) / CIRCLE_SIDES;
      return [cx + r * Math.cos(a), cz + r * Math.sin(a)];
    });
  };
  if (o.kind === 'poly') return o.pts.flatMap(([x, z]) => ring(x, z, o.grow));
  return ring(o.cx, o.cz, o.r);
}

// a から b への、障害物を避ける最短の折れ線
function shortestPathVisible(a, b, active) {
  // 駅そのものを覆っている障害物は避けようがないので、その区間では数えない
  const free = (p, q) => !active.some((o) => blocks(o, p, q));
  if (free(a, b)) return [a, b];
  const nodes = [a, b];
  for (const o of active) for (const c of cornersOf(o)) if (!active.some((p) => contains(p, c))) nodes.push(c);
  const n = nodes.length;
  const dist = new Array(n).fill(Infinity);
  const prev = new Array(n).fill(-1);
  const done = new Array(n).fill(false);
  dist[0] = 0;
  for (;;) {
    let u = -1;
    for (let i = 0; i < n; i++) if (!done[i] && (u < 0 || dist[i] < dist[u])) u = i;
    if (u < 0 || dist[u] === Infinity || u === 1) break;
    done[u] = true;
    for (let v = 0; v < n; v++) {
      if (done[v]) continue;
      const d = dist[u] + Math.hypot(nodes[v][0] - nodes[u][0], nodes[v][1] - nodes[u][1]);
      if (d < dist[v] - 1e-9 && free(nodes[u], nodes[v])) { dist[v] = d; prev[v] = u; }
    }
  }
  if (dist[1] === Infinity) throw new Error('障害物を避ける経路が見つかりません');
  const path = [];
  for (let v = 1; v >= 0; v = prev[v]) path.unshift(nodes[v]);
  return path;
}

function shortestPath(a, b, obstacles) {
  // 最初は直線にかかる障害物のみで可視グラフを作る。迂回線が別の
  // 障害物に当たれば追加して解き直す。全棟で全点対を調べずに済む。
  const available = obstacles.filter((o) => !contains(o, a) && !contains(o, b));
  const chosen = [];
  const seen = new Set();
  let path = [a, b];
  for (let attempt = 0; attempt <= available.length; attempt++) {
    let added = 0;
    for (const o of available) {
      if (seen.has(o)) continue;
      if (path.slice(1).some((p, i) => blocks(o, path[i], p))) {
        seen.add(o); chosen.push(o); added++;
      }
    }
    if (!added) return path;
    path = shortestPathVisible(a, b, chosen);
  }
  throw new Error('障害物を避ける経路が収束しません');
}

// 折れ線を進行方向の右へ d メートルずらす（角は二等分線の方向へ）
function offsetRight(pts, d) {
  const normals = [];
  for (let i = 1; i < pts.length; i++) {
    const dx = pts[i][0] - pts[i - 1][0];
    const dz = pts[i][1] - pts[i - 1][1];
    const len = Math.hypot(dx, dz) || 1;
    normals.push([dz / len, -dx / len]); // 進行方向 (dx, dz) の右は (dz, -dx)
  }
  return pts.map((p, i) => {
    const n1 = normals[Math.max(0, i - 1)];
    const n2 = normals[Math.min(normals.length - 1, i)];
    let mx = n1[0] + n2[0];
    let mz = n1[1] + n2[1];
    const m = Math.hypot(mx, mz) || 1;
    mx /= m; mz /= m;
    const k = Math.min(2, 1 / Math.max(1e-6, mx * n1[0] + mz * n1[1])); // 鋭い角で飛び出しすぎないように
    return [p[0] + mx * d * k, p[1] + mz * d * k];
  });
}

// 路線の中心線（駅を順に結び、障害物を避ける）。戻り値は [[x, z], ...]
export function centerline(spec, lineId, plateau = loadPlateau()) {
  const line = spec.lines[lineId];
  if (!line) throw new Error(`路線 ${lineId} が SPEC にありません`);
  const altitude = spec.layers[line.layer];
  const obstacles = obstaclesFor(spec, altitude, plateau);
  const pts = [];
  line.stations.forEach((id, i) => {
    const pos = spec.stations[id].pos;
    if (i === 0) { pts.push(pos); return; }
    try {
      pts.push(...shortestPath(spec.stations[line.stations[i - 1]].pos, pos, obstacles).slice(1));
    } catch (e) {
      throw new Error(`${lineId} 線 ${line.stations[i - 1]}→${id}: ${e.message}`);
    }
  });
  return pts;
}

export function routeLine(spec, lineId, plateau = loadPlateau()) {
  const altitude = spec.layers[spec.lines[lineId]?.layer];
  const center = centerline(spec, lineId, plateau);
  const lift = (pts) => pts.map(([x, z]) => [Math.round(x), altitude, Math.round(z)]);
  return {
    down: lift(offsetRight(center, TRACK_OFFSET_M)),
    up: lift(offsetRight([...center].reverse(), TRACK_OFFSET_M)),
  };
}
