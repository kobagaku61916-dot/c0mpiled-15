"""Independent point/geometry audit of demand sites and road attachments."""
import argparse
import hashlib
import json
import math
from pathlib import Path
import zipfile
import xml.etree.ElementTree as ET
import shapely
from shapely.geometry import shape, Point, Polygon
from shapely.ops import transform, unary_union
from shapely.strtree import STRtree

def main():
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--input-dir',type=Path,required=True)
    ap.add_argument('--archive',type=Path,required=True)
    args=ap.parse_args(); root=args.input_dir
    read=lambda name:json.loads((root/name).read_text(encoding='utf-8'))
    ports=read('road-ports.json')['ports']; roads=read('roads.geojson'); zones=read('official-zones.geojson')
    kx=111319.49*math.cos(math.radians(35.658))
    project=lambda x,y,z=None:((x-139.7016)*kx,(y-35.658)*110940)
    rgeom=[transform(project,shape(f['geometry'])) for f in roads['features']]
    road=unary_union(rgeom)
    elevated=unary_union([g for g,f in zip(rgeom,roads['features']) if f['properties'].get('vertical_structure_unverified')])
    official=unary_union([transform(project,shape(f['geometry'])) for f in zones['features']])
    bdata=read('plateau_buildings.json')['b']
    obstacles=[shapely.make_valid(Polygon(list(zip(b[1::2],b[2::2])))) for b in bdata]
    tree=STRtree(obstacles)
    wanted={p['site_building']['id'] for p in ports}; original={}
    B='{http://www.opengis.net/citygml/building/2.0}'; G='{http://www.opengis.net/gml}'
    with zipfile.ZipFile(args.archive) as archive:
        for name in archive.namelist():
            if '/bldg/' not in name or not name.endswith('.gml'):continue
            with archive.open(name) as stream:
                for _,el in ET.iterparse(stream,events=('end',)):
                    if el.tag != B+'Building':continue
                    ident=el.get(G+'id')
                    if ident in wanted:
                        pl=None
                        for tag in ['lod0RoofEdge','lod0FootPrint']:
                            for geom in el.iter(B+tag):
                                pl=next(geom.iter(G+'posList'),None)
                                if pl is not None:break
                            if pl is not None:break
                        vals=list(map(float,pl.text.split()))
                        poly=shapely.make_valid(Polygon([((vals[i+1]-139.7016)*kx,(vals[i]-35.658)*110940) for i in range(0,len(vals),3)]))
                        original[ident]=(poly,float(el.findtext(B+'measuredHeight')))
                    el.clear()
    results=[]; minimum=math.inf
    for p in ports:
        sx,sy,sz=p['site_position']; x,y,z=p['route_attach_position']; site=Point(sx,sz); attach=Point(x,z)
        errors=[]; ident=p['site_building']['id']; source=original.get(ident)
        if source is None:errors.append('SOURCE_BUILDING_NOT_FOUND')
        else:
            poly,height=source
            # Output positions have millimetre rounding; allow 1 mm for point-in-footprint.
            if not poly.buffer(.001).covers(site):errors.append('SITE_OUTSIDE_SOURCE_FOOTPRINT')
            if abs(height-sy)>.001 or abs(poly.area-p['site_building']['footprint_area_m2'])>.01:errors.append('SOURCE_BUILDING_ATTRIBUTES_MISMATCH')
            if not (height>=6 and height+5<140 and poly.area>=50):errors.append('SITE_THRESHOLD_FAILED')
        distance=site.distance(attach)
        if distance>150.001 or abs(distance-p['connector_distance_m'])>.002:errors.append('CONNECTOR_DISTANCE_FAILED')
        if y<=sy+5:errors.append('ATTACH_HEIGHT_NOT_ABOVE_SITE')
        clearance=attach.distance(road.boundary); minimum=min(minimum,clearance)
        if not road.covers(attach) or clearance<2-1e-6:errors.append('ROAD_INSET_FAILED')
        if official.intersects(site) or official.distance(attach)<=2:errors.append('OFFICIAL_ZONE_INTERSECTION')
        if elevated.intersects(site) or elevated.distance(attach)<=2:errors.append('ELEVATED_ROAD_INTERSECTION')
        for idx in tree.query(attach.buffer(2.001)):
            if bdata[idx][0]+5>=y and obstacles[idx].distance(attach)<=2:errors.append('BUILDING_ENVELOPE_COLLISION');break
        if p.get('connector_verified') is not False or p.get('landing_authorized') is not False:errors.append('UNVERIFIED_FLAGS_MISSING')
        results.append(dict(id=p['id'],status='pass' if not errors else 'fail',errors=errors,road_boundary_clearance_m=round(clearance,6)))
    report=dict(status='pass' if all(r['status']=='pass' for r in results) else 'fail',port_count=len(ports),source_buildings_found=len(original),
        minimum_road_boundary_clearance_m=minimum,method='Independent Shapely union/distance/STRtree tests and original CityGML selected-building extraction; no planner imports',
        limitations=['Endpoint geometry only; landing, vertical climb and site-to-road connectors remain unverified.','Building collision uses supplied flat-ground footprint model.'],
        input_sha256={n:hashlib.sha256((root/n).read_bytes()).hexdigest() for n in ['road-ports.json','roads.geojson','official-zones.geojson','plateau_buildings.json']},ports=results)
    (root/'road-ports-validation.json').write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
    print(json.dumps({k:v for k,v in report.items() if k!='ports'},ensure_ascii=False))
    if report['status']!='pass':raise SystemExit(1)

if __name__=='__main__':main()
