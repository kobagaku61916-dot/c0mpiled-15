// OD モードの空路ネットワーク（gakuさん）: 有向グラフを読み込み、経路探索に使う形にする
// 受け取る形（app/public/airways.json）:
//   { kind: "kuro-airway-graph", version: 1,
//     nodes: [{ id, pos: [x, y, z], pad?: true }],     x = 東、y = 高度、z = 北（渋谷駅が原点、メートル）
//     edges: [{ from, to, speed_mps?: 数値 }] }         有向。2ノード間の直線。双方向なら逆向きも書く
// pad はスタート・ゴールに使ってよいノード。1つも無ければ全ノードを候補にする。
import { VERTICAL_SPEED_MPS } from '../trajectory.mjs';
import { zoneShape, pointInPolygon, distToPolygonEdge } from '../nofly.mjs';

export function loadGraph(json, { cruise = 15 } = {}) {
  if (!Array.isArray(json?.nodes) || !Array.isArray(json?.edges)) throw new Error('空路グラフに nodes と edges が要る');
  const index = new Map();
  const nodes = json.nodes.map((n, i) => {
    if (!Array.isArray(n.pos) || n.pos.length < 3 || n.pos.some((v) => !Number.isFinite(v))) throw new Error(`ノード ${n.id}: pos は [x, y, z]`);
    if (index.has(n.id)) throw new Error(`ノード ${n.id} が重複`);
    index.set(n.id, i);
    return { id: n.id, x: n.pos[0], y: n.pos[1], z: n.pos[2], pad: !!n.pad };
  });
  const out = nodes.map(() => []);
  let edgeCount = 0;
  for (const e of json.edges) {
    const a = index.get(e.from);
    const b = index.get(e.to);
    if (a == null || b == null) throw new Error(`エッジ ${e.from}→${e.to}: ノードが無い`);
    if (a === b) continue;
    const h = Math.hypot(nodes[b].x - nodes[a].x, nodes[b].z - nodes[a].z);
    const v = Math.abs(nodes[b].y - nodes[a].y);
    // 水平は巡航速度、垂直は昇降速度。斜めは遅いほうに合わせる
    const dur = Math.max(h / (e.speed_mps ?? cruise), v / VERTICAL_SPEED_MPS);
    out[a].push({ to: b, dur, h, id: edgeCount++, layer: e.layer ?? null });
  }
  let pads = nodes.map((n, i) => (n.pad ? i : -1)).filter((i) => i >= 0);
  if (!pads.length) pads = nodes.map((_, i) => i);
  return { nodes, out, pads, edgeCount, cruise, layers: Array.isArray(json.layers) && json.layers.every(Number.isFinite) ? json.layers : [] };
}

// ---- こちらで作る空路ネットワーク（てったさんのグラフが無いときに使う）----
// どちらも「向きごとに高度を分けた一方通行」で作る。同じ高度に対面通行が無く、交差は必ず別の高度になる。
// （先行研究 Metropolis: 進行方向で高度の層を分けた構造が最も安全。街路に沿う空域では、層分けに一方通行の制約を足すと衝突が減る）
//   radialRingGraph … 放射 + 環状。45m 外向き / 75m 反時計回り / 105m 内向き / 135m 時計回り
//   sampleGraph     … 碁盤目。    45m 東行き / 75m 北行き     / 105m 西行き / 135m 南行き
// 柱（交点）には層を乗り換える縦のエッジと、地上の発着点（pad）がある。
// SPEC のビル（余裕高つき）と no_fly にかかる柱・エッジは作らない。
export const SAMPLE_LAYERS = [
  { alt: 45, dx: 1, dz: 0, name: 'eastbound' },
  { alt: 75, dx: 0, dz: 1, name: 'northbound' },
  { alt: 105, dx: -1, dz: 0, name: 'westbound' },
  { alt: 135, dx: 0, dz: -1, name: 'southbound' },
];
export const RADIAL_LAYERS = [
  { alt: 45, name: 'outbound' },
  { alt: 75, name: 'counterclockwise' },
  { alt: 105, name: 'inbound' },
  { alt: 135, name: 'clockwise' },
];

// columns: [{ key, x, z, pad }]、lanes: [{ from: key, to: key, layer: 層の番号 }]
function buildLayered(spec, layers, columns, lanes, { margin = 20, note }) {
  const clearance = spec.safety.building_clearance_m;
  const zones = (spec.no_fly ?? []).map(zoneShape);
  const blocked = (x, y, z) => {
    for (const b of spec.buildings ?? []) {
      if (y >= b.height + clearance) continue;
      const dx = Math.max(b.pos[0] - b.size[0] / 2 - x, 0, x - b.pos[0] - b.size[0] / 2);
      const dz = Math.max(b.pos[1] - b.size[1] / 2 - z, 0, z - b.pos[1] - b.size[1] / 2);
      if (Math.hypot(dx, dz) < clearance + margin) return true;
    }
    for (const s of zones) {
      if (s.kind === 'circle' ? Math.hypot(x - s.cx, z - s.cz) < s.r + margin : pointInPolygon(s.pts, x, z) || distToPolygonEdge(s.pts, x, z) < margin) return true;
    }
    return false;
  };
  const nodes = [];
  const edges = [];
  const at = new Map();
  const r1 = (v) => Math.round(v * 10) / 10;
  for (const c of columns) {
    const x = r1(c.x);
    const z = r1(c.z);
    if (blocked(x, 0, z) || layers.some((L) => blocked(x, L.alt, z))) continue; // この交点は柱ごと作らない
    at.set(c.key, { x, z });
    layers.forEach((L) => nodes.push({ id: `a${L.alt}-${c.key}`, pos: [x, L.alt, z] }));
    for (let l = 0; l + 1 < layers.length; l++) {
      const lo = `a${layers[l].alt}-${c.key}`;
      const hi = `a${layers[l + 1].alt}-${c.key}`;
      edges.push({ from: lo, to: hi }, { from: hi, to: lo });
    }
    if (c.pad) {
      nodes.push({ id: `p-${c.key}`, pos: [x, 0, z], pad: true });
      edges.push({ from: `p-${c.key}`, to: `a${layers[0].alt}-${c.key}` }, { from: `a${layers[0].alt}-${c.key}`, to: `p-${c.key}` });
    }
  }
  for (const lane of lanes) {
    const a = at.get(lane.from);
    const b = at.get(lane.to);
    if (!a || !b) continue;
    const alt = layers[lane.layer].alt;
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 10));
    let ok = true;
    for (let k = 0; k <= n && ok; k++) ok = !blocked(a.x + ((b.x - a.x) * k) / n, alt, a.z + ((b.z - a.z) * k) / n);
    if (ok) edges.push({ from: `a${alt}-${lane.from}`, to: `a${alt}-${lane.to}` });
  }
  return { kind: 'kuro-airway-graph', version: 1, note, layers: layers.map((L) => ({ alt_m: L.alt, rule: L.name })), nodes, edges };
}

// 放射 + 環状: 渋谷駅を中心に、ring_m おきの環状線と spokes 本の放射線。内側（inner_m 未満）は放射線を半分に間引く
export function radialRingGraph(spec, { radius = 4000, ring = 500, spokes = 32, inner = 2000, margin = 20 } = {}) {
  const rings = [];
  for (let r = ring; r <= radius + 1e-6; r += ring) rings.push(r);
  const has = (ri, k) => rings[ri] >= inner || k % 2 === 0;
  const key = (ri, k) => `r${rings[ri]}-s${k}`;
  const columns = [];
  const lanes = [];
  rings.forEach((r, ri) => {
    const ks = [];
    for (let k = 0; k < spokes; k++) if (has(ri, k)) ks.push(k);
    ks.forEach((k, i) => {
      const a = (2 * Math.PI * k) / spokes;
      columns.push({ key: key(ri, k), x: r * Math.cos(a), z: r * Math.sin(a), pad: true });
      const next = ks[(i + 1) % ks.length]; // 反時計回りの隣
      lanes.push({ from: key(ri, k), to: key(ri, next), layer: 1 }, { from: key(ri, next), to: key(ri, k), layer: 3 });
      if (ri + 1 < rings.length && has(ri + 1, k)) {
        lanes.push({ from: key(ri, k), to: key(ri + 1, k), layer: 0 }, { from: key(ri + 1, k), to: key(ri, k), layer: 2 });
      }
    });
  });
  return buildLayered(spec, RADIAL_LAYERS, columns, lanes, { margin, note: `engine/od/graph.mjs の放射 + 環状ネットワーク（半径 ${radius}m・環状 ${rings.length} 本・放射 ${spokes} 本・4層の一方通行）` });
}

// 碁盤目: half_m 四方（radius を渡すと円で切る）を pitch_m おきに
export function sampleGraph(spec, { half = 2000, pitch = 250, radius = null, margin = 20 } = {}) {
  const n = Math.round((2 * half) / pitch);
  const key = (i, j) => `${i}-${j}`;
  const inside = (i, j) => i >= 0 && j >= 0 && i <= n && j <= n && (radius == null || Math.hypot(-half + i * pitch, -half + j * pitch) <= radius + 1e-6);
  const columns = [];
  const lanes = [];
  for (let i = 0; i <= n; i++) {
    for (let j = 0; j <= n; j++) {
      if (!inside(i, j)) continue;
      columns.push({ key: key(i, j), x: -half + i * pitch, z: -half + j * pitch, pad: (i + j) % 2 === 0 });
      SAMPLE_LAYERS.forEach((L, l) => { if (inside(i + L.dx, j + L.dz)) lanes.push({ from: key(i, j), to: key(i + L.dx, j + L.dz), layer: l }); });
    }
  }
  return buildLayered(spec, SAMPLE_LAYERS, columns, lanes, { margin, note: 'engine/od/graph.mjs の碁盤目ネットワーク（4層の一方通行）' });
}
