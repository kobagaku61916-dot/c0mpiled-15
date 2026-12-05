"""Check road-ramp profiles and independently audit every complete swept segment."""
import argparse
import collections
import hashlib
import json
import math
from pathlib import Path

from shapely.geometry import LineString
import validate_road_routes as geometry_audit


def check_profiles(document,candidates,primary,ports):
    by_candidate={r['id']:r for r in candidates['routes']}
    by_primary={r['id']:r for r in primary['routes']}
    by_port={p['id']:p for p in ports}
    grade=document['parameters']['max_gradient']
    assert 0<grade<=1
    counts=collections.Counter()
    seen=set()
    for r in document['routes']:
        assert r['id'] not in seen
        seen.add(r['id'])
        candidate=by_candidate[r['base_altitude_candidate_id']]
        assert r['from_port']==candidate['from_port'] and r['to_port']==candidate['to_port']
        assert r['cruise_altitude_m']==candidate['altitude_m']
        assert r['flight_authorized'] is False
        if r['status']!='success':
            assert r['status']=='failed' and r.get('failure_reason')
            continue
        assert candidate['status']=='success'
        points=r['points']
        source=candidate.get('points')
        if source is None:
            source=by_primary[candidate['geometry_ref']['route_id']]['points']
        start,end=by_port[r['from_port']]['route_attach_position'],by_port[r['to_port']]['route_attach_position']
        assert points[0]==start and points[-1]==end, f'Endpoint XYZ changed: {r["id"]}'
        assert all(len(p)==3 and all(math.isfinite(v) for v in p) for p in points)
        xy=LineString([(p[0],p[2]) for p in points])
        source_xy=LineString([(p[0],p[2]) for p in source])
        assert xy.hausdorff_distance(source_xy)<1e-7 and abs(xy.length-source_xy.length)<1e-6, f'XY route changed: {r["id"]}'
        cumulative=[0.]
        measured_grade=0.
        for a,b in zip(points,points[1:]):
            horizontal=math.hypot(b[0]-a[0],b[2]-a[2])
            assert horizontal>0, f'Vertical or zero edge: {r["id"]}'
            measured_grade=max(measured_grade,abs(b[1]-a[1])/horizontal)
            cumulative.append(cumulative[-1]+horizontal)
        assert 0<measured_grade<=grade+1e-8
        assert abs(measured_grade-r['max_gradient'])<1e-8
        cruise=r['cruise_altitude_m']
        rise=abs(cruise-start[1])/grade
        fall=abs(end[1]-cruise)/grade
        assert rise+fall<=xy.length+1e-6
        for boundary in [rise,xy.length-fall]:
            assert min(abs(s-boundary) for s in cumulative)<1e-6, f'Missing profile breakpoint: {r["id"]}'
        for s,p in zip(cumulative,points):
            if rise and s<rise:
                expected=start[1]+(cruise-start[1])*s/rise
            elif fall and s>xy.length-fall:
                expected=cruise+(end[1]-cruise)*(s-(xy.length-fall))/fall
            else:
                expected=cruise
            assert abs(p[1]-expected)<1e-6, f'Wrong ramp height: {r["id"]}'
        assert abs(sum(math.dist(a,b) for a,b in zip(points,points[1:]))-r['length_m'])<.002
        counts[cruise]+=1
    if not document['prototype']:
        expected={r['id'].replace('ALT','RAMP',1) for r in candidates['routes'] if r['altitude_m'] in (60,140)}
        assert expected==seen, 'Missing ramp requests'
    assert sum(counts.values())==document['summary']['successes']
    return dict(counts)


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--data-dir',type=Path,required=True)
    parser.add_argument('--prototype',action='store_true')
    args=parser.parse_args()
    directory=args.data_dir.resolve()
    read=lambda name:json.loads((directory/name).read_text(encoding='utf-8'))
    stem='road-route-ramps-prototype' if args.prototype else 'road-route-ramps'
    document=read(stem+'.json')
    for name,digest in document['input_sha256'].items():
        assert hashlib.sha256((directory/name).read_bytes()).hexdigest()==digest, f'Input changed: {name}'
    counts=check_profiles(document,read('road-route-altitudes.json'),read('road-routes.json'),read('road-ports.json')['ports'])
    region=read('expanded-region.json')
    report_path=directory/(stem+'-validation.json')
    original_load=geometry_audit.load
    geometry_audit.load=lambda d,n:document if n=='road-routes.json' else original_load(d,n)
    try:
        status=geometry_audit.main(['--data-dir',str(directory),'--building-path',str(directory/region['building_file']),
                                    '--report-path',str(report_path)])
    finally:
        geometry_audit.load=original_load
    report=json.loads(report_path.read_text(encoding='utf-8'))
    report['ramp_outcome']={'requests':len(document['routes']),'successes':sum(counts.values()),'by_cruise_altitude':counts,
                           'original_endpoint_xyz_preserved':True,'source_xy_polyline_preserved':True,
                           'grade_and_profile_checked':True,'max_gradient':document['parameters']['max_gradient'],
                           'building_rule':'Entire segment checked using its minimum altitude; conservative swept volume bound'}
    report['input_sha256'][stem+'.json']=hashlib.sha256((directory/(stem+'.json')).read_bytes()).hexdigest()
    report['unresolved'].append('Ramp grade and corner speed are not validated aircraft performance; no landing connector')
    report_path.write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
    print(json.dumps({'status':report['status'],**report['ramp_outcome']}))
    return status


if __name__=='__main__':
    raise SystemExit(main())
