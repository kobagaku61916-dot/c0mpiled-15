import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const COLORS = { 60: '#48d6ed', 100: '#ffcb55', 140: '#b798ff', change: '#ff82be' };
const vector = p => new THREE.Vector3(p[0], p[1], -p[2]);
const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const meters = value => Number.isFinite(value) ? `${value.toFixed(1)} m` : '未取得';

function routeMesh(points) {
  const pieces = [];
  const up = new THREE.Vector3(0, 1, 0);
  for (let i = 1; i < points.length; i++) {
    const a = vector(points[i - 1]), b = vector(points[i]);
    const length = a.distanceTo(b);
    if (length < 0.001) continue;
    const geometry = new THREE.CylinderGeometry(1.5, 1.5, length, 6);
    geometry.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(up, b.clone().sub(a).normalize()));
    geometry.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
    const color = new THREE.Color(Math.abs(a.y - b.y) > 0.01 ? COLORS.change : COLORS[Math.round(a.y)] || '#ffffff');
    const values = new Float32Array(geometry.getAttribute('position').count * 3);
    for (let j = 0; j < values.length; j += 3) { values[j] = color.r; values[j + 1] = color.g; values[j + 2] = color.b; }
    geometry.setAttribute('color', new THREE.BufferAttribute(values, 3));
    pieces.push(geometry);
  }
  if (!pieces.length) return null;
  const geometry = mergeGeometries(pieces);
  pieces.forEach(piece => piece.dispose());
  return new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }));
}

function endpoint(point, color, name) {
  const marker = new THREE.Mesh(new THREE.SphereGeometry(6, 12, 8), new THREE.MeshBasicMaterial({ color, toneMapped: false }));
  marker.position.copy(vector(point));
  marker.name = name;
  return marker;
}

function roadOutline(collection, coordinate) {
  const positions = [];
  for (const feature of collection.features || []) {
    const geometry = feature.geometry;
    const polygons = geometry?.type === 'Polygon' ? [geometry.coordinates] : geometry?.type === 'MultiPolygon' ? geometry.coordinates : [];
    for (const polygon of polygons) for (const ring of polygon) for (let i = 1; i < ring.length; i++) {
      for (const [lon, lat] of [ring[i - 1], ring[i]]) positions.push((lon - coordinate.origin_lon) * coordinate.kx, 0.8, -(lat - coordinate.origin_lat) * coordinate.kz);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  const lines = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color: '#7ef3b6', transparent: true, opacity: 0.7, depthWrite: false }));
  lines.name = 'road-surface-outline';
  return lines;
}

function legend(data, ports, base) {
  const stationRequests = data.routes.filter(route => route.kind === 'station_request');
  const stationSuccesses = stationRequests.filter(route => route.status === 'success').length;
  const demonstrations = data.routes.filter(route => route.kind === 'demonstration' && route.status === 'success').length;
  const demand = data.routes.filter(route => route.kind === 'demand_port_pair');
  return `<h3>車道上の 3D 経路</h3><p><b>候補ポート ${ports.length} 地点</b> ／ 車道接続点間 ${demand.filter(r => r.status === 'success').length} / ${demand.length} 件成功</p><p>指定駅間 ${stationSuccesses} / ${stationRequests.length} 件成功・任意道路内点の実演 ${demonstrations} 件</p><p class="road-note">候補ポートと幾何学的な経路です。施設への導入合意・運航許可・安全性は未確認。</p><div class="road-colors">${[60, 100, 140].map(alt => `<span style="color:${COLORS[alt]}">■ ${alt} m</span>`).join(' ')} <span style="color:${COLORS.change}">■ 上昇・下降</span></div><p>水色点＝建物内の仮ポート候補、橙リング＝車道上空の接続点。両者を結ぶ経路は未検証・未描画。屋上利用適性や離着陸許可は未確認です。</p><p>白球＝個別経路の始点、赤球＝終点。緑線＝車道外形。細線は一括表示、個別の半径 1.5 m の太線は表示用で安全帯ではありません。</p><p>方向別の要求です。逆方向の検証・全便の同時運航・ダイヤ競合は含みません。</p><details><summary>データと未確認条件</summary><p>車道がない表示には LOD2 道路データの未収録・範囲外も含みます。</p><p>未確認：地形・対地高度、第三者・車両、許可・規制の網羅、機体性能、天候。ポートから道路への離着陸接続は別途設計が必要です。</p><p><a href="${base}road-routes.json" target="_blank" rel="noopener">探索結果 JSON</a> ／ <a href="${base}README.md" target="_blank" rel="noopener">算出条件・出典</a></p></details>`;
}

function routeLines(routes) {
  const positions = [], colors = [];
  for (const route of routes) for (let i = 1; i < route.points.length; i++) {
    const a = route.points[i - 1], b = route.points[i];
    const color = new THREE.Color(a[1] === b[1] ? COLORS[Math.round(a[1])] || '#ffffff' : COLORS.change);
    for (const p of [a, b]) { positions.push(p[0], p[1], -p[2]); colors.push(color.r, color.g, color.b); }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  const lines = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.8, depthWrite: false, toneMapped: false }));
  lines.name = 'road-route-batch';
  return lines;
}

function clearGroup(group) {
  for (const child of [...group.children]) {
    child.traverse(object => { object.geometry?.dispose(); if (object.material) object.material.dispose(); });
    group.remove(child);
  }
}

function portLabel(name, position) {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 640; canvas.height = 80;
  const context = canvas.getContext('2d');
  if (!context) return null;
  context.fillStyle = 'rgba(10,18,26,0.92)'; context.fillRect(0, 0, 640, 80);
  context.fillStyle = '#9ff5ff'; context.font = '600 28px sans-serif'; context.textAlign = 'center'; context.textBaseline = 'middle';
  context.fillText(String(name), 320, 40, 620);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, depthTest: false, depthWrite: false, sizeAttenuation: false }));
  sprite.name = 'road-selected-port-label';
  sprite.position.copy(vector(position)); sprite.position.y += 24;
  sprite.scale.set(0.23, 0.035, 1);
  sprite.center.set(0.5, -0.4);
  sprite.renderOrder = 600;
  return sprite;
}

function portSymbol(position, color, ring = false) {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 48;
  const context = canvas.getContext('2d');
  if (!context) return null;
  context.beginPath(); context.arc(24, 24, 16, 0, Math.PI * 2);
  context.strokeStyle = '#071018'; context.lineWidth = 12; context.stroke();
  context.strokeStyle = '#ffffff'; context.lineWidth = 6; context.stroke();
  if (!ring) { context.fillStyle = '#ffffff'; context.fill(); }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const symbol = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, color, depthTest: false, depthWrite: false, sizeAttenuation: false }));
  symbol.position.copy(vector(position));
  symbol.userData.baseScale = ring ? 0.010 : 0.012;
  symbol.scale.setScalar(symbol.userData.baseScale);
  symbol.renderOrder = 500;
  return symbol;
}

export async function loadRoadRoutes({ scene, base = './airspace/' }) {
  const root = base.endsWith('/') ? base : `${base}/`;
  const response = await fetch(`${root}road-routes.json`);
  if (!response.ok) throw new Error(`Road route data unavailable (${response.status})`);
  const data = await response.json();
  if (!Array.isArray(data.routes)) throw new Error('Invalid road route data');
  const group = new THREE.Group();
  group.name = 'road-routes';
  const paths = new THREE.Group();
  paths.name = 'road-generated-paths';
  group.add(paths);
  for (const route of data.routes) {
    if (route.status !== 'success') continue;
    if (!Array.isArray(route.points) || route.points.length < 2 || route.points.some(p => !Array.isArray(p) || p.length !== 3 || p.some(n => !Number.isFinite(n)))) throw new Error(`Invalid points in ${route.id}`);
  }
  let ports = [];
  if (data.port_data_file) {
    const r = await fetch(`${root}${data.port_data_file}`);
    if (!r.ok) throw new Error(`Port data unavailable (${r.status})`);
    const content = await r.json();
    ports = Array.isArray(content) ? content : content.ports || [];
  }
  const portGroup = new THREE.Group();
  portGroup.name = 'road-ports';
  group.add(portGroup);
  const portPosition = port => {
    const pos = port.site_position || port.pos || port.position || port.requested;
    return Array.isArray(pos) ? [pos[0], pos.length === 3 ? pos[1] + 3 : 3, pos.length === 3 ? pos[2] : pos[1]] : [(port.lon - data.coordinate_system.origin_lon) * data.coordinate_system.kx, 3, (port.lat - data.coordinate_system.origin_lat) * data.coordinate_system.kz];
  };
  for (const port of ports) {
    const point = portPosition(port);
    if (point.some(n => !Number.isFinite(n))) throw new Error(`Invalid port position: ${port.id}`);
    const marker = portSymbol(point, '#45efff') || endpoint(point, '#45efff', `road-port-${port.id}`);
    marker.name = `road-port-${port.id}`;
    marker.userData.portId = port.id;
    marker.userData.kind = 'site';
    portGroup.add(marker);
    const attach = port.route_attach_position;
    if (Array.isArray(attach) && attach.length === 3 && attach.every(Number.isFinite)) {
      const ring = portSymbol(attach, '#ff9c4b', true) || new THREE.Mesh(new THREE.TorusGeometry(10, 1.7, 6, 16), new THREE.MeshBasicMaterial({ color: '#ff9c4b', toneMapped: false }));
      if (ring.isMesh) ring.rotation.x = -Math.PI / 2;
      ring.position.copy(vector(attach));
      ring.name = `road-port-attach-${port.id}`;
      Object.assign(ring.userData, { portId: port.id, kind: 'attach' });
      portGroup.add(ring);
    }
  }
  let outline = null;
  if (data.road_geometry_file) {
    const r = await fetch(`${root}${data.road_geometry_file}`);
    if (!r.ok) throw new Error(`Road surface data unavailable (${r.status})`);
    outline = roadOutline(await r.json(), data.coordinate_system);
    group.add(outline);
  }
  scene.add(group);
  let selection = { routeId: 'all', portId: 'all', search: '', limit: 50 }, shown = [], matches = [];
  let activeRoutes = data.routes, activeAltitude = 'primary', altitudeData = null, rampData = null;
  const primaryById = new Map(data.routes.map(route => [route.id, route]));
  const flatPrimary = data.routes.filter(route => route.kind === 'demand_port_pair' && route.status === 'success'
    && new Set(route.points.map(point => point[1])).size === 1).length;
  const successfulPrimary = data.routes.filter(route => route.kind === 'demand_port_pair' && route.status === 'success').length;
  let selectedPortLabel = null;
  const portById = new Map(ports.map(port => [port.id, port]));
  const routeLabel = route => {
    const from = portById.get(route.from_port)?.name || route.from_port || route.from_station || '';
    const to = portById.get(route.to_port)?.name || route.to_port || route.to_station || '';
    return `${route.status === 'success' ? '成功' : '失敗'} ${route.id} ${from} → ${to}`;
  };
  function setSelection(next) {
    selection = { ...selection, ...next, limit: Math.min(200, Math.max(1, Number(next.limit ?? selection.limit) || 50)) };
    const query = String(selection.search || '').trim().toLowerCase();
    matches = activeRoutes.filter(route =>
      (selection.portId === 'all' || route.from_port === selection.portId || route.to_port === selection.portId)
      && (!query || routeLabel(route).toLowerCase().includes(query)));
    const selected = selection.routeId === 'all' ? null : matches.find(route => route.id === selection.routeId);
    const successful = (selection.routeId === 'all' ? matches : selected ? [selected] : []).filter(route => route.status === 'success');
    shown = successful.length <= selection.limit ? successful : Array.from({ length: selection.limit }, (_, i) => successful[Math.floor(i * successful.length / selection.limit)]);
    clearGroup(paths);
    if (selected && shown.length) {
      const mesh = routeMesh(selected.points);
      if (mesh) { mesh.name = `road-route-${selected.id}`; paths.add(mesh); }
      paths.add(endpoint(selected.points[0], '#ffffff', `road-start-${selected.id}`));
      paths.add(endpoint(selected.points.at(-1), '#ff404e', `road-end-${selected.id}`));
    } else if (shown.length) paths.add(routeLines(shown));
    for (const marker of portGroup.children) {
      const focused = marker.userData.portId === selection.portId;
      marker.material.color.set(focused ? '#ffffff' : marker.userData.kind === 'attach' ? '#ff9c4b' : '#45efff');
      marker.scale.setScalar((marker.userData.baseScale || 1) * (focused ? 1.8 : 1));
    }
    if (selectedPortLabel) {
      group.remove(selectedPortLabel);
      selectedPortLabel.material.map.dispose(); selectedPortLabel.material.dispose(); selectedPortLabel = null;
    }
    const selectedPort = portById.get(selection.portId);
    if (selectedPort) {
      selectedPortLabel = portLabel(`${selectedPort.id} ${selectedPort.name || ''}`, portPosition(selectedPort));
      if (selectedPortLabel) { selectedPortLabel.visible = portGroup.visible; group.add(selectedPortLabel); }
    }
  }
  setSelection({});
  async function setAltitude(mode) {
    if (mode === 'primary') {
      activeRoutes = data.routes;
    } else if (mode === 'ramp60' || mode === 'ramp140') {
      if (!rampData) {
        const response = await fetch(`${root}road-route-ramps.json`);
        if (!response.ok) throw new Error(`斜め昇降候補を読み込めません (${response.status})`);
        rampData = await response.json();
        if (!Array.isArray(rampData.routes)) throw new Error('Invalid ramp route data');
      }
      activeRoutes = rampData.routes.filter(route => route.cruise_altitude_m === Number(mode.slice(4))).map(route => ({
        ...route, endpoint_access: primaryById.get(route.primary_route_id)?.endpoint_access,
      }));
    } else {
      const altitude = Number(mode);
      if (![60, 100, 140].includes(altitude)) throw new Error(`Unsupported altitude: ${mode}`);
      if (!altitudeData) {
        const response = await fetch(`${root}road-route-altitudes.json`);
        if (!response.ok) throw new Error(`高度別候補を読み込めません (${response.status})`);
        altitudeData = await response.json();
        if (!Array.isArray(altitudeData.routes)) throw new Error('Invalid altitude route data');
      }
      activeRoutes = altitudeData.routes.filter(route => route.altitude_m === altitude).map(route => {
        const primary = primaryById.get(route.primary_route_id);
        if (route.geometry_ref) {
          if (route.geometry_ref.file !== 'road-routes.json' || route.geometry_ref.route_id !== primary?.id || !Array.isArray(primary.points)) {
            throw new Error(`Invalid geometry reference: ${route.id}`);
          }
          return { ...route, points: primary.points, endpoint_access: primary.endpoint_access };
        }
        return { ...route, endpoint_access: primary?.endpoint_access };
      });
    }
    activeAltitude = mode;
    setSelection({ routeId: 'all' });
    return activeRoutes.filter(route => route.status === 'success').length;
  }
  return { group, data, ports, ready: true, routeLabel, setSelection, setAltitude,
    get legendHtml() {
      const altitudeNote = activeAltitude === 'primary'
        ? `<p>主経路の ${flatPrimary} / ${successfulPrimary} 本は単一高度です。高度変更は現在、同一XYでの垂直移動です。</p>`
        : activeAltitude.startsWith('ramp')
          ? `<p>車道に沿って最大10%の仮定勾配で上昇・下降する候補を表示中。元の道路上空の端点を維持し、線分ごとの建物・道路・公式区域条件を検査。屋上からの離着陸接続、旋回性能、同時運航は未検証です。</p>`
          : `<p>${activeAltitude} mで連続して成立する定高度の代替候補を表示中。屋上からの離着陸接続、層間分離、同時運航は未検証です。</p>`;
      const smoothed = data.routes.some(route => route.validation?.smoothing === 'checked-line-of-sight-and-circular-fillets');
      const shapeNote = smoothed
        ? '<p><b>直線化・角の丸めを適用済み</b>。仮定半径10 mが車道内に収まらない角は保持しています。実機の旋回性能は未検証です。</p>'
        : '';
      return legend(data, ports, root) + shapeNote + altitudeNote;
    },
    get activeAltitude() { return activeAltitude; },
    get profileHtml() {
      const route = matches.find(item => item.id === selection.routeId);
      if (route?.kind !== 'sloped_altitude_alternative' || route.status !== 'success') return '';
      const transitions = Number(route.profile?.inbound_ramp_length_m > 0) + Number(route.profile?.outbound_ramp_length_m > 0);
      return `<p>道路沿いの斜め昇降 ${transitions} 区間 ／ 最大勾配 ${(100 * route.max_gradient).toFixed(1)}% ／ 巡航 ${meters(route.profile?.cruise_distance_m)}</p>`;
    },
    get selection() { return { ...selection }; },
    get visibleRouteIds() { return shown.map(route => route.id); },
    get matchingRoutes() { return matches; },
    get selectionHtml() {
      const selected = selection.routeId === 'all' ? null : matches.find(route => route.id === selection.routeId);
      const port = portById.get(selection.portId);
      const access = selected?.endpoint_access;
      const failed = matches.filter(route => route.status !== 'success').length;
      return `<p><b>表示 ${shown.length} 本</b> ／ 対象 ${matches.length} 要求（失敗 ${failed} 件）${selection.routeId === 'all' ? ` ／ 上限 ${selection.limit} 本` : ''}</p>${port ? `<p>選択ポート：<b>${escape(port.name || port.id)}</b>（${escape(port.id)}）</p><p>車道接続点までの水平距離 ${meters(port.connector_distance_m)} ／ 需要スコア ${Number.isFinite(port.demand_score) ? port.demand_score.toFixed(2) : '未取得'}（実需要ではなく代替指標）<br>建物候補の設置・屋上適性・接続経路は未確認。</p>` : ''}${selected ? `<article class="road-result"><b>${escape(routeLabel(selected))}</b><div>${selected.status === 'success' ? `長さ ${meters(selected.length_m)} ／ 高度変更 ${Number(selected.altitude_changes) || 0} 回` : escape(selected.failure_reason || '経路なし')}</div><div>道路への距離：始点 ${meters(access?.from?.distance_m)} ／ 終点 ${meters(access?.to?.distance_m)}</div><small>道路までの接続は未検証・未描画${selected.kind === 'demonstration' ? '。合成端点の実演で、駅間経路ではありません。' : ''}</small></article>` : '<p>個別経路を選ぶと太線・端点・失敗理由を表示します。</p>'}`;
    },
    setOutline(visible) { if (outline) outline.visible = visible; },
    setPorts(visible) { portGroup.visible = visible; if (selectedPortLabel) selectedPortLabel.visible = visible; },
    pickPort(raycaster) { return raycaster.intersectObjects(portGroup.visible ? portGroup.children : [], false)[0]?.object.userData.portId || null; },
    get bounds() {
      const bounds = new THREE.Box3().setFromObject(paths);
      if (bounds.isEmpty() || selection.routeId === 'all') for (const port of ports.filter(port => selection.portId === 'all' || port.id === selection.portId)) bounds.expandByPoint(vector(portPosition(port)));
      return bounds;
    },
  };
}
