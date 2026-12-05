"""Rank demand-proxy building sites and attach them to verified carriageway nodes.

Requires numpy/scipy/shapely/PyYAML and the local PLATEAU CityGML archive.
Sites and road attachment points are distinct; neither authorizes a landing.
"""
import argparse
import collections
import datetime
import hashlib
import json
import math
from pathlib import Path
import xml.etree.ElementTree as ET
import zipfile

import numpy as np
import shapely
from shapely.geometry import Polygon, Point, shape
from scipy.spatial import cKDTree
from road_routes import RoadPlanner, load_inputs, parse_spec_requests, project_geometry, repaired_polygon_union, OUT, ROOT, KX, KZ, LON0, LAT0

NS = {'b': 'http://www.opengis.net/citygml/building/2.0', 'g': 'http://www.opengis.net/gml'}
WEIGHTS = {'401': 1.0, '402': 1.2, '403': 0.6, '404': 1.2,
           '411': 0.7, '412': 1.0, '413': 1.0, '414': 1.1, '415': 0.7,
           '421': 0.3, '422': 0.3, '431': 1.2}
SOURCES = [
    'https://www.mlit.go.jp/plateaudocument02/tocC/tocC_03/tocC_03_02/tocC_03_02_02/',
    'https://www.mlit.go.jp/plateaudocument02/tocC/tocC_03/tocC_03_02/tocC_03_02_03/',
    'https://www.mlit.go.jp/seisakutokatsu/freight/re_delivery_reduce.html']


def buildings_from_zip(archive, bounds):
    records, files, usage_counts = [], [], collections.Counter()
    with zipfile.ZipFile(archive) as z:
        raw = z.read('codelists/Building_usage.xml')
        dictionary = ET.fromstring(raw)
        labels = {d.find('g:name', NS).text: d.find('g:description', NS).text
                  for d in dictionary.findall('.//g:Definition', NS)}
        for name in sorted(n for n in z.namelist() if '/bldg/' in n and n.endswith('.gml')):
            info = z.getinfo(name)
            files.append({'name': name, 'crc32': f'{info.CRC:08x}'})
            with z.open(name) as stream:
                for _, b in ET.iterparse(stream, events=('end',)):
                    if b.tag != '{' + NS['b'] + '}Building':
                        continue
                    usage = b.find('b:usage', NS)
                    height = b.find('b:measuredHeight', NS)
                    code = usage.text if usage is not None else None
                    pos = b.find('b:lod0RoofEdge//g:posList', NS)
                    if pos is None:
                        pos = b.find('b:lod0FootPrint//g:posList', NS)
                    if code in WEIGHTS and height is not None and pos is not None:
                        if not usage.get('codeSpace', '').endswith('Building_usage.xml'):
                            raise ValueError('Unexpected building usage code space')
                        vals = list(map(float, pos.text.split()))
                        coords = [((vals[i+1]-LON0)*KX, (vals[i]-LAT0)*KZ) for i in range(0, len(vals), 3)]
                        polygon = shapely.make_valid(Polygon(coords))
                        p = polygon.representative_point()
                        h = float(height.text)
                        if bounds[0]-300 <= p.x <= bounds[2]+300 and bounds[1]-300 <= p.y <= bounds[3]+300 and h > 0:
                            floors = b.find('b:storeysAboveGround', NS)
                            try:
                                raw_floors = float(floors.text) if floors is not None else None
                            except (TypeError, ValueError):
                                raw_floors = None
                            # 9999 is an unknown sentinel in this source. Reject
                            # zero, negatives and physically implausible counts too.
                            floors_valid = raw_floors is not None and 1 <= raw_floors <= min(200, h/2+2)
                            floor_count = raw_floors if floors_valid else max(1, h/3.5)
                            area = polygon.area
                            # This is a reproducible proxy, not measured gross floor area.
                            mass = min(100000, area*floor_count)*WEIGHTS[code]
                            records.append({'id': b.get('{' + NS['g'] + '}id'), 'x': p.x, 'z': p.y,
                                            'height_m': h, 'usage_code': code, 'usage_label': labels[code],
                                            'footprint_area_m2': area, 'storeys_proxy': floor_count,
                                            'storeys_source': 'attribute' if floors_valid else 'height_divided_by_3.5',
                                            'raw_storeys_attribute': raw_floors,
                                            'weighted_floor_area_proxy': mass})
                            usage_counts[code] += 1
                    b.clear()
    return records, {'files': files, 'code_list_sha256': hashlib.sha256(raw).hexdigest(),
                     'usage_labels': labels, 'eligible_buildings_by_usage': dict(usage_counts)}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--archive', type=Path, default=ROOT.parent / '13113_shibuya-ku_pref_2025_citygml_1_op.zip')
    parser.add_argument('--count', type=int, default=40)
    args = parser.parse_args()
    if not 2 <= args.count <= 100:
        parser.error('count must be 2..100')
    manifest = json.loads((OUT/'manifest.json').read_text(encoding='utf-8'))
    bounds = (manifest['x0'],manifest['z0'],manifest['x0']+manifest['nx']*manifest['cell_m'],manifest['z0']+manifest['nz']*manifest['cell_m'])
    records, provenance = buildings_from_zip(args.archive, bounds)
    print(f'Demand proxy buildings: {len(records)}', flush=True)
    road, zones, obstacles = load_inputs(OUT)
    planner = RoadPlanner(road, zones, obstacles, bounds, grid_m=5)
    roads = json.loads((OUT/'roads.geojson').read_text(encoding='utf-8'))
    elevated = repaired_polygon_union([project_geometry(shape(f['geometry'])) for f in roads['features']
                                      if f['properties'].get('vertical_structure_unverified')])
    valid_xy = np.any(planner.valid, axis=0)
    valid_xy &= ~shapely.intersects(elevated.buffer(2), shapely.points(planner.xy))
    indices = np.flatnonzero(valid_xy)
    attach_tree = cKDTree(planner.xy[indices])
    xy = np.array([[r['x'], r['z']] for r in records])
    nearby = cKDTree(xy).query_ball_point(xy, 300)
    masses = np.array([r['weighted_floor_area_proxy'] for r in records])
    scores = np.array([float(masses[ids].sum()) for ids in nearby])
    distances, nearest = attach_tree.query(xy)
    site_clear = ~shapely.intersects(zones, shapely.points(xy))
    site_clear &= ~shapely.intersects(elevated, shapely.points(xy))
    # Retain a study layer above the hypothetical roof; this still does not
    # validate a climb or site-to-road connection.
    roof_heights = np.array([r['height_m'] for r in records])
    site_areas = np.array([r['footprint_area_m2'] for r in records])
    eligible = np.flatnonzero(site_clear & (distances <= 150) & (roof_heights + 5 < 140)
                             & (roof_heights >= 6) & (site_areas >= 50))
    # Demand rank balanced with dispersion; no connectivity-component preference.
    score_rank = np.argsort(np.argsort(scores)).astype(float) / max(1, len(scores)-1)
    chosen = []
    available = np.zeros(len(records), dtype=bool)
    available[eligible] = True
    minimum_gap = np.full(len(records), 1000.0)
    all_attach_xy = planner.xy[indices[nearest.astype(int)]]
    candidate_nodes = np.zeros(len(records),dtype=int)
    for i in eligible:
        xi = int(indices[int(nearest[i])])
        valid_layers = np.flatnonzero(planner.valid[:,xi] & (np.array(planner.altitudes)>roof_heights[i]+5))
        li = min(valid_layers,key=lambda k:abs(planner.altitudes[k]-100))
        candidate_nodes[i] = int(li*planner.nxy+xi)
    candidate_components = planner.components[candidate_nodes]
    component_sizes = collections.Counter(map(int,planner.components[planner.active]))
    eligible_components = set(map(int,candidate_components[eligible]))
    main_component = max(eligible_components,key=lambda c:component_sizes[c])
    main_quota = min(24,args.count)
    while np.any(available) and len(chosen) < args.count:
        in_main_phase = len(chosen)<main_quota
        candidates = np.flatnonzero(available & (minimum_gap >= (80 if in_main_phase else 180))
                                   & ((candidate_components==main_component) if in_main_phase else True))
        if len(candidates)==0 and in_main_phase:
            main_quota=len(chosen)
            continue
        if len(candidates) == 0:
            break
        combined = 0.7*score_rank[candidates]+0.3*np.minimum(minimum_gap[candidates]/700,1)
        order = np.lexsort((-candidates,scores[candidates],combined))
        winner = int(candidates[order[-1]])
        chosen.append(winner)
        available[winner] = False
        minimum_gap = np.minimum(minimum_gap,np.linalg.norm(all_attach_xy-all_attach_xy[winner],axis=1))
    stations, _ = parse_spec_requests((ROOT/'SPEC.md').read_text(encoding='utf-8'))
    ports = []
    for number, i in enumerate(chosen, 1):
        b = records[i]
        xy_index = int(indices[int(nearest[i])])
        layers = np.flatnonzero(planner.valid[:,xy_index] & (np.array(planner.altitudes) > b['height_m'] + 5))
        layer = min(layers, key=lambda k: abs(planner.altitudes[k]-100))
        node = int(layer*planner.nxy+xy_index)
        attach = planner.position(node)
        station = min(stations.values(), key=lambda s: math.hypot(b['x']-s['pos'][0],b['z']-s['pos'][1]))
        local_usage = collections.Counter(records[j]['usage_label'] for j in nearby[i])
        ports.append({'id': f'P{number:02d}', 'name': f"{station['name']}周辺・{b['usage_label']}候補{number:02d}",
                      'kind': 'demand_proxy_site', 'status': 'candidate_not_authorized',
                      'position': attach, 'route_attach_position': attach,
                      'site_position': [round(b['x'],3),round(b['height_m'],3),round(b['z'],3)],
                      'connector_distance_m': round(float(distances[i]),3), 'connector_distance_reference':'horizontal_only',
                      'connector_verified': False, 'landing_authorized': False,
                      'component_hint': int(planner.components[node]), 'graph_node_hint': node,
                      'demand_score': round(float(score_rank[i])*100,2),
                      'demand_proxies': {'catchment_radius_m':300,'building_count':len(nearby[i]),
                                         'weighted_floor_area_proxy':round(float(scores[i]),1),
                                         'nearby_buildings_by_usage':dict(local_usage),
                                         'not_observed_parcel_demand':True},
                      'site_building':b, 'nearest_spec_station':station['id'],
                      'station_distance_m':round(math.hypot(b['x']-station['pos'][0],b['z']-station['pos'][1]),1),
                      'vertical_structure_unverified':False,
                      'site_suitability':'Representative point inside building footprint; roof flatness, load and ownership unverified'})
    inputs = [OUT/'roads.geojson',OUT/'official-zones.geojson',ROOT/'app/public/plateau_buildings.json',ROOT/'SPEC.md']
    result = {'schema_version':1,'generated_at':datetime.datetime.now(datetime.timezone.utc).isoformat(),
              'coordinate_system':{'axes':'[x, assumed local altitude, z]','origin_lat':LAT0,'origin_lon':LON0,'kx':KX,'kz':KZ},
              'requested_port_count':args.count,'port_count':len(ports),'ports':ports,
              'method':{'demand':'300m catchment sum of usage-weighted capped footprint-area * storeys proxy',
                        'weights':WEIGHTS,'selection':'First up to 24 sites in largest eligible connected component, 80m separation; remaining demand/dispersion sites 180m separation; score 0.7 demand percentile + 0.3 dispersion',
                        'main_component':int(main_component),'main_component_quota_achieved':main_quota,
                        'max_site_attachment_distance_m':150,'no_component_preference':False,
                        'site_min_height_m':6,'site_min_footprint_area_m2':50,
                        'valid_storeys_attribute':'1..min(200,height/2+2); all others including 9999 use height/3.5 proxy',
                        'max_floor_area_proxy_per_building_m2':100000,'missing_storeys_height_divisor_m':3.5},
              'sources':SOURCES,'input_sha256':{str(p.relative_to(ROOT)):hashlib.sha256(p.read_bytes()).hexdigest() for p in inputs},
              'limitations':['Demand scores are planning assumptions, not observed parcels, customers or revenue',
                             'Building point is not a verified rooftop port; ownership, roof structure and landing safety unknown',
                             'Site-to-road connector not planned or validated; route endpoints are road-airspace attachments',
                             'Terrain, actual AGL, temporary restrictions and route-level bridges remain unresolved',
                             'SPEC station proximity is a label, not a demand weight or passenger-count measurement'],
              'flight_authorized':False}
    (OUT/'road-ports.json').write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding='utf-8')
    features=[]
    for port in ports:
        for role,key in [('site','site_position'),('route_attachment','route_attach_position')]:
            x,h,z=port[key]
            features.append({'type':'Feature','properties':{'port_id':port['id'],'name':port['name'],'role':role,
                            'assumed_local_height_m':h,'demand_score':port['demand_score'],'connector_verified':False,'landing_authorized':False},
                             'geometry':{'type':'Point','coordinates':[LON0+x/KX,LAT0+z/KZ]}})
    (OUT/'road-ports.geojson').write_text(json.dumps({'type':'FeatureCollection','features':features},ensure_ascii=False),encoding='utf-8')
    provenance.update(source_archive=args.archive.name,source_archive_bytes=args.archive.stat().st_size,
                      eligible_site_count=len(eligible),port_count=len(ports),sources=SOURCES)
    (OUT/'road-ports.provenance.json').write_text(json.dumps(provenance,ensure_ascii=False,indent=2),encoding='utf-8')
    print(json.dumps({'ports':len(ports),'components':dict(collections.Counter(p['component_hint'] for p in ports))}),flush=True)


if __name__=='__main__':
    main()
