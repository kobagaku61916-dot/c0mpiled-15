// OD planning (gaku): individual origin, destination and departure requests on an airway graph.
// planOD(spec, graph, overrides, opts) -> { trips, stats }
//
// Demand: seeded randomness selects startNode, goalNode (at least min_trip_m apart) and startTime.
// Target concurrency approximates arrival rate x mean duration; rate = target / mean duration.
// Use regularly spaced slots with seeded jitter rather than simultaneous bursts.
// Routes use A* travel-time costs with a soft direction-based preference when layers are present.
// naive: use requested startTime and shortest paths; the physics gate checks the resulting samples.
// reserved: process requests in time order and search the earliest unoccupied space-time reservation.
// Wait only before departure; modeled trips do not stop in midair.
// After REROUTE_AFTER_S, also try an alternative path and choose the earlier arrival.
// Reservations use 0.5 s sampling like the gate; this is not a guarantee of continuous-time safety.
// No gust model for OD paths. Identical SPEC, graph and overrides produce deterministic schedules.
import { pathPosition } from '../trajectory.mjs';

const DT = 0.5; // Same sampling interval as the physics gate.
const CELL_M = 64; // Horizontal reservation-cell size, larger than the nominal comparison distance.
const RESERVE_BUFFER_M = 5; // Extra horizontal margin during reservation.
// Vertical allowance handles numerical disagreement near a sloped-path threshold crossing.
// Treat up to +0.01 m as too close, except exactly separated horizontal layers, matching the gate.
const RESERVE_BUFFER_V_M = 0.01;
const DELAY_STEP_S = 2; // Departure-delay search step.
const MAX_DELAY_S = 7200;
const REROUTE_AFTER_S = 20;
const REROUTE_PENALTY = 3; // Multiplier on original edges when searching an alternative path.
const OFFSET_M = 20000; // Offset coordinates to nonnegative cell indices.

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

// Choose a preferred cruise layer from graph.layers based on trip direction.
// Eastbound prefers the lowest layer; westbound prefers the highest. This is not enforced separation.
// The intermediate road layer contains attachments and may also be used by other trips.
// Other-layer edges cost OFF_LAYER_COST times as much; they are not prohibited.
const OFF_LAYER_COST = 2;
function layerFor(graph, s, g) {
  const L = graph.layers ?? [];
  if (L.length < 2) return null;
  return graph.nodes[g].x >= graph.nodes[s].x ? L[0] : L[L.length - 1];
}

// A* returns { nodes: [indices], edges: [indices], dur } or null.
// penalty: Map(edge index -> multiplier); prefer: preferred layer, or null.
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
  // Binary heap with separate cost and node arrays.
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
// Route -> [[x, y, z, seconds since departure], ...].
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
// Positions at DT intervals since departure, packed as x/y/z in Float64Array.
function samplesOf(rel) {
  const end = rel.at(-1)[3];
  const n = Math.floor(end / DT + 1e-9) + 1;
  const out = new Float64Array(n * 3);
  for (let j = 0; j < n; j++) {
    const p = pathPosition(rel, j * DT);
    out[j * 3] = p.x; out[j * 3 + 1] = p.y; out[j * 3 + 2] = p.z;
  }
  return out;
}

// Demand: [{ start: node index, goal: node index, t: startTime, route }].
function makeDemand(graph, { seed, concurrent, horizon, minTrip }) {
  const rand = mulberry32(seed);
  const { pads, nodes } = graph;
  // Directed graphs have unreachable pairs; cache breadth-first reachability once per origin.
  // This avoids an exhaustive A* search for every unreachable destination.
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
  // Probe 40 pairs to estimate mean duration and set the arrival rate.
  const probe = [];
  for (let i = 0; i < 40; i++) { const od = pick(); if (od) probe.push(od); }
  if (!probe.length) throw new Error('No origin-destination pair in the airway graph meets the requested constraints');
  const meanDur = probe.reduce((s, od) => s + od.route.dur, 0) / probe.length;
  const rate = concurrent / meanDur; // Aircraft per second.
  const count = Math.max(1, Math.round(rate * horizon));
  const demand = [];
  for (let i = 0; i < count; i++) {
    const od = i < probe.length ? probe[i] : pick();
    if (!od) continue;
    const t = Math.round(((i + rand()) / rate) / DT) * DT; // Seeded jitter within regularly spaced slots.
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

  // ---- Reservations: (time slot, horizontal cell, height cell) -> aircraft positions ----
  const table = new Map();
  const keyOf = (ti, cx, cz, cy) => ((ti * 1024 + cx) * 1024 + cz) * 32 + cy;
  const cellOf = (v) => Math.floor((v + OFFSET_M) / CELL_M);
  const limit = sepH + RESERVE_BUFFER_M;
  const limitV = sepV + RESERVE_BUFFER_V_M;
  // Check separation from existing reservations for a departure at t0 (a multiple of DT).
  function fits(samples, t0) {
    const base = Math.round(t0 / DT);
    for (let j = 0; j * 3 < samples.length; j++) {
      const x = samples[j * 3];
      const y = samples[j * 3 + 1];
      const z = samples[j * 3 + 2];
      const cx = cellOf(x);
      const cz = cellOf(z);
      const cy = Math.floor(y / limitV);
      for (let ax = cx - 1; ax <= cx + 1; ax++) {
        for (let az = cz - 1; az <= cz + 1; az++) {
          for (let ay = Math.max(0, cy - 1); ay <= cy + 1; ay++) {
            const cell = table.get(keyOf(base + j, ax, az, ay));
            if (!cell) continue;
            for (let k = 0; k < cell.length; k += 3) {
              if (Math.abs(cell[k + 1] - y) < limitV && Math.abs(cell[k + 1] - y) !== sepV && Math.hypot(cell[k] - x, cell[k + 2] - z) < limit) return false;
            }
          }
        }
      }
    }
    return true;
  }
  function book(samples, t0) {
    const base = Math.round(t0 / DT);
    for (let j = 0; j * 3 < samples.length; j++) {
      const key = keyOf(base + j, cellOf(samples[j * 3]), cellOf(samples[j * 3 + 2]), Math.floor(samples[j * 3 + 1] / limitV));
      const cell = table.get(key) ?? table.set(key, []).get(key);
      cell.push(samples[j * 3], samples[j * 3 + 1], samples[j * 3 + 2]);
    }
  }
  const earliest = (samples, want) => {
    for (let d = 0; d <= MAX_DELAY_S; d += DELAY_STEP_S) if (fits(samples, want + d)) return d;
    return null;
  };

  // ---- Commit one flight at a time ----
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
        const alt = astar(graph, od.start, od.goal, new Map(route.edges.map((id) => [id, REROUTE_PENALTY])));
        if (alt && alt.edges.join() !== route.edges.join()) {
          const altRel = timedPath(graph, alt);
          const altSamples = samplesOf(altRel);
          const altDelay = earliest(altSamples, od.t);
          if (altDelay != null && (delay == null || altDelay + alt.dur < delay + route.dur)) {
            route = alt; rel = altRel; samples = altSamples; delay = altDelay; rerouted++;
          }
        }
      }
      if (delay == null) throw new Error(`Cannot schedule OD trip within ${MAX_DELAY_S}s; requested demand exceeds this planner's available capacity`);
      book(samples, od.t + delay);
    }
    flights.push({ od, route, rel, want: od.t, start: od.t + delay });
  }

  // ---- Build trips matching network.json plus per-trip path ----
  const width = Math.max(4, String(flights.length).length);
  const pad = (n) => String(n).padStart(width, '0');
  const lineOf = (rel) => {
    // Use the height with the longest horizontal distance as this trip's color-only line.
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

  // ---- Metrics for build logs ----
  const waits = flights.map((f) => f.start - f.want);
  const first = Math.min(...trips.map((t) => t.stops[0].arr));
  const last = Math.max(...trips.map((t) => t.stops[1].arr));
  const events = trips.flatMap((t) => [[t.stops[0].arr, 1], [t.stops[1].arr, -1]]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let now = 0;
  let peak = 0;
  for (const [, d] of events) { now += d; peak = Math.max(peak, now); }
  // Detour ratio = horizontal path length / origin-destination distance; nearer 1 is straighter.
  let flown = 0;
  let straight = 0;
  for (const f of flights) {
    for (let k = 1; k < f.rel.length; k++) flown += Math.hypot(f.rel[k][0] - f.rel[k - 1][0], f.rel[k][2] - f.rel[k - 1][2]);
    straight += Math.hypot(f.rel.at(-1)[0] - f.rel[0][0], f.rel.at(-1)[2] - f.rel[0][2]);
  }
  const airborne = trips.reduce((s, t) => s + (t.stops[1].arr - t.stops[0].arr), 0);
  // Mean concurrency after startup until the last requested departure.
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
      ground_wait_total_s: waits.reduce((a, b) => a + b, 0), // Total departure delay, entirely before flight.
      ground_wait_max_s: Math.max(0, ...waits),
      delayed_trips: waits.filter((w) => w > 0).length,
      rerouted_trips: rerouted,
      trips_per_hour: Math.round((trips.length / (last - first)) * 3600),
    },
  };
}
