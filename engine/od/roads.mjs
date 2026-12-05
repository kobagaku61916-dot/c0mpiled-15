// Convert tetta's carriageway candidates into the OD airway graph (gaku).
// Inputs in app/public/airspace-expanded/:
// road-routes.json: port A->B candidates; points = [[x, model height, z], ...] in local metres.
// road-ports.json: proposed sites; route_attach_position is the road-airspace attachment.
// official-zones.geojson: GSI reference polygons in longitude/latitude.
// Conversion:
// Connect successive points of successful routes as directed graph edges.
// Preserve input direction; do not add reverse edges. Shared opposite-direction input can still occur.
// Mark attachment points as pads; modeled flights appear/disappear at these aerial points.
// The source dataset does not validate building-to-road landing or ascent connectors.
// Reject edges intersecting SPEC exclusions/buildings; source candidates use a different obstacle model.
import { zoneShape, pointInPolygon, distToPolygonEdge } from '../nofly.mjs';

const r2 = (v) => Math.round(v * 100) / 100;
const keyOf = (p) => `${r2(p[0])},${r2(p[1])},${r2(p[2])}`;

// Optional data for the three-level network:
// altitudes: fixed 60/140 m candidates; skip 100 m because primary paths supply that layer.
// ramps: transitions from attachments to 60/140 m under the assumed 10% maximum grade.
// Assign each edge its cruise-layer label, including slopes leading to/from that layer.
// planOD uses the trip direction to prefer a layer, without enforcing exclusive use.

export function roadGraph(routesJson, portsJson, spec = null, { margin = 5, altitudes = null, ramps = null } = {}) {
  const clearance = spec?.safety?.building_clearance_m ?? 0;
  const zones = (spec?.no_fly ?? []).map(zoneShape);
  const blocked = (x, y, z) => {
    for (const b of spec?.buildings ?? []) {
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
  const segBlocked = (a, b) => {
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[2] - a[2]) / 5));
    for (let k = 0; k <= n; k++) {
      if (blocked(a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n, a[2] + ((b[2] - a[2]) * k) / n)) return true;
    }
    return false;
  };

  const edges = new Map(); // "a>b" -> [a, b]
  let dropped = 0;
  const verdict = new Map();
  const add = (list, layerOf) => {
    for (const r of list ?? []) {
      if (r.status !== 'success' || !Array.isArray(r.points) || r.points.length < 2) continue;
      const layer = layerOf(r);
      for (let i = 1; i < r.points.length; i++) {
        const a = r.points[i - 1].map(r2);
        const b = r.points[i].map(r2);
        const k = `${keyOf(a)}>${keyOf(b)}`;
        if (verdict.has(k)) continue;
        const bad = spec ? segBlocked(a, b) : false;
        verdict.set(k, bad);
        if (bad) dropped++; else edges.set(k, [a, b, layer]);
      }
    }
  };
  add(routesJson.routes, () => 100);
  add((altitudes?.routes ?? []).filter((r) => r.altitude_m !== 100), (r) => r.altitude_m);
  add(ramps?.routes, (r) => r.cruise_altitude_m);
  const points = new Map();
  for (const [a, b] of edges.values()) { points.set(keyOf(a), a); points.set(keyOf(b), b); }
  const padNames = new Map();
  for (const p of portsJson?.ports ?? []) {
    const at = p.route_attach_position ?? p.position;
    if (at && points.has(keyOf(at)) && !padNames.has(keyOf(at))) padNames.set(keyOf(at), p.id);
  }
  const idOf = (k) => (padNames.has(k) ? padNames.get(k) : `n${k}`);
  const nodes = [...points.entries()].map(([k, p]) => (padNames.has(k) ? { id: idOf(k), pos: p, pad: true } : { id: idOf(k), pos: p }));
  return {
    kind: 'kuro-airway-graph',
    version: 1,
    note: `Converted road-routes.json: ${(routesJson.routes ?? []).filter((r) => r.status === 'success').length} successful candidates; ${padNames.size} attachments; ${dropped} edges excluded by SPEC zones/buildings`,
    dropped_edges: dropped,
    nodes,
    layers: [...new Set([...edges.values()].map((e) => e[2]))].sort((a, b) => a - b),
    edges: [...edges.values()].map(([a, b, layer]) => ({ from: idOf(keyOf(a)), to: idOf(keyOf(b)), layer })),
  };
}

// Convert official longitude/latitude reference polygons to local-metre no_fly shapes.
// Thin closely spaced vertices for faster checks; this is not a conservative outward buffer.
export function officialZones(geojson, coord, { simplify = 2 } = {}) {
  const out = [];
  for (const f of geojson?.features ?? []) {
    const polys = f.geometry?.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry?.type === 'MultiPolygon' ? f.geometry.coordinates : [];
    polys.forEach((rings, i) => {
      const pts = [];
      for (const [lon, lat] of rings[0] ?? []) {
        const p = [Math.round((lon - coord.origin_lon) * coord.kx * 10) / 10, Math.round((lat - coord.origin_lat) * coord.kz * 10) / 10];
        const last = pts.at(-1);
        if (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) >= simplify) pts.push(p);
      }
      if (pts.length > 3 && pts[0][0] === pts.at(-1)[0] && pts[0][1] === pts.at(-1)[1]) pts.pop(); // Do not repeat the closing vertex.
      if (pts.length < 3) return;
      const name = f.properties?.facility_name ?? f.properties?.original_name ?? `zone-${out.length + 1}`;
      out.push({ name: polys.length > 1 ? `${name} (${i + 1})` : name, zone_type: f.properties?.zone_type ?? null, polygon: pts });
    });
  }
  return out;
}
