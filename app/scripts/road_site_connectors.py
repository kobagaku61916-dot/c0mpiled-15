"""Screen straight, vertical-horizontal-vertical site-to-road connector candidates.

This is a model-only geometric screen, not an operational route or flight permit.
The departure begins 5 m above the modeled building height; the physical link
between the blue site marker and that point is deliberately left unverified.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
from pathlib import Path

import numpy as np
import shapely
from shapely.geometry import LineString, Point, Polygon, shape
from shapely.strtree import STRtree

from road_routes import KX, KZ, LAT0, LON0, project_geometry, repaired_polygon_union


ROOT = Path(__file__).resolve().parents[2]
HORIZONTAL_ENVELOPE_M = 2.0
VERTICAL_CLEARANCE_M = 5.0
MAX_STUDY_ALTITUDE_M = 145.0
UNRESOLVED = [
    'Roof departure and landing surface, permissions, and structural capacity',
    'Actual terrain and AGL, building base elevations, wires, trees, and other obstacles',
    'Aircraft dimensions, climb and turn performance, wind, and emergency behavior',
    'Current legal restrictions, notices, public risk, and site access',
]


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def geometry_buffer(geometry):
    # Inflate the inscribed round buffer to cover the specified full envelope.
    return geometry.buffer(HORIZONTAL_ENVELOPE_M / math.cos(math.pi / 64), quad_segs=16)


def model_obstacles(path):
    data = json.loads(path.read_text(encoding='utf-8'))
    heights, polygons = [], []
    for row in data['b']:
        if len(row) < 7 or len(row) % 2 != 1 or row[0] <= 0:
            continue
        polygon = Polygon(np.asarray(row[1:]).reshape(-1, 2))
        if not polygon.is_valid:
            polygon = shapely.make_valid(polygon)
        if polygon.is_empty:
            continue
        polygons.append(polygon)
        heights.append(float(row[0]))
    return np.asarray(heights), polygons, STRtree(polygons)


def model_clear(geometry, altitude, heights, polygons, tree):
    footprint = geometry_buffer(geometry)
    for index in tree.query(footprint):
        if heights[index] + VERTICAL_CLEARANCE_M > altitude + 1e-6 and polygons[index].intersects(footprint):
            return False
    return True


def screen_port(port, official_buffer, heights, polygons, tree):
    site = [float(v) for v in port['site_position']]
    attach = [float(v) for v in port['route_attach_position']]
    x1, h1, z1 = site
    x2, h2, z2 = attach
    start_height = h1 + VERTICAL_CLEARANCE_M
    base = {
        'port_id': port['id'],
        'site_position': site,
        'route_attach_position': attach,
        'points': [],
        'status': 'blocked',
        'reason_codes': [],
        'checks': {
            'official_zone_reference_clear': False,
            'modeled_building_clear': False,
            'terrain_and_AGL_verified': False,
            'rooftop_departure_verified': False,
            'landing_authorized': False,
            'flight_authorized': False,
        },
    }
    ground_line = LineString([(x1, z1), (x2, z2)])
    if official_buffer.intersects(ground_line):
        base['reason_codes'] = ['OFFICIAL_ZONE_REFERENCE_INTERSECTION']
        return base
    base['checks']['official_zone_reference_clear'] = True
    if start_height > MAX_STUDY_ALTITUDE_M:
        base['reason_codes'] = ['SITE_ABOVE_STUDY_ALTITUDE']
        return base
    site_point = Point(x1, z1)
    attach_point = Point(x2, z2)
    if not model_clear(site_point, start_height, heights, polygons, tree):
        base['reason_codes'] = ['MODEL_OBSTACLE_AT_SITE_CLEARANCE']
        return base
    if not model_clear(attach_point, h2, heights, polygons, tree):
        base['reason_codes'] = ['MODEL_OBSTACLE_AT_ROAD_ATTACHMENT']
        return base
    for cruise_height in range(int(math.ceil(max(start_height, h2) / 5) * 5), int(MAX_STUDY_ALTITUDE_M) + 1, 5):
        # A vertical segment is conservatively screened at its lowest altitude.
        if not model_clear(site_point, start_height, heights, polygons, tree):
            continue
        if not model_clear(attach_point, h2, heights, polygons, tree):
            continue
        if not model_clear(ground_line, cruise_height, heights, polygons, tree):
            continue
        points = [[x1, round(start_height, 3), z1]]
        if cruise_height > start_height + 1e-6:
            points.append([x1, float(cruise_height), z1])
        points.append([x2, float(cruise_height), z2])
        if cruise_height > h2 + 1e-6:
            points.append([x2, h2, z2])
        base['points'] = points
        base['status'] = 'model_clear_candidate'
        base['checks']['modeled_building_clear'] = True
        base['cruise_altitude_m'] = cruise_height
        return base
    base['reason_codes'] = ['NO_DIRECT_MODEL_CLEAR_TRANSFER_WITHIN_STUDY_ALTITUDE']
    return base


def generate(directory):
    ports_path = directory / 'road-ports.json'
    zones_path = directory / 'official-zones.geojson'
    region_path = directory / 'expanded-region.json'
    building_path = (directory / 'plateau_buildings.json') if region_path.exists() else ROOT / 'app/public/plateau_buildings.json'
    ports = json.loads(ports_path.read_text(encoding='utf-8'))['ports']
    zones = json.loads(zones_path.read_text(encoding='utf-8'))
    official = repaired_polygon_union([project_geometry(shape(feature['geometry'])) for feature in zones['features']])
    official_buffer = geometry_buffer(official) if not official.is_empty else official
    heights, polygons, tree = model_obstacles(building_path)
    connectors = [screen_port(port, official_buffer, heights, polygons, tree) for port in ports]
    counts = {}
    for connector in connectors:
        key = connector['status'] if connector['status'] == 'model_clear_candidate' else connector['reason_codes'][0]
        counts[key] = counts.get(key, 0) + 1
    output = {
        'schema_version': 1,
        'method': 'Direct vertical-horizontal-vertical candidate; full horizontal geometry buffered by 2 m, building height cleared by 5 m',
        'coordinate_system': {'axes': '[east m, assumed local model altitude m, north m]', 'origin_lat': LAT0, 'origin_lon': LON0, 'kx': KX, 'kz': KZ, 'actual_AGL_verified': False},
        'parameters': {'horizontal_envelope_m': HORIZONTAL_ENVELOPE_M, 'vertical_clearance_m': VERTICAL_CLEARANCE_M, 'max_study_altitude_m': MAX_STUDY_ALTITUDE_M},
        'inputs_sha256': {path.name: digest(path) for path in (ports_path, zones_path, building_path)},
        'summary': {'port_count': len(ports), 'counts': counts},
        'unresolved': UNRESOLVED,
        'flight_authorized': False,
        'connectors': connectors,
    }
    destination = directory / 'road-site-connectors.json'
    destination.write_text(json.dumps(output, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(f'{destination}: {counts}')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--data-dir', type=Path, default=ROOT / 'app/public/airspace-expanded')
    args = parser.parse_args()
    generate(args.data_dir.resolve())
