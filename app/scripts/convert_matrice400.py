"""Tessellate DJI's official Matrice 400 STEP into the viewer's single-mesh GLB.

Requires cadquery-ocp==8.0.1.1.0, fast-simplification==0.2.0 and numpy.
Source STEP is intentionally not vendored.
Usage: python app/scripts/convert_matrice400.py INPUT.stp [--output OUTPUT.glb]
"""
import argparse
import hashlib
import json
import struct
from pathlib import Path

import numpy as np
import fast_simplification
from OCP.STEPControl import STEPControl_Reader
from OCP.BRepMesh import BRepMesh_IncrementalMesh
from OCP.BRep import BRep_Tool
from OCP.TopExp import TopExp_Explorer
from OCP.TopAbs import TopAbs_FACE, TopAbs_REVERSED
from OCP.TopoDS import TopoDS
from OCP.TopLoc import TopLoc_Location
from OCP.IFSelect import IFSelect_RetDone

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('input', type=Path)
parser.add_argument('--output', type=Path, default=Path('app/public/models/drone.glb'))
args = parser.parse_args()
print('Importing official STEP...', flush=True)
reader = STEPControl_Reader()
if reader.ReadFile(str(args.input.resolve())) != IFSelect_RetDone:
    raise RuntimeError('Unable to read official STEP')
reader.TransferRoots()
shape = reader.OneShape()
print('Tessellating surfaces...', flush=True)
# Absolute 2 mm chord deflection, 0.35 rad angular tolerance; display geometry.
BRepMesh_IncrementalMesh(shape, 2.0, False, 0.35, True).Perform()
explorer = TopExp_Explorer(shape, TopAbs_FACE)
vertices, faces = [], []
while explorer.More():
    face = TopoDS.Face(explorer.Current())
    location = TopLoc_Location()
    mesh = BRep_Tool.Triangulation_s(face, location)
    if mesh is not None:
        offset = len(vertices)
        transform = location.Transformation()
        for i in range(1, mesh.NbNodes() + 1):
            point = mesh.Node(i).Transformed(transform)
            vertices.append([point.X(), point.Y(), point.Z()])
        for i in range(1, mesh.NbTriangles() + 1):
            a, b, c = mesh.Triangle(i).Get()
            if face.Orientation() == TopAbs_REVERSED:
                b, c = c, b
            faces.append([offset + a - 1, offset + b - 1, offset + c - 1])
    explorer.Next()
positions = np.asarray(vertices, dtype=np.float64)
triangles = np.asarray(faces, dtype=np.int32)
print(f'Tessellated {len(triangles)} triangles; simplifying display mesh...', flush=True)
# Stitch shared CAD face boundaries before simplification: treating each face as
# an isolated patch would remove narrow surfaces and leave visible cracks.
_, unique_ids, welded = np.unique(np.round(positions, 5), axis=0, return_index=True, return_inverse=True)
positions = positions[unique_ids]
triangles = welded[triangles]
if len(triangles) > 100000:
    positions, triangles = fast_simplification.simplify(positions, triangles, target_count=100000)
# This DJI STEP already uses Y-up. Preserve axes; millimetres -> metres.
positions *= 0.001
positions -= (positions.min(axis=0) + positions.max(axis=0)) / 2
used, inverse = np.unique(triangles, return_inverse=True)
positions = positions[used].astype('<f4')
triangles = inverse.reshape(-1, 3).astype('<u4')
normals = np.zeros_like(positions)
face_normals = np.cross(positions[triangles[:, 1]] - positions[triangles[:, 0]], positions[triangles[:, 2]] - positions[triangles[:, 0]])
for corner in range(3):
    np.add.at(normals, triangles[:, corner], face_normals)
normals /= np.maximum(np.linalg.norm(normals, axis=1, keepdims=True), 1e-20)
chunks = [positions.tobytes(), normals.astype('<f4').tobytes(), triangles.tobytes()]
views, offset = [], 0
for chunk, target in zip(chunks, [34962, 34962, 34963]):
    views.append({'buffer': 0, 'byteOffset': offset, 'byteLength': len(chunk), 'target': target})
    offset += len(chunk)
source = 'https://dl.djicdn.com/downloads/Matrice_400/DJI_Matrice_400_3D_Model.stp'
document = {
    'asset': {'version': '2.0', 'generator': 'KURO official DJI STEP tessellation / Open CASCADE 8', 'extras': {'source': source, 'source_sha256': hashlib.sha256(args.input.read_bytes()).hexdigest(), 'units': 'metres', 'display_material': 'neutral grey; not original CAD materials', 'tessellation_deflection_mm': 2, 'simplification_target_triangles': 100000}},
    'scene': 0, 'scenes': [{'nodes': [0]}],
    'nodes': [{'name': 'DJI Matrice 400 — official STEP geometry', 'mesh': 0}],
    'meshes': [{'primitives': [{'attributes': {'POSITION': 0, 'NORMAL': 1}, 'indices': 2, 'material': 0}]}],
    'materials': [{'name': 'Neutral CAD display', 'doubleSided': True, 'pbrMetallicRoughness': {'baseColorFactor': [0.28, 0.30, 0.33, 1], 'metallicFactor': 0.15, 'roughnessFactor': 0.65}}],
    'buffers': [{'byteLength': offset}], 'bufferViews': views,
    'accessors': [
        {'bufferView': 0, 'componentType': 5126, 'count': len(positions), 'type': 'VEC3', 'min': positions.min(axis=0).tolist(), 'max': positions.max(axis=0).tolist()},
        {'bufferView': 1, 'componentType': 5126, 'count': len(positions), 'type': 'VEC3'},
        {'bufferView': 2, 'componentType': 5125, 'count': triangles.size, 'type': 'SCALAR'},
    ],
}
encoded = json.dumps(document, separators=(',', ':')).encode()
encoded += b' ' * (-len(encoded) % 4)
binary = b''.join(chunks)
binary += b'\0' * (-len(binary) % 4)
glb = struct.pack('<III', 0x46546C67, 2, 28 + len(encoded) + len(binary)) + struct.pack('<II', len(encoded), 0x4E4F534A) + encoded + struct.pack('<II', len(binary), 0x004E4942) + binary
args.output.parent.mkdir(parents=True, exist_ok=True)
args.output.write_bytes(glb)
print(json.dumps({'output': str(args.output), 'vertices': len(positions), 'triangles': len(triangles), 'bytes': len(glb), 'bounds_m': [positions.min(axis=0).tolist(), positions.max(axis=0).tolist()]}), flush=True)
