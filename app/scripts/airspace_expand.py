"""Build separate whole-Shibuya screening inputs from the existing CityGML archive.

python app/scripts/airspace_expand.py ../13113_shibuya-ku_pref_2025_citygml_1_op.zip
Current public/airspace files are read only. No additional municipalities are inferred.
"""
import argparse
import hashlib
import json
import math
from pathlib import Path
import shutil
import subprocess
import time
import xml.etree.ElementTree as ET
import zipfile
from datetime import datetime, timezone
import airspace_luse as lu
import airspace_zones as zones
import plateau_to_json as pb

BOUNDS = dict(x0=-4800, z0=-2900, x1=2500, z1=4600)
PUBLIC = Path(__file__).resolve().parents[1] / 'public'

def sha(path):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for block in iter(lambda: f.read(1024 * 1024), b''):
            h.update(block)
    return h.hexdigest()

def save(path, obj):
    path.write_text(json.dumps(obj, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('archive', type=Path)
    parser.add_argument('--output-dir', type=Path, default=PUBLIC / 'airspace-expanded')
    args = parser.parse_args()
    out = args.output_dir.resolve()
    if out == (PUBLIC / 'airspace').resolve():
        raise ValueError('Expanded build must not overwrite current airspace')
    out.mkdir(parents=True, exist_ok=True)
    start = time.monotonic()
    old_hash = {p.name: sha(p) for p in (PUBLIC / 'airspace').iterdir() if p.is_file()}
    grid = dict(cell_m=25, x0=BOUNDS['x0'], z0=BOUNDS['z0'], nx=292, nz=300)
    cells = [0] * (grid['nx'] * grid['nz'])
    buildings = []
    seen = invalid = landuses = 0
    # Reuse the original JSON footprint representation, retaining all archive buildings.
    # No centroid clipping: border-crossing obstacles and the complete source ward remain.
    pb.XR = pb.ZR = (-math.inf, math.inf)
    with zipfile.ZipFile(args.archive) as archive:
        names = sorted(archive.namelist())
        for name in names:
            if not name.endswith('.gml') or not ('/bldg/' in name or '/luse/' in name):
                continue
            with archive.open(name) as f:
                for _, el in ET.iterparse(f, events=('end',)):
                    if el.tag == pb.BLDG + 'Building':
                        seen += 1
                        b = pb.convert_building(el)
                        if b and all(math.isfinite(v) for v in b):
                            buildings.append(b)
                        else:
                            invalid += 1
                        el.clear()
                    elif el.tag == '{%s}LandUse' % lu.NS['luse']:
                        c = el.find('luse:class', lu.NS)
                        cls = int(c.text) if c is not None and c.text and c.text.isdigit() else 0
                        for poly in el.iter('{%s}Polygon' % lu.NS['gml']):
                            rings = [lu.ring_xz(pl.text) for pl in poly.iter('{%s}posList' % lu.NS['gml']) if pl.text]
                            if rings:
                                lu.fill(cells, rings, cls, grid['x0'], grid['z0'], grid['nx'], grid['nz'])
                        landuses += 1
                        el.clear()
            print(f'{name}: buildings={len(buildings)}, landuses={landuses}', flush=True)
    save(out / 'plateau_buildings.json', dict(origin=[pb.LAT0,pb.LON0], crs='local m: x=east z=north', source='PLATEAU 2025 13113 whole archive; first LOD0 roof edge/footprint + measuredHeight', b=buildings))
    save(out / 'luse-grid.json', dict(**grid, source='PLATEAU 2025 13113 luse; cell-center sampling; outside source remains unknown', cls=cells))
    save(out / 'manifest.json', grid)
    for name in ['roads.geojson', 'roads.provenance.json']:
        shutil.copyfile(PUBLIC / 'airspace' / name, out / name)
    zones.OUT = out
    zones.main()
    subprocess.run(['node', str(Path(__file__).with_name('airspace_mesh.mjs')), '--grid', str(out/'luse-grid.json'), '--buildings', str(out/'plateau_buildings.json'), '--output-dir', str(out)], check=True)
    provenance = dict(schema_version=1, generated_at=datetime.now(timezone.utc).isoformat(), bounds=BOUNDS,
        building_file='plateau_buildings.json', road_file='roads.geojson', official_zones_file='official-zones.geojson',
        archive=dict(file=args.archive.name, sha256=sha(args.archive)), grid=grid,
        counts=dict(buildings_seen=seen, buildings_kept=len(buildings), buildings_missing_height_or_geometry=invalid,
                    landuse_features=landuses, landuse_known_cells=sum(c not in (0, 231) for c in cells), landuse_unknown_cells=sum(c in (0, 231) for c in cells)),
        limitations=['Only Shibuya source coverage; no adjacent ward coverage inferred.',
                     'Land-use outside source is NO_DATA; cell-center sampling does not prove whole-cell coverage.',
                     'Building shape uses first LOD0 ring, measuredHeight and flat ground; DEM and complete multipolygon/hole geometry not validated.',
                     'Official zones are official reference maps requiring notice comparison; temporary-layer unavailable is not no restriction.',
                     'Road bridge/elevated structures remain vertically unverified; tunnels and underpasses excluded.'],
        input_sha256={n:sha(out/n) for n in ['plateau_buildings.json','roads.geojson','official-zones.geojson','luse-grid.json']},
        elapsed_seconds=round(time.monotonic()-start,1))
    save(out/'expanded-region.json', provenance)
    current_hash = {p.name: sha(p) for p in (PUBLIC / 'airspace').iterdir() if p.is_file()}
    if current_hash != old_hash:
        raise RuntimeError('Current airspace changed during expanded build; investigate concurrent edits')
    print(json.dumps(provenance, ensure_ascii=False), flush=True)

if __name__ == '__main__':
    main()
