// OD airway graph loader and synthetic alternatives (gaku).
// Expected input (app/public/airways.json):
//   { kind: "kuro-airway-graph", version: 1,
// nodes: [{ id, pos: [x, y, z], pad?: true }], metres: x east, y height, z north.
// edges: [{ from, to, speed_mps?: number }]; directed straight segments; include both directions if needed.
// Pads are allowed origins/destinations; if none are marked, all nodes become candidates.
import { VERTICAL_SPEED_MPS } from '../trajectory.mjs';
import { zoneShape, pointInPolygon, distToPolygonEdge } from '../nofly.mjs';

export function loadGraph(json, { cruise = 15 } = {}) {
  if (!Array.isArray(json?.nodes) || !Array.isArray(json?.edges)) throw new Error('Airway graph requires nodes and edges');
  const index = new Map();
  const nodes = json.nodes.map((n, i) => {
    if (!Array.isArray(n.pos) || n.pos.length < 3 || n.pos.some((v) => !Number.isFinite(v))) throw new Error(`Node ${n.id}: pos must be [x, y, z]`);
    if (index.has(n.id)) throw new Error(`Duplicate node ${n.id}`);
    index.set(n.id, i);
    return { id: n.id, x: n.pos[0], y: n.pos[1], z: n.pos[2], pad: !!n.pad };
  });
  const out = nodes.map(() => []);
  let edgeCount = 0;
  for (const e of json.edges) {
    const a = index.get(e.from);
    const b = index.get(e.to);
    if (a == null || b == null) throw new Error(`Edge ${e.from}->${e.to}: missing node`);
    if (a === b) continue;
    const h = Math.hypot(nodes[b].x - nodes[a].x, nodes[b].z - nodes[a].z);
    const v = Math.abs(nodes[b].y - nodes[a].y);
    // Edge duration is the greater of horizontal cruise time and vertical travel time.
    const dur = Math.max(h / (e.speed_mps ?? cruise), v / VERTICAL_SPEED_MPS);
    out[a].push({ to: b, dur, h, id: edgeCount++, layer: e.layer ?? null });
  }
  let pads = nodes.map((n, i) => (n.pad ? i : -1)).filter((i) => i >= 0);
  if (!pads.length) pads = nodes.map((_, i) => i);
  return { nodes, out, pads, edgeCount, cruise, layers: Array.isArray(json.layers) && json.layers.every(Number.isFinite) ? json.layers : [] };
}

// ---- Synthetic graphs used when selecting alternatives to imported road geometry ----
// Synthetic horizontal lanes are one-way with direction-specific heights; vertical connectors still exist.
// Direction-based layers are a design choice, not proof of aircraft separation or operational safety.
// radialRingGraph: 45 m outbound, 75 m counterclockwise, 105 m inbound, 135 m clockwise.
// sampleGraph: 45 m eastbound, 75 m northbound, 105 m westbound, 135 m southbound.
// Each column has vertical layer connectors and a ground pad.
// Exclude columns/edges intersecting SPEC buildings with clearance or no_fly shapes.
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

// columns: [{ key, x, z, pad }], lanes: [{ from: key, to: key, layer: index }].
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
    if (blocked(x, 0, z) || layers.some((L) => blocked(x, L.alt, z))) continue; // Reject the entire column at this intersection.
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

// Rings every ring_m around Shibuya plus spokes; halve spoke density inside inner_m.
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
      const next = ks[(i + 1) % ks.length]; // Next counterclockwise point.
      lanes.push({ from: key(ri, k), to: key(ri, next), layer: 1 }, { from: key(ri, next), to: key(ri, k), layer: 3 });
      if (ri + 1 < rings.length && has(ri + 1, k)) {
        lanes.push({ from: key(ri, k), to: key(ri + 1, k), layer: 0 }, { from: key(ri + 1, k), to: key(ri, k), layer: 2 });
      }
    });
  });
  return buildLayered(spec, RADIAL_LAYERS, columns, lanes, { margin, note: `Synthetic radial/ring network from engine/od/graph.mjs: radius ${radius}m, ${rings.length} rings, ${spokes} spokes, four one-way layers` });
}

// Grid with pitch_m spacing in +/-half_m; optional radius clips it to a circle.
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
  return buildLayered(spec, SAMPLE_LAYERS, columns, lanes, { margin, note: 'Synthetic grid network from engine/od/graph.mjs: four one-way layers' });
}
