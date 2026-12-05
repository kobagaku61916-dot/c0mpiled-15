// 運航の数字（gakuさん）: positionAt で全便を追い、空中待機（ホバリング）の秒数を実測する
// flightStats(network) -> { hover_s, hover_max_s, airborne_s }
// 空中待機 = 屋上より高い場所で、水平にも垂直にも動いていない時間。ダイヤの約束ではなく、実際の動きから数える。
import { positionAt, tripSpan } from './trajectory.mjs';

const STEP = 1; // 秒
const EPS = 1e-6;

export function flightStats(network) {
  const stationAt = new Map(network.stations.map((s) => [s.id, s]));
  let hover = 0;
  let hoverMax = 0;
  let airborne = 0;
  for (const trip of network.trips) {
    const span = tripSpan(network, trip);
    if (!span) continue;
    const stops = trip.stops.map((s) => stationAt.get(s.station)).filter(Boolean);
    // いま真下にある（一番近い）駅の屋上の高さ
    const roofBelow = (p) => stops.reduce((best, s) => {
      const d = Math.hypot(p.x - s.pos[0], p.z - s.pos[1]);
      return d < best.d ? { d, roof: s.roof_m } : best;
    }, { d: Infinity, roof: 0 }).roof;
    let prev = positionAt(network, trip, span.start);
    let run = 0;
    for (let t = span.start + STEP; t <= span.end; t += STEP) {
      const p = positionAt(network, trip, t);
      const still = Math.abs(p.x - prev.x) < EPS && Math.abs(p.z - prev.z) < EPS && Math.abs(p.y - prev.y) < EPS;
      const moving = !still;
      if (moving) airborne += STEP;
      // 屋上で止まっているのは地上待機。屋上より高い所で止まっていれば空中待機
      if (still && p.y > roofBelow(p) + 0.5) { run += STEP; hover += STEP; hoverMax = Math.max(hoverMax, run); } else run = 0;
      prev = p;
    }
  }
  return { hover_s: hover, hover_max_s: hoverMax, airborne_s: airborne };
}
