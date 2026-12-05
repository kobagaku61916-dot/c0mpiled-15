"""Extract explicit LOD2 carriageway polygons from the local PLATEAU archive.

Usage: python app/scripts/airspace_roads.py [citygml.zip]
No LOD1 road-footprint fallback: sidewalks must not become carriageways.
"""
import collections
import datetime
import hashlib
import json
from pathlib import Path
import sys
import xml.etree.ElementTree as ET
import zipfile

APP = Path(__file__).resolve().parents[1]
OUT = APP / 'public' / 'airspace'
NS = {'gml': 'http://www.opengis.net/gml', 'tran': 'http://www.opengis.net/citygml/transportation/2.0'}
GID = '{http://www.opengis.net/gml}id'
# Crossing tracks and railways are intentionally excluded.
CARRIAGEWAY = {'1000', '1010', '1020', '1030', '1070', '1130'}


def ring(element):
    pos = element.find('.//gml:posList', NS)
    if pos is None:
        raise ValueError('Unsupported polygon without posList')
    vals = [float(v) for v in pos.text.split()]
    dim = int(pos.get('srsDimension', '3'))
    if dim not in (2, 3) or len(vals) % dim:
        raise ValueError('Invalid coordinate dimensions')
    # EPSG:6697 source axes are latitude, longitude, height.
    coordinates = [[vals[i + 1], vals[i]] for i in range(0, len(vals), dim)]
    if len(coordinates) < 4 or coordinates[0] != coordinates[-1]:
        raise ValueError('Invalid polygon ring')
    if not all(138 < p[0] < 141 and 34 < p[1] < 37 for p in coordinates):
        raise ValueError('Unexpected geographic coordinates')
    return coordinates


def main(archive):
    features, files, codes = [], [], collections.Counter()
    roads_count = 0
    roads_with_carriageway = set()
    excluded_structure_roads = collections.Counter()
    included_structure_roads = collections.Counter()
    with zipfile.ZipFile(archive) as z:
        code_raw = z.read('codelists/TrafficArea_function.xml')
        definitions = ET.fromstring(code_raw)
        labels = {d.find('gml:name', NS).text: d.find('gml:description', NS).text
                  for d in definitions.findall('.//gml:Definition', NS)}
        if labels.get('1000') != '車道部' or labels.get('2000') != '歩道部':
            raise ValueError('Unexpected TrafficArea code list')
        names = sorted(n for n in z.namelist() if '/tran/' in n and n.endswith('.gml'))
        if not names:
            raise ValueError('No transportation GML')
        for name in names:
            info = z.getinfo(name)
            files.append({'name': name, 'crc32': f'{info.CRC:08x}', 'bytes': info.file_size})
            with z.open(name) as stream:
                for _, road in ET.iterparse(stream, events=('end',)):
                    if road.tag != '{' + NS['tran'] + '}Road':
                        continue
                    roads_count += 1
                    road_id = road.get(GID)
                    sections = sorted({v.text for v in road.iter() if v.tag.split('}')[-1] == 'sectionType' and v.text})
                    if any(code in {'5', '6'} for code in sections):
                        excluded_structure_roads.update(sections)
                        road.clear()
                        continue
                    structure_unverified = any(code in {'2', '3', '7'} for code in sections)
                    road_had_geometry = False
                    for area in road.findall('tran:trafficArea/tran:TrafficArea', NS):
                        function = area.find('tran:function', NS)
                        code = function.text if function is not None else None
                        codes[str(code)] += 1
                        if code not in CARRIAGEWAY:
                            continue
                        if not function.get('codeSpace', '').endswith('TrafficArea_function.xml'):
                            raise ValueError('Unexpected function code space')
                        for polygon in area.findall('tran:lod2MultiSurface//gml:Polygon', NS):
                            exterior = polygon.find('gml:exterior', NS)
                            if exterior is None:
                                raise ValueError('Missing exterior ring')
                            rings = [ring(exterior)] + [ring(v) for v in polygon.findall('gml:interior', NS)]
                            features.append({'type': 'Feature', 'properties': {
                                'kind': 'carriageway', 'function_code': code, 'function_label': labels[code],
                                'source_file': name, 'road_id': road_id,
                                'section_types': sections,
                                'vertical_structure_unverified': structure_unverified,
                                'traffic_area_id': area.get(GID), 'polygon_id': polygon.get(GID),
                                'lod': 2}, 'geometry': {'type': 'Polygon', 'coordinates': rings}})
                            roads_with_carriageway.add(road_id)
                            road_had_geometry = True
                    if road_had_geometry:
                        included_structure_roads.update(sections or ['unknown'])
                    road.clear()
    metadata = {
        'generated_at': datetime.datetime.now(datetime.timezone.utc).isoformat(),
        'source_archive': Path(archive).name, 'source_archive_bytes': Path(archive).stat().st_size,
        'source': 'PLATEAU 2025 Shibuya-ku transportation CityGML',
        'source_crs': 'EPSG:6697 (latitude, longitude, height)', 'output_crs': 'RFC7946 longitude, latitude',
        'code_list': 'codelists/TrafficArea_function.xml',
        'code_list_sha256': hashlib.sha256(code_raw).hexdigest(),
        'included_codes': {k: labels[k] for k in sorted(CARRIAGEWAY)},
        'traffic_area_counts_by_code': dict(codes), 'road_feature_count': roads_count,
        'excluded_structure_codes': {'5': 'underpass', '6': 'tunnel'},
        'excluded_source_roads_by_structure': dict(excluded_structure_roads),
        'included_carriageway_roads_by_structure': dict(included_structure_roads),
        'vertical_structure_unverified_codes': {'2': 'elevated bridge', '3': 'bridge', '7': 'bridge or elevated road'},
        'structure_code_list': 'codelists/RoadStructureAttribute_sectionType.xml',
        'roads_with_extracted_carriageway': len(roads_with_carriageway),
        'polygon_count': len(features), 'source_files': files,
        'coverage': 'Explicit LOD2 carriageway only; missing polygons mean unknown, not no road',
        'limitations': [
            'Sidewalks, auxiliary traffic areas, railway and LOD1 road footprints are excluded',
            'Tunnels and underpasses (structure codes 5,6) are excluded; elevated roads and bridges remain explicitly unverified',
            'Carriageway classification does not imply absence of pedestrians, traffic or structures',
            'Geometry is historical source data; current road use and legal flight conditions require checks',
            'Source heights are discarded; output provides no ground elevation or overhead clearance',
            'TrafficArea polygons may include intersections; this is not a drivable lane routing graph']}
    if not features:
        raise ValueError('No explicit carriageway polygons found')
    OUT.mkdir(parents=True, exist_ok=True)
    outputs = [('roads.geojson', {'type': 'FeatureCollection', 'features': features}),
               ('roads.provenance.json', metadata)]
    for name, data in outputs:
        (OUT / (name + '.tmp')).write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    for name, _ in outputs:
        (OUT / (name + '.tmp')).replace(OUT / name)
    print(json.dumps({'polygons': len(features), 'roads': len(roads_with_carriageway),
                      'traffic_area_codes': dict(codes)}, ensure_ascii=True))


if __name__ == '__main__':
    archive = Path(sys.argv[1]) if len(sys.argv) > 1 else APP.parent.parent / '13113_shibuya-ku_pref_2025_citygml_1_op.zip'
    main(archive)
