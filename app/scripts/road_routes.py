"""Experimental 3D A* on explicit carriageway polygons; never flight authorization.

Run with Python + numpy, scipy, shapely >= 2. Source heights/terrain are not
available: altitudes and building heights share an assumed flat ground datum.
"""
from __future__ import annotations

import argparse
import hashlib
import heapq
import json
import math
from pathlib import Path
import re
import time

import numpy as np
import shapely
import yaml
from shapely.geometry import Polygon, LineString, Point, shape, GeometryCollection
from shapely.ops import unary_union
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components, dijkstra
from scipy.spatial import cKDTree
from road_smoothing import smooth_horizontal, TURN_RADIUS_M

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / 'app/public/airspace'
ROUTING_ALGORITHM = '3D A* / shared Dijkstra lattice search, then continuous-geometry checked line-of-sight shortcuts and circular fillets'
LAT0, LON0 = 35.6580, 139.7016
KX, KZ = 111319.49 * math.cos(math.radians(LAT0)), 110940.0
UNRESOLVED = [
    'Not flight authorization; airport, emergency and temporary restrictions and legal notices are not fully checked',
    'Terrain/AGL, road and building base elevations, bridges, power lines, trees and source completeness unverified',
    '2 m horizontal envelope and 5 m vertical clearance are unverified design assumptions, not aircraft certification',
    'Pedestrians, road traffic, population risk, permits, emergency landing areas, weather and communications unverified',
    'No time separation, turning radius, flight dynamics, battery or vehicle performance validation',
    'Station/port access is a road attachment point; station/roof/site-to-road connections are unverified',
]


def project_geometry(geometry):
    return shapely.transform(geometry, lambda coords: (coords - np.array([LON0, LAT0])) * np.array([KX, KZ]))


def repaired_polygon_union(geometries):
    """Repair topology without bridging disconnected polygons or adding a buffer."""
    parts = []
    for geometry in geometries:
        if not geometry.is_valid:
            geometry = shapely.make_valid(geometry)
        if geometry.geom_type in ('Polygon', 'MultiPolygon'):
            parts.append(geometry)
        elif hasattr(geometry, 'geoms'):
            parts.extend(g for g in geometry.geoms if g.geom_type in ('Polygon', 'MultiPolygon'))
    return unary_union(parts) if parts else GeometryCollection()


def reusable_port_routes(reuse_path, current_sources, current_parameters, current_ports, no_station_requests=False):
    """Return only unchanged seeded-port pairs from an identical planning model.

    The port file is deliberately excluded from the model-source comparison: its
    new entries are the reason for reuse. Old entries must match exactly instead.
    """
    old = json.loads(reuse_path.read_text(encoding='utf-8'))
    current_hashes = {Path(source['file']).name: source['sha256'] for source in current_sources
                      if Path(source['file']).name != 'road-ports.json'}
    old_hashes = {Path(source['file']).name: source['sha256'] for source in old.get('sources', [])
                  if Path(source['file']).name != 'road-ports.json'}
    if no_station_requests and old.get('summary', {}).get('station_requests') == 0:
        # SPEC's station declarations are irrelevant when neither run has any.
        # Geometry, region, and routing parameters remain strict matches.
        current_hashes.pop('SPEC.md', None)
        old_hashes.pop('SPEC.md', None)
    if not current_hashes or old_hashes != current_hashes:
        raise ValueError('Cannot reuse routes: road, zone, building, region, or SPEC source hashes differ')
    if old.get('parameters') != current_parameters or old.get('algorithm') != ROUTING_ALGORITHM:
        raise ValueError('Cannot reuse routes: graph or routing parameters differ')
    old_port_path = reuse_path.parent / 'road-ports.json'
    old_port_hash = next((s['sha256'] for s in old.get('sources', [])
                          if Path(s['file']).name == 'road-ports.json'), None)
    if not old_port_path.exists() or old_port_hash != hashlib.sha256(old_port_path.read_bytes()).hexdigest():
        raise ValueError('Cannot reuse routes: original port file is missing or differs from its recorded hash')
    old_ports = json.loads(old_port_path.read_text(encoding='utf-8'))['ports']
    now = {port['id']: port for port in current_ports}
    geometry_keys = ('position', 'route_attach_position', 'site_position', 'connector_distance_m',
                     'connector_distance_reference', 'component_hint', 'graph_node_hint')
    unchanged = {port['id'] for port in old_ports if port['id'] in now and
                 all(now[port['id']].get(key) == port.get(key) for key in geometry_keys)}
    cache = {}
    for route in old.get('routes', []):
        if route.get('kind') != 'demand_port_pair':
            continue
        pair = (route.get('from_port'), route.get('to_port'))
        if all(port_id in unchanged for port_id in pair) and route.get('id') == f'PORT-{pair[0]}-{pair[1]}' \
                and route.get('status') in ('success', 'failed'):
            cache[pair] = route
    return cache


def compress_collinear(points):
    """Remove only same-direction collinear points; preserve the exact polyline."""
    result = []
    for point in points:
        while len(result) >= 2:
            a = np.asarray(result[-1]) - np.asarray(result[-2])
            b = np.asarray(point) - np.asarray(result[-1])
            if np.any(np.cross(a, b) != 0) or np.dot(a, b) <= 0:
                break
            result.pop()
        result.append(point)
    return result


class RoadPlanner:
    def __init__(self, road, official, buildings, bounds, grid_m=5.0,
                 altitudes=(60.0, 100.0, 140.0), envelope=2.0, vertical_clearance=5.0):
        self.road = road
        self.official = official
        self.buildings = buildings
        self.grid_m = grid_m
        self.altitudes = tuple(altitudes)
        self.envelope = envelope
        self.vertical_clearance = vertical_clearance
        self._validated_segments = {}
        self._validated_arc_segments = {}
        # A centreline must stay this far inside the measured carriageway.
        self.inset = road.buffer(-envelope)
        self.official_expanded = official.buffer(envelope) if not official.is_empty else official
        shapely.prepare(self.inset)
        shapely.prepare(self.official_expanded)
        self.obstacles = {}
        for alt in self.altitudes:
            obstacles = repaired_polygon_union([p for height, p in buildings if height + vertical_clearance >= alt])
            obstacles = obstacles.buffer(envelope) if not obstacles.is_empty else obstacles
            shapely.prepare(obstacles)
            self.obstacles[alt] = obstacles
        self._build_graph(bounds)

    def segment_valid(self, a, b, margin=0.):
        """Continuous straight-edge test, including vertical edge swept height."""
        x1, h1, z1 = map(float, a)
        x2, h2, z2 = map(float, b)
        ground = Point(x1, z1) if x1 == x2 and z1 == z2 else LineString([(x1, z1), (x2, z2)])
        if margin:
            # Shapely's round buffer is inscribed; inflate to cover the full tube.
            ground = ground.buffer(margin / math.cos(math.pi/64), quad_segs=16)
        low = min(h1, h2)
        if not self.inset.covers(ground) or self.official_expanded.intersects(ground):
            return False
        # Built graph has horizontal edges or vertical edges, never sloped edges.
        if h1 != h2 and (x1 != x2 or z1 != z2):
            return False
        obstacle = self.obstacles.get(low)
        if obstacle is None:
            return False
        return not obstacle.intersects(ground)

    def _build_graph(self, bounds):
        xmin, zmin, xmax, zmax = bounds
        xvals = np.arange(math.ceil(xmin / self.grid_m) * self.grid_m, xmax + 0.001, self.grid_m)
        zvals = np.arange(math.ceil(zmin / self.grid_m) * self.grid_m, zmax + 0.001, self.grid_m)
        xx, zz = np.meshgrid(xvals, zvals)
        covered = shapely.contains_xy(self.inset, xx, zz)
        self.xy = np.column_stack([xx[covered], zz[covered]])
        self.nxy = len(self.xy)
        if not self.nxy:
            raise ValueError('No lattice points remain inside the inset carriageway')
        point_geometries = shapely.points(self.xy)
        official_clear = ~shapely.intersects(self.official_expanded, point_geometries)
        self.valid = np.asarray([official_clear & ~shapely.intersects(self.obstacles[alt], point_geometries) for alt in self.altitudes])
        index_grid = np.full(covered.shape, -1, dtype=np.int64)
        index_grid[covered] = np.arange(self.nxy)
        # Half of the 8-neighbour directions; insert both graph directions below.
        sources, targets = [], []
        rows, cols = covered.shape
        for dz, dx in ((0, 1), (1, -1), (1, 0), (1, 1)):
            a = index_grid[max(0, -dz):min(rows, rows-dz), max(0, -dx):min(cols, cols-dx)]
            b = index_grid[max(0, dz):min(rows, rows+dz), max(0, dx):min(cols, cols+dx)]
            use = (a >= 0) & (b >= 0)
            sources.append(a[use]); targets.append(b[use])
        src = np.concatenate(sources); dst = np.concatenate(targets)
        lines = shapely.linestrings(np.stack([self.xy[src], self.xy[dst]], axis=1))
        # Testing the entire edge prevents diagonal corner cuts and gap bridging.
        road_edges = shapely.covers(self.inset, lines) & ~shapely.intersects(self.official_expanded, lines)
        distances = np.linalg.norm(self.xy[src] - self.xy[dst], axis=1)
        rr, cc, ww = [], [], []
        for layer, alt in enumerate(self.altitudes):
            use = road_edges & self.valid[layer, src] & self.valid[layer, dst] & ~shapely.intersects(self.obstacles[alt], lines)
            a, b, cost = src[use] + layer * self.nxy, dst[use] + layer * self.nxy, distances[use]
            rr.extend((a, b)); cc.extend((b, a)); ww.extend((cost, cost))
        for layer in range(len(self.altitudes) - 1):
            use = self.valid[layer] & self.valid[layer + 1]
            a = np.flatnonzero(use) + layer * self.nxy
            b = a + self.nxy
            dh = self.altitudes[layer + 1] - self.altitudes[layer]
            rr.extend((a, b)); cc.extend((b, a))
            # Upward movement costs 1.5x distance, downward 1x; Euclidean is admissible.
            ww.extend((np.full(len(a), dh * 1.5), np.full(len(a), dh)))
        total_nodes = self.nxy * len(self.altitudes)
        self.graph = coo_matrix((np.concatenate(ww), (np.concatenate(rr), np.concatenate(cc))), shape=(total_nodes, total_nodes)).tocsr()
        _, self.components = connected_components(self.graph, directed=False)
        self.active = self.valid.ravel()
        self.tree_indices = np.flatnonzero(np.any(self.valid, axis=0))
        self.tree = cKDTree(self.xy[self.tree_indices]) if len(self.tree_indices) else None

    def position(self, node):
        layer, index = divmod(int(node), self.nxy)
        return [float(self.xy[index, 0]), float(self.altitudes[layer]), float(self.xy[index, 1])]

    def access(self, station, preferred_altitude, max_snap=150):
        requested = list(map(float, station['pos']))
        point = Point(*requested)
        result = {'station_id': station['id'], 'station_name': station.get('name', station['id']),
                  'requested': requested, 'snapped': None, 'distance_m': None, 'connector_verified': False}
        # Do not relocate a station out of a designated area to evade its restriction.
        if self.official.intersects(point):
            return None, {**result, 'status': 'failed', 'reason': 'STATION_IN_OFFICIAL_ZONE'}
        if self.tree is None:
            return None, {**result, 'status': 'failed', 'reason': 'NO_VALID_ROAD_ACCESS'}
        distance, tree_index = self.tree.query(requested)
        if distance > max_snap:
            return None, {**result, 'status': 'failed', 'reason': 'NO_ROAD_ACCESS_WITHIN_150M', 'nearest_distance_m': float(distance)}
        xy_index = int(self.tree_indices[int(tree_index)])
        layers = np.flatnonzero(self.valid[:, xy_index])
        layer = min(layers, key=lambda i: abs(self.altitudes[i] - preferred_altitude))
        node = int(layer * self.nxy + xy_index)
        return node, {**result, 'status': 'access_only', 'snapped': self.position(node), 'distance_m': round(float(distance), 3)}

    def astar(self, start, goal):
        if not self.active[start] or not self.active[goal] or self.components[start] != self.components[goal]:
            return None, 0
        goal_position = np.asarray(self.position(goal))
        def heuristic(node):
            return float(np.linalg.norm(np.asarray(self.position(node)) - goal_position))
        queue = [(heuristic(start), 0.0, int(start))]
        best, previous, expanded = {int(start): 0.0}, {}, 0
        while queue:
            _, cost, node = heapq.heappop(queue)
            if cost > best.get(node, math.inf):
                continue
            if node == goal:
                path = [node]
                while node in previous:
                    node = previous[node]; path.append(node)
                return path[::-1], expanded
            expanded += 1
            for offset in range(self.graph.indptr[node], self.graph.indptr[node + 1]):
                neighbour = int(self.graph.indices[offset])
                candidate = cost + float(self.graph.data[offset])
                if candidate < best.get(neighbour, math.inf):
                    best[neighbour] = candidate; previous[neighbour] = node
                    heapq.heappush(queue, (candidate + heuristic(neighbour), candidate, neighbour))
        return None, expanded

    def route(self, route_id, start, goal, kind, access, **properties):
        base = {'id': route_id, 'kind': kind, 'endpoint_access': access, 'points': [], 'unresolved': UNRESOLVED,
                'flight_authorized': False, **properties}
        if start is None or goal is None:
            return {**base, 'status': 'failed', 'failure_reason': 'STATION_ACCESS_FAILED'}
        path, expanded = self.astar(start, goal)
        if path is None:
            return {**base, 'status': 'failed', 'failure_reason': 'DISCONNECTED_CARRIAGEWAY_GRAPH', 'expanded_nodes': expanded}
        return self.route_from_path(base, path, expanded_nodes=expanded, search_method='A*')

    def route_from_path(self, base, path, **search_metadata):
        points = [self.position(node) for node in path]
        lattice_altitude_changes = sum(a[1] != b[1] for a, b in zip(points, points[1:]))
        # Grid search supplies connectivity; exported geometry is checked separately.
        points = compress_collinear(points)
        def cached_valid(a, b):
            # Static geometry is immutable within a planner. Shared physical
            # segments across thousands of OD requests need one exact check.
            key = tuple(sorted((tuple(a), tuple(b))))
            if key not in self._validated_segments:
                self._validated_segments[key] = self.segment_valid(a, b)
            return self._validated_segments[key]
        def cached_arc_valid(a, b, margin):
            key = (tuple(sorted((tuple(a), tuple(b)))), margin)
            if key not in self._validated_arc_segments:
                self._validated_arc_segments[key] = self.segment_valid(a, b, margin)
            return self._validated_arc_segments[key]
        points, smoothing = smooth_horizontal(points, cached_valid, cached_arc_valid)
        valid = all(cached_valid(a, b) for a, b in zip(points, points[1:]))
        if not valid:
            raise AssertionError('Post-search continuous segment validation failed')
        length = sum(math.dist(a, b) for a, b in zip(points, points[1:]))
        changes = sum(a[1] != b[1] for a, b in zip(points, points[1:]))
        return {**base, 'status': 'success', 'points': points, 'length_m': round(length, 3),
                'altitude_changes': changes, 'lattice_altitude_changes': lattice_altitude_changes,
                'lattice_path_nodes': len(path), **search_metadata,
                'validation': {'continuous_edges_checked': len(points)-1, 'carriageway_envelope_contained': True,
                               'official_zones_avoided': True, 'building_model_clear': True,
                               'all_edges_pass': valid, 'smoothing': 'checked-line-of-sight-and-circular-fillets',
                               'compression': 'exact-collinear-then-checked-shortcuts',
                               'smoothing_metrics': smoothing, 'fillet_radius_m': TURN_RADIUS_M,
                               'corner_angle_policy': 'Retained waypoints never turn more sharply than their original lattice corner',
                               'turn_radius_status': 'DESIGN_ASSUMPTION; retained corners need separate manoeuvre planning; exported geometry is a polyline',
                               'operationally_validated': False}}

    def port_pairs(self, ports, reusable_routes=None):
        """All unordered input pairs, with one declared direction and shared trees.

        Dijkstra solves the same weighted graph as A*, once per valid departure
        port. No failed requests are removed to inflate the reported success rate.
        """
        accesses = []
        seen = set()
        for port in ports:
            if port['id'] in seen:
                raise ValueError('Duplicate demand port id')
            seen.add(port['id'])
            position = port['position']
            if len(position) != 3 or not all(math.isfinite(float(v)) for v in position):
                raise ValueError('Demand port position must be finite [x, altitude, z]')
            node, access = self.access({'id': port['id'], 'name': port.get('name', port['id']), 'pos': [position[0], position[2]]}, position[1])
            site = port.get('site_position')
            if site is not None:
                if len(site) != 3 or not all(math.isfinite(float(v)) for v in site):
                    raise ValueError('Demand site must be finite [x, altitude, z]')
                if self.official.intersects(Point(site[0], site[2])):
                    node = None
                    access.update({'status': 'failed', 'reason': 'PORT_SITE_IN_OFFICIAL_ZONE', 'snapped': None, 'distance_m': None})
            access['port_id'] = access.pop('station_id')
            access['port_name'] = access.pop('station_name')
            access['landing_authorized'] = False
            access['graph_component_id'] = int(self.components[node]) if node is not None else None
            access['requested_role'] = 'road_attach_point_not_demand_site'
            access['route_attach_position'] = position
            access['site_position'] = site
            access['site_to_road_connector_distance_m'] = port.get('connector_distance_m')
            access['site_to_road_connector_distance_reference'] = port.get('connector_distance_reference', 'unspecified')
            access['site_to_road_connector_verified'] = False
            accesses.append((node, access))
        routes, tree_runs, reused = [], 0, 0
        reusable_routes = reusable_routes or {}
        for i, origin in enumerate(ports):
            start, start_access = accesses[i]
            distances = predecessors = None
            for j in range(i + 1, len(ports)):
                destination = ports[j]
                goal, goal_access = accesses[j]
                base = {'id': f"PORT-{origin['id']}-{destination['id']}", 'kind': 'demand_port_pair',
                        'from_port': origin['id'], 'to_port': destination['id'],
                        'from_name': origin.get('name', origin['id']), 'to_name': destination.get('name', destination['id']),
                        'color': '#00e5ff', 'endpoint_access': {'from': start_access, 'to': goal_access},
                        'points': [], 'unresolved': UNRESOLVED, 'flight_authorized': False,
                        'demand_status': 'PROXY_BASED_HYPOTHETICAL_REQUEST_NOT_ACTUAL_CUSTOMER_DEMAND'}
                cached = reusable_routes.get((origin['id'], destination['id']))
                def same_access(old_access, new_access):
                    return ({key: value for key, value in old_access.items() if key != 'port_name'}
                            == {key: value for key, value in new_access.items() if key != 'port_name'})
                old_access = cached.get('endpoint_access', {}) if cached is not None else {}
                if cached is not None and all(same_access(old_access.get(end, {}), base['endpoint_access'][end])
                                              for end in ('from', 'to')):
                    routes.append({**cached, **base, 'points': cached.get('points', []),
                                   'status': cached['status']})
                    reused += 1
                    continue
                if start is None or goal is None:
                    routes.append({**base, 'status': 'failed', 'failure_reason': 'PORT_ACCESS_FAILED'})
                    continue
                if start == goal:
                    routes.append({**base, 'status': 'failed', 'failure_reason': 'SAME_ACCESS_NODE'})
                    continue
                if self.components[start] != self.components[goal]:
                    routes.append({**base, 'status': 'failed', 'failure_reason': 'DISCONNECTED_CARRIAGEWAY_GRAPH'})
                    continue
                if predecessors is None:
                    distances, predecessors = dijkstra(self.graph, directed=True, indices=start, return_predecessors=True)
                    tree_runs += 1
                if not np.isfinite(distances[goal]):
                    routes.append({**base, 'status': 'failed', 'failure_reason': 'NO_DIRECTED_GRAPH_PATH'})
                    continue
                path, node = [goal], goal
                while node != start:
                    node = int(predecessors[node])
                    if node < 0:
                        raise AssertionError('Broken predecessor chain')
                    path.append(node)
                route = self.route_from_path(base, path[::-1], search_method='Dijkstra shared departure tree',
                                             weighted_graph_cost_m=float(distances[goal]))
                routes.append(route)
        return routes, {'port_count': len(ports), 'all_unordered_pair_count': len(ports)*(len(ports)-1)//2,
                        'direction_policy': 'Input order i<j: one directed request per unordered pair; reverse flight not implied',
                        'shortest_path_tree_runs': tree_runs,
                        'reused_pair_routes': reused,
                        'valid_port_accesses': sum(node is not None for node, _ in accesses),
                        'failure_counts': {reason: sum(r.get('failure_reason') == reason for r in routes)
                                           for reason in sorted({r['failure_reason'] for r in routes if r['status'] == 'failed'})},
                        'ports': [{'id': p['id'], 'access': a[1]} for p, a in zip(ports, accesses)]}

    def demonstration(self):
        # Select a real connected component, without pretending these are station requests.
        ids = np.flatnonzero(self.active)
        if not len(ids):
            return {'id': 'DEMO', 'kind': 'demonstration', 'status': 'failed', 'points': [], 'failure_reason': 'NO_VALID_NODES', 'unresolved': UNRESOLVED}
        labels, counts = np.unique(self.components[ids], return_counts=True)
        component = labels[np.argmax(counts)]
        ids = ids[self.components[ids] == component]
        positions = np.asarray([self.position(i) for i in ids])
        first = int(np.argmin(positions[:, 0]))
        second = int(np.argmax(np.linalg.norm(positions - positions[first], axis=1)))
        start, goal = int(ids[first]), int(ids[second])
        access = {side: {'requested': None, 'snapped': self.position(node), 'distance_m': 0,
                         'connector_verified': False, 'synthetic_endpoint': True} for side, node in [('from', start), ('to', goal)]}
        return self.route('DEMO', start, goal, 'demonstration', access, line_id='DEMO', color='#00e5ff',
                          note='Synthetic endpoints selected inside one actual connected carriageway component; not a successful station route')


def load_inputs(directory, building_path=None):
    roads = json.loads((directory / 'roads.geojson').read_text(encoding='utf-8'))
    official = json.loads((directory / 'official-zones.geojson').read_text(encoding='utf-8'))
    road = repaired_polygon_union([project_geometry(shape(f['geometry'])) for f in roads['features'] if f['properties'].get('kind') == 'carriageway'])
    zones = repaired_polygon_union([project_geometry(shape(f['geometry'])) for f in official['features']])
    buildings_data = json.loads((building_path or ROOT / 'app/public/plateau_buildings.json').read_text(encoding='utf-8'))
    buildings = []
    for row in buildings_data['b']:
        if len(row) >= 7 and len(row) % 2 == 1 and row[0] > 0:
            polygon = Polygon(np.asarray(row[1:]).reshape(-1, 2))
            if not polygon.is_valid:
                polygon = shapely.make_valid(polygon)
            buildings.append((float(row[0]), polygon))
    return road, zones, buildings


def parse_spec_requests(text):
    match = re.search(r'```yaml kuro\s*\r?\n(.*?)\r?\n```', text, re.S)
    if not match:
        raise ValueError('SPEC.md is missing the yaml kuro block')
    spec = yaml.safe_load(match.group(1))
    # OD-only SPECs contain no legacy station/line requests.
    stations = {key: {'id': key, **value} for key, value in spec.get('stations', {}).items()}
    for station in stations.values():
        if len(station['pos']) != 2 or not all(math.isfinite(float(v)) for v in station['pos']):
            raise ValueError('Invalid station coordinates in SPEC.md')
    lines = []
    for key, line in spec.get('lines', {}).items():
        if any(station not in stations for station in line['stations']):
            raise ValueError('SPEC line refers to an unknown station')
        lines.append({'id': key, **line, 'altitude_m': spec['layers'][line['layer']]})
    return stations, lines


def component_gap_diagnostics(road, start_xy, goal_xy):
    """Optimistic gap-only connectivity test; never modifies routing geometry.

    Even the hypothetical links ignore aircraft clearance and all obstacles.
    A disconnected result therefore rules out tiny seams as a sufficient fix.
    A connected result would NOT authorize or implement those links.
    """
    parts = list(road.geoms) if hasattr(road, 'geoms') else [road]
    start = next((i for i, part in enumerate(parts) if part.covers(Point(*start_xy))), None)
    goal = next((i for i, part in enumerate(parts) if part.covers(Point(*goal_xy))), None)
    result = {'raw_road_components': len(parts), 'start_component': start, 'goal_component': goal,
              'geometry_modified': False, 'hypothetical_gap_connections_are_not_routes': True}
    if start is None or goal is None:
        return {**result, 'reason': 'ENDPOINT_NOT_IN_RAW_ROAD'}
    result['direct_component_distance_m'] = round(parts[start].distance(parts[goal]), 6)
    pairs = shapely.STRtree(parts).query(parts, predicate='dwithin', distance=1.0)
    geometries = np.asarray(parts, dtype=object)
    distances = shapely.distance(geometries[pairs[0]], geometries[pairs[1]])
    trials = []
    for tolerance in (0.001, 0.01, 0.1, 0.5, 1.0):
        use = distances <= tolerance
        graph = coo_matrix((np.ones(int(use.sum())), (pairs[0, use], pairs[1, use])), shape=(len(parts), len(parts))).tocsr()
        count, labels = connected_components(graph, directed=False)
        trials.append({'hypothetical_max_gap_m': tolerance, 'connected': bool(labels[start] == labels[goal]), 'components': int(count)})
    result['gap_trials'] = trials
    result['conclusion'] = 'MICRO_GAPS_INSUFFICIENT' if not trials[-1]['connected'] else 'FURTHER_SOURCE_VERIFICATION_REQUIRED'
    return result


def diagnostics(planner, stations, routes):
    free_road = planner.inset.difference(planner.official_expanded)
    station_results = {}
    for key, station in stations.items():
        point = Point(*station['pos'])
        station_results[key] = {
            'requested': station['pos'], 'name': station['name'],
            'in_official_zone': bool(planner.official.intersects(point)),
            'raw_carriageway_distance_m': round(planner.road.distance(point), 3),
            'inset_carriageway_distance_m': round(planner.inset.distance(point), 3),
            'regulation_clear_inset_distance_m': round(free_road.distance(point), 3),
        }
    disconnected = {}
    for route in routes:
        if route.get('kind') == 'station_request' and route.get('failure_reason') == 'DISCONNECTED_CARRIAGEWAY_GRAPH':
            a = route['endpoint_access']['from']['snapped']
            b = route['endpoint_access']['to']['snapped']
            disconnected[route['id']] = component_gap_diagnostics(planner.road, a[::2], b[::2])
    return {'request_source': 'current SPEC.md yaml kuro', 'station_diagnostics': station_results,
            'disconnected_route_diagnostics': disconnected, 'geometry_correction_applied': False,
            'note': 'Missing explicit carriageway data is unknown, not proof that no physical road exists. Gap trials are optimistic connectivity diagnostics only, never inserted flight edges.'}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--grid-m', type=float, default=5.0)
    parser.add_argument('--output-dir', type=Path, default=OUT)
    parser.add_argument('--region', type=Path)
    parser.add_argument('--input-dir', type=Path, default=OUT)
    parser.add_argument('--ports', type=Path)
    parser.add_argument('--reuse-routes', type=Path, help='Previously generated road-routes.json with identical planning inputs')
    args = parser.parse_args()
    if not 1 <= args.grid_m <= 10:
        parser.error('grid-m must be between 1 and 10 metres')
    began = time.monotonic()
    manifest = json.loads((args.input_dir / 'manifest.json').read_text(encoding='utf-8'))
    bounds = (manifest['x0'], manifest['z0'], manifest['x0'] + manifest['nx']*manifest['cell_m'], manifest['z0'] + manifest['nz']*manifest['cell_m'])
    building_path = ROOT/'app/public/plateau_buildings.json'
    if args.region:
        region = json.loads(args.region.read_text(encoding='utf-8'))
        bounds = tuple(region['bounds'][key] for key in ('x0','z0','x1','z1'))
        building_path = (args.region.parent/region['building_file']).resolve()
    road, official, buildings = load_inputs(args.input_dir, building_path)
    planner = RoadPlanner(road, official, buildings, bounds, grid_m=args.grid_m)
    print(f'graph: {planner.nxy} horizontal points, {planner.active.sum()} valid 3D nodes, {planner.graph.nnz} directed edges', flush=True)
    spec_path = ROOT / 'SPEC.md'
    stations, lines = parse_spec_requests(spec_path.read_text(encoding='utf-8'))
    routes = []
    for line in lines:
        for start_id, goal_id in zip(line['stations'], line['stations'][1:]):
            start, start_access = planner.access(stations[start_id], line.get('altitude_m', 100))
            goal, goal_access = planner.access(stations[goal_id], line.get('altitude_m', 100))
            routes.append(planner.route(f"{line['id']}-{start_id}-{goal_id}", start, goal, 'station_request', {'from': start_access, 'to': goal_access},
                                        line_id=line['id'], color=line.get('color', '#00e5ff'), from_station=start_id, to_station=goal_id,
                                        requested_altitude_m=line['altitude_m']))
    successful = sum(route['status'] == 'success' for route in routes)
    if not successful:
        routes.append(planner.demonstration())
    ports_path = args.ports or args.input_dir/'road-ports.json'
    source_paths = [args.input_dir / 'roads.geojson', args.input_dir / 'official-zones.geojson', building_path, spec_path]
    if args.region:
        source_paths.append(args.region.resolve())
    if ports_path.exists():
        source_paths.append(ports_path)
    sources = [{'file': str(p.resolve().relative_to(ROOT) if p.resolve().is_relative_to(ROOT) else p.resolve()).replace('\\', '/'),
                'sha256': hashlib.sha256(p.read_bytes()).hexdigest()} for p in source_paths]
    parameters = {'grid_m': args.grid_m, 'altitudes_m': list(planner.altitudes), 'horizontal_envelope_m': planner.envelope,
                  'vertical_clearance_m': planner.vertical_clearance, 'upward_cost_multiplier': 1.5, 'max_station_snap_m': 150,
                  'parameter_status': 'UNVERIFIED_DESIGN_ASSUMPTIONS'}
    port_batch = {'status': 'MISSING_PORT_INPUT', 'port_count': 0}
    port_routes = []
    if ports_path.exists():
        port_input = json.loads(ports_path.read_text(encoding='utf-8'))
        reusable = reusable_port_routes(args.reuse_routes, sources, parameters, port_input['ports'],
                                        no_station_requests=not stations and not lines) if args.reuse_routes else None
        port_routes, port_batch = planner.port_pairs(port_input['ports'], reusable)
        port_batch.update({'status': 'GENERATED', 'input_file': 'road-ports.json',
                           'demand_verified': False, 'landing_authorized': False,
                           'independent_validation_required': True})
        routes.extend(port_routes)
        print(f'port pairs: {len(port_routes)} requests, {sum(r["status"] == "success" for r in port_routes)} successful', flush=True)
    result = {
        'schema_version': 1, 'algorithm': ROUTING_ALGORITHM,
        'road_geometry_file': 'roads.geojson', 'official_geometry_file': 'official-zones.geojson',
        'road_provenance_file': 'roads.provenance.json', 'official_provenance_file': 'official-zones.provenance.json',
        'diagnostics_file': 'road-routes-diagnostics.json',
        'port_data_file': 'road-ports.json' if ports_path.exists() else None,
        'port_geometry_file': 'road-ports.geojson' if ports_path.exists() else None,
        'port_batch': port_batch,
        'region': {'bounds': dict(zip(('x0','z0','x1','z1'),bounds)), 'building_file': str(building_path)},
        'request_source': {'file': 'SPEC.md', 'section': 'yaml kuro', 'scope': 'station coordinates, names, adjacent station pairs and preferred altitudes',
                           'generated_network_used': False,
                           'altitude_policy': 'Independent study layers 60/100/140 m differ from SPEC layers; access uses the nearest valid study layer to requested_altitude_m',
                           'nonofficial_no_fly_circles_applied': False},
        'coordinate_system': {'origin_lat': LAT0, 'origin_lon': LON0, 'kx': KX, 'kz': KZ, 'axes': '[x, altitude, z]',
                              'altitude_reference': 'Assumed flat local ground datum; actual AGL unverified'},
        'parameters': parameters,
        'sources': sources,
        'summary': {'station_requests': sum(r['kind'] == 'station_request' for r in routes), 'station_successes': successful,
                    'station_failures': sum(r['kind'] == 'station_request' and r['status'] != 'success' for r in routes),
                    'demonstration_routes': sum(r['kind'] == 'demonstration' and r['status'] == 'success' for r in routes),
                    'port_pair_requests': len(port_routes),
                    'port_pair_successes': sum(r['status'] == 'success' for r in port_routes),
                    'port_pair_failures': sum(r['status'] != 'success' for r in port_routes),
                    'horizontal_lattice_points': planner.nxy, 'valid_3d_nodes': int(planner.active.sum()), 'directed_edges': planner.graph.nnz},
        'unresolved': UNRESOLVED, 'flight_authorized': False, 'routes': routes,
    }
    args.output_dir.mkdir(parents=True, exist_ok=True)
    (args.output_dir / 'road-routes-diagnostics.json').write_text(json.dumps(diagnostics(planner, stations, routes), ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    (args.output_dir / 'road-routes.json').write_text(json.dumps(result, ensure_ascii=False, separators=(',', ':')) + '\n', encoding='utf-8')
    features = []
    for route in routes:
        if route['status'] != 'success':
            continue
        # Z is deliberately omitted: RFC7946 altitude is not this unverified local datum.
        coords = [[LON0+x/KX, LAT0+z/KZ] for x, altitude, z in route['points']]
        features.append({'type': 'Feature', 'properties': {k: v for k, v in route.items() if k != 'points'} | {'altitudes_m': [p[1] for p in route['points']], 'altitude_reference': 'Assumed local ground; not WGS84 altitude'},
                         'geometry': {'type': 'LineString', 'coordinates': coords}})
    (args.output_dir / 'road-routes.geojson').write_text(json.dumps({'type': 'FeatureCollection', 'features': features}, ensure_ascii=False) + '\n', encoding='utf-8')
    print(json.dumps(result['summary']), flush=True)
    print(f'elapsed {time.monotonic()-began:.1f}s', flush=True)


if __name__ == '__main__':
    main()
