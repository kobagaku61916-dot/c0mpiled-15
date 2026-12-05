// OD モードの計画（gakuさん）: 個別のスタート・ゴール・出発時刻を持つ機体を、空路グラフの上に流す
// planOD(spec, graph, overrides, opts) -> { trips, stats }
//
// 需要   … seed 固定の乱数で、機体ごとに startNode・goalNode（直線で min_trip_m 以上離す）・startTime を決める。
//           同時に飛ぶ機体数 ≒ 出現レート × 平均の飛行時間 なので、レート = 目標の同時機体数 ÷ 平均の飛行時間 とし、
//           等間隔の枠 + 乱数のずれで出現させる（一斉に出て消える山を作らない）。
// 経路   … A*（費用は所要時間。水平は巡航速度、垂直は昇降速度）。層が複数あるグラフでは、便の向きで決めた層を優先する。
// 組み方 … naive    : 乱数で決めた startTime と最短経路のまま流す。安全は物理ゲートが確かめる（run-1）
//           reserved : startTime の早い順に1機ずつ、時空間の予約表（位置 × 時刻）に重ならない最も早い出現時刻を探す。
//                      待つのは出現前（地上）だけで、飛び始めたら止まらない = 空中待機 0。
//                      待つ機体は、元の経路を避けた同じ層の別経路も試し、早く着くほうを採る（run-2）
// 予約表は物理ゲートと同じ 0.5 秒刻み・同じ判定（水平・垂直）で作るので、reserved の結果は必ずゲートを通る。
// 突風は入れない（OD の便は計画どおりの速度で飛ぶ）。同じ SPEC・グラフ・overrides なら毎回同じ結果になる。
import { pathPosition } from '../trajectory.mjs';

const DT = 0.5; // 物理ゲートのサンプリング間隔と同じ
const CELL_M = 64; // 予約表の水平のマス（判定距離より大きく）
const RESERVE_BUFFER_M = 5; // 予約のときだけ水平の基準に足す余裕
// 垂直の余裕: 斜めの経路どうしが、ちょうど基準の高度差ですれ違う瞬間は、計算の誤差で物理ゲートと判定が分かれる。
// 基準ぎりぎり（+0.01m まで）も近づきすぎとして扱う。ただし両方が水平飛行で、高度差がぴったり基準と同じ（層どうし）なら、ゲートと同じく通す。
const RESERVE_BUFFER_V_M = 0.01;
const DELAY_STEP_S = 0.5; // 出現を遅らせるときの刻み（物理ゲートの刻みと同じ）
const MAX_DELAY_S = 7200;
const REROUTE_AFTER_S = 0; // 待ちがこれを超えたら、別経路も比べる（0 = 少しでも待つなら比べる）
const REROUTE_PENALTY = 3; // 別経路を探すとき、元の経路のエッジにかける倍率
const OFFSET_M = 20000; // 座標を正の数にそろえる

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// 層の割り当て: グラフが複数の層（graph.layers）を持つとき、便の向きで巡航する層を決める。
// 東へ向かう便（ゴールがスタートより東）は一番低い層、西へ向かう便は一番高い層。正面から向かい合う便は必ず別の層になる。
// 間の層（車道のグラフなら 100m）は発着点のある層で、斜めの上り下りが取れない短い便だけが残る。
// 決めた層以外のエッジは所要時間を OFF_LAYER_COST 倍に数えるだけで、禁止はしない。
const OFF_LAYER_COST = 2;
function layerFor(graph, s, g) {
  const L = graph.layers ?? [];
  if (L.length < 2) return null;
  return graph.nodes[g].x >= graph.nodes[s].x ? L[0] : L[L.length - 1];
}

// A*: 戻り値は { nodes: [ノード番号...], edges: [エッジ番号...], dur } か null
// penalty: Map(エッジ番号 -> 倍率)、prefer: 優先する層（null なら層を見ない）
function astar(graph, start, goal, penalty = null, prefer = null) {
  const { nodes, out, cruise } = graph;
  const n = nodes.length;
  const g = new Float64Array(n).fill(Infinity);
  const prevNode = new Int32Array(n).fill(-1);
  const prevEdge = new Array(n);
  const closed = new Uint8Array(n);
  const gx = nodes[goal].x;
  const gz = nodes[goal].z;
  const h = (i) => Math.hypot(nodes[i].x - gx, nodes[i].z - gz) / cruise;
  // 2分ヒープ（費用とノードを別の配列で持つ）
  const hc = [];
  const hn = [];
  const push = (c, v) => {
    let i = hc.length;
    hc.push(c); hn.push(v);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (hc[p] <= c) break;
      hc[i] = hc[p]; hn[i] = hn[p];
      i = p;
    }
    hc[i] = c; hn[i] = v;
  };
  const pop = () => {
    const top = hn[0];
    const c = hc.pop();
    const v = hn.pop();
    const len = hc.length;
    if (len) {
      let i = 0;
      for (;;) {
        let m = 2 * i + 1;
        if (m >= len) break;
        if (m + 1 < len && hc[m + 1] < hc[m]) m++;
        if (hc[m] >= c) break;
        hc[i] = hc[m]; hn[i] = hn[m];
        i = m;
      }
      hc[i] = c; hn[i] = v;
    }
    return top;
  };
  g[start] = 0;
  push(h(start), start);
  while (hc.length) {
    const u = pop();
    if (closed[u]) continue;
    closed[u] = 1;
    if (u === goal) break;
    for (const e of out[u]) {
      if (closed[e.to]) continue;
      let w = e.dur;
      if (prefer != null && e.layer != null && e.layer !== prefer) w *= OFF_LAYER_COST;
      if (penalty) w *= penalty.get(e.id) ?? 1;
      const cost = g[u] + w;
      if (cost < g[e.to]) {
        g[e.to] = cost;
        prevNode[e.to] = u;
        prevEdge[e.to] = e;
        push(cost + h(e.to), e.to);
      }
    }
  }
  if (!closed[goal]) return null;
  const path = [goal];
  const edges = [];
  const durs = [];
  let dur = 0;
  for (let v = goal; v !== start; v = prevNode[v]) {
    const e = prevEdge[v];
    path.push(prevNode[v]);
    edges.push(e.id);
    durs.push(e.dur);
    dur += e.dur;
  }
  return { nodes: path.reverse(), edges: edges.reverse(), durs: durs.reverse(), dur };
}

const r2 = (v) => Math.round(v * 100) / 100;
// 経路 → [[x, y, z, 出現からの秒], ...]
function timedPath(graph, route) {
  const pts = [];
  let t = 0;
  route.nodes.forEach((ni, k) => {
    if (k > 0) t += route.durs[k - 1];
    const n = graph.nodes[ni];
    pts.push([n.x, n.y, n.z, r2(t)]);
  });
  return pts;
}
// 出現から DT 刻みの位置（Float64Array に x, y, z, level を詰める）
// level = 1 は、高度が変わらない区間の途中にいること。そのときの y は誤差なくノードの高度と同じになる
const STRIDE = 4;
function samplesOf(rel) {
  const end = rel.at(-1)[3];
  const n = Math.floor(end / DT + 1e-9) + 1;
  const out = new Float64Array(n * STRIDE);
  let k = 0;
  for (let j = 0; j < n; j++) {
    const t = j * DT;
    while (k + 2 < rel.length && rel[k + 1][3] <= t) k++;
    const p = pathPosition(rel, t);
    out[j * STRIDE] = p.x; out[j * STRIDE + 1] = p.y; out[j * STRIDE + 2] = p.z;
    out[j * STRIDE + 3] = rel[k][1] === rel[k + 1][1] ? 1 : 0;
  }
  return out;
}

// 需要: [{ start: ノード番号, goal: ノード番号, t: startTime, route }]
function makeDemand(graph, { seed, concurrent, horizon, minTrip }) {
  const rand = mulberry32(seed);
  const { pads, nodes } = graph;
  // 一方通行のグラフでは届かない組が多い。届くかどうかは、スタートごとに1回だけ幅優先で調べて覚えておく
  // （届かない組に A* をかけると、グラフ全体を探してしまう）
  const reach = new Map();
  const reachable = (s, g) => {
    let seen = reach.get(s);
    if (!seen) {
      seen = new Uint8Array(nodes.length);
      seen[s] = 1;
      const queue = [s];
      for (let q = 0; q < queue.length; q++) for (const e of graph.out[queue[q]]) if (!seen[e.to]) { seen[e.to] = 1; queue.push(e.to); }
      reach.set(s, seen);
    }
    return seen[g] === 1;
  };
  const pick = () => {
    for (let tries = 0; tries < 200; tries++) {
      const s = pads[Math.floor(rand() * pads.length)];
      const g = pads[Math.floor(rand() * pads.length)];
      if (s === g || Math.hypot(nodes[s].x - nodes[g].x, nodes[s].z - nodes[g].z) < minTrip || !reachable(s, g)) continue;
      const route = astar(graph, s, g, null, layerFor(graph, s, g));
      if (route) return { start: s, goal: g, route };
    }
    return null;
  };
  // まず 40 組で平均の飛行時間を測り、出現レートを決める
  const probe = [];
  for (let i = 0; i < 40; i++) { const od = pick(); if (od) probe.push(od); }
  if (!probe.length) throw new Error('空路グラフ上に、条件を満たすスタートとゴールの組がありません');
  const meanDur = probe.reduce((s, od) => s + od.route.dur, 0) / probe.length;
  const rate = concurrent / meanDur; // 機/秒
  const count = Math.max(1, Math.round(rate * horizon));
  const demand = [];
  for (let i = 0; i < count; i++) {
    const od = i < probe.length ? probe[i] : pick();
    if (!od) continue;
    const t = Math.round(((i + rand()) / rate) / DT) * DT; // 等間隔の枠の中で乱数ぶんずらす
    demand.push({ ...od, t });
  }
  demand.sort((a, b) => a.t - b.t);
  return { demand, meanDur, rate };
}

export function planOD(spec, graph, overrides = {}, opts = {}) {
  const sepH = spec.safety.min_separation_m;
  const sepV = spec.safety.min_vertical_m;
  const mode = overrides?.scheduler === 'naive' || overrides?.scheduler === 'reserved'
    ? overrides.scheduler : Number.isFinite(overrides?.headway_s) ? 'reserved' : 'naive';
  const cfg = {
    seed: spec.chaos?.seed ?? 42,
    concurrent: opts.concurrent ?? 30,
    horizon: opts.horizon ?? 600,
    minTrip: opts.minTrip ?? 800,
  };
  const { demand, meanDur } = makeDemand(graph, cfg);

  // ---- 予約表: (時刻の刻み, 水平のマス, 高さのマス) -> その瞬間そこにいる機体の位置 ----
  const table = new Map();
  const keyOf = (ti, cx, cz, cy) => ((ti * 1024 + cx) * 1024 + cz) * 32 + cy;
  const cellOf = (v) => Math.floor((v + OFFSET_M) / CELL_M);
  const limit = sepH + RESERVE_BUFFER_M;
  const limitV = sepV + RESERVE_BUFFER_V_M;
  // t0（DT の倍数）に出現したとき、予約済みの機体と近づきすぎないか
  function fits(samples, t0) {
    const base = Math.round(t0 / DT);
    for (let j = 0; j * STRIDE < samples.length; j++) {
      const x = samples[j * STRIDE];
      const y = samples[j * STRIDE + 1];
      const z = samples[j * STRIDE + 2];
      const level = samples[j * STRIDE + 3];
      const cx = cellOf(x);
      const cz = cellOf(z);
      const cy = Math.floor(y / limitV);
      for (let ax = cx - 1; ax <= cx + 1; ax++) {
        for (let az = cz - 1; az <= cz + 1; az++) {
          for (let ay = Math.max(0, cy - 1); ay <= cy + 1; ay++) {
            const cell = table.get(keyOf(base + j, ax, az, ay));
            if (!cell) continue;
            for (let k = 0; k < cell.length; k += STRIDE) {
              const dy = Math.abs(cell[k + 1] - y);
              if (dy < limitV && !(dy === sepV && level === 1 && cell[k + 3] === 1) && Math.hypot(cell[k] - x, cell[k + 2] - z) < limit) return false;
            }
          }
        }
      }
    }
    return true;
  }
  function book(samples, t0) {
    const base = Math.round(t0 / DT);
    for (let j = 0; j * STRIDE < samples.length; j++) {
      const key = keyOf(base + j, cellOf(samples[j * STRIDE]), cellOf(samples[j * STRIDE + 2]), Math.floor(samples[j * STRIDE + 1] / limitV));
      const cell = table.get(key) ?? table.set(key, []).get(key);
      cell.push(samples[j * STRIDE], samples[j * STRIDE + 1], samples[j * STRIDE + 2], samples[j * STRIDE + 3]);
    }
  }
  // 重ならない最も早い出現の遅れ。cap より遅くなるなら null（ほかの候補のほうが早いと分かっているとき、探索を打ち切る）
  const earliest = (samples, want, cap = MAX_DELAY_S) => {
    for (let d = 0; d <= cap; d += DELAY_STEP_S) if (fits(samples, want + d)) return d;
    return null;
  };

  // ---- 1機ずつ確定する ----
  const flights = [];
  let rerouted = 0;
  for (const od of demand) {
    let route = od.route;
    let rel = timedPath(graph, route);
    let delay = 0;
    if (mode === 'reserved') {
      let samples = samplesOf(rel);
      delay = earliest(samples, od.t);
      if (delay == null || delay > REROUTE_AFTER_S) {
        // 候補: 元の経路のエッジを避けた、同じ層の別経路。到着（待ち + 所要時間）が早くなるときだけ採る。
        // ほかの層へ逃がす候補は入れない（向かい合う便と同じ層に入り、後続の便の待ちがかえって増える。実測で確認）
        const seen = new Set([route.edges.join()]);
        const tries = [[new Map(route.edges.map((id) => [id, REROUTE_PENALTY])), layerFor(graph, od.start, od.goal)]];
        let moved = false;
        for (const [penalty, prefer] of tries) {
          const alt = astar(graph, od.start, od.goal, penalty, prefer);
          if (!alt || seen.has(alt.edges.join())) continue;
          seen.add(alt.edges.join());
          const best = delay == null ? Infinity : delay + route.dur;
          if (alt.dur >= best) continue;
          const altRel = timedPath(graph, alt);
          const altSamples = samplesOf(altRel);
          const altDelay = earliest(altSamples, od.t, Math.min(MAX_DELAY_S, best - alt.dur));
          if (altDelay != null && altDelay + alt.dur < best) {
            route = alt; rel = altRel; samples = altSamples; delay = altDelay; moved = true;
          }
        }
        if (moved) rerouted++;
      }
      if (delay == null) throw new Error(`OD 便を ${MAX_DELAY_S} 秒以内に流せません（需要が空路の能力を大きく超えている）`);
      book(samples, od.t + delay);
    }
    flights.push({ od, route, rel, want: od.t, start: od.t + delay });
  }

  // ---- 便にする（network.json の trips と同じ形 + path）----
  const width = Math.max(4, String(flights.length).length);
  const pad = (n) => String(n).padStart(width, '0');
  const lineOf = (rel) => {
    // 水平に一番長く飛ぶ高度を、その便の色分け用の「路線」にする
    const byAlt = new Map();
    for (let k = 1; k < rel.length; k++) {
      if (rel[k][1] !== rel[k - 1][1]) continue;
      byAlt.set(rel[k][1], (byAlt.get(rel[k][1]) ?? 0) + Math.hypot(rel[k][0] - rel[k - 1][0], rel[k][2] - rel[k - 1][2]));
    }
    const best = [...byAlt.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0];
    return `L${best ? best[0] : rel[0][1]}`;
  };
  const trips = flights.map((f, i) => {
    const path = f.rel.map(([x, y, z, t]) => [x, y, z, r2(f.start + t)]);
    return {
      id: `OD-${pad(i + 1)}`,
      line: lineOf(f.rel),
      direction: 'down',
      drone: `D-${pad(i + 1)}`,
      stops: [
        { station: graph.nodes[f.od.start].id, arr: f.start, dep: f.start },
        { station: graph.nodes[f.od.goal].id, arr: path.at(-1)[3], dep: path.at(-1)[3] },
      ],
      path,
    };
  });

  // ---- 出荷ログ用の数字 ----
  const waits = flights.map((f) => f.start - f.want);
  const first = Math.min(...trips.map((t) => t.stops[0].arr));
  const last = Math.max(...trips.map((t) => t.stops[1].arr));
  const events = trips.flatMap((t) => [[t.stops[0].arr, 1], [t.stops[1].arr, -1]]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let now = 0;
  let peak = 0;
  for (const [, d] of events) { now += d; peak = Math.max(peak, now); }
  // 迂回率 = 飛んだ水平距離 ÷ スタートとゴールの直線距離（1 に近いほどまっすぐ）
  let flown = 0;
  let straight = 0;
  for (const f of flights) {
    for (let k = 1; k < f.rel.length; k++) flown += Math.hypot(f.rel[k][0] - f.rel[k - 1][0], f.rel[k][2] - f.rel[k - 1][2]);
    straight += Math.hypot(f.rel.at(-1)[0] - f.rel[0][0], f.rel.at(-1)[2] - f.rel[0][2]);
  }
  const airborne = trips.reduce((s, t) => s + (t.stops[1].arr - t.stops[0].arr), 0);
  // 流れが立ち上がってから最後の機体が出るまで（定常の区間）の平均
  const steadyFrom = first + meanDur;
  const steadyTo = Math.max(...trips.map((t) => t.stops[0].arr));
  let steady = 0;
  if (steadyTo > steadyFrom) {
    for (const t of trips) steady += Math.max(0, Math.min(t.stops[1].arr, steadyTo) - Math.max(t.stops[0].arr, steadyFrom));
    steady /= steadyTo - steadyFrom;
  }
  return {
    trips,
    stats: {
      mode,
      trips: trips.length,
      drones: trips.length,
      concurrent_target: cfg.concurrent,
      concurrent_steady: Math.round(steady * 10) / 10,
      concurrent_peak: peak,
      mean_trip_s: Math.round(airborne / trips.length),
      detour_ratio: Math.round((flown / straight) * 100) / 100,
      horizon_s: cfg.horizon,
      span_s: last - first,
      ground_wait_total_s: waits.reduce((a, b) => a + b, 0), // 出現を遅らせた合計（すべて飛ぶ前）
      ground_wait_max_s: Math.max(0, ...waits),
      delayed_trips: waits.filter((w) => w > 0).length,
      rerouted_trips: rerouted,
      trips_per_hour: Math.round((trips.length / (last - first)) * 3600),
    },
  };
}
