import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const COLORS = { 60: '#48d6ed', 100: '#ffcb55', 140: '#b798ff', change: '#ff82be' };
const vector = p => new THREE.Vector3(p[0], p[1], -p[2]);
const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const meters = value => Number.isFinite(value) ? `${value.toFixed(1)} m` : 'unavailable';

// Display labels use stable source codes; original names and provenance stay unchanged.
export function portDisplayName(port) {
  if (!port) return '';
  const places = { SBY: 'Shibuya', OMS: 'Omotesando', SJK: 'Shinjuku-sanchome', EBS: 'Ebisu', NKM: 'Nakameguro', DKY: 'Daikanyama', MJN: 'Meiji-jingumae', AYM: 'Aoyama-itchome', SDG: 'Sendagaya' };
  const uses = { 401: 'Office', 402: 'Commercial', 403: 'Accommodation', 411: 'Residential', 412: 'Apartment', 413: 'Mixed residential/retail', 415: 'Residential/workshop', 421: 'Government', 422: 'Education/welfare', 431: 'Transport/storage' };
  const place = places[port.nearest_spec_station];
  const use = uses[port.site_building?.usage_code] || 'Building';
  return place ? `${place} area · ${use} candidate` : `Candidate ${port.id}`;
}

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

function legend(data, ports, base, connectorCounts) {
  const stationRequests = data.routes.filter(route => route.kind === 'station_request');
  const stationSuccesses = stationRequests.filter(route => route.status === 'success').length;
  const demonstrations = data.routes.filter(route => route.kind === 'demonstration' && route.status === 'success').length;
  const demand = data.routes.filter(route => route.kind === 'demand_port_pair');
  return `<h3>Road-overhead 3D routes</h3><p><b>Candidate ports ${ports.length} sites</b> / road attachments: ${demand.filter(r => r.status === 'success').length} / ${demand.length} successful</p><p>Station requests: ${stationSuccesses} / ${stationRequests.length} successful; arbitrary-road demonstrations: ${demonstrations} cases</p><p class="road-note">Candidate ports and geometric routes only. Site agreements, operating permission, and safety remain unverified.</p><div class="road-colors">${[60, 100, 140].map(alt => `<span style="color:${COLORS[alt]}">■ ${alt} m</span>`).join(' ')} <span style="color:${COLORS.change}">■ Climb / descent</span></div><p>Cyan: provisional building site. Orange ring: road-overhead attachment. Pink dashed stem: unverified rooftop departure. Amber dashed line: proposed site connection, model-clear only (${connectorCounts.clear} / ${connectorCounts.total} candidates). Connections with modeled conflicts are hidden. Rooftop suitability and landing permission are unverified.</p><p>White: route start. Red: end. Green: road outline. Thin lines show batches; a selected route uses a 1.5 m display radius, not a safety corridor.</p><p>Directional requests; reverse-direction validation, simultaneous operation, and timetable conflicts are not covered here.</p><details><summary>Data and unchecked conditions</summary><p>Missing road geometry can mean missing LOD2 coverage or locations outside the source extent.</p><p>Unverified: terrain/AGL, third parties/vehicles, regulatory coverage, aircraft performance, and weather. Site-to-road access needs separate design.</p><p><a href="${base}road-routes.json" target="_blank" rel="noopener">Route results JSON</a> / <a href="${base}road-site-connectors.json" target="_blank" rel="noopener">Site connector candidates JSON</a> / <a href="${base}README.md" target="_blank" rel="noopener">Method and sources</a></p></details>`;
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
  let connectorRecords = [];
  const connectorResponse = await fetch(`${root}road-site-connectors.json`);
  if (connectorResponse.ok) {
    const content = await connectorResponse.json();
    if (!Array.isArray(content.connectors)) throw new Error('Invalid site connector data');
    connectorRecords = content.connectors;
  } else if (connectorResponse.status !== 404) {
    throw new Error(`Site connector data unavailable (${connectorResponse.status})`);
  }
  const validPoint = point => Array.isArray(point) && point.length === 3 && point.every(Number.isFinite);
  const connectorByPort = new Map();
  for (const connector of connectorRecords) {
    if (typeof connector.port_id !== 'string' || !Array.isArray(connector.points) || connector.points.some(point => !validPoint(point))) {
      throw new Error(`Invalid site connector for ${connector.port_id || 'unknown port'}`);
    }
    if (connector.status === 'model_clear_candidate' && connector.points.length >= 2) connectorByPort.set(connector.port_id, connector);
  }
  const connectorCounts = { clear: connectorByPort.size, total: connectorRecords.length };
  const portGroup = new THREE.Group();
  portGroup.name = 'road-ports';
  group.add(portGroup);
  const connectorGroup = new THREE.Group();
  connectorGroup.name = 'road-site-connectors-proposed';
  group.add(connectorGroup);
  const portPosition = port => {
    const pos = port.site_position || port.pos || port.position || port.requested;
    return Array.isArray(pos) ? [pos[0], pos.length === 3 ? pos[1] : 3, pos.length === 3 ? pos[2] : pos[1]] : [(port.lon - data.coordinate_system.origin_lon) * data.coordinate_system.kx, 3, (port.lat - data.coordinate_system.origin_lat) * data.coordinate_system.kz];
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
  for (const [portId, connector] of connectorByPort) {
    const port = ports.find(item => item.id === portId);
    if (!port) continue;
    const geometry = new THREE.BufferGeometry().setFromPoints(connector.points.map(vector));
    const material = new THREE.LineDashedMaterial({ color: '#ffbd78', dashSize: 8, gapSize: 5, transparent: true, opacity: 0.72, depthWrite: false, toneMapped: false });
    const line = new THREE.Line(geometry, material);
    line.computeLineDistances();
    line.name = `road-site-connector-proposed-${portId}`;
    line.userData.portId = portId;
    connectorGroup.add(line);
    if (validPoint(port.site_position)) {
      const stem = new THREE.Line(new THREE.BufferGeometry().setFromPoints([vector(port.site_position), vector(connector.points[0])]),
        new THREE.LineDashedMaterial({ color: '#ff6aa7', dashSize: 2, gapSize: 2, transparent: true, opacity: 0.9, depthWrite: false, toneMapped: false }));
      stem.computeLineDistances();
      stem.name = `road-rooftop-departure-unverified-${portId}`;
      stem.userData.portId = portId;
      stem.userData.kind = 'departure-stem';
      connectorGroup.add(stem);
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
    const from = portDisplayName(portById.get(route.from_port)) || route.from_port || route.from_station || '';
    const to = portDisplayName(portById.get(route.to_port)) || route.to_port || route.to_station || '';
    return `${route.status === 'success' ? 'OK' : 'failed'} ${route.id} ${from} → ${to}`;
  };
  const matchingConnectorPort = (route, portId) => {
    const connector = connectorByPort.get(portId);
    if (!connector || !Array.isArray(route.points) || route.points.length < 2) return false;
    const end = connector.points.at(-1);
    const routeEnd = route.from_port === portId ? route.points[0] : route.to_port === portId ? route.points.at(-1) : null;
    return routeEnd && Math.hypot(routeEnd[0] - end[0], routeEnd[1] - end[1], routeEnd[2] - end[2]) < 1;
  };
  function setSelection(next) {
    selection = { ...selection, ...next, limit: Math.min(200, Math.max(1, Number(next.limit ?? selection.limit) || 50)) };
    const query = String(selection.search || '').trim().toLowerCase();
    matches = activeRoutes.filter(route =>
      (selection.portId === 'all' || route.from_port === selection.portId || route.to_port === selection.portId)
      && (!query || [routeLabel(route), portById.get(route.from_port)?.name, portById.get(route.to_port)?.name].join(' ').toLowerCase().includes(query)));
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
    const attachedPorts = new Set();
    for (const route of shown) for (const portId of [route.from_port, route.to_port]) {
      if (matchingConnectorPort(route, portId)) attachedPorts.add(portId);
    }
    for (const line of connectorGroup.children) {
      const focused = line.userData.portId === selection.portId || (selected && [selected.from_port, selected.to_port].includes(line.userData.portId));
      line.visible = attachedPorts.has(line.userData.portId);
      line.material.color.set(line.userData.kind === 'departure-stem' ? '#ff6aa7' : focused ? '#ffe2ac' : '#ffbd78');
      line.material.opacity = focused ? 1 : 0.72;
    }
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
      selectedPortLabel = portLabel(`${selectedPort.id} ${portDisplayName(selectedPort)}`, portPosition(selectedPort));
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
        if (!response.ok) throw new Error(`Could not load ramp candidates (${response.status})`);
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
        if (!response.ok) throw new Error(`Could not load fixed-height candidates (${response.status})`);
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
        ? `<p>${flatPrimary} / ${successfulPrimary} primary routes stay at one height. Other primary routes change height vertically at fixed XY.</p>`
        : activeAltitude.startsWith('ramp')
          ? `<p>Road-following ramps use an assumed maximum 10% grade and preserve road endpoints. Segments are checked against modeled buildings, roads, and reference zones. Rooftop access, turns, and simultaneous operation are unverified.</p>`
          : `<p>Showing connected ${activeAltitude} m fixed-height alternatives. Rooftop access, layer separation, and simultaneous operation are unverified.</p>`;
      const smoothed = data.routes.some(route => route.validation?.smoothing === 'checked-line-of-sight-and-circular-fillets');
      const shapeNote = smoothed
        ? '<p><b>Straightened with corner fillets</b>. Corners remain where an assumed 10 m radius will not fit. Aircraft turning performance is unverified.</p>'
        : '';
      return legend(data, ports, root, connectorCounts)
        + '<p>The short site-to-road transfer can pass over land outside the carriageway; property access and third-party exposure are unverified.</p>'
        + shapeNote + altitudeNote;
    },
    get activeAltitude() { return activeAltitude; },
    get profileHtml() {
      const route = matches.find(item => item.id === selection.routeId);
      if (route?.kind !== 'sloped_altitude_alternative' || route.status !== 'success') return '';
      const transitions = Number(route.profile?.inbound_ramp_length_m > 0) + Number(route.profile?.outbound_ramp_length_m > 0);
      return `<p>Road-following ramps: ${transitions} / maximum grade ${(100 * route.max_gradient).toFixed(1)}% / cruise distance ${meters(route.profile?.cruise_distance_m)}</p>`;
    },
    get selection() { return { ...selection }; },
    get visibleRouteIds() { return shown.map(route => route.id); },
    get matchingRoutes() { return matches; },
    get selectionHtml() {
      const selected = selection.routeId === 'all' ? null : matches.find(route => route.id === selection.routeId);
      const port = portById.get(selection.portId);
      const access = selected?.endpoint_access;
      const failed = matches.filter(route => route.status !== 'success').length;
      const connectorLine = port ? connectorByPort.get(port.id) && connectorGroup.children.some(line => line.userData.portId === port.id && line.visible)
        ? 'Pink rooftop departure stem is unverified. Amber dashed connection is a model-clear proposal only; takeoff and landing remain unverified.'
        : 'No compatible site connection displayed for this route and altitude.' : '';
      return `<p><b>Showing ${shown.length} routes</b> / ${matches.length} requests (${failed} failed)${selection.routeId === 'all' ? ` / limit ${selection.limit}` : ''}</p>${port ? `<p>Selected port: <b>${escape(portDisplayName(port))}</b> (${escape(port.id)})</p><p>Horizontal distance to road attachment: ${meters(port.connector_distance_m)} / demand-proxy score ${Number.isFinite(port.demand_score) ? port.demand_score.toFixed(2) : 'unavailable'} (proxy, not measured demand)<br>${connectorLine}<br>Site agreement, roof suitability, and access remain unverified.</p>` : ''}${selected ? `<article class="road-result"><b>${escape(routeLabel(selected))}</b><div>${selected.status === 'success' ? `Length ${meters(selected.length_m)} / height changes ${Number(selected.altitude_changes) || 0}` : escape(selected.failure_reason || 'No route')}</div><div>Distance to road: start ${meters(access?.from?.distance_m)} / end ${meters(access?.to?.distance_m)}</div><small>Site connections, where shown as amber dashes, are model-clear proposals only${selected.kind === 'demonstration' ? '. Synthetic endpoints for demonstration, not a station-to-station route.' : ''}</small></article>` : '<p>Select one route for its highlighted path, endpoints, or failure reason.</p>'}`;
    },
    setOutline(visible) { if (outline) outline.visible = visible; },
    setPorts(visible) { portGroup.visible = visible; connectorGroup.visible = visible; if (selectedPortLabel) selectedPortLabel.visible = visible; },
    pickPort(raycaster) { return raycaster.intersectObjects(portGroup.visible ? portGroup.children : [], false)[0]?.object.userData.portId || null; },
    get bounds() {
      if (selection.portId !== 'all' && selection.routeId === 'all') {
        const port = portById.get(selection.portId);
        if (port) {
          const connector = connectorByPort.get(port.id);
          const points = [portPosition(port), port.route_attach_position, ...(connector?.points || [])].filter(validPoint);
          if (points.length) return new THREE.Box3().setFromPoints(points.map(vector)).expandByScalar(30);
        }
      }
      const bounds = new THREE.Box3().setFromObject(paths);
      if (bounds.isEmpty() || selection.routeId === 'all') for (const port of ports.filter(port => selection.portId === 'all' || port.id === selection.portId)) bounds.expandByPoint(vector(portPosition(port)));
      return bounds;
    },
  };
}
