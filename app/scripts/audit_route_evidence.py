"""Recount checked-in route evidence without importing the route generators.

This audits counts/geometry statistics, not flight safety or the source survey.
Default recount uses only Python's standard library; run from any directory.
The optional grid study needs the route-planner dependencies.
"""
import argparse
from collections import Counter
import hashlib
import json
import math
from pathlib import Path
import time


ROOT = Path(__file__).resolve().parents[2]


def read(directory, name):
    return json.loads((directory / name).read_text(encoding='utf-8'))


def turns(points):
    for a, b, c in zip(points, points[1:], points[2:]):
        ux, uz = b[0] - a[0], b[2] - a[2]
        vx, vz = c[0] - b[0], c[2] - b[2]
        if math.hypot(ux, uz) and math.hypot(vx, vz):
            yield math.degrees(math.atan2(abs(ux * vz - uz * vx), ux * vx + uz * vz))


def audit(directory, route_id=None):
    ports = read(directory, 'road-ports.json')
    primary = read(directory, 'road-routes.json')
    fixed = read(directory, 'road-route-altitudes.json')
    ramps = read(directory, 'road-route-ramps.json')
    region = read(directory, 'expanded-region.json')
    pair_routes = [r for r in primary['routes'] if r['kind'] == 'demand_port_pair']
    successful = [r for r in pair_routes if r['status'] == 'success']
    components = Counter(p['component_hint'] for p in ports['ports'])
    expected_pairs = len(ports['ports']) * (len(ports['ports']) - 1) // 2
    assert len(pair_routes) == expected_pairs
    assert len({r['id'] for r in pair_routes}) == expected_pairs
    assert len(successful) == primary['summary']['port_pair_successes']
    thresholds = (15, 45, 90)
    angle_counts = {str(k): 0 for k in thresholds}
    maximum = 0.
    for r in successful:
        for angle in turns(r['points']):
            maximum = max(maximum, angle)
            for threshold in thresholds:
                angle_counts[str(threshold)] += angle > threshold + .0001
    fixed_success = Counter(str(r['altitude_m']) for r in fixed['routes'] if r['status'] == 'success')
    ramp_success = Counter(str(r['cruise_altitude_m']) for r in ramps['routes'] if r['status'] == 'success')
    assert sum(ramp_success.values()) == ramps['summary']['successes']
    bounds = region['bounds']
    data_files = ['road-ports.json', 'road-routes.json', 'road-route-altitudes.json',
                  'road-route-ramps.json', 'expanded-region.json']
    result = {
        'scope': 'Checked-in hypothetical candidate geometry; not measured demand, capacity or flight authorization',
        'sha256': {name: hashlib.sha256((directory / name).read_bytes()).hexdigest() for name in data_files},
        'ports': len(ports['ports']),
        'component_sizes': sorted(components.values(), reverse=True),
        'same_component_pairs_from_port_hints': sum(n * (n - 1) // 2 for n in components.values()),
        'primary_requests': len(pair_routes),
        'primary_successes': len(successful),
        'primary_failure_counts': dict(Counter(r.get('failure_reason') for r in pair_routes if r['status'] != 'success')),
        'primary_length_m_sum_of_rounded_route_lengths': round(sum(r['length_m'] for r in successful), 3),
        'primary_length_m_sum_from_coordinates': round(sum(math.dist(a, b) for r in successful for a, b in zip(r['points'], r['points'][1:])), 3),
        'horizontal_turns_over_degrees': angle_counts,
        'turn_angle_tolerance_degrees': .0001,
        'maximum_horizontal_turn_degrees': maximum,
        'rounded_corners': sum(r['validation']['smoothing_metrics']['rounded_corners'] for r in successful),
        'retained_corners': sum(r['validation']['smoothing_metrics']['retained_corners'] for r in successful),
        'fixed_altitude_requests': len(fixed['routes']),
        'fixed_altitude_successes': dict(fixed_success),
        'ramp_requests': len(ramps['routes']),
        'ramp_successes': dict(ramp_success),
        'ramp_failure_counts': dict(Counter(r.get('failure_reason') for r in ramps['routes'] if r['status'] != 'success')),
        'study_rectangle_km2': (bounds['x1'] - bounds['x0']) * (bounds['z1'] - bounds['z0']) / 1e6,
        'mesh_cells': region['grid']['nx'] * region['grid']['nz'],
    }
    if route_id:
        selected = next((r for r in pair_routes if r['id'] == route_id), None)
        if selected is None:
            raise ValueError('Unknown primary demand route: ' + route_id)
        result['selected_route'] = {k: selected[k] for k in [
            'id', 'from_port', 'to_port', 'status', 'failure_reason', 'length_m',
            'search_method', 'weighted_graph_cost_m', 'validation', 'endpoint_access'
        ] if k in selected}
    return result


def grid_study(directory):
    """Read-only sensitivity at the exact stored endpoints; no route generation.

    This optional mode needs the same dependencies as road_routes.py.
    Reciprocal graph topology makes its component pairs mutually reachable,
    although edge costs differ between ascent and descent.
    """
    import shapely
    from road_routes import RoadPlanner, load_inputs
    region = read(directory, 'expanded-region.json')
    ports = read(directory, 'road-ports.json')['ports']
    bounds = tuple(region['bounds'][k] for k in ('x0', 'z0', 'x1', 'z1'))
    road, zones, buildings = load_inputs(directory, directory / 'plateau_buildings.json')
    trials = []
    for grid_m in (5., 2.5):
        start = time.monotonic()
        planner = RoadPlanner(road, zones, buildings, bounds, grid_m=grid_m)
        components, unavailable = [], []
        for port in ports:
            x, altitude, z = port['route_attach_position']
            indices = ((planner.xy[:, 0] == x) & (planner.xy[:, 1] == z)).nonzero()[0]
            if len(indices) != 1:
                unavailable.append(port['id'])
                continue
            node = planner.altitudes.index(altitude) * planner.nxy + int(indices[0])
            if planner.active[node]:
                components.append(int(planner.components[node]))
            else:
                unavailable.append(port['id'])
        sizes = Counter(components)
        trials.append({
            'grid_m': grid_m,
            'horizontal_envelope_m': planner.envelope,
            'vertical_clearance_m': planner.vertical_clearance,
            'xy_nodes': planner.nxy,
            'valid_nodes': int(planner.active.sum()),
            'directed_edges': planner.graph.nnz,
            'active_components': len(set(map(int, planner.components[planner.active]))),
            'fixed_port_component_sizes': sorted(sizes.values(), reverse=True),
            'fixed_port_pair_connectivity': sum(n * (n - 1) // 2 for n in sizes.values()),
            'unavailable_fixed_endpoints': unavailable,
            'elapsed_seconds_observation_not_benchmark': round(time.monotonic() - start, 3),
        })
    return {
        'scope': 'Graph reachability only; no candidate, mesh or network file written; no endpoint snapping or clearance change',
        'shapely_version': shapely.__version__,
        'sha256': {name: hashlib.sha256((directory / name).read_bytes()).hexdigest()
                   for name in ('roads.geojson', 'official-zones.geojson', 'plateau_buildings.json', 'road-ports.json')},
        'raw_road_polygon_components': len(road.geoms) if hasattr(road, 'geoms') else 1,
        'raw_road_area_m2': road.area,
        'inset_2m_area_m2': road.buffer(-2).area,
        'trials': trials,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--data-dir', type=Path, default=ROOT / 'app/public/airspace-expanded')
    parser.add_argument('--route', help='Optional primary route ID, e.g. PORT-P01-P03')
    parser.add_argument('--grid-study', action='store_true', help='Optional read-only 5 m / 2.5 m sensitivity; needs route-planner dependencies')
    parser.add_argument('--output', type=Path)
    args = parser.parse_args()
    result = audit(args.data_dir, args.route)
    if args.grid_study:
        result['grid_study'] = grid_study(args.data_dir)
    text = json.dumps(result, ensure_ascii=True, indent=2) + '\n'
    if args.output:
        args.output.write_text(text, encoding='utf-8', newline='\n')
    else:
        print(text, end='')


if __name__ == '__main__':
    main()
