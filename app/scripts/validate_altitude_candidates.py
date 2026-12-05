"""Independent whole-polyline checks for every successful fixed-altitude candidate.

Uses geometry unions, not planner graph helpers or the other route audit wrapper.
"""
import argparse
from collections import Counter
import hashlib
import json
import math
from pathlib import Path
import time
import numpy as np
import shapely
from shapely.geometry import shape, Polygon, LineString, Point
from shapely.ops import unary_union

def main():
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--data-dir',type=Path,required=True)
    args=ap.parse_args(); root=args.data_dir; started=time.monotonic()
    read=lambda n:json.loads((root/n).read_text(encoding='utf-8'))
    document=read('road-route-altitudes.json')
    primary={r['id']:r for r in read('road-routes.json')['routes']}
    ports={p['id']:p for p in read('road-ports.json')['ports']}
    kx=111319.49*math.cos(math.radians(35.658))
    project=lambda g:shapely.transform(g,lambda xy:(xy-[139.7016,35.658])*[kx,110940])
    road=unary_union([shapely.make_valid(project(shape(f['geometry']))) for f in read('roads.geojson')['features']])
    # One millimetre tolerance only for independently serialized coordinates.
    inset=road.buffer(-1.999)
    official=unary_union([shapely.make_valid(project(shape(f['geometry']))) for f in read('official-zones.geojson')['features']])
    forbidden=official.buffer(2)
    bdata=read('plateau_buildings.json')['b']
    obstacles={alt:unary_union([shapely.make_valid(Polygon(list(zip(b[1::2],b[2::2])))) for b in bdata if b[0]+5>=alt]).buffer(2) for alt in [60,100,140]}
    for geom in [inset,forbidden,*obstacles.values()]:shapely.prepare(geom)
    errors=[]; counts=Counter(); refs=0; total_vertices=0
    expected=len(ports)*(len(ports)-1)//2
    keys=Counter((r['altitude_m'],r['from_port'],r['to_port']) for r in document['routes'])
    if len(document['routes'])!=3*expected or any(v!=1 for v in keys.values()):errors.append({'id':'document','errors':['MISSING_OR_DUPLICATE_REQUESTS']})
    for r in document['routes']:
        if r['status']!='success':continue
        alt=r['altitude_m']; failures=[]
        counts[alt]+=1
        if 'geometry_ref' in r:
            ref=r['geometry_ref']; refs+=1
            if ref.get('file')!='road-routes.json' or ref.get('route_id')!=r['primary_route_id']:failures.append('BAD_GEOMETRY_REFERENCE')
            source=primary.get(ref.get('route_id'),{})
            if source.get('status')!='success':failures.append('REFERENCE_NOT_SUCCESS')
            pts=source.get('points',[])
        else:pts=r.get('points',[])
        if len(pts)<2 or not np.isfinite(np.array(pts,dtype=float)).all():failures.append('INVALID_POINTS')
        else:
            total_vertices+=len(pts)
            if alt not in obstacles or any(p[1]!=alt for p in pts):failures.append('NOT_FIXED_EXPECTED_ALTITUDE')
            line=LineString([(p[0],p[2]) for p in pts])
            if not inset.covers(line):failures.append('ROAD_WHOLE_PATH_INSET_FAILED')
            if forbidden.intersects(line):failures.append('OFFICIAL_PATH_INTERSECTION')
            if alt in obstacles and obstacles[alt].intersects(line):failures.append('BUILDING_CLEARANCE_FAILED')
            for key,point in [('from_port',pts[0]),('to_port',pts[-1])]:
                port=ports[r[key]]; attach=port['route_attach_position']; site=port['site_position']
                if point[0]!=attach[0] or point[2]!=attach[2]:failures.append('ENDPOINT_XY_MOVED')
                if alt<=site[1]+5:failures.append('ENDPOINT_BELOW_SITE_CLEARANCE')
                if official.intersects(Point(site[0],site[2])):failures.append('SITE_IN_OFFICIAL_ZONE')
            if abs(line.length-r['length_m'])>.02:failures.append('LENGTH_MISMATCH')
        if failures:errors.append({'id':r['id'],'errors':failures})
    report=dict(status='pass' if not errors else 'fail',successful_candidates_checked=sum(counts.values()),counts_by_altitude=dict(counts),
                references_resolved=refs,polyline_vertices_checked=total_vertices,request_count=len(document['routes']),
                method='Every successful full polyline tested against independently constructed road inset, official union and height-filtered building unions; no generator or other auditor imports',
                horizontal_clearance_m=2,road_numeric_tolerance_m=.001,vertical_clearance_m=5,
                input_sha256={n:hashlib.sha256((root/n).read_bytes()).hexdigest() for n in ['road-route-altitudes.json','road-routes.json','road-ports.json','roads.geojson','official-zones.geojson','plateau_buildings.json']},
                limitations=['Flat-ground height model only; endpoint climb and site connectors unverified.','Alternative heights do not establish simultaneous capacity or separation.'],errors=errors,elapsed_seconds=round(time.monotonic()-started,3))
    (root/'road-route-altitudes-independent-validation.json').write_text(json.dumps(report,indent=2),encoding='utf-8')
    print(json.dumps({k:v for k,v in report.items() if k!='input_sha256'}),flush=True)
    if errors:raise SystemExit(1)

if __name__=='__main__':main()
