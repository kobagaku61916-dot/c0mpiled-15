#!/usr/bin/env python3
"""Convert PLATEAU building CityGML (bldg) to lightweight JSON for the viewer (standard library only).

Usage:
    python3 app/scripts/plateau_to_json.py <bldg directory or .gml> app/public/plateau_buildings.json

Output: {"origin":[35.658,139.7016], "crs":"local m: x=east z=north", "source":..., "b":[[h, x0,z0, x1,z1, ...], ...]}
  - h is bldg:measuredHeight (skip buildings without it)
  - Footprint uses the first gml:posList in bldg:lod0RoofEdge (or bldg:lod0FootPrint). posList contains lat/lon/z triples
  - x = (lon - 139.7016) * 111319.49 * cos(35.658°), z = (lat - 35.6580) * 110940 (meters from Shibuya Station, x=east, z=north)
  - Keep buildings with centroids in x∈[-1200,2700], z∈[-2400,3800]. Drop the final point of a closed ring and round to 0.1 m
"""
import json
import math
import os
import sys
import xml.etree.ElementTree as ET

BLDG = "{http://www.opengis.net/citygml/building/2.0}"
GML = "{http://www.opengis.net/gml}"
LAT0, LON0 = 35.6580, 139.7016
KX = 111319.49 * math.cos(math.radians(LAT0))
KZ = 110940.0
XR, ZR = (-1200, 2700), (-2400, 3800)


def first_poslist(building, tag):
    for el in building.iter(BLDG + tag):
        for pl in el.iter(GML + "posList"):
            if pl.text and pl.text.strip():
                return pl.text
    return None


def convert_building(b):
    hel = b.find(BLDG + "measuredHeight")
    if hel is None or not (hel.text or "").strip():
        return None
    try:
        h = float(hel.text)
    except ValueError:
        return None
    if h <= 0:
        return None
    text = first_poslist(b, "lod0RoofEdge") or first_poslist(b, "lod0FootPrint")
    if not text:
        return None
    v = [float(t) for t in text.split()]
    pts = [((v[i + 1] - LON0) * KX, (v[i] - LAT0) * KZ) for i in range(0, len(v) - 2, 3)]
    if len(pts) > 1 and abs(pts[0][0] - pts[-1][0]) < 1e-6 and abs(pts[0][1] - pts[-1][1]) < 1e-6:
        pts.pop()
    if len(pts) < 3:
        return None
    cx = sum(p[0] for p in pts) / len(pts)
    cz = sum(p[1] for p in pts) / len(pts)
    if not (XR[0] <= cx <= XR[1] and ZR[0] <= cz <= ZR[1]):
        return None
    out = [round(h, 1)]
    for x, z in pts:
        out += [round(x, 1), round(z, 1)]
    return out


def gml_files(src):
    if os.path.isfile(src):
        yield src
        return
    for root, _, files in os.walk(src):
        for f in sorted(files):
            if f.endswith(".gml"):
                yield os.path.join(root, f)


def main():
    if len(sys.argv) != 3:
        print(__doc__)
        sys.exit(2)
    src, dst = sys.argv[1], sys.argv[2]
    out, nfiles, seen = [], 0, 0
    for path in gml_files(src):
        nfiles += 1
        for _, el in ET.iterparse(path, events=("end",)):
            if el.tag == BLDG + "Building":
                seen += 1
                r = convert_building(el)
                if r:
                    out.append(r)
                el.clear()
        print(f"\r{nfiles} files, {seen} buildings, kept {len(out)}", end="", file=sys.stderr)
    print(file=sys.stderr)
    doc = {
        "origin": [LAT0, LON0],
        "crs": "local m: x=east z=north",
        "source": "PLATEAU 2025 13113 bldg (lod0 roof edge + measuredHeight)",
        "b": out,
    }
    os.makedirs(os.path.dirname(os.path.abspath(dst)), exist_ok=True)
    with open(dst, "w", encoding="utf-8") as f:
        json.dump(doc, f, separators=(",", ":"))
    hs = [b[0] for b in out]
    stats = " · ".join(f"≥{t}m {sum(h >= t for h in hs)}" for t in (20, 40, 60, 100, 140))
    print(f"{len(out)} buildings → {dst} ({os.path.getsize(dst) / 1e6:.1f} MB)  {stats}", file=sys.stderr)


if __name__ == "__main__":
    main()
