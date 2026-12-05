"""Resolve altitude candidates and audit with independent geometry code (no planner imports)."""
import argparse
import collections
import hashlib
import json
import math
from pathlib import Path

import validate_road_routes as geometry_audit


def resolve_and_check(document, primary_document, ports):
    primary = {r['id']:r for r in primary_document['routes']}
    by_port = {p['id']:p for p in ports}
    ids = [p['id'] for p in ports]
    expected = {(float(alt),ids[i],ids[j]) for alt in document['parameters']['altitudes_m']
                for i in range(len(ids)) for j in range(i+1,len(ids))}
    seen, resolved, counts = set(), [], collections.Counter()
    for route in document['routes']:
        key = (float(route['altitude_m']),route['from_port'],route['to_port'])
        assert key in expected and key not in seen, f'Duplicate/unexpected request: {key}'
        seen.add(key)
        r = dict(route)
        assert r['flight_authorized'] is False
        if r['status'] != 'success':
            assert r['status']=='failed' and r.get('failure_reason'), f'Unexplained failure {r["id"]}'
            resolved.append(r)
            continue
        ref = r.get('geometry_ref')
        if ref:
            assert ref['file']=='road-routes.json' and ref['route_id']==r['primary_route_id']
            source = primary[ref['route_id']]
            assert source['status']=='success'
            assert source['from_port']==r['from_port'] and source['to_port']==r['to_port']
            r['points'] = source['points']
        points = r['points']
        assert len(points)>=2 and all(len(p)==3 and all(math.isfinite(float(v)) for v in p) for p in points)
        assert all(p[1]==key[0] for p in points), f'Nonconstant altitude: {r["id"]}'
        for port_id, point in [(r['from_port'],points[0]),(r['to_port'],points[-1])]:
            port = by_port[port_id]
            attach, site = port['route_attach_position'],port['site_position']
            assert point[0]==attach[0] and point[2]==attach[2], f'Endpoint moved: {r["id"]}'
            assert point[1]>site[1]+5, f'Endpoint below assumed roof clearance: {r["id"]}'
        assert abs(sum(math.dist(a,b) for a,b in zip(points,points[1:]))-r['length_m'])<.002
        counts[key[0]] += 1
        resolved.append(r)
    assert seen==expected, 'Missing requests'
    for summary in document['summary']['by_altitude']:
        assert counts[summary['altitude_m']]==summary['successes']
    return resolved, dict(counts)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--data-dir',type=Path,required=True)
    args = parser.parse_args()
    directory = args.data_dir.resolve()
    load = lambda name: json.loads((directory/name).read_text(encoding='utf-8'))
    document, primary, ports = load('road-route-altitudes.json'),load('road-routes.json'),load('road-ports.json')['ports']
    for name, digest in document['input_sha256'].items():
        assert hashlib.sha256((directory/name).read_bytes()).hexdigest()==digest, f'Input changed: {name}'
    resolved, counts = resolve_and_check(document,primary,ports)
    region = load('expanded-region.json')
    report_path = directory/'road-route-altitudes-validation.json'
    # Feed resolved records into the existing independently implemented full-edge
    # distance audit. Its geometry loading/calculations remain unchanged.
    original_load = geometry_audit.load
    geometry_audit.load = lambda d,n: {'routes':resolved} if n=='road-routes.json' else original_load(d,n)
    try:
        status = geometry_audit.main(['--data-dir',str(directory),'--building-path',str(directory/region['building_file']),
                                      '--report-path',str(report_path)])
    finally:
        geometry_audit.load = original_load
    report = json.loads(report_path.read_text(encoding='utf-8'))
    report['altitude_candidate_outcome'] = {'requests':len(resolved),'successful_candidates':sum(counts.values()),
                                           'by_altitude':counts,'endpoint_xy_and_roof_clearance_checked':True,
                                           'fixed_altitude_checked':True,'references_resolved_and_hashed':True}
    report['input_sha256']['road-route-altitudes.json'] = hashlib.sha256((directory/'road-route-altitudes.json').read_bytes()).hexdigest()
    report['unresolved'].append('Alternative layers do not validate traffic separation, capacity or simultaneous operations')
    report_path.write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
    print(json.dumps({'status':report['status'],**report['altitude_candidate_outcome']}))
    return status


if __name__=='__main__':
    raise SystemExit(main())
