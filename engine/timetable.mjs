// ダイヤ作り（gakuさん）: SPEC と固定の空路から便（trips）を作る。空路は変えず、変えるのはダイヤだけ。
// planTimetable(spec, { stations, lines }, overrides) -> { trips, stats }
// makeTrips(spec, { stations, lines }, overrides)     -> trips（network.json の trips と同じ形）
//
// 入力は「駅」と「路線（方向ごとの経路 tracks）」だけ。路線や駅が増えても、この形で渡せばそのまま組める。
//
// 共通の決まりごと:
//   運転間隔   headway_s = overrides.headway_s ?? spec.service.headway_s（overrides は自己修復が書く）
//   平常時     1方向あたり trips_per_track 本を headway_s おきに出す
//   ラッシュ   chaos.rush_hour_drones 機を平常時の便に足し、同じ時間帯（headway_s × trips_per_track）に出す。
//              増発ぶんは線路に均等に割り振る。便が増えるぶん発車間隔が縮む（発車間隔 = 時間帯 ÷ その線路の便数）。
//   時差       路線ごとに始発を LINE_STAGGER_S ずつずらす（渋谷で同時に昇降しないように）
//   余裕時分   駅間は最遅機（巡航 ×(1 - speed_var)）でも定時に着く時間で組む
//   直通       through_service の from 線で hub に着いた機体が、THROUGH_TRANSFER_S 後に to 線の便になる
//
// 組み方は2通り（overrides.scheduler で明示もできる）:
//   naive    … 上の決まりごとをそのまま時刻にする。SPEC を素直に組むだけで、安全は物理ゲートが確かめる。
//               overrides.json が空のとき（run-1）はこちら。
//   reserved … 安全側の時空間予約。overrides.json に headway_s が書かれたら（自己修復後）こちら。
//               各便の希望時刻は naive と同じ。そのうえで次の2つを満たす最も早い時刻まで、地上で発車を遅らせる。
//               (1) 同じ線路: 先行との間隔 ≥ 最速の後続が最遅の先行に追いつかない間隔、かつ停車点が空く間隔
//               (2) 別の線路と近づく区間（競合区間）: 「最速なら入る時刻〜最遅なら出る時刻」の幅で予約し、重ねない
//               突風がどう出ても成り立つ条件なので、空中で待たせる必要がない。待つのは地上（始発の屋上）だけ。
//               予約方式では、さらに次の2つで「全便を出し終える時刻」を早める（空路は変えない。変えるのは配分と発車時刻だけ）。
//               段階3 分散 … ラッシュの増発ぶんを均等に割らず、出し終わりが一番早くなる線路へ1機ずつ配る
//                            （間隔を詰められる線路に多く、追いつき防止で間隔が長い線路に少なく）。overrides.balance: false で切る
//               段階2 位相 … 線路ごとの発車の位相（0〜最長の発車間隔、PHASE_STEP_S 刻み）を1本ずつ動かし、
//                            競合区間での待ちが減る組み合わせを探す。overrides.phase: false で切る
// 時刻の意味（arr = 遅くとも屋上にいる時刻、dep = 巡航高度で発車）は trajectory.mjs と同じ。
// 乱数も突風の seed も使わないので、同じ SPEC と overrides なら毎回同じダイヤになる。
import { stopIndices, VERTICAL_SPEED_MPS, ROOF_DWELL_S } from './trajectory.mjs';

export const LINE_STAGGER_S = 30;
export const THROUGH_TRANSFER_S = 20;
export const PADS_PER_STOP = 1; // 1つの停車点に同時に居られる機体の数（発着点を増やしたらここを変える）
const PAD_CLEAR_S = 5; // 停車点を空けてから次の機体を入れるまでの余裕
const ZONE_MARGIN_S = 2; // 競合区間の予約の前後に足す余裕
const ZONE_STEP_M = 10; // 競合区間を探すときの経路の刻み
const PHASE_STEP_S = 5; // 位相を探すときの刻み
const PHASE_PASSES = 2; // 全線路を何巡するか

const pad = (n, w) => String(n).padStart(w, '0');

// 1方向ぶんの停車パターン（始発を 0 とした arr / dep）と、駅間ごとの経路
function stopPattern(spec, stations, line, direction) {
  const track = line.tracks[direction];
  const ids = direction === 'down' ? line.stations : [...line.stations].reverse();
  const st = ids.map((id) => stations.find((s) => s.id === id));
  const idx = stopIndices(track, st.map((s) => s.pos));
  if (!idx) throw new Error(`${line.id} 線 ${direction} の経路に駅が足りません`);
  const alt = line.altitude_m;
  const slow = spec.safety.cruise_speed_mps * (1 - (spec.chaos?.gust?.speed_var ?? 0));
  const climb = (s) => Math.max(0, alt - s.roof_m) / VERTICAL_SPEED_MPS;
  const legs = [];
  let t = 0;
  const stops = ids.map((id, i) => {
    if (i > 0) {
      const pts = track.slice(idx[i - 1], idx[i] + 1).map((p) => [p[0], p[2]]);
      let len = 0;
      for (let k = 1; k < pts.length; k++) len += Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]);
      legs.push({ dep: t, len, pts, descent: climb(st[i]) });
      t += Math.ceil(len / slow + climb(st[i]));
    }
    const arr = t;
    if (i < ids.length - 1) t += ROOF_DWELL_S + Math.ceil(climb(st[i]));
    return { station: id, arr, dep: t };
  });
  return { stops, legs };
}

// 線路（路線 × 方向）ごとの便数。直通で機体を受け取る線路は、渡す側と同じ本数になる
// balance（段階3）: lim を渡すと、増発ぶんを「出し終わる時刻が一番早くなる線路」へ1機ずつ配る
function tripCounts(spec, tracks, balance) {
  const normal = spec.service.trips_per_track;
  const rush = spec.chaos?.rush_hour_drones;
  const own = tracks.filter((tr) => !tr.feeder); // 自前の機体を出す線路
  const counts = new Map(own.map((tr) => [tr.key, normal]));
  if (Number.isFinite(rush) && rush > 0 && balance) {
    // 直通で機体を渡す線路は均等割りのまま（ここを動かすと直通の便数が変わり、全体の便数が run-1 と合わなくなる）
    const share = (i) => Math.floor(rush / own.length) + (i < rush % own.length ? 1 : 0);
    let rest = Math.floor(rush);
    own.forEach((tr, i) => { if (tr.fed) { counts.set(tr.key, normal + share(i)); rest -= share(i); } });
    const free = own.filter((tr) => !tr.fed);
    // 残りは、1機増やしたときの出し終わり（始発の時差 + 発車間隔 ×（便数 - 1）+ 所要時間）が一番早い線路へ
    const step = new Map(free.map((tr) => [tr.key, trackGap(tr, balance)]));
    const finish = (tr, c) => tr.offset + (c - 1) * step.get(tr.key) + tr.stops.at(-1).arr;
    for (let n = 0; n < rest && free.length; n++) {
      let best = free[0];
      for (const tr of free) if (finish(tr, counts.get(tr.key) + 1) < finish(best, counts.get(best.key) + 1)) best = tr;
      counts.set(best.key, counts.get(best.key) + 1);
    }
  } else if (Number.isFinite(rush) && rush > 0) {
    const extra = Math.floor(rush / own.length);
    own.forEach((tr, i) => counts.set(tr.key, normal + extra + (i < rush % own.length ? 1 : 0)));
  }
  for (const tr of tracks) if (tr.feeder) counts.set(tr.key, counts.get(tr.feeder.key));
  return counts;
}

// (1) 同じ線路で要る発車間隔: 追いつかない間隔と、停車点が空く間隔の大きいほう
function trackGap(tr, { slow, fast, sepH }) {
  let catchUp = 0;
  for (const leg of tr.legs) catchUp = Math.max(catchUp, leg.len * (1 / slow - 1 / fast) + sepH / slow);
  let platform = 0;
  tr.stops.forEach((s, i) => {
    const from = i === 0 ? s.arr : s.arr - tr.legs[i - 1].descent; // 降り始めてから
    platform = Math.max(platform, s.dep - from + PAD_CLEAR_S); // 巡航高度で出ていくまで
  });
  return Math.ceil(Math.max(catchUp, platform / PADS_PER_STOP));
}

// (2) 競合区間: 別の線路どうしが、駅構内の外で「水平 sepH 未満かつ垂直 sepV 未満」になりうる区間
// 戻り値: [{ a: { track, leg, s0, s1 }, b: { track, leg, s0, s1 } }]（s は駅間の始点からの距離）
function conflictZones(tracks, stations, { sepH, sepV, zone }) {
  const reach = sepH + ZONE_STEP_M; // 刻みのぶん広めに取る
  const cell = reach;
  const grid = new Map();
  const samples = [];
  tracks.forEach((tr, ti) => {
    tr.legs.forEach((leg, li) => {
      let base = 0;
      for (let k = 1; k < leg.pts.length; k++) {
        const [ax, az] = leg.pts[k - 1];
        const [bx, bz] = leg.pts[k];
        const seg = Math.hypot(bx - ax, bz - az);
        const n = Math.max(1, Math.ceil(seg / ZONE_STEP_M));
        for (let j = 0; j <= n; j++) {
          const x = ax + ((bx - ax) * j) / n;
          const z = az + ((bz - az) * j) / n;
          if (stations.some((s) => Math.hypot(x - s.pos[0], z - s.pos[1]) < zone)) continue; // 駅構内は駅の閉塞で管理
          const p = { ti, li, s: base + (seg * j) / n, x, z };
          samples.push(p);
          const key = `${Math.floor(x / cell)},${Math.floor(z / cell)}`;
          (grid.get(key) ?? grid.set(key, []).get(key)).push(p);
        }
        base += seg;
      }
    });
  });
  const found = new Map();
  for (const p of samples) {
    const cx = Math.floor(p.x / cell);
    const cz = Math.floor(p.z / cell);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        for (const q of grid.get(`${cx + dx},${cz + dz}`) ?? []) {
          if (q.ti <= p.ti) continue;
          if (Math.abs(tracks[p.ti].alt - tracks[q.ti].alt) >= sepV) continue;
          if (Math.hypot(p.x - q.x, p.z - q.z) >= reach) continue;
          const key = `${p.ti}|${p.li}|${q.ti}|${q.li}`;
          const z = found.get(key) ?? found.set(key, {
            a: { track: p.ti, leg: p.li, s0: Infinity, s1: -Infinity },
            b: { track: q.ti, leg: q.li, s0: Infinity, s1: -Infinity },
          }).get(key);
          z.a.s0 = Math.min(z.a.s0, p.s); z.a.s1 = Math.max(z.a.s1, p.s);
          z.b.s0 = Math.min(z.b.s0, q.s); z.b.s1 = Math.max(z.b.s1, q.s);
        }
      }
    }
  }
  return [...found.values()];
}

export function planTimetable(spec, { stations, lines }, overrides = {}) {
  const repaired = Number.isFinite(overrides?.headway_s);
  const headway = repaired ? overrides.headway_s : spec.service.headway_s;
  const mode = overrides?.scheduler === 'naive' || overrides?.scheduler === 'reserved' ? overrides.scheduler : repaired ? 'reserved' : 'naive';
  const window = headway * spec.service.trips_per_track; // 平常時に1方向の便が出きる時間帯
  const cruise = spec.safety.cruise_speed_mps;
  const speedVar = spec.chaos?.gust?.speed_var ?? 0;
  const lim = {
    slow: cruise * (1 - speedVar), fast: cruise * (1 + speedVar),
    sepH: spec.safety.min_separation_m, sepV: spec.safety.min_vertical_m, zone: spec.safety.station_zone_m,
  };

  const tracks = [];
  lines.forEach((line, li) => {
    for (const direction of ['down', 'up']) {
      const { stops, legs } = stopPattern(spec, stations, line, direction);
      tracks.push({ key: `${line.id}|${direction}`, line, direction, alt: line.altitude_m, stops, legs, offset: li * LINE_STAGGER_S, feeder: null, fed: null });
    }
  });
  // 直通: from 線で hub に着く線路 → to 線で hub を出る線路
  for (const ts of spec.through_service ?? []) {
    const from = tracks.find((tr) => tr.line.id === ts.from && tr.stops.at(-1).station === ts.hub);
    const to = tracks.find((tr) => tr.line.id === ts.to && tr.stops[0].station === ts.hub);
    if (from && to) { to.feeder = from; from.fed = to; }
  }
  const balanced = mode === 'reserved' && overrides?.balance !== false;
  const counts = tripCounts(spec, tracks, balanced ? lim : null);
  const interval = (tr) => Math.floor(window / counts.get(tr.key));
  const endOf = (tr) => tr.stops.at(-1).arr;

  // ---- 発車時刻（便の始発の arr）を決める ----
  const starts = new Map(tracks.map((tr) => [tr.key, []])); // 線路 -> [{ want, start }]
  let phase = null; // 段階2で決めた位相（予約方式のときだけ）
  const zones = mode === 'reserved' ? conflictZones(tracks, stations, lim) : [];
  if (mode === 'naive') {
    const fill = (tr) => {
      if (starts.get(tr.key).length) return;
      if (tr.feeder) fill(tr.feeder);
      for (let k = 0; k < counts.get(tr.key); k++) {
        const want = tr.feeder ? starts.get(tr.feeder.key)[k].start + endOf(tr.feeder) + THROUGH_TRANSFER_S : tr.offset + k * interval(tr);
        starts.get(tr.key).push({ want, start: want });
      }
    };
    tracks.forEach(fill);
  } else {
    const gaps = new Map(tracks.map((tr) => [tr.key, trackGap(tr, lim)]));
    const zonesOf = tracks.map((_, ti) => zones.flatMap((z, zi) => [z.a.track === ti ? { zi, side: 'a', other: 'b', ...z.a } : null, z.b.track === ti ? { zi, side: 'b', other: 'a', ...z.b } : null].filter(Boolean)));
    const span = (tr, start, z) => [
      start + tr.legs[z.leg].dep + z.s0 / lim.fast - ZONE_MARGIN_S,
      start + tr.legs[z.leg].dep + z.s1 / lim.slow + ZONE_MARGIN_S,
    ];
    // delay[線路] 秒だけ位相をずらして全便を予約する。戻り値は発車時刻と、良し悪しを比べる数字
    const reserve = (delay) => {
      const out = new Map(tracks.map((tr) => [tr.key, []]));
      const booked = zones.map(() => ({ a: [], b: [] })); // 競合区間ごとの予約 [from, to]
      // 並ぶ時刻（at）の早い順に1便ずつ確定する（同時刻は路線の並び順）。直通を受ける便は、渡す便が決まってから並ぶ
      const queue = [];
      tracks.forEach((tr, ti) => {
        if (tr.feeder) return;
        for (let k = 0; k < counts.get(tr.key); k++) queue.push({ ti, k, want: tr.offset + k * interval(tr), at: tr.offset + k * interval(tr) + delay[ti] });
      });
      const compare = (p, q) => p.at - q.at || p.ti - q.ti || p.k - q.k;
      queue.sort(compare);
      while (queue.length) {
        const job = queue.shift();
        const tr = tracks[job.ti];
        const list = out.get(tr.key);
        let start = job.at;
        if (list.length) start = Math.max(start, list.at(-1).start + gaps.get(tr.key));
        for (let guard = 0; guard < 10000; guard++) {
          let pushed = false;
          for (const z of zonesOf[job.ti]) {
            const [from, to] = span(tr, start, z);
            for (const [f, t] of booked[z.zi][z.other]) {
              if (from < t && f < to) { start = Math.ceil(start + (t - from) + 1e-9); pushed = true; break; }
            }
            if (pushed) break;
          }
          if (!pushed) break;
        }
        for (const z of zonesOf[job.ti]) booked[z.zi][z.side].push(span(tr, start, z));
        list.push({ want: job.want, start });
        if (tr.fed) {
          const at = start + endOf(tr) + THROUGH_TRANSFER_S;
          const next = { ti: tracks.indexOf(tr.fed), k: job.k, want: at, at };
          // Preserve the stable sort order while inserting the only newly queued job.
          let lo = 0, hi = queue.length;
          while (lo < hi) {
            const mid = (lo + hi) >>> 1;
            if (compare(queue[mid], next) <= 0) lo = mid + 1;
            else hi = mid;
          }
          queue.splice(lo, 0, next);
        }
      }
      let finish = 0; // 最後の便が終点に着く時刻
      let sum = 0; // 発車時刻の合計（同じ finish なら、全体が早く出るほうを選ぶ）
      for (const tr of tracks) for (const x of out.get(tr.key)) { finish = Math.max(finish, x.start + endOf(tr)); sum += x.start; }
      return { out, finish, sum };
    };
    let delay = tracks.map(() => 0);
    let best = reserve(delay);
    // 段階2: 線路を1本ずつ、位相を動かして良くなるものを採る（競合区間が無ければ動かす意味がない）
    if (overrides?.phase !== false && zones.length) {
      const better = (p, q) => p.finish < q.finish || (p.finish === q.finish && p.sum < q.sum);
      const maxDelay = Math.max(...gaps.values());
      for (let pass = 0; pass < PHASE_PASSES; pass++) {
        let improved = false;
        tracks.forEach((tr, ti) => {
          if (tr.feeder) return;
          for (let d = 0; d <= maxDelay; d += PHASE_STEP_S) {
            if (d === delay[ti]) continue;
            const trial = delay.slice();
            trial[ti] = d;
            const r = reserve(trial);
            if (better(r, best)) { best = r; delay = trial; improved = true; }
          }
        });
        if (!improved) break;
      }
    }
    for (const [key, list] of best.out) starts.set(key, list);
    phase = Object.fromEntries(tracks.filter((tr) => !tr.feeder).map((tr) => [tr.key, delay[tracks.indexOf(tr)]]));
  }

  // ---- 便にする（便 ID と機体番号の振り方はどちらの組み方でも同じ）----
  let droneSeq = 0;
  const seqByLine = new Map();
  const made = new Map();
  const emit = (tr) => {
    if (made.has(tr.key)) return;
    if (tr.feeder) emit(tr.feeder);
    made.set(tr.key, starts.get(tr.key).map(({ start }, k) => {
      const fed = tr.feeder ? made.get(tr.feeder.key)[k] : null;
      const seq = (seqByLine.get(tr.line.id) ?? 0) + 1;
      seqByLine.set(tr.line.id, seq);
      const trip = {
        id: `${tr.line.id}-${pad(seq, 3)}`,
        line: tr.line.id,
        direction: tr.direction,
        drone: fed ? fed.drone : `D-${pad(++droneSeq, 2)}`,
        stops: tr.stops.map((s) => ({ station: s.station, arr: s.arr + start, dep: s.dep + start })),
      };
      if (fed) trip.through_from = fed.id;
      return trip;
    }));
  };
  // 機体番号が路線の並びどおりになるよう、自前の機体を出す線路から先に作る
  for (const tr of tracks) if (!tr.feeder) emit(tr);
  for (const tr of tracks) emit(tr);
  const trips = tracks.flatMap((tr) => made.get(tr.key));

  // ---- 出荷ログ用の数字 ----
  const waits = [...starts.values()].flat().map((s) => s.start - s.want);
  const first = Math.min(...trips.map((t) => t.stops[0].arr));
  const last = Math.max(...trips.map((t) => t.stops.at(-1).arr));
  const stats = {
    mode,
    headway_s: headway,
    trips: trips.length,
    drones: droneSeq,
    ground_wait_total_s: waits.reduce((a, b) => a + b, 0), // 希望時刻より遅らせた発車待ちの合計（すべて地上）
    ground_wait_max_s: Math.max(0, ...waits),
    delayed_trips: waits.filter((w) => w > 0).length,
    span_s: last - first,
    trips_per_hour: Math.round((trips.length / (last - first)) * 3600),
    conflict_zones: zones.length,
    min_gap_s: mode === 'reserved' ? Object.fromEntries(tracks.map((tr) => [tr.key, trackGap(tr, lim)])) : null,
    balanced, // 段階3: 増発ぶんを能力に応じて配ったか
    trips_by_track: Object.fromEntries(tracks.map((tr) => [tr.key, counts.get(tr.key)])),
    phase_s: phase, // 段階2: 線路ごとにずらした発車の位相
  };
  return { trips, stats };
}

export function makeTrips(spec, network, overrides = {}) {
  return planTimetable(spec, network, overrides).trips;
}
