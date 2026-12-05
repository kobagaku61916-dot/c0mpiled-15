// てったさんの「車道上空の経路」を、OD モードの空路グラフに変換する（gakuさん）
// 入力（app/public/airspace-expanded/）:
//   road-routes.json      … ポート A → ポート B の経路が1本ずつ。points = [[x, 高度, z], ...]（渋谷駅が原点のメートル）
//   road-ports.json       … 発着の候補地。route_attach_position が、経路につながる車道上空の点
//   official-zones.geojson … 国土地理院の公式参考区域（多角形、緯度経度）
// 変換:
//   ・成功した経路の点を順につないで、有向グラフ（ノード = 経路の折れ点、エッジ = 連続する2点）にする。
//     向きは経路のとおり。逆向きのエッジは足さない（同じ車道を逆向きに使う経路があれば、そのぶんだけ対面になる）。
//   ・ポートの接続点を pad（スタート・ゴールの候補）にする。機体は車道上空の接続点に現れ、接続点で消える
//     （建物から車道上空までの昇降は、元データでも未検証）。
//   ・SPEC の no_fly とビル（余裕高つき）にかかるエッジは捨てる。元の経路は公式区域と PLATEAU の建物だけを見ているため。
import { zoneShape, pointInPolygon, distToPolygonEdge } from '../nofly.mjs';

const r2 = (v) => Math.round(v * 100) / 100;
const keyOf = (p) => `${r2(p[0])},${r2(p[1])},${r2(p[2])}`;

// 3層にするときの追加データ（どちらも無くてよい）:
//   altitudes … road-route-altitudes.json。60m / 140m の層だけを飛ぶ経路（100m は主経路と同じなので読まない）
//   ramps     … road-route-ramps.json。100m の接続点から勾配 10% 以下で 60m / 140m に上り下りする経路
// エッジには layer（そのエッジが属する巡航の層。斜めの区間は、向かう先・出てきた元の層）を付ける。
// planOD は便の向きで層を決め、その層のエッジを優先して経路を選ぶ。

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
    note: `車道上空の経路（road-routes.json）から変換。成功した経路 ${(routesJson.routes ?? []).filter((r) => r.status === 'success').length} 本・発着点 ${padNames.size}・SPEC の区域とビルにかかるエッジ ${dropped} 本を除外`,
    dropped_edges: dropped,
    nodes,
    layers: [...new Set([...edges.values()].map((e) => e[2]))].sort((a, b) => a - b),
    edges: [...edges.values()].map(([a, b, layer]) => ({ from: idOf(keyOf(a)), to: idOf(keyOf(b)), layer })),
  };
}

// 公式参考区域（GeoJSON、緯度経度）→ no_fly の多角形（渋谷駅が原点のメートル）
// simplify_m より細かい頂点は間引く（検査を軽くするため。形は外側へは広げない）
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
      if (pts.length > 3 && pts[0][0] === pts.at(-1)[0] && pts[0][1] === pts.at(-1)[1]) pts.pop(); // 閉じる点は要らない
      if (pts.length < 3) return;
      const name = f.properties?.facility_name ?? f.properties?.original_name ?? `zone-${out.length + 1}`;
      out.push({ name: polys.length > 1 ? `${name} (${i + 1})` : name, zone_type: f.properties?.zone_type ?? null, polygon: pts });
    });
  }
  return out;
}
