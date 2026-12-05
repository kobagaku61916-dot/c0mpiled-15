"""Refresh GSI official-reference drone zones; keep prior outputs on download failure.

Usage: python app/scripts/airspace_zones.py
Bounds come from public/airspace/manifest.json; coordinates match airspace_mesh.mjs.
"""
import datetime
import hashlib
import json
import math
from pathlib import Path
import sys
import urllib.request
import urllib.error

OUT = Path(__file__).resolve().parents[1] / 'public' / 'airspace'
LAYERS_URL = 'https://maps.gsi.go.jp/layers_txt/layers7.txt'
ALIASES = {'陸上自衛隊三宿駐屯地': '三宿駐屯地'}


def fetch(url):
    with urllib.request.urlopen(url, timeout=45) as response:
        raw = response.read()
        data = json.loads(raw)
        record = {'url': url, 'http_status': response.status,
                  'last_modified': response.headers.get('Last-Modified'),
                  'etag': response.headers.get('ETag'),
                  'sha256': hashlib.sha256(raw).hexdigest()}
        return data, record


def entries(value):
    if isinstance(value, dict):
        yield value
        for item in value.values():
            yield from entries(item)
    elif isinstance(value, list):
        for item in value:
            yield from entries(item)


def points(value):
    if value and isinstance(value[0], (int, float)):
        yield value
    else:
        for item in value:
            yield from points(item)


def tile(lon, lat, zoom):
    n = 2 ** zoom
    return (int((lon + 180) / 360 * n),
            int((1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n))


def urls(layer, bbox):
    zoom = int(layer['maxNativeZoom'])
    west, north = tile(bbox[0], bbox[3], zoom)
    east, south = tile(bbox[2], bbox[1], zoom)
    for x in range(west, east + 1):
        for y in range(north, south + 1):
            yield layer['url'].replace('{z}', str(zoom)).replace('{x}', str(x)).replace('{y}', str(y))


def intersects_bbox(geometry, bbox):
    pts = list(points(geometry['coordinates']))
    return (min(p[0] for p in pts) <= bbox[2] and max(p[0] for p in pts) >= bbox[0]
            and min(p[1] for p in pts) <= bbox[3] and max(p[1] for p in pts) >= bbox[1])


def main():
    grid = json.loads((OUT / 'manifest.json').read_text(encoding='utf-8'))
    kx = 111319.49 * math.cos(math.radians(35.658))
    bbox = [139.7016 + grid['x0'] / kx, 35.658 + grid['z0'] / 110940,
            139.7016 + (grid['x0'] + grid['nx'] * grid['cell_m']) / kx,
            35.658 + (grid['z0'] + grid['nz'] * grid['cell_m']) / 110940]
    now = datetime.datetime.now(datetime.timezone.utc).isoformat()
    config, config_record = fetch(LAYERS_URL)
    layers = {item['id']: item for item in entries(config) if 'id' in item}
    records, downloaded = [], []
    # Complete every permanent download before touching existing output files.
    for layer_id, zone in [('drone_rz_yz_yz', 'yellow'), ('drone_rz_yz_rz', 'red')]:
        for url in urls(layers[layer_id], bbox):
            data, record = fetch(url)
            if data.get('type') != 'FeatureCollection' or not isinstance(data.get('features'), list):
                raise ValueError(f'Invalid GeoJSON: {url}')
            record['feature_count_raw'] = len(data['features'])
            records.append(record)
            downloaded.append((zone, url, data, record))

    selected = set()
    for zone, url, data, record in downloaded:
        for feature in data['features']:
            geometry = feature.get('geometry') or {}
            if geometry.get('type') not in ('Polygon', 'MultiPolygon'):
                continue
            name = feature['properties']['name']
            base = name[:-2] if name.endswith('YZ') else name
            if intersects_bbox(geometry, bbox):
                selected.add(base)

    features, seen = [], set()
    for zone, url, data, record in downloaded:
        modified = record['last_modified']
        source_date = None
        if modified:
            from email.utils import parsedate_to_datetime
            source_date = parsedate_to_datetime(modified).date().isoformat()
        for feature in data['features']:
            geometry = feature.get('geometry') or {}
            if geometry.get('type') not in ('Polygon', 'MultiPolygon'):
                continue
            name = feature['properties']['name']
            base = name[:-2] if name.endswith('YZ') else name
            if base not in selected:
                continue
            key = (zone, name, json.dumps(geometry, sort_keys=True))
            if key in seen:
                continue
            seen.add(key)
            feature['properties'] = {
                'facility_name': ALIASES.get(base, base), 'original_name': name,
                'zone_type': zone, 'source_url': url, 'source_date': source_date,
                'fetched_at': now, 'boundary_status': 'official_reference_requires_notice_check'}
            features.append(feature)

    temporary_records = []
    for url in urls(layers['drone_yz_rz_event'], bbox):
        try:
            data, record = fetch(url)
            matching = [f for f in data['features']
                        if (f.get('geometry') or {}).get('type') in ('Polygon', 'MultiPolygon')
                        and intersects_bbox(f['geometry'], bbox)]
            record.update(status='retrieved', matching_polygon_count=len(matching),
                          matching_features=matching)
        except Exception as error:
            record = {'url': url, 'status': 'unavailable', 'error': str(error),
                      'http_status': error.code if isinstance(error, urllib.error.HTTPError) else None}
        temporary_records.append(record)
    unavailable = any(r['status'] == 'unavailable' for r in temporary_records)
    temporary = {
        'status': 'unavailable' if unavailable else 'retrieved',
        'records': temporary_records,
        'meaning': 'No match or HTTP 404 is not proof of no active restrictions; official notices must be checked',
        'applied_to_static_mesh': False}
    if len(temporary_records) == 1:
        temporary.update({key: temporary_records[0].get(key) for key in ('url', 'http_status')})
    metadata = {
        'fetched_at': now, 'as_of_date': now[:10],
        'provider': 'Geospatial Information Authority of Japan / National Police Agency',
        'layer_definition_url': LAYERS_URL, 'layer_definition_record': config_record,
        'bbox_wgs84': bbox,
        'tile_coverage': 'All native-zoom tiles intersecting requested bbox; polygon bounding-box filter; uncut geometries retained',
        'records': records, 'feature_count': len(features),
        'facility_names': sorted({f['properties']['facility_name'] for f in features}),
        'temporary_zones': temporary,
        'limitations': [
            'Official map reference boundaries may have errors; legal notice drawings take precedence',
            'HTTP Last-Modified is the tile publication timestamp, not each facility designation date',
            'Not a complete check of aviation law, airport surfaces, emergency airspace, events, weather or approvals',
            'Yellow and red zones have statutory exceptions and are not unconditional no-flight declarations']}
    outputs = [('official-zones.geojson', {'type': 'FeatureCollection', 'features': features}),
               ('official-zones.provenance.json', metadata)]
    for name, value in outputs:
        (OUT / (name + '.tmp')).write_text(json.dumps(value, ensure_ascii=False, indent=2), encoding='utf-8')
    for name, _ in outputs:
        (OUT / (name + '.tmp')).replace(OUT / name)
    print(f'Saved {len(features)} polygons / {len(metadata["facility_names"])} facilities; temporary={temporary["status"]}')


if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        print(f'Zone refresh failed; previous outputs retained: {error}', file=sys.stderr)
        sys.exit(1)
