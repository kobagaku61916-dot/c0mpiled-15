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
STATION_NAMES_EN = {
    '渋谷': 'Shibuya', '表参道': 'Omotesando', '恵比寿': 'Ebisu',
    '代官山': 'Daikanyama', '中目黒': 'Nakameguro', '新宿三丁目': 'Shinjuku-sanchome'}
USAGE_NAMES_EN = {
    '作業所併用住宅': 'residence with workshop', '共同住宅': 'apartment building',
    '商業施設': 'commercial facility', '宿泊施設': 'lodging facility',
    '店舗等併用住宅': 'residence with shop', '業務施設': 'office facility',
    '運輸倉庫施設': 'transport and warehouse facility'}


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


def select_sites(eligible, attach_xy, components, main_component, scores, ranks,
                 count, main_count, main_spacing, other_spacing, seeds=()):
    """Preserve explicit seeds, then greedily add distinct, separated demand sites."""
    chosen = list(seeds)
    if len(set(chosen)) != len(chosen) or not set(chosen).issubset(set(eligible)):
        raise ValueError('Seed sites must be unique and eligible under current inputs')
    if len(chosen) > count:
        raise ValueError('Requested count cannot discard seed sites')
    available = np.zeros(len(scores), dtype=bool)
    available[eligible] = True
    minimum_gap = np.full(len(scores), 1000.0)
    for i in chosen:
        available[i] = False
        minimum_gap = np.minimum(minimum_gap, np.linalg.norm(attach_xy-attach_xy[i], axis=1))
    main_phase = True
    while np.any(available) and len(chosen) < count:
        main_achieved = sum(components[i] == main_component for i in chosen)
        main_phase = main_phase and main_achieved < main_count
        candidates = np.flatnonzero(available & (minimum_gap >= (main_spacing if main_phase else other_spacing))
                                   & ((components == main_component) if main_phase else True))
        if len(candidates) == 0 and main_phase:
            main_phase = False
            continue
        if len(candidates) == 0:
            break
        combined = .7*ranks[candidates]+.3*np.minimum(minimum_gap[candidates]/700, 1)
        order = np.lexsort((-candidates, scores[candidates], combined))
        winner = int(candidates[order[-1]])
        chosen.append(winner)
        available[winner] = False
        minimum_gap = np.minimum(minimum_gap, np.linalg.norm(attach_xy-attach_xy[winner], axis=1))
    return chosen


def station_context(stations, building):
    """Use a station only when the current SPEC actually defines one."""
    if not stations:
        return 'Demand site', None, None
    station = min(stations.values(), key=lambda s: math.hypot(
        building['x'] - s['pos'][0], building['z'] - s['pos'][1]))
    name = STATION_NAMES_EN.get(station['name'], station['id'])
    distance_m = round(math.hypot(
        building['x'] - station['pos'][0], building['z'] - station['pos'][1]), 1)
    return f'Near {name}', station['id'], distance_m


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--archive', type=Path, default=ROOT.parent / '13113_shibuya-ku_pref_2025_citygml_1_op.zip')
    parser.add_argument('--count', type=int, default=40)
    parser.add_argument('--main-count', type=int, default=24)
    parser.add_argument('--main-spacing-m', type=float, default=80)
    parser.add_argument('--other-spacing-m', type=float, default=180)
    parser.add_argument('--region', type=Path)
    parser.add_argument('--input-dir', type=Path, default=OUT)
    parser.add_argument('--output-dir', type=Path, default=OUT)
    parser.add_argument('--seed-ports', type=Path)
    args = parser.parse_args()
    if not 2 <= args.count <= 500 or args.main_count < 0 or min(args.main_spacing_m,args.other_spacing_m) <= 0:
        parser.error('count must be 2..500; main-count nonnegative; spacing positive')
    manifest = json.loads((args.input_dir/'manifest.json').read_text(encoding='utf-8'))
    bounds = (manifest['x0'],manifest['z0'],manifest['x0']+manifest['nx']*manifest['cell_m'],manifest['z0']+manifest['nz']*manifest['cell_m'])
    building_path = ROOT/'app/public/plateau_buildings.json'
    if args.region:
        region = json.loads(args.region.read_text(encoding='utf-8'))
        bounds = tuple(region['bounds'][key] for key in ('x0','z0','x1','z1'))
        building_path = (args.region.parent/region['building_file']).resolve()
    records, provenance = buildings_from_zip(args.archive, bounds)
    print(f'Demand proxy buildings: {len(records)}', flush=True)
    road, zones, obstacles = load_inputs(args.input_dir, building_path)
    planner = RoadPlanner(road, zones, obstacles, bounds, grid_m=5)
    roads = json.loads((args.input_dir/'roads.geojson').read_text(encoding='utf-8'))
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
    # Demand rank balanced with dispersion within a connected-component quota.
    score_rank = np.argsort(np.argsort(scores)).astype(float) / max(1, len(scores)-1)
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
    seed_ports = json.loads(args.seed_ports.read_text(encoding='utf-8'))['ports'] if args.seed_ports else []
    by_id = {b['id']:i for i,b in enumerate(records)}
    seeds = []
    for port in seed_ports:
        i = by_id.get(port['site_building']['id'])
        if i is None or i not in eligible:
            raise ValueError(f"Seed {port['id']} no longer eligible; explicit migration required")
        # Components/node ids change with bounds. Verify coordinates instead of trusting old ids.
        if not np.allclose(planner.position(candidate_nodes[i]), port['route_attach_position'], atol=.001, rtol=0):
            raise ValueError(f"Seed {port['id']} attachment changed; explicit migration required")
        seeds.append(i)
    if seeds:
        seed_components = collections.Counter(int(candidate_components[i]) for i in seeds)
        main_component = max(seed_components, key=lambda c:(seed_components[c],component_sizes[c],-c))
    chosen = select_sites(eligible, all_attach_xy, candidate_components, main_component, scores, score_rank,
                          args.count, min(args.main_count,args.count), args.main_spacing_m,args.other_spacing_m,seeds)
    main_quota = int(sum(candidate_components[i] == main_component for i in chosen))
    stations, _ = parse_spec_requests((ROOT/'SPEC.md').read_text(encoding='utf-8'))
    ports = []
    seed_ids = {i:p['id'] for i,p in zip(seeds,seed_ports)}
    used_ids = set(seed_ids.values())
    if len(used_ids) != len(seed_ids):
        raise ValueError('Seed port IDs must be unique')
    next_id = 1
    for number, i in enumerate(chosen, 1):
        port_id = seed_ids.get(i)
        if port_id is None:
            while f'P{next_id:02d}' in used_ids:
                next_id += 1
            port_id = f'P{next_id:02d}'
            used_ids.add(port_id)
        b = records[i]
        xy_index = int(indices[int(nearest[i])])
        layers = np.flatnonzero(planner.valid[:,xy_index] & (np.array(planner.altitudes) > b['height_m'] + 5))
        layer = min(layers, key=lambda k: abs(planner.altitudes[k]-100))
        node = int(layer*planner.nxy+xy_index)
        attach = planner.position(node)
        station_label, station_id, station_distance_m = station_context(stations, b)
        local_usage = collections.Counter(records[j]['usage_label'] for j in nearby[i])
        usage_name = USAGE_NAMES_EN.get(b['usage_label'], f"building use {b['usage_code']}")
        ports.append({'id': port_id, 'name': f"{station_label} - {usage_name} candidate {number:02d}",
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
                      'site_building':b, 'nearest_spec_station':station_id,
                      'station_distance_m':station_distance_m,
                      'vertical_structure_unverified':False,
                      'site_suitability':'Representative point inside building footprint; roof flatness, load and ownership unverified'})
    inputs = [args.input_dir/'roads.geojson',args.input_dir/'official-zones.geojson',building_path,ROOT/'SPEC.md']
    if args.region:
        inputs.append(args.region.resolve())
    if args.seed_ports:
        inputs.append(args.seed_ports.resolve())
    args.output_dir.mkdir(parents=True, exist_ok=True)
    result = {'schema_version':1,'generated_at':datetime.datetime.now(datetime.timezone.utc).isoformat(),
              'coordinate_system':{'axes':'[x, assumed local altitude, z]','origin_lat':LAT0,'origin_lon':LON0,'kx':KX,'kz':KZ},
              'requested_port_count':args.count,'port_count':len(ports),'ports':ports,
              'region':{'bounds':dict(zip(('x0','z0','x1','z1'),bounds)),'building_file':str(building_path)},
              'method':{'demand':'300m catchment sum of usage-weighted capped footprint-area * storeys proxy',
                        'weights':WEIGHTS,'selection':'Preserve seed sites, then main component quota, then dispersed sites; score 0.7 demand percentile + 0.3 dispersion',
                        'requested_main_count':args.main_count,'main_spacing_m':args.main_spacing_m,
                        'other_spacing_m':args.other_spacing_m,'preserved_seed_count':len(seeds),
                        'main_component_policy':'Most seed sites, then graph size; without seeds, largest eligible graph component',
                        'main_component':int(main_component),'main_component_quota_achieved':main_quota,
                        'max_site_attachment_distance_m':150,'no_component_preference':False,
                        'site_min_height_m':6,'site_min_footprint_area_m2':50,
                        'valid_storeys_attribute':'1..min(200,height/2+2); all others including 9999 use height/3.5 proxy',
                        'max_floor_area_proxy_per_building_m2':100000,'missing_storeys_height_divisor_m':3.5},
              'sources':SOURCES,'input_sha256':{str(p.resolve().relative_to(ROOT) if p.resolve().is_relative_to(ROOT) else p.resolve()).replace('\\','/'):hashlib.sha256(p.read_bytes()).hexdigest() for p in inputs},
              'limitations':['Demand scores are planning assumptions, not observed parcels, customers or revenue',
                             'Building point is not a verified rooftop port; ownership, roof structure and landing safety unknown',
                             'Site-to-road connector not planned or validated; route endpoints are road-airspace attachments',
                             'Terrain, actual AGL, temporary restrictions and route-level bridges remain unresolved',
                             'SPEC station proximity, when present, is a label, not a demand weight or passenger-count measurement'],
              'flight_authorized':False}
    (args.output_dir/'road-ports.json').write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding='utf-8')
    features=[]
    for port in ports:
        for role,key in [('site','site_position'),('route_attachment','route_attach_position')]:
            x,h,z=port[key]
            features.append({'type':'Feature','properties':{'port_id':port['id'],'name':port['name'],'role':role,
                            'assumed_local_height_m':h,'demand_score':port['demand_score'],'connector_verified':False,'landing_authorized':False},
                             'geometry':{'type':'Point','coordinates':[LON0+x/KX,LAT0+z/KZ]}})
    (args.output_dir/'road-ports.geojson').write_text(json.dumps({'type':'FeatureCollection','features':features},ensure_ascii=False),encoding='utf-8')
    provenance.update(source_archive=args.archive.name,source_archive_bytes=args.archive.stat().st_size,
                      eligible_site_count=len(eligible),port_count=len(ports),sources=SOURCES,
                      main_component_eligible_sites=int(sum(candidate_components[eligible]==main_component)),
                      selected_components=dict(collections.Counter(p['component_hint'] for p in ports)),
                      same_component_pair_count=sum(n*(n-1)//2 for n in collections.Counter(p['component_hint'] for p in ports).values()))
    (args.output_dir/'road-ports.provenance.json').write_text(json.dumps(provenance,ensure_ascii=False,indent=2),encoding='utf-8')
    print(json.dumps({'ports':len(ports),'components':dict(collections.Counter(p['component_hint'] for p in ports))}),flush=True)


if __name__=='__main__':
    main()
