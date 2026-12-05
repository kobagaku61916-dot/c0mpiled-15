// 便 → 時刻 t の位置（gakuさん）
// 物理ゲートとビューアは必ずこの関数を使う。座標は渋谷駅原点のメートル（x = 東、z = 北、y = 高度）。
//
// positionAt(network, trip, t) -> { x, y, z } | null（その時刻に飛んでいなければ null）
// 駅間は直線、駅では垂直に昇降する。
//
// ダイヤの読み方（手書きの network.json と同じ）:
//   arr = 屋上に着地した時刻
//   dep = 巡航高度に達して水平移動を始める時刻（その直前に VERTICAL_SPEED_MPS で上昇する）
//   駅間 = 水平移動 → 次の停車点に着いたらすぐ降下 → 屋上で arr を待つ（空中では待たない）
// 突風は「区間ごとの巡航速度の ±speed_var のぶれ」。seed・便 ID・区間番号だけで決まるので、
// どの順番で何度呼んでも同じ結果になる。ダイヤより遅くはならず、速い機体は早く着地して屋上で待つ。
// つまり arr は「遅くともこの時刻には屋上にいる」時刻で、空中待機（ホバリング）は 0 秒。

export const VERTICAL_SPEED_MPS = 5; // 昇降の速さ。SPEC には無く、手書きダイヤからの逆算
export const ROOF_DWELL_S = 20; // 屋上での停車時間。同上（ダイヤを作る側が使う）
const DEFAULTS = { seed: 42, speed_var: 0.3, cruise_speed_mps: 15 }; // network.json に無いときの値

// 文字列 → [0, 1) の決定的なハッシュ（FNV-1a + 仕上げの攪拌）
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

// 区間 leg の実際の巡航速度（m/s）
export function gustSpeed(network, trip, leg) {
  const seed = network.chaos?.seed ?? DEFAULTS.seed;
  const speedVar = network.chaos?.gust?.speed_var ?? DEFAULTS.speed_var;
  const cruise = network.safety?.cruise_speed_mps ?? DEFAULTS.cruise_speed_mps;
  return cruise * (1 + (hash01(`${seed}|${trip.id}|${leg}`) * 2 - 1) * speedVar);
}

// 停車点 = 経路の頂点のうち駅に最も近いもの（前から順に割り当てる。残りは通過点）
// stopIndices(track, [[x, z], ...]) -> 頂点の番号の配列。経路の頂点が足りなければ null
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
    const window = descendAt - a.dep; // 水平移動に使える時間
    const planned = window > 0 ? length / window : Infinity;
    const speed = Math.max(gustSpeed(network, trip, i), planned); // ダイヤより遅くはしない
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

// OD モードの便（trip.path = [[x, y, z, 時刻], ...]）: 点と点のあいだを等速でまっすぐ動く。時間帯の外は null
// 時刻は絶対時刻でも、出現からの秒でもよい（path に書いてある時刻と同じ物差しで t を渡す）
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

// 便が存在する時間帯 { start, end }。経路やダイヤが読めなければ null
export function tripSpan(network, trip) {
  if (Array.isArray(trip.path)) return trip.path.length ? { start: trip.path[0][3], end: trip.path.at(-1)[3] } : null;
  const plan = planFor(network, trip);
  return plan ? { start: plan.start, end: plan.end } : null;
}

export function positionAt(network, trip, t) {
  if (Array.isArray(trip.path)) return pathPosition(trip.path, t); // OD モード: 路線ではなく、便ごとの経路を飛ぶ
  const plan = planFor(network, trip);
  if (!plan || !(t >= plan.start && t <= plan.end)) return null;
  const { alt, points, legs } = plan;

  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const leg = legs[i];
    // 停車中（屋上で待ち、dep に巡航高度へ届くように上昇する）
    if (t <= p.dep || !leg) {
      const y = leg ? Math.max(p.roof, Math.min(alt, alt - (p.dep - t) * VERTICAL_SPEED_MPS)) : p.roof;
      return { x: p.x, y, z: p.z };
    }
    const next = points[i + 1];
    if (t > next.arr) continue;
    // 水平移動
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
    // 次の停車点に着いたらすぐ降下し、屋上で arr を待つ
    return { x: next.x, y: Math.max(next.roof, alt - (t - leg.cruiseEnd) * VERTICAL_SPEED_MPS), z: next.z };
  }
  return null;
}
