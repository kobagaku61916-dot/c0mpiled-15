"""Rasterize PLATEAU land use (luse) to a 25 m grid. This layer records what lies below each airspace cell.

Usage: python app/scripts/airspace_luse.py <citygml.zip> <out.json>
Coordinates use Shibuya Station as origin, x=east and z=north (same transform as plateau_to_json.py).
Grid extent is the bounding box of Shibuya buildings in app/public/plateau_buildings.json plus 100 m.
Each cell stores the class of the land-use polygon containing its center (Common_landUseType, or 0 if absent).
"""
import json, math, sys, zipfile
import xml.etree.ElementTree as ET
from pathlib import Path

LAT0, LON0 = 35.6580, 139.7016
KX = 111319.49 * math.cos(math.radians(LAT0))
KZ = 110940.0
CELL = 25.0
NS = {
    'gml': 'http://www.opengis.net/gml',
    'luse': 'http://www.opengis.net/citygml/landuse/2.0',
}

def grid_extent(buildings_json):
    d = json.loads(Path(buildings_json).read_text(encoding='utf-8'))
    xs, zs = [], []
    for b in d['b']:
        xs += b[1::2]; zs += b[2::2]
    x0 = math.floor((min(xs) - 100) / CELL) * CELL
    z0 = math.floor((min(zs) - 100) / CELL) * CELL
    nx = int(math.ceil((max(xs) + 100 - x0) / CELL))
    nz = int(math.ceil((max(zs) + 100 - z0) / CELL))
    return x0, z0, nx, nz

def ring_xz(poslist):
    v = [float(t) for t in poslist.split()]
    return [((v[i + 1] - LON0) * KX, (v[i] - LAT0) * KZ) for i in range(0, len(v), 3)]

def fill(grid, rings, cls, x0, z0, nx, nz):
    """Fill exterior and interior rings together using the even-odd rule."""
    ring = rings[0]
    edges = [(r[k], r[k + 1]) for r in rings for k in range(len(r) - 1)]
    xs = [p[0] for p in ring]; zs = [p[1] for p in ring]
    i0 = max(0, int((min(xs) - x0) / CELL)); i1 = min(nx - 1, int((max(xs) - x0) / CELL))
    j0 = max(0, int((min(zs) - z0) / CELL)); j1 = min(nz - 1, int((max(zs) - z0) / CELL))
    for j in range(j0, j1 + 1):
        cz = z0 + (j + 0.5) * CELL
        # Find intersections along each scanline and fill only interior cells
        xsx = []
        for (ax, az), (bx, bz) in edges:
            if (az <= cz < bz) or (bz <= cz < az):
                xsx.append(ax + (cz - az) * (bx - ax) / (bz - az))
        xsx.sort()
        for a, b in zip(xsx[0::2], xsx[1::2]):
            ia = max(i0, math.ceil((a - x0) / CELL - 0.5)); ib = min(i1, math.floor((b - x0) / CELL - 0.5))
            for i in range(ia, ib + 1):
                grid[j * nx + i] = cls

def main(zip_path, out_path):
    here = Path(__file__).resolve().parents[1]
    x0, z0, nx, nz = grid_extent(here / 'public' / 'plateau_buildings.json')
    grid = [0] * (nx * nz)
    z = zipfile.ZipFile(zip_path)
    names = [n for n in z.namelist() if '/luse/' in n and n.endswith('.gml')]
    count = 0
    for name in names:
        with z.open(name) as f:
            for ev, el in ET.iterparse(f, events=('end',)):
                if el.tag != '{%s}LandUse' % NS['luse']:
                    continue
                c = el.find('luse:class', NS)
                cls = int(c.text) if c is not None and c.text and c.text.isdigit() else 0
                for poly in el.iter('{%s}Polygon' % NS['gml']):
                    rings = [ring_xz(pl.text) for pl in poly.iter('{%s}posList' % NS['gml'])]
                    if rings:
                        fill(grid, rings, cls, x0, z0, nx, nz)
                count += 1
                el.clear()
        print(name, count, flush=True)
    out = {'cell_m': CELL, 'x0': x0, 'z0': z0, 'nx': nx, 'nz': nz, 'source': 'PLATEAU 2025 13113 luse', 'cls': grid}
    Path(out_path).write_text(json.dumps(out, separators=(',', ':')), encoding='utf-8')
    print('cells', nx, 'x', nz, 'polygons', count)

if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
