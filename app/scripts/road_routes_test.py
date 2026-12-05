"""Geometric and path-search regression tests for the carriageway planner."""
import unittest
import hashlib
import json
import tempfile
from pathlib import Path
import numpy as np
from shapely.geometry import box, GeometryCollection, Point
from scipy.sparse.csgraph import dijkstra
from road_routes import RoadPlanner, parse_spec_requests, component_gap_diagnostics, compress_collinear, reusable_port_routes, ROUTING_ALGORITHM


class RoadPlannerTests(unittest.TestCase):
    def test_collinear_compression_preserves_turns_vertical_moves_and_backtracks(self):
        points = [[0, 60, 0], [5, 60, 0], [10, 60, 0], [10, 100, 0], [10, 140, 0], [10, 140, 5], [10, 140, 0]]
        self.assertEqual(compress_collinear(points), [[0, 60, 0], [10, 60, 0], [10, 140, 0], [10, 140, 5], [10, 140, 0]])

    def test_port_batch_keeps_all_requests_and_shares_departure_trees(self):
        planner = self.planner()
        ports = [{'id': str(i), 'position': [x, 60, 0]} for i, x in enumerate([0, 30, 60, 100])]
        routes, metadata = planner.port_pairs(ports)
        self.assertEqual(len(routes), 6)
        self.assertEqual(metadata['shortest_path_tree_runs'], 3)
        self.assertTrue(all(r['status'] == 'success' for r in routes))
        self.assertTrue(all(r['kind'] == 'demand_port_pair' for r in routes))
        self.assertTrue(all(not r['flight_authorized'] for r in routes))
        self.assertTrue(all(r['validation']['all_edges_pass'] for r in routes))
        ports.append({'id': 'far', 'position': [1000, 60, 0]})
        routes, _ = planner.port_pairs(ports)
        self.assertEqual(len(routes), 10)
        self.assertEqual(sum(r['status'] == 'failed' for r in routes), 4)

    def test_reuse_only_unchanged_seeded_pairs_with_identical_model(self):
        planner = self.planner()
        old_ports = [{'id': str(i), 'position': [x, 60, 0]} for i, x in enumerate([0, 30, 60])]
        old_routes, _ = planner.port_pairs(old_ports)
        with tempfile.TemporaryDirectory() as temporary:
            folder = Path(temporary)
            port_file = folder / 'road-ports.json'
            port_file.write_text(json.dumps({'ports': old_ports}), encoding='utf-8')
            sources = [{'file': 'roads.geojson', 'sha256': 'road-hash'},
                       {'file': 'official-zones.geojson', 'sha256': 'zone-hash'},
                       {'file': 'plateau_buildings.json', 'sha256': 'building-hash'},
                       {'file': 'expanded-region.json', 'sha256': 'region-hash'},
                       {'file': 'SPEC.md', 'sha256': 'spec-hash'}]
            parameters = {'grid_m': 5.0, 'altitudes_m': [60, 100, 140]}
            reuse_file = folder / 'road-routes.json'
            reuse_file.write_text(json.dumps({'algorithm': ROUTING_ALGORITHM, 'summary': {'station_requests': 0}, 'sources': sources + [
                {'file': 'road-ports.json', 'sha256': hashlib.sha256(port_file.read_bytes()).hexdigest()}],
                'parameters': parameters, 'routes': old_routes}), encoding='utf-8')
            new_ports = old_ports + [{'id': '3', 'position': [90, 60, 0]}]
            cached = reusable_port_routes(reuse_file, sources, parameters, new_ports)
            self.assertEqual(len(cached), 3)
            routes, batch = planner.port_pairs(new_ports, cached)
            self.assertEqual(batch['reused_pair_routes'], 3)
            self.assertEqual(len(routes), 6)
            self.assertEqual(batch['shortest_path_tree_runs'], 3)
            renamed_ports = [{**old_ports[0], 'name': 'English port name'}, *old_ports[1:]]
            renamed = reusable_port_routes(reuse_file, sources, parameters, renamed_ports)
            self.assertEqual(len(renamed), 3)
            renamed_routes, renamed_batch = planner.port_pairs(renamed_ports, renamed)
            self.assertEqual(renamed_batch['reused_pair_routes'], 3)
            self.assertEqual(renamed_routes[0]['from_name'], 'English port name')
            self.assertEqual(renamed_routes[0]['endpoint_access']['from']['port_name'], 'English port name')
            changed_ports = [{**old_ports[0], 'position': [5, 60, 0]}, *old_ports[1:]]
            changed = reusable_port_routes(reuse_file, sources, parameters, changed_ports)
            self.assertEqual(set(changed), {('1', '2')})
            with self.assertRaisesRegex(ValueError, 'source hashes differ'):
                reusable_port_routes(reuse_file, [*sources[:-1], {'file': 'SPEC.md', 'sha256': 'changed'}], parameters, new_ports)
            spec_changed = [*sources[:-1], {'file': 'SPEC.md', 'sha256': 'changed'}]
            self.assertEqual(len(reusable_port_routes(reuse_file, spec_changed, parameters, new_ports,
                                                      no_station_requests=True)), 3)
            changed_map = [{**sources[0], 'sha256': 'changed'}, *sources[1:]]
            with self.assertRaisesRegex(ValueError, 'source hashes differ'):
                reusable_port_routes(reuse_file, changed_map, parameters, new_ports, no_station_requests=True)
            old_result = json.loads(reuse_file.read_text(encoding='utf-8'))
            old_result['summary']['station_requests'] = 1
            reuse_file.write_text(json.dumps(old_result), encoding='utf-8')
            with self.assertRaisesRegex(ValueError, 'source hashes differ'):
                reusable_port_routes(reuse_file, spec_changed, parameters, new_ports, no_station_requests=True)
            with self.assertRaisesRegex(ValueError, 'parameters differ'):
                reusable_port_routes(reuse_file, sources, {**parameters, 'grid_m': 2.5}, new_ports)
            port_file.write_text('tampered', encoding='utf-8')
            with self.assertRaisesRegex(ValueError, 'original port file'):
                reusable_port_routes(reuse_file, sources, parameters, new_ports)

    def test_port_site_in_official_zone_cannot_escape_via_road_attach(self):
        planner = self.planner(official=box(45, -10, 55, 10))
        ports = [{'id': 'a', 'position': [0, 60, 0], 'site_position': [50, 20, 0]},
                 {'id': 'b', 'position': [30, 60, 0], 'site_position': [30, 10, 5]}]
        routes, _ = planner.port_pairs(ports)
        self.assertEqual(routes[0]['status'], 'failed')
        self.assertEqual(routes[0]['endpoint_access']['from']['reason'], 'PORT_SITE_IN_OFFICIAL_ZONE')
        self.assertFalse(routes[0]['endpoint_access']['to']['site_to_road_connector_verified'])

    def test_gap_diagnosis_never_changes_geometry_or_builds_routes(self):
        road = box(0, 0, 10, 10).union(box(10.05, 0, 20, 10))
        before = road.wkb
        report = component_gap_diagnostics(road, [5, 5], [15, 5])
        self.assertFalse(report['gap_trials'][1]['connected'])
        self.assertTrue(report['gap_trials'][2]['connected'])
        self.assertFalse(report['geometry_modified'])
        self.assertEqual(road.wkb, before)
        wide = component_gap_diagnostics(box(0, 0, 10, 10).union(box(12, 0, 20, 10)), [5, 5], [15, 5])
        self.assertEqual(wide['conclusion'], 'MICRO_GAPS_INSUFFICIENT')

    def test_requests_read_current_spec_without_generated_network(self):
        text = 'heading\n```yaml kuro\nlayers: {local: 75}\nstations:\n  SBY: {name: Shibuya, pos: [-50, 10]}\n  EBS: {name: Ebisu, pos: [825, -1197]}\nlines:\n  H: {layer: local, stations: [SBY, EBS]}\n```\n'
        stations, lines = parse_spec_requests(text)
        self.assertEqual(stations['SBY']['pos'], [-50, 10])
        self.assertEqual(stations['SBY']['name'], 'Shibuya')
        self.assertEqual(lines[0]['altitude_m'], 75)

    def test_od_only_spec_has_no_legacy_station_requests(self):
        text = '```yaml kuro\nlayers: {low: 60, access: 100, high: 140}\nsafety: {cruise_speed_mps: 15}\n```\n'
        self.assertEqual(parse_spec_requests(text), ({}, []))

    def planner(self, official=None, buildings=()):
        return RoadPlanner(box(-20, -20, 120, 20), official if official is not None else GeometryCollection(),
                           buildings, (-10, -10, 110, 10), grid_m=5)

    def node(self, planner, x, z, altitude):
        index = np.flatnonzero((planner.xy[:, 0] == x) & (planner.xy[:, 1] == z))[0]
        return planner.altitudes.index(altitude) * planner.nxy + int(index)

    def test_astar_climbs_over_building_and_matches_optimal_graph_cost(self):
        planner = self.planner(buildings=[(70, box(45, -30, 55, 30))])
        start, goal = self.node(planner, 0, 0, 60), self.node(planner, 100, 0, 60)
        path, _ = planner.astar(start, goal)
        self.assertIsNotNone(path)
        points = [planner.position(node) for node in path]
        self.assertEqual(max(point[1] for point in points), 100)
        self.assertTrue(all(planner.segment_valid(a, b) for a, b in zip(points, points[1:])))
        cost = sum(float(planner.graph[a, b]) for a, b in zip(path, path[1:]))
        expected = dijkstra(planner.graph, indices=start)[goal]
        self.assertAlmostEqual(cost, expected)

    def test_official_zone_cannot_be_crossed_by_climbing(self):
        planner = self.planner(official=box(45, -30, 55, 30))
        start, goal = self.node(planner, 0, 0, 60), self.node(planner, 100, 0, 140)
        self.assertIsNone(planner.astar(start, goal)[0])

    def test_whole_segment_rejects_gap_even_when_endpoints_are_valid(self):
        road = box(-20, -20, 40, 20).union(box(45, -20, 120, 20))
        planner = RoadPlanner(road, GeometryCollection(), [], (-10, -10, 110, 10))
        self.assertTrue(planner.inset.covers(Point(35, 0)))
        self.assertTrue(planner.inset.covers(Point(50, 0)))
        self.assertFalse(planner.segment_valid([35, 100, 0], [50, 100, 0]))

    def test_vertical_swept_edge_rejects_building_and_sloped_shortcut(self):
        planner = self.planner(buildings=[(70, box(45, -10, 55, 10))])
        self.assertFalse(planner.segment_valid([50, 60, 0], [50, 100, 0]))
        self.assertFalse(planner.segment_valid([0, 60, 0], [20, 100, 0]))
        self.assertTrue(planner.segment_valid([0, 60, 0], [0, 100, 0]))

    def test_station_in_official_zone_is_not_snapped_out(self):
        planner = self.planner(official=box(45, -10, 55, 10))
        node, access = planner.access({'id': 'TEST', 'pos': [50, 0]}, 100)
        self.assertIsNone(node)
        self.assertEqual(access['reason'], 'STATION_IN_OFFICIAL_ZONE')
        self.assertIsNone(access['snapped'])

    def test_access_limit_and_unverified_connector_are_explicit(self):
        planner = self.planner()
        node, access = planner.access({'id': 'TEST', 'pos': [400, 0]}, 100)
        self.assertIsNone(node)
        self.assertEqual(access['reason'], 'NO_ROAD_ACCESS_WITHIN_150M')
        node, access = planner.access({'id': 'TEST', 'pos': [0, 3]}, 100)
        self.assertIsNotNone(node)
        self.assertLessEqual(access['distance_m'], 150)
        self.assertFalse(access['connector_verified'])

    def test_touching_vertical_clearance_is_excluded(self):
        planner = self.planner(buildings=[(55, box(45, -10, 55, 10))])
        self.assertFalse(planner.segment_valid([40, 60, 0], [60, 60, 0]))
        self.assertTrue(planner.segment_valid([40, 100, 0], [60, 100, 0]))

    def test_shared_segment_validation_cache_keeps_reverse_geometry_identical(self):
        planner = self.planner()
        a, b = self.node(planner, 0, 0, 100), self.node(planner, 20, 0, 100)
        original = planner.segment_valid
        checks = []
        def tracked(start, end):
            checks.append((start, end))
            return original(start, end)
        planner.segment_valid = tracked
        forward = planner.route_from_path({}, [a, b])
        backward = planner.route_from_path({}, [b, a])
        self.assertEqual(len(checks), 1)
        self.assertEqual(forward['points'], backward['points'][::-1])
        self.assertEqual(forward['length_m'], backward['length_m'])


if __name__ == '__main__':
    unittest.main()
