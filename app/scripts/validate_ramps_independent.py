"""Second, standalone audit of every successful sloping road route."""
import argparse
import hashlib
import json
import math
from pathlib import Path
import time
from collections import Counter
import shapely
from shapely.geometry import shape, Polygon, LineString
from shapely.ops import unary_union
from shapely.strtree import STRtree

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--data-dir',type=Path,required=True)
    args=parser.parse_args(); directory=args.data_dir; start=time.monotonic()
    read=lambda name:json.loads((directory/name).read_text(encoding='utf-8'))
    doc=read('road-route-ramps.json'); ports={p['id']:p for p in read('road-ports.json')['ports']}
    kx=111319.49*math.cos(math.radians(35.658))
    project=lambda g:shapely.transform(g,lambda xy:(xy-[139.7016,35.658])*[kx,110940])
    road=unary_union([shapely.make_valid(project(shape(f['geometry']))) for f in read('roads.geojson')['features']])
    boundary=road.boundary
    official=unary_union([shapely.make_valid(project(shape(f['geometry']))) for f in read('official-zones.geojson')['features']])
    shapely.prepare(road)
    bdata=read('plateau_buildings.json')['b']
    footprints=[shapely.make_valid(Polygon(list(zip(b[1::2],b[2::2])))) for b in bdata]
    tree=STRtree(footprints); cache={}; failures=[]; count=Counter(); maximum_grade=0; edges=0
    for route in doc['routes']:
        if route['status']!='success':continue
        points=route['points']; errors=[]; count[route['cruise_altitude_m']]+=1
        if points[0]!=ports[route['from_port']]['route_attach_position'] or points[-1]!=ports[route['to_port']]['route_attach_position']:errors.append('ENDPOINT_XYZ_CHANGED')
        if not all(len(p)==3 and all(math.isfinite(v) for v in p) for p in points):errors.append('INVALID_COORDINATE')
        line=LineString([(p[0],p[2]) for p in points])
        if not road.covers(line) or boundary.distance(line)<1.999:errors.append('FULL_XY_PATH_OUTSIDE_2M_ROAD_INSET')
        if official.distance(line)<=2:errors.append('FULL_XY_PATH_OFFICIAL_INTERSECTION')
        for a,b in zip(points,points[1:]):
            edges+=1
            horizontal=math.hypot(b[0]-a[0],b[2]-a[2])
            if horizontal<=0:errors.append('VERTICAL_OR_ZERO_SEGMENT');continue
            grade=abs(b[1]-a[1])/horizontal; maximum_grade=max(maximum_grade,grade)
            if grade>.10000001:errors.append('GRADE_OVER_10_PERCENT')
            key=tuple(sorted((tuple(a),tuple(b))))
            if key not in cache:
                segment=LineString([(a[0],a[2]),(b[0],b[2])]); low=min(a[1],b[1]); bad=False
                # Every point on a straight ramp is at least its endpoint minimum.
                # Test all spatially intersecting buildings against that lower bound.
                for idx in tree.query(segment.buffer(2.00001)):
                    if bdata[idx][0]+5>=low and segment.distance(footprints[idx])<=2:
                        bad=True;break
                cache[key]=bad
            if cache[key]:errors.append('BUILDING_CLEARANCE_FAILED')
        if errors:failures.append(dict(id=route['id'],errors=sorted(set(errors))))
    report=dict(status='pass' if not failures else 'fail',successful_routes_checked=sum(count.values()),successes_by_cruise_altitude=dict(count),
                total_segments_checked=edges,distinct_building_segments_checked=len(cache),maximum_grade=maximum_grade,
                method='Independent full-polyline road inset/official union checks, endpoint XYZ equality, all edge slopes, STRtree footprint distances at segment minimum height; no generator/auditor imports',
                road_tolerance_m=.001,horizontal_envelope_m=2,vertical_clearance_m=5,
                limitations=['Flat-ground height assumptions; roof-to-road connectors and actual AGL are unverified.','Slope bound is a design assumption, not aircraft dynamics certification.'],
                input_sha256={n:hashlib.sha256((directory/n).read_bytes()).hexdigest() for n in ['road-route-ramps.json','road-ports.json','roads.geojson','official-zones.geojson','plateau_buildings.json']},
                errors=failures,elapsed_seconds=round(time.monotonic()-start,3))
    (directory/'road-route-ramps-independent-validation.json').write_text(json.dumps(report,indent=2),encoding='utf-8')
    print(json.dumps({k:v for k,v in report.items() if k!='input_sha256'}),flush=True)
    if failures:raise SystemExit(1)

if __name__=='__main__':main()
