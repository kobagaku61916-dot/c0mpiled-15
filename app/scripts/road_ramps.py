"""Road-following climb/descent candidates with explicit, unverified grade limits."""
import argparse
import collections
import datetime
import hashlib
import json
import math
from pathlib import Path
import time

import shapely
from shapely.geometry import LineString, box
from shapely.strtree import STRtree

from road_routes import load_inputs


def ramp_profile(fixed_points, start_height, end_height, cruise_height, grade=.1):
    """Insert height-profile breakpoints along the existing XY polyline, never shortcut it."""
    if not 0 < grade <= 1:
        raise ValueError('Grade must be positive and at most 1')
    distances = [0.]
    for a,b in zip(fixed_points,fixed_points[1:]):
        distance = math.hypot(b[0]-a[0],b[2]-a[2])
        if distance <= 0:
            raise ValueError('Fixed-level path must have distinct consecutive XY vertices')
        distances.append(distances[-1]+distance)
    total = distances[-1]
    ramp_in = abs(cruise_height-start_height)/grade
    ramp_out = abs(end_height-cruise_height)/grade
    if ramp_in+ramp_out > total+1e-8:
        return None, {'failure_reason':'INSUFFICIENT_HORIZONTAL_RAMP_DISTANCE',
                      'horizontal_length_m':total,'required_ramp_distance_m':ramp_in+ramp_out}
    if ramp_in+ramp_out == 0:
        return None, {'failure_reason':'NO_ALTITUDE_CHANGE_REQUIRED'}
    knots = sorted(set(distances+[ramp_in,total-ramp_out]))
    points, index = [], 0
    for distance in knots:
        while index < len(distances)-2 and distance > distances[index+1]:
            index += 1
        a,b = fixed_points[index:index+2]
        fraction = (distance-distances[index])/(distances[index+1]-distances[index])
        x,z = a[0]+fraction*(b[0]-a[0]),a[2]+fraction*(b[2]-a[2])
        if ramp_in and distance < ramp_in:
            altitude = start_height+(cruise_height-start_height)*distance/ramp_in
        elif ramp_out and distance > total-ramp_out:
            altitude = cruise_height+(end_height-cruise_height)*(distance-(total-ramp_out))/ramp_out
        else:
            altitude = cruise_height
        points.append([x,altitude,z])
    points[0] = [fixed_points[0][0],start_height,fixed_points[0][2]]
    points[-1] = [fixed_points[-1][0],end_height,fixed_points[-1][2]]
    return points, {'horizontal_length_m':total,'inbound_ramp_length_m':ramp_in,
                    'outbound_ramp_length_m':ramp_out,'cruise_start_distance_m':ramp_in,
                    'cruise_end_distance_m':total-ramp_out,'cruise_distance_m':max(0,total-ramp_in-ramp_out)}


class RampGeometry:
    def __init__(self,road,official,buildings,envelope=2.,vertical=5.):
        self.inset = road.buffer(-envelope)
        shapely.prepare(self.inset)
        self.official = official
        self.heights = [height for height,_ in buildings]
        self.buildings = [polygon for _,polygon in buildings]
        self.tree = STRtree(self.buildings)
        self.envelope,self.vertical = envelope,vertical
        self.cache = {}

    def check(self,points,grade):
        max_grade = 0.
        for a,b in zip(points,points[1:]):
            horizontal = math.hypot(b[0]-a[0],b[2]-a[2])
            if horizontal <= 0:
                return 'VERTICAL_OR_ZERO_EDGE',None
            actual = abs(b[1]-a[1])/horizontal
            max_grade = max(max_grade,actual)
            if actual > grade+1e-8:
                return 'GRADIENT_EXCEEDED',None
            key = tuple(sorted((tuple(a),tuple(b))))
            if key in self.cache:
                failure = self.cache[key]
                if failure:
                    return failure,None
                continue
            line = LineString([(a[0],a[2]),(b[0],b[2])])
            failure = None
            if not self.inset.covers(line):
                failure = 'ROAD_ENVELOPE_NOT_CONTAINED'
            elif not self.official.is_empty and line.distance(self.official) <= self.envelope:
                failure = 'OFFICIAL_ENVELOPE_INTERSECTION'
            else:
                x0,z0,x1,z1 = line.bounds
                nearby = self.tree.query(box(x0-self.envelope,z0-self.envelope,x1+self.envelope,z1+self.envelope))
                for j in nearby:
                    if self.heights[j]+self.vertical >= min(a[1],b[1]) and line.distance(self.buildings[j]) <= self.envelope:
                        failure = 'BUILDING_CONSERVATIVE_SWEPT_CLEARANCE_FAILED'
                        break
            self.cache[key] = failure
            if failure:
                return failure,None
        return None,max_grade


def generate(candidate,ports,primary,geometry,grade):
    base = {'id':candidate['id'].replace('ALT','RAMP',1),'kind':'sloped_altitude_alternative',
            'base_altitude_candidate_id':candidate['id'],'primary_route_id':candidate['primary_route_id'],
            'from_port':candidate['from_port'],'to_port':candidate['to_port'],
            'cruise_altitude_m':candidate['altitude_m'],'flight_authorized':False}
    if candidate['status']!='success':
        return {**base,'status':'failed','failure_reason':'FIXED_ALTITUDE_CANDIDATE_UNAVAILABLE',
                'base_failure_reason':candidate['failure_reason']}
    fixed = candidate.get('points')
    if fixed is None:
        fixed = primary[candidate['geometry_ref']['route_id']]['points']
    start,end = ports[base['from_port']]['route_attach_position'],ports[base['to_port']]['route_attach_position']
    points, profile = ramp_profile(fixed,start[1],end[1],candidate['altitude_m'],grade)
    if points is None:
        return {**base,'status':'failed',**profile}
    if points[0]!=start or points[-1]!=end:
        raise AssertionError('Original road attachment XYZ changed')
    failure,max_grade = geometry.check(points,grade)
    if failure:
        return {**base,'status':'failed','failure_reason':failure,'profile':profile}
    return {**base,'status':'success','points':points,'profile':profile,
            'length_m':round(sum(math.dist(a,b) for a,b in zip(points,points[1:])),3),
            'horizontal_length_m':round(profile['horizontal_length_m'],3),'max_gradient':max_grade,
            'altitude_changes':sum(a[1]!=b[1] for a,b in zip(points,points[1:])),
            'validation':{'continuous_segment_checks':True,'endpoint_xyz_preserved':True,
                          'building_rule':'Entire horizontal segment checked against obstacles at its minimum altitude',
                          'operationally_validated':False}}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--data-dir',type=Path,required=True)
    parser.add_argument('--max-grade',type=float,default=.1)
    parser.add_argument('--prototype',action='store_true')
    args = parser.parse_args()
    directory = args.data_dir.resolve()
    began = time.monotonic()
    load = lambda name:json.loads((directory/name).read_text(encoding='utf-8'))
    candidates = load('road-route-altitudes.json')
    primary = {r['id']:r for r in load('road-routes.json')['routes']}
    ports = {p['id']:p for p in load('road-ports.json')['ports']}
    region = load('expanded-region.json')
    road,official,buildings = load_inputs(directory,(directory/region['building_file']).resolve())
    geometry = RampGeometry(road,official,buildings)
    requests = [r for r in candidates['routes'] if r['altitude_m'] in (60,140)]
    if args.prototype:
        chosen = [r for r in requests if r['id']=='ALT140-P25-P119']
        for alt in (60,140):
            chosen += [next(r for r in requests if r['status']=='success' and r['altitude_m']==alt
                            and r['length_m']>=1500 and r['from_port']=='P01')]
        requests = chosen
    routes = []
    for index,request in enumerate(requests):
        routes.append(generate(request,ports,primary,geometry,args.max_grade))
        if (index+1)%1000==0:
            print(f'processed {index+1}/{len(requests)}',flush=True)
    success = [r for r in routes if r['status']=='success']
    result = {'schema_version':1,'generated_at':datetime.datetime.now(datetime.timezone.utc).isoformat(),
              'coordinate_system':candidates['coordinate_system'],
              'parameters':{'max_gradient':args.max_grade,'horizontal_envelope_m':2,'vertical_clearance_m':5,
                            'status':'UNVERIFIED_DESIGN_ASSUMPTIONS','profile':'Linear ramps along road arc length with fixed cruise plateau'},
              'summary':{'requests':len(routes),'successes':len(success),'failures':len(routes)-len(success),
                         'successes_by_cruise_altitude':dict(collections.Counter(r['cruise_altitude_m'] for r in success)),
                         'failure_counts':dict(collections.Counter(r['failure_reason'] for r in routes if r['status']=='failed'))},
              'prototype':args.prototype,'flight_authorized':False,'capacity_validated':False,
              'unresolved':['No building-site landing connector: endpoints remain original road-airspace attachment XYZ',
                            'Maximum grade is an unverified planning parameter, not certified aircraft performance',
                            'Horizontal turn radius, speed, acceleration, wind, energy and flight dynamics unvalidated',
                            'Ground datum, actual AGL, wires, bridges, temporary restrictions and source completeness unresolved',
                            'Minimum-height-per-segment obstacle rule is conservative and may reject feasible climbs',
                            'No capacity, separation or simultaneous-operation validation'],
              'input_sha256':{name:hashlib.sha256((directory/name).read_bytes()).hexdigest() for name in
                              ['road-route-altitudes.json','road-routes.json','road-ports.json','expanded-region.json',
                               region['building_file'],'roads.geojson','official-zones.geojson']},
              'elapsed_seconds':round(time.monotonic()-began,3),'routes':routes}
    filename = 'road-route-ramps-prototype.json' if args.prototype else 'road-route-ramps.json'
    (directory/filename).write_text(json.dumps(result,ensure_ascii=False,separators=(',',':'))+'\n',encoding='utf-8')
    print(json.dumps(result['summary']),flush=True)


if __name__=='__main__':
    main()
