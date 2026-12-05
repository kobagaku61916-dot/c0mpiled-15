"""Generate independently feasible fixed-altitude alternatives, without moving XY endpoints."""
import argparse
import collections
import datetime
import hashlib
import json
import math
from pathlib import Path
import time

import numpy as np
from scipy.sparse.csgraph import connected_components, dijkstra
from shapely.geometry import Point

from road_routes import RoadPlanner, load_inputs, OUT, UNRESOLVED


def fixed_altitude_access(planner, port, layer, xy_lookup):
    """Change only attachment altitude; refuse invalid sites or unavailable XY nodes."""
    alt = planner.altitudes[layer]
    site = port.get('site_position')
    if site is None or len(site) != 3 or not all(math.isfinite(float(v)) for v in site):
        return None, 'SITE_HEIGHT_UNAVAILABLE'
    if alt <= site[1] + planner.vertical_clearance:
        return None, 'BELOW_SITE_CLEARANCE_ASSUMPTION'
    if planner.official.intersects(Point(site[0], site[2])):
        return None, 'SITE_IN_OFFICIAL_ZONE'
    attach = port['route_attach_position']
    node = xy_lookup.get((float(attach[0]), float(attach[2])))
    if node is None:
        return None, 'ATTACHMENT_XY_NOT_IN_LATTICE'
    if not planner.valid[layer, node]:
        return None, 'ATTACHMENT_BLOCKED_AT_ALTITUDE'
    return node, None


def generate_layer(planner, ports, layer, primary):
    alt = planner.altitudes[layer]
    offset = layer * planner.nxy
    graph = planner.graph[offset:offset+planner.nxy, offset:offset+planner.nxy].tocsr()
    _, components = connected_components(graph, directed=False)
    xy_lookup = {tuple(map(float, xy)):i for i,xy in enumerate(planner.xy)}
    accesses = [fixed_altitude_access(planner,p,layer,xy_lookup) for p in ports]
    routes, tree_runs = [], 0
    for i, origin in enumerate(ports):
        start, start_failure = accesses[i]
        distances = predecessors = None
        for j in range(i+1,len(ports)):
            destination = ports[j]
            goal, goal_failure = accesses[j]
            primary_id = f"PORT-{origin['id']}-{destination['id']}"
            base = {'id':f"ALT{alt:g}-{origin['id']}-{destination['id']}",
                    'kind':'altitude_alternative','altitude_m':alt,'primary_route_id':primary_id,
                    'from_port':origin['id'],'to_port':destination['id'],'flight_authorized':False}
            if start is None or goal is None:
                routes.append({**base,'status':'failed','failure_reason':'ALTITUDE_ENDPOINT_UNAVAILABLE',
                               'endpoint_failures':{'from':start_failure,'to':goal_failure}})
                continue
            if start == goal:
                routes.append({**base,'status':'failed','failure_reason':'SAME_ACCESS_NODE'})
                continue
            if components[start] != components[goal]:
                routes.append({**base,'status':'failed','failure_reason':'DISCONNECTED_AT_FIXED_ALTITUDE'})
                continue
            original = primary.get(primary_id)
            expected_start, expected_goal = planner.position(offset+start), planner.position(offset+goal)
            if (original and original['status']=='success' and original['points'][0]==expected_start
                    and original['points'][-1]==expected_goal and all(p[1]==alt for p in original['points'])):
                # The fixed-level path already exists. Preserve it exactly and avoid duplicate coordinates.
                routes.append({**base,'status':'success','length_m':original['length_m'],'altitude_changes':0,
                               'geometry_ref':{'file':'road-routes.json','route_id':primary_id},
                               'candidate_role':'existing_primary_at_this_altitude'})
                continue
            if predecessors is None:
                distances, predecessors = dijkstra(graph,directed=True,indices=start,return_predecessors=True)
                tree_runs += 1
            if not np.isfinite(distances[goal]):
                routes.append({**base,'status':'failed','failure_reason':'NO_DIRECTED_FIXED_ALTITUDE_PATH'})
                continue
            path, node = [goal], goal
            while node != start:
                node = int(predecessors[node])
                if node < 0:
                    raise AssertionError('Broken fixed-layer predecessor chain')
                path.append(node)
            result = planner.route_from_path(base,[offset+n for n in path[::-1]])
            result['candidate_role'] = 'additional_fixed_altitude_geometry'
            routes.append(result)
    return routes, {'altitude_m':alt,'requests':len(routes),
                    'successes':sum(r['status']=='success' for r in routes),
                    'additional_geometries':sum('points' in r for r in routes),
                    'primary_references':sum('geometry_ref' in r for r in routes),
                    'failure_counts':dict(collections.Counter(r['failure_reason'] for r in routes if r['status']=='failed')),
                    'eligible_endpoints':sum(n is not None for n,_ in accesses),'shortest_path_tree_runs':tree_runs}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--data-dir',type=Path,default=OUT)
    parser.add_argument('--region',type=Path)
    args = parser.parse_args()
    began = time.monotonic()
    directory = args.data_dir.resolve()
    primary_path = directory/'road-routes.json'
    ports_path = directory/'road-ports.json'
    document = json.loads(primary_path.read_text(encoding='utf-8'))
    ports = json.loads(ports_path.read_text(encoding='utf-8'))['ports']
    region_path = args.region or directory/'expanded-region.json'
    region = json.loads(region_path.read_text(encoding='utf-8'))
    bounds = tuple(region['bounds'][key] for key in ('x0','z0','x1','z1'))
    building_path = (region_path.parent/region['building_file']).resolve()
    road, official, buildings = load_inputs(directory,building_path)
    parameters = document['parameters']
    planner = RoadPlanner(road,official,buildings,bounds,grid_m=parameters['grid_m'],
                          altitudes=parameters['altitudes_m'],envelope=parameters['horizontal_envelope_m'],
                          vertical_clearance=parameters['vertical_clearance_m'])
    primary = {r['id']:r for r in document['routes'] if r['kind']=='demand_port_pair'}
    routes, summaries = [], []
    for layer in range(len(planner.altitudes)):
        output, summary = generate_layer(planner,ports,layer,primary)
        routes.extend(output); summaries.append(summary)
        print(json.dumps(summary),flush=True)
    result = {'schema_version':1,'generated_at':datetime.datetime.now(datetime.timezone.utc).isoformat(),
              'primary_routes_file':'road-routes.json','port_data_file':'road-ports.json',
              'coordinate_system':document['coordinate_system'],'parameters':parameters,
              'summary':{'port_count':len(ports),'by_altitude':summaries,
                         'additional_geometries':sum(s['additional_geometries'] for s in summaries),
                         'primary_references':sum(s['primary_references'] for s in summaries)},
              'method':'Fixed XY endpoints, exact same per-layer graph; vertical graph edges removed; shared Dijkstra trees',
              'direction_policy':'Input order i<j; reverse flights and simultaneous operations are not implied',
              'unresolved':UNRESOLVED+['Alternative heights are hypothetical road-airspace endpoints, not validated site connectors',
                                     'Layer separation, capacity, traffic conflicts, scheduling and simultaneous operations unvalidated'],
              'capacity_validated':False,'simultaneous_operations_validated':False,'flight_authorized':False,
              'input_sha256':{p.name:hashlib.sha256(p.read_bytes()).hexdigest() for p in
                              [primary_path,ports_path,region_path,building_path,directory/'roads.geojson',directory/'official-zones.geojson']},
              'elapsed_seconds':round(time.monotonic()-began,3),'routes':routes}
    (directory/'road-route-altitudes.json').write_text(json.dumps(result,ensure_ascii=False,separators=(',',':'))+'\n',encoding='utf-8')
    print(json.dumps(result['summary']),flush=True)


if __name__=='__main__':
    main()
