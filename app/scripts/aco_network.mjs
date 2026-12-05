// Build an ant-colony air-route network through Shibuya buildings with ACO (Tetta)
// Usage: node app/scripts/aco_network.mjs   → app/public/aco/{network,routes-*,manifest}.json
// Concept layer; outside the physics gate. Does not modify app/public/network.json.
import { readFileSync, writeFileSync, mkdirSync, readdirSync, unlinkSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const T0 = Date.now();
const PUB = fileURLToPath(new URL('../public/', import.meta.url));
const OUT = PUB + 'aco/';

// ---------- parameters ----------
const P = {
  seed: 42,
  cell_m: 15,
  layers_m: [45, 75, 105, 135],
  buffer_m: 15, // Horizontal clearance
  vertical_margin_m: 10, // Blocked when building height >= layer altitude - 10 m
  demand_points: 180,
  demand_min_spacing_m: 110,
  routes: 50000,
  batches: 50,
  alpha: 2,
  beta: 3,
  rho: 0.1,
  Q: 400,
  tau0: 1,
  tau_min: 0.5,
  tau_max: 300,
  draw_min_usage: 8, // Hide edges with fewer traversals (routes.json retains all edges)
  min_od_m: 350,
};
Object.assign(P, JSON.parse(process.env.ACO_OVERRIDE ?? '{}')); // Tuning override

// ---------- seeded RNG (mulberry32) ----------
let s = P.seed >>> 0;
const rnd = () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

// ---------- grid ----------
const plateau = JSON.parse(readFileSync(PUB + 'plateau_buildings.json', 'utf8'));
const net = JSON.parse(readFileSync(PUB + 'network.json', 'utf8'));
const C = P.cell_m;
const X0 = -1200, X1 = 2700, Z0 = -2400, Z1 = 3800;
const NX = Math.ceil((X1 - X0) / C), NZ = Math.ceil((Z1 - Z0) / C), N = NX * NZ;
const cx = (i) => X0 + ((i % NX) + 0.5) * C;
const cz = (i) => Z0 + (Math.floor(i / NX) + 0.5) * C;
const cellOf = (x, z) => Math.max(0, Math.min(NZ - 1, Math.floor((z - Z0) / C))) * NX + Math.max(0, Math.min(NX - 1, Math.floor((x - X0) / C)));

const H = new Float32Array(N); // Maximum building height per cell
const floor = new Float32Array(N); // Total floor area (demand weight)
for (const b of plateau.b) {
  const h = b[0], n = (b.length - 1) / 2;
  let minx = 1e9, maxx = -1e9, minz = 1e9, maxz = -1e9, area = 0, sx = 0, sz = 0;
  for (let k = 0; k < n; k++) {
    const x = b[1 + 2 * k], z = b[2 + 2 * k], x2 = b[1 + 2 * ((k + 1) % n)], z2 = b[2 + 2 * ((k + 1) % n)];
    minx = Math.min(minx, x); maxx = Math.max(maxx, x); minz = Math.min(minz, z); maxz = Math.max(maxz, z);
    area += x * z2 - x2 * z; sx += x; sz += z;
  }
  area = Math.abs(area) / 2;
  const ix0 = Math.floor((minx - X0) / C), ix1 = Math.floor((maxx - X0) / C), iz0 = Math.floor((minz - Z0) / C), iz1 = Math.floor((maxz - Z0) / C);
  const hits = [];
  for (let iz = Math.max(0, iz0); iz <= Math.min(NZ - 1, iz1); iz++) for (let ix = Math.max(0, ix0); ix <= Math.min(NX - 1, ix1); ix++) {
    const px = X0 + (ix + 0.5) * C, pz = Z0 + (iz + 0.5) * C;
    let inside = false;
    for (let k = 0, j = n - 1; k < n; j = k++) {
      const xi = b[1 + 2 * k], zi = b[2 + 2 * k], xj = b[1 + 2 * j], zj = b[2 + 2 * j];
      if (zi > pz !== zj > pz && px < ((xj - xi) * (pz - zi)) / (zj - zi) + xi) inside = !inside;
    }
    if (inside) hits.push(iz * NX + ix);
  }
  if (!hits.length) hits.push(cellOf(sx / n, sz / n)); // Building smaller than a cell
  for (const i of hits) { if (h > H[i]) H[i] = h; floor[i] += (area * Math.max(1, h / 3.5)) / hits.length; }
}

// Eight neighbors: E NE N NW W SW S SE
const DX = [1, 1, 0, -1, -1, -1, 0, 1], DZ = [0, 1, 1, 1, 0, -1, -1, -1];
const DL = DX.map((x, d) => Math.hypot(x, DZ[d]));

// ---------- free masks per layer ----------
const R = Math.ceil(P.buffer_m / C);
const disc = [];
for (let dz = -R; dz <= R; dz++) for (let dx = -R; dx <= R; dx++) if (Math.hypot(dx, dz) * C <= P.buffer_m + C * 0.5) disc.push([dx, dz]);
const free = P.layers_m.map((alt) => {
  const f = new Uint8Array(N).fill(1);
  for (let i = 0; i < N; i++) {
    if (H[i] < alt - P.vertical_margin_m) continue;
    const ix = i % NX, iz = (i / NX) | 0;
    for (const [dx, dz] of disc) { const x = ix + dx, z = iz + dz; if (x >= 0 && z >= 0 && x < NX && z < NZ) f[z * NX + x] = 0; }
  }
  return f;
});
// Connected components (whether O and D connect in the same layer)
const comp = free.map((f) => {
  const c = new Int32Array(N).fill(-1); let id = 0; const st = new Int32Array(N);
  for (let i = 0; i < N; i++) {
    if (!f[i] || c[i] >= 0) continue;
    let sp = 0; st[sp++] = i; c[i] = id;
    while (sp) {
      const u = st[--sp], ux = u % NX, uz = (u / NX) | 0;
      for (let d = 0; d < 8; d++) { const x = ux + DX[d], z = uz + DZ[d]; if (x < 0 || z < 0 || x >= NX || z >= NZ) continue; const v = z * NX + x; if (f[v] && c[v] < 0) { c[v] = id; st[sp++] = v; } }
    }
    id++;
  }
  return c;
});

const freeCount = free.map((f) => f.reduce((a, b) => a + b, 0));
console.log(`grid ${NX}x${NZ} (${C} m), free cells per layer ${freeCount.join(' / ')}  [${Date.now() - T0} ms]`);

// ---------- demand points ("chambers") ----------
// Weight by floor-area density smoothed over a five-cell square; place in cells clear at the lowest layer (45 m), which are also clear above
const SAT = new Float64Array((NX + 1) * (NZ + 1));
for (let z = 0; z < NZ; z++) for (let x = 0; x < NX; x++) SAT[(z + 1) * (NX + 1) + x + 1] = floor[z * NX + x] + SAT[z * (NX + 1) + x + 1] + SAT[(z + 1) * (NX + 1) + x] - SAT[z * (NX + 1) + x];
const dens = (i, r = 5) => {
  const x = i % NX, z = (i / NX) | 0, x0 = Math.max(0, x - r), x1 = Math.min(NX, x + r + 1), z0 = Math.max(0, z - r), z1 = Math.min(NZ, z + r + 1);
  return SAT[z1 * (NX + 1) + x1] - SAT[z0 * (NX + 1) + x1] - SAT[z1 * (NX + 1) + x0] + SAT[z0 * (NX + 1) + x0];
};
function nearestFree(i, f) {
  if (f[i]) return i;
  const seen = new Uint8Array(N), qu = [i]; seen[i] = 1;
  for (let h = 0; h < qu.length; h++) {
    const u = qu[h], ux = u % NX, uz = (u / NX) | 0;
    for (let d = 0; d < 8; d += 2) { const x = ux + DX[d], z = uz + DZ[d]; if (x < 0 || z < 0 || x >= NX || z >= NZ) continue; const v = z * NX + x; if (seen[v]) continue; if (f[v]) return v; seen[v] = 1; qu.push(v); }
  }
  return i;
}
const KINDS = [['office', 5], ['shop', 4], ['clinic', 1.5], ['school', 1], ['hospital', 0.6], ['park', 0.8], ['shelter', 1]];
const kindTot = KINDS.reduce((a, k) => a + k[1], 0);
const pickKind = () => { let r = rnd() * kindTot; for (const [k, w] of KINDS) if ((r -= w) < 0) return k; return 'office'; };
const pts = [];
for (const st of net.stations) {
  const cell = nearestFree(cellOf(st.pos[0], st.pos[1]), free[0]);
  pts.push({ id: st.id, kind: 'station', cell, x: cx(cell), z: cz(cell), w: 0 });
}
const cand = [], candW = [];
for (let i = 0; i < N; i++) if (free[0][i] && comp[0][i] >= 0) { const w = Math.pow(dens(i), 0.8); if (w > 0) { cand.push(i); candW.push(w); } }
const cumW = []; let acc = 0; for (const w of candW) cumW.push((acc += w));
const pickIdx = (cum, r) => { let lo = 0, hi = cum.length - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (cum[m] < r) lo = m + 1; else hi = m; } return lo; };
for (let tries = 0; pts.length < net.stations.length + P.demand_points && tries < 200000; tries++) {
  const cell = cand[pickIdx(cumW, rnd() * acc)], x = cx(cell), z = cz(cell);
  if (pts.some((p) => Math.hypot(p.x - x, p.z - z) < P.demand_min_spacing_m)) continue;
  pts.push({ id: `P${pts.length - net.stations.length + 1}`, kind: pickKind(), cell, x, z, w: 0 });
}
const maxD = Math.max(...pts.map((p) => dens(p.cell)));
for (const p of pts) p.w = p.kind === 'station' ? 1.6 : 0.15 + dens(p.cell) / maxD;

// ---------- OD pairs (gravity model) ----------
const pairCum = [], pairs = []; let pacc = 0;
for (let a = 0; a < pts.length; a++) for (let b = 0; b < pts.length; b++) {
  if (a === b) continue;
  const d = Math.hypot(pts[a].x - pts[b].x, pts[a].z - pts[b].z);
  if (d < P.min_od_m) continue;
  pacc += (pts[a].w * pts[b].w) / Math.pow(d / 1000 + 0.4, 1.3);
  pairCum.push(pacc); pairs.push([a, b]);
}
const ODs = [];
for (let k = 0; k < P.routes; k++) ODs.push(pairs[pickIdx(pairCum, rnd() * pacc)]);

// Assign layers by direction (east 45 m, north 75 m, west 105 m, south 135 m), so opposing flows cross at different altitudes
const layerByBearing = (o, d) => {
  const a = Math.atan2(pts[d].z - pts[o].z, pts[d].x - pts[o].x); // 0 = east, +pi/2 = north
  return ((Math.round(a / (Math.PI / 2)) % 4) + 4) % 4;
};

// ---------- ACO ----------
const L = P.layers_m.length;
const tau = P.layers_m.map(() => new Float32Array(N).fill(P.tau0));
const dep = P.layers_m.map(() => new Float32Array(N));
const stamp = new Int32Array(N).fill(-1);
const stack = new Int32Array(20000);
const w8 = new Float64Array(8);
let antId = 0;
function walk(li, o, d) {
  const f = free[li], T = tau[li], gx = d % NX, gz = (d / NX) | 0;
  const id = antId++;
  let sp = 0; stack[sp++] = o; stamp[o] = id;
  const ox = o % NX, oz = (o / NX) | 0;
  const cap = 3 * Math.max(Math.abs(gx - ox), Math.abs(gz - oz)) + 150;
  for (let step = 0; step < cap; step++) {
    const u = stack[sp - 1];
    if (u === d) return stack.slice(0, sp);
    const ux = u % NX, uz = (u / NX) | 0, tx = gx - ux, tz = gz - uz, tn = Math.hypot(tx, tz);
    if (Math.max(Math.abs(tx), Math.abs(tz)) === 1) { stack[sp++] = d; return stack.slice(0, sp); }
    let tot = 0;
    for (let k = 0; k < 8; k++) {
      const x = ux + DX[k], z = uz + DZ[k]; w8[k] = 0;
      if (x < 0 || z < 0 || x >= NX || z >= NZ) continue;
      const v = z * NX + x;
      if (!f[v] || stamp[v] === id) continue;
      const cos = (DX[k] * tx + DZ[k] * tz) / (DL[k] * tn);
      const eta = (1 + cos) / 2 + 0.01;
      const w = Math.pow(T[v], P.alpha) * (P.beta === 3 ? eta * eta * eta : Math.pow(eta, P.beta));
      w8[k] = w; tot += w;
    }
    if (tot === 0) { if (sp > 1) { sp--; continue; } return null; } // Dead end: step back once
    let r = rnd() * tot, k = 0;
    for (; k < 7; k++) if ((r -= w8[k]) < 0 && w8[k] > 0) break;
    while (w8[k] === 0) k--;
    const v = (uz + DZ[k]) * NX + ux + DX[k];
    stamp[v] = id; stack[sp++] = v;
  }
  return null;
}
const routes = new Array(P.routes).fill(null);
const routeLayer = new Int8Array(P.routes).fill(-1);
const per = Math.ceil(P.routes / P.batches);
let fallbacks = 0, retries = 0;
for (let bi = 0; bi < P.batches; bi++) {
  for (let li = 0; li < L; li++) dep[li].fill(0);
  for (let k = bi * per; k < Math.min(P.routes, (bi + 1) * per); k++) {
    const [oi, di] = ODs[k], o = pts[oi].cell, d = pts[di].cell;
    const l0 = layerByBearing(oi, di);
    for (let t = 0; t < L; t++) {
      const li = (l0 + t) % L;
      if (comp[li][o] < 0 || comp[li][o] !== comp[li][d]) continue;
      let path = walk(li, o, d);
      if (!path) { retries++; path = walk(li, o, d); }
      if (!path) continue;
      if (t > 0) fallbacks++;
      routes[k] = path; routeLayer[k] = li;
      let len = 0; for (let j = 1; j < path.length; j++) len += Math.hypot(cx(path[j]) - cx(path[j - 1]), cz(path[j]) - cz(path[j - 1])) / C;
      const amt = P.Q / len, D = dep[li];
      for (let j = 0; j < path.length; j++) D[path[j]] += amt;
      break;
    }
  }
  for (let li = 0; li < L; li++) {
    const T = tau[li], D = dep[li];
    for (let i = 0; i < N; i++) { let v = (1 - P.rho) * T[i] + D[i]; T[i] = v < P.tau_min ? P.tau_min : v > P.tau_max ? P.tau_max : v; }
  }
  if (bi % 10 === 9) console.log(`batch ${bi + 1}/${P.batches}: ${routes.filter(Boolean).length} routes  [${Date.now() - T0} ms]`);
}
const ok = routes.filter(Boolean).length;
const acoMs = Date.now() - T0;

// ---------- edge usage ----------
const dirOf = (u, v) => { const dx = (v % NX) - (u % NX), dz = ((v / NX) | 0) - ((u / NX) | 0); for (let k = 0; k < 8; k++) if (DX[k] === dx && DZ[k] === dz) return k; return -1; };
const ekey = (u, k) => (k < 4 ? u * 4 + k : ((u % NX) + DX[k] + (((u / NX) | 0) + DZ[k]) * NX) * 4 + (k - 4));
const use = P.layers_m.map(() => new Uint32Array(N * 4));
let detour = 0;
routes.forEach((p, r) => {
  if (!p) return;
  const U = use[routeLayer[r]];
  let len = 0;
  for (let j = 1; j < p.length; j++) { const k = dirOf(p[j - 1], p[j]); U[ekey(p[j - 1], k)]++; len += DL[k]; }
  detour += len / Math.hypot(cx(p[0]) - cx(p.at(-1)), cz(p[0]) - cz(p.at(-1))) * C;
});

// ---------- network extraction (chains of degree-2 nodes → polylines) ----------
const UMIN = P.draw_min_usage;
const polylines = [];
let edgesKept = 0, edgesAll = 0, totalLen = 0;
const isFreeLine = (f, x0, z0, x1, z1) => { const n = Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 4); for (let k = 0; k <= n; k++) { const t = k / Math.max(1, n); if (!f[cellOf(x0 + (x1 - x0) * t, z0 + (z1 - z0) * t)]) return false; } return true; };
function simplify(f, P0) {
  // Douglas-Peucker (6 m tolerance); retain splits if a simplified segment enters a building buffer
  const keep = new Uint8Array(P0.length); keep[0] = keep[P0.length - 1] = 1;
  const rec = (a, b) => {
    let md = 0, mi = -1; const [ax, az] = P0[a], [bx, bz] = P0[b], L2 = Math.hypot(bx - ax, bz - az) || 1;
    for (let i = a + 1; i < b; i++) { const d = Math.abs((bx - ax) * (az - P0[i][1]) - (ax - P0[i][0]) * (bz - az)) / L2; if (d > md) { md = d; mi = i; } }
    if (mi >= 0 && (md > 6 || !isFreeLine(f, ax, az, bx, bz))) { keep[mi] = 1; rec(a, mi); rec(mi, b); }
  };
  rec(0, P0.length - 1);
  let out = P0.filter((_, i) => keep[i]);
  if (out.length >= 3) { // One Chaikin pass (keep the original if it enters a building)
    const ch = [out[0]];
    for (let i = 0; i < out.length - 1; i++) { const [ax, az] = out[i], [bx, bz] = out[i + 1]; ch.push([ax * 0.75 + bx * 0.25, az * 0.75 + bz * 0.25], [ax * 0.25 + bx * 0.75, az * 0.25 + bz * 0.75]); }
    ch.push(out.at(-1));
    let okc = true; for (let i = 1; i < ch.length && okc; i++) okc = isFreeLine(f, ...ch[i - 1], ...ch[i]);
    if (okc) out = ch;
  }
  return out.map(([x, z]) => [Math.round(x * 10) / 10, Math.round(z * 10) / 10]);
}
for (let li = 0; li < L; li++) {
  const U = use[li], f = free[li];
  const deg = new Uint8Array(N);
  const nb = (u, k) => (u % NX) + DX[k] + (((u / NX) | 0) + DZ[k]) * NX;
  const valid = (u, k) => { const x = (u % NX) + DX[k], z = ((u / NX) | 0) + DZ[k]; return x >= 0 && z >= 0 && x < NX && z < NZ; };
  for (let e = 0; e < N * 4; e++) { if (U[e]) edgesAll++; if (U[e] >= UMIN) { edgesKept++; const u = e >> 2, k = e & 3; deg[u]++; deg[nb(u, k)]++; } }
  const done = new Uint8Array(N * 4);
  const emit = (cells, ws) => {
    // Also split where usage changes by at least 2x to preserve trunk-to-branch width changes
    let s0 = 0;
    for (let j = 1; j <= ws.length; j++) {
      if (j === ws.length || (j - s0 >= 4 && Math.abs(Math.log2(ws[j]) - Math.log2(ws[s0])) >= 1)) {
        const seg = cells.slice(s0, j + 1), wseg = ws.slice(s0, j);
        const w = Math.round(wseg.reduce((a, b) => a + b, 0) / wseg.length);
        const raw = seg.map((c) => [cx(c), cz(c)]);
        for (let i = 1; i < raw.length; i++) totalLen += Math.hypot(raw[i][0] - raw[i - 1][0], raw[i][1] - raw[i - 1][1]);
        polylines.push({ layer: li, alt: P.layers_m[li], w, pts: simplify(f, raw) });
        s0 = j;
      }
    }
  };
  const walkChain = (u, k) => {
    const cells = [u], ws = [];
    let cur = u, kk = k;
    for (;;) {
      const e = ekey(cur, kk); done[e] = 1; ws.push(U[e]);
      const v = nb(cur, kk); cells.push(v);
      if (deg[v] !== 2 || v === u) break;
      let nk = -1;
      for (let k2 = 0; k2 < 8; k2++) { if (!valid(v, k2)) continue; const e2 = ekey(v, k2); if (U[e2] >= UMIN && !done[e2]) { nk = k2; break; } }
      if (nk < 0) break;
      cur = v; kk = nk;
    }
    emit(cells, ws);
  };
  for (let pass = 0; pass < 2; pass++) for (let u = 0; u < N; u++) {
    if (!deg[u] || (pass === 0 && deg[u] === 2)) continue;
    for (let k = 0; k < 8; k++) { if (!valid(u, k)) continue; const e = ekey(u, k); if (U[e] >= UMIN && !done[e]) walkChain(u, k); }
  }
}

// ---------- vertical shafts at chambers ----------
const ptLayers = pts.map(() => new Set());
const ptUse = pts.map(() => 0);
routes.forEach((p, r) => { if (!p) return; const [o, d] = ODs[r]; ptLayers[o].add(routeLayer[r]); ptLayers[d].add(routeLayer[r]); ptUse[o]++; ptUse[d]++; });
const shafts = [];
pts.forEach((p, i) => { const ls = [...ptLayers[i]].sort(); if (ls.length >= 2) shafts.push({ pt: i, x: p.x, z: p.z, from: P.layers_m[ls[0]], to: P.layers_m[ls.at(-1)], layers: ls.map((l) => P.layers_m[l]) }); });

// ---------- routes (compact) ----------
// One route = [layer, o, d, startCell, nSteps, dirs]. dirs packs two eight-direction steps into each base64 character
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const packed = [];
routes.forEach((p, r) => {
  if (!p) return;
  let s = '';
  for (let j = 1; j < p.length; j += 2) { const a = dirOf(p[j - 1], p[j]), b = j + 1 < p.length ? dirOf(p[j], p[j + 1]) : 0; s += B64[a * 8 + b]; }
  packed.push([routeLayer[r], ODs[r][0], ODs[r][1], p[0], p.length - 1, s]);
});
mkdirSync(OUT, { recursive: true });
for (const f of readdirSync(OUT)) unlinkSync(OUT + f);
const CHUNK = 12500, files = [];
for (let i = 0; i < packed.length; i += CHUNK) {
  const name = `routes-${files.length}.json`;
  writeFileSync(OUT + name, JSON.stringify(packed.slice(i, i + CHUNK)));
  files.push(name);
}
const runtime = Date.now() - T0;
const stats = {
  routes_requested: P.routes, routes_succeeded: ok, layer_fallbacks: fallbacks, ant_retries: retries,
  mean_detour_ratio: Math.round((detour / ok) * 100) / 100,
  edges_used: edgesAll, edges_drawn: edgesKept, polylines: polylines.length,
  network_km: Math.round(totalLen / 100) / 10,
  routes_per_layer: P.layers_m.map((_, li) => routeLayer.filter((l) => l === li).length),
  free_cells_per_layer: freeCount, aco_ms: acoMs, runtime_ms: runtime,
};
const grid = { x0: X0, z0: Z0, cell_m: C, nx: NX, nz: NZ, dx: DX, dz: DZ, b64: B64 };
const doc = {
  kind: 'kuro-aco-network', note: 'Concept layer — generated by ACO over PLATEAU buildings. NOT checked by the physics gate.',
  params: P, grid, layers: P.layers_m.map((alt, i) => ({ id: i, alt_m: alt, rule: ['eastbound', 'northbound', 'westbound', 'southbound'][i] })),
  demand: pts.map((p, i) => ({ id: p.id, kind: p.kind, x: p.x, z: p.z, w: Math.round(p.w * 100) / 100, use: ptUse[i] })),
  shafts, polylines, routes_files: files, stats,
};
writeFileSync(OUT + 'network.json', JSON.stringify(doc));
writeFileSync(OUT + 'manifest.json', JSON.stringify({ network: 'network.json', routes: files, stats }, null, 1));
for (const f of readdirSync(OUT)) console.log(f.padEnd(18), (readFileSync(OUT + f).length / 1e6).toFixed(2), 'MB');
console.log(stats);
