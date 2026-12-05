"""Independent continuous-geometry audit of generated routes against source assets.

Requires Shapely 2. Does not import the route planner or its graph/validity helpers.
"""
import argparse
import datetime
import hashlib
import json
import math
from pathlib import Path
import sys

from shapely import make_valid, transform
from shapely.geometry import shape, Polygon, LineString, Point
from shapely.ops import unary_union
from shapely.strtree import STRtree

OUT = Path(__file__).resolve().parents[1] / 'public' / 'airspace'
KX = 111319.49 * math.cos(math.radians(35.658))


def project(g):
    return transform(g, lambda xy: (xy - [139.7016, 35.658]) * [KX, 110940])


def load(directory, name):
    return json.loads((directory / name).read_text(encoding='utf-8'))


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--data-dir', type=Path, default=OUT)
    parser.add_argument('--building-path', type=Path)
    parser.add_argument('--report-path', type=Path)
    args = parser.parse_args(argv)
    data_dir = args.data_dir.resolve()
    building_path = (args.building_path or OUT.parent / 'plateau_buildings.json').resolve()
    document = load(data_dir, 'road-routes.json')
    road_features = load(data_dir, 'roads.geojson')['features']
    assert not any(set(f['properties'].get('section_types', [])) & {'5', '6'} for f in road_features), 'Underground road leaked into candidates'
    road_parts = [make_valid(project(shape(f['geometry']))) for f in road_features]
    road_tree = STRtree(road_parts)
    road = unary_union(road_parts)
    official = unary_union([make_valid(project(shape(f['geometry'])))
                            for f in load(data_dir, 'official-zones.geojson')['features']])
    building_data = json.loads(building_path.read_text(encoding='utf-8'))['b']
    heights, buildings = [], []
    for b in building_data:
        if b[0] <= 0 or len(b) < 7:
            continue
        heights.append(float(b[0]))
        buildings.append(make_valid(Polygon(list(zip(b[1::2], b[2::2])))))
    tree = STRtree(buildings)
    # Independently enforce the documented design assumptions, not planner output flags.
    envelope, vertical = 2.0, 5.0
    # Source polygons and line coordinates are serialized separately. Allow only
    # sub-millimetre numerical differences in the 2 m design inset comparison.
    numeric_tolerance_m = 0.001
    # Many port-pair routes reuse the same lattice edges. Audit each distinct
    # physical segment once, independently of the planner's graph checks.
    edge_cache = {}

    def audit_edge(a, b):
        key = tuple(sorted((tuple(float(v) for v in a), tuple(float(v) for v in b))))
        if key in edge_cache:
            return edge_cache[key]
        planar_a, planar_b = (a[0], a[2]), (b[0], b[2])
        line = Point(planar_a) if planar_a == planar_b else LineString([planar_a, planar_b])
        failures, structures = [], set()
        for candidate in road_tree.query(line):
            j = int(candidate)
            properties = road_features[j]['properties']
            if properties.get('vertical_structure_unverified') and road_parts[j].intersects(line):
                structures.add(properties['road_id'])
        inside = road.covers(line)
        road_gap = line.distance(road.boundary)
        if not inside or road_gap < envelope - numeric_tolerance_m:
            failures.append({'reason': 'outside_carriageway_envelope',
                             'whole_segment_covered': inside, 'boundary_distance_m': road_gap})
        zone_gap = math.inf
        if not official.is_empty:
            zone_gap = line.distance(official)
            if zone_gap <= envelope:
                failures.append({'reason': 'official_zone_envelope_overlap', 'distance_m': zone_gap})
        altitude = min(float(a[1]), float(b[1]))
        building_gap = math.inf
        for candidate in tree.query(line.buffer(envelope + 1e-5)):
            j = int(candidate)
            if heights[j] + vertical < altitude:
                continue
            gap = line.distance(buildings[j])
            building_gap = min(building_gap, gap)
            if gap <= envelope:
                failures.append({'reason': 'building_envelope_overlap', 'building_index': j,
                                 'height_m': heights[j], 'segment_min_altitude_m': altitude,
                                 'distance_m': gap})
        edge_cache[key] = (failures, road_gap, zone_gap, building_gap, structures)
        return edge_cache[key]

    results = []
    for route in document['routes']:
        result = {'id': route['id'], 'kind': route.get('kind'), 'planner_status': route.get('status')}
        if route.get('status') != 'success':
            result.update(status='not_applicable', reason='Planner did not produce a route')
            results.append(result)
            continue
        pts = route.get('points', [])
        failures, min_road, min_zone, min_building = [], math.inf, math.inf, math.inf
        structures = set()
        if len(pts) < 2:
            failures.append({'reason': 'less_than_two_points'})
        for index, (a, b) in enumerate(zip(pts, pts[1:])):
            if len(a) != 3 or len(b) != 3 or not all(math.isfinite(float(v)) for v in a + b):
                failures.append({'segment': index, 'reason': 'invalid_coordinates'})
                continue
            edge_failures, road_gap, zone_gap, building_gap, edge_structures = audit_edge(a, b)
            failures.extend({'segment': index, **failure} for failure in edge_failures)
            min_road = min(min_road, road_gap)
            min_zone = min(min_zone, zone_gap)
            min_building = min(min_building, building_gap)
            structures.update(edge_structures)
        result.update(status='pass' if not failures else 'fail', segments=max(0, len(pts) - 1),
                      failures=failures, minimum_road_boundary_distance_m=None if math.isinf(min_road) else min_road,
                      minimum_official_zone_distance_m=None if math.isinf(min_zone) else min_zone,
                      nearby_blocking_building_distance_m=None if math.isinf(min_building) else min_building,
                      vertical_structure_unverified_road_ids=sorted(structures),
                      endpoint_access_status='not_validated_port_access' if route.get('kind') == 'demand_port_pair'
                      else 'not_validated_station_access')
        results.append(result)
    inputs = ['road-routes.json', 'roads.geojson', 'official-zones.geojson']
    report = {
        'validated_at': datetime.datetime.now(datetime.timezone.utc).isoformat(),
        'validator': 'independent Shapely full-segment distance/coverage audit; no planner imports',
        'status': 'fail' if any(r['status'] == 'fail' for r in results) else 'pass_with_unresolved_real_world_conditions',
        'station_request_outcome': {
            'requested': sum(r.get('kind') == 'station_request' for r in results),
            'generated_and_validated': sum(r.get('kind') == 'station_request' and r['status'] == 'pass' for r in results),
            'meaning': 'Geometric audit pass for a demonstration does not mean requested station routes were generated'},
        'demand_port_pair_outcome': {
            'requested': sum(r.get('kind') == 'demand_port_pair' for r in results),
            'generated': sum(r.get('kind') == 'demand_port_pair' and r['planner_status'] == 'success' for r in results),
            'generated_and_validated': sum(r.get('kind') == 'demand_port_pair' and r['status'] == 'pass' for r in results),
            'meaning': 'Geometric audit does not validate real port sites or flight authorization'},
        'unique_segments_checked': len(edge_cache),
        'assumptions': {'horizontal_envelope_m': envelope, 'vertical_clearance_m': vertical,
                        'road_boundary_numeric_tolerance_m': numeric_tolerance_m,
                        'height_datum': 'assumed common flat ground; not surveyed AGL or AMSL'},
        'input_sha256': {n: hashlib.sha256((data_dir / n).read_bytes()).hexdigest() for n in inputs},
        'building_sha256': hashlib.sha256(building_path.read_bytes()).hexdigest(),
        'routes': results,
        'unresolved': ['Terrain, elevated roads, tunnels, bridges, power lines, trees and source completeness',
                       'Actual station access, flight permits, third parties, weather and temporary restrictions',
                       'Vehicle dynamics, turning radius, battery and time separation',
                       'A demonstration success does not satisfy a failed station request']}
    report_path = args.report_path or data_dir / 'road-routes-validation.json'
    report_path.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')
    print(json.dumps({'status': report['status'], 'routes_checked': len(results),
                      'unique_segments_checked': len(edge_cache),
                      'station': report['station_request_outcome'],
                      'port_pairs': report['demand_port_pair_outcome']}))
    return 1 if any(r['status'] == 'fail' for r in results) else 0


if __name__ == '__main__':
    sys.exit(main())
