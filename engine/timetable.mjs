// ダイヤ作り（gakuさん）: SPEC と固定の空路から便（trips）を作る。空路は変えず、変えるのはダイヤだけ。
// makeTrips(spec, { stations, lines }, overrides) -> trips（network.json の trips と同じ形）
//
// 決まりごと:
//   運転間隔   headway_s = overrides.headway_s ?? spec.service.headway_s（overrides は自己修復が書く）
//   平常時     1方向あたり trips_per_track 本を headway_s おきに出す
//   ラッシュ   chaos.rush_hour_drones 機を平常時の便に足し、同じ時間帯（headway_s × trips_per_track）に出す。
//              増発ぶんは線路に均等に割り振る。便が増えるぶん発車間隔が縮む（発車間隔 = 時間帯 ÷ その線路の便数）。
//              headway_s を延ばすと時間帯が広がり、発車間隔も同じ割合で延びる。
//   時差       路線ごとに始発を LINE_STAGGER_S ずつずらす（渋谷で同時に昇降しないように）
//   余裕時分   駅間は最遅機（巡航 ×(1 - speed_var)）でも定時に着く時間で組む
//   直通       through_service の from 線で hub に着いた機体が、THROUGH_TRANSFER_S 後に to 線の便になる
// 時刻の意味（arr = 屋上に着地、dep = 巡航高度で発車）は trajectory.mjs と同じ。
// 乱数は使わないので、同じ SPEC と overrides なら毎回同じダイヤになる。
import { stopIndices, VERTICAL_SPEED_MPS, ROOF_DWELL_S } from './trajectory.mjs';

export const LINE_STAGGER_S = 30;
export const THROUGH_TRANSFER_S = 20;

const pad = (n, w) => String(n).padStart(w, '0');

// 1方向ぶんの停車パターン（始発を 0 とした arr / dep）
function stopPattern(spec, stations, line, direction) {
  const track = line.tracks[direction];
  const ids = direction === 'down' ? line.stations : [...line.stations].reverse();
  const st = ids.map((id) => stations.find((s) => s.id === id));
  const idx = stopIndices(track, st.map((s) => s.pos));
  if (!idx) throw new Error(`${line.id} 線 ${direction} の経路に駅が足りません`);
  const alt = line.altitude_m;
  const slow = spec.safety.cruise_speed_mps * (1 - (spec.chaos?.gust?.speed_var ?? 0));
  const climb = (s) => Math.max(0, alt - s.roof_m) / VERTICAL_SPEED_MPS;
  let t = 0;
  return ids.map((id, i) => {
    if (i > 0) {
      let len = 0;
      for (let k = idx[i - 1] + 1; k <= idx[i]; k++) {
        len += Math.hypot(track[k][0] - track[k - 1][0], track[k][2] - track[k - 1][2]);
      }
      t += Math.ceil(len / slow + climb(st[i]));
    }
    const arr = t;
    if (i < ids.length - 1) t += ROOF_DWELL_S + Math.ceil(climb(st[i]));
    return { station: id, arr, dep: t };
  });
}

// 線路（路線 × 方向）ごとの便数。直通で機体を受け取る線路は、渡す側と同じ本数になる
function tripCounts(spec, tracks) {
  const normal = spec.service.trips_per_track;
  const rush = spec.chaos?.rush_hour_drones;
  const own = tracks.filter((tr) => !tr.feeder); // 自前の機体を出す線路
  const counts = new Map(own.map((tr) => [tr.key, normal]));
  if (Number.isFinite(rush) && rush > 0) {
    const extra = Math.floor(rush / own.length);
    own.forEach((tr, i) => counts.set(tr.key, normal + extra + (i < rush % own.length ? 1 : 0)));
  }
  for (const tr of tracks) if (tr.feeder) counts.set(tr.key, counts.get(tr.feeder.key));
  return counts;
}

export function makeTrips(spec, { stations, lines }, overrides = {}) {
  const headway = Number.isFinite(overrides?.headway_s) ? overrides.headway_s : spec.service.headway_s;
  const window = headway * spec.service.trips_per_track; // 平常時に1方向の便が出きる時間帯

  const tracks = [];
  lines.forEach((line, li) => {
    for (const direction of ['down', 'up']) {
      const pattern = stopPattern(spec, stations, line, direction);
      tracks.push({ key: `${line.id}|${direction}`, line, direction, pattern, offset: li * LINE_STAGGER_S, feeder: null });
    }
  });
  // 直通: from 線で hub に着く線路 → to 線で hub を出る線路
  for (const ts of spec.through_service ?? []) {
    const from = tracks.find((tr) => tr.line.id === ts.from && tr.pattern.at(-1).station === ts.hub);
    const to = tracks.find((tr) => tr.line.id === ts.to && tr.pattern[0].station === ts.hub);
    if (from && to) to.feeder = from;
  }

  const counts = tripCounts(spec, tracks);
  let droneSeq = 0;
  const seqByLine = new Map();
  const made = new Map(); // 線路 -> その線路の便（直通の受け渡しに使う）
  const trips = [];
  const emit = (tr) => {
    if (made.has(tr.key)) return;
    if (tr.feeder) emit(tr.feeder);
    const n = counts.get(tr.key);
    const interval = Math.floor(window / n);
    const list = [];
    for (let k = 0; k < n; k++) {
      const fed = tr.feeder ? made.get(tr.feeder.key)[k] : null;
      const start = fed ? fed.stops.at(-1).arr + THROUGH_TRANSFER_S : tr.offset + k * interval;
      const seq = (seqByLine.get(tr.line.id) ?? 0) + 1;
      seqByLine.set(tr.line.id, seq);
      const trip = {
        id: `${tr.line.id}-${pad(seq, 3)}`,
        line: tr.line.id,
        direction: tr.direction,
        drone: fed ? fed.drone : `D-${pad(++droneSeq, 2)}`,
        stops: tr.pattern.map((s) => ({ station: s.station, arr: s.arr + start, dep: s.dep + start })),
      };
      if (fed) trip.through_from = fed.id;
      list.push(trip);
    }
    made.set(tr.key, list);
  };
  // 機体番号が路線の並びどおりになるよう、自前の機体を出す線路から先に作る
  for (const tr of tracks) if (!tr.feeder) emit(tr);
  for (const tr of tracks) emit(tr);
  for (const tr of tracks) trips.push(...made.get(tr.key));
  return trips;
}
