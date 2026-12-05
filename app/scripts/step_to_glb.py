"""Convert the Matrice 400 STEP assembly to a lightweight, metre-scale GLB.

The source uses millimetres, +Y up and +Z forward. FL/FR and RL/RR arm
positions establish the forward axis. The GLB uses +X forward.

Install: pip install cadquery-ocp trimesh numpy fast-simplification
Run: python app/scripts/step_to_glb.py INPUT.stp app/public/models/drone.glb
"""

from __future__ import annotations

import argparse
from pathlib import Path

import numpy as np
import trimesh
from OCP.BRep import BRep_Tool
from OCP.BRepMesh import BRepMesh_IncrementalMesh
from OCP.STEPCAFControl import STEPCAFControl_Reader
from OCP.TCollection import TCollection_ExtendedString
from OCP.TDataStd import TDataStd_Name
from OCP.TDF import TDF_LabelSequence
from OCP.TDocStd import TDocStd_Document
from OCP.TopAbs import TopAbs_FACE, TopAbs_REVERSED
from OCP.TopExp import TopExp_Explorer
from OCP.TopLoc import TopLoc_Location
from OCP.TopoDS import TopoDS
from OCP.XCAFDoc import XCAFDoc_DocumentTool, XCAFDoc_ShapeTool

MAX_TRIANGLES = 15_000
MAX_BYTES = 1_000_000

# Leaf products avoid repeated nested assemblies and tiny fasteners.
PARTS = {
    "02_PM440_MAINBODY_SHELL_ASM_5_1": ("body", 2900),
    "02_PM440_TAILSHELL_ASM_7_1": ("body", 1200),
    "02_PM440_BATTERY_SHELL_ASM_6_1": ("body", 1400),
    "02_PM440_TOU_SHELL_ASM_8_1": ("body", 900),
    "PM440_FL_ARM_BASE_ASM_4_1": ("arms", 650),
    "PM440_FR_ARM_BASE_ASM_2_1": ("arms", 650),
    "PM440_RL_ARM_BASE_ASM_2_1": ("arms", 650),
    "PM440_RR_ARM_BASE_ASM_2_1": ("arms", 650),
    "02_PM440_LANDING_L_ASM_4_1": ("arms", 600),
    "02_PM440_LANDING_R_ASM_4_1": ("arms", 600),
}


def name_of(label) -> str:
    attr = TDataStd_Name()
    if label.FindAttribute(TDataStd_Name.GetID_s(), attr):
        return attr.Get().ToExtString()
    return ""


def xyz_m(points_mm: np.ndarray) -> np.ndarray:
    """STEP (X right, Y up, Z front) to glTF (+X front, +Y up)."""
    return points_mm[:, [2, 1, 0]] * np.array([0.001, 0.001, -0.001])


def mesh_shape(shape, target_faces: int) -> trimesh.Trimesh:
    BRepMesh_IncrementalMesh(shape, 9.0, False, 0.8, False)
    vertices, faces = [], []
    explorer = TopExp_Explorer(shape, TopAbs_FACE)
    while explorer.More():
        face = TopoDS.Face_s(explorer.Current())
        location = TopLoc_Location()
        triangles = BRep_Tool.Triangulation_s(face, location)
        if triangles and triangles.NbTriangles():
            offset = len(vertices)
            transform = location.Transformation()
            for i in range(1, triangles.NbNodes() + 1):
                point = triangles.Node(i).Transformed(transform)
                vertices.append((point.X(), point.Y(), point.Z()))
            reverse = face.Orientation() == TopAbs_REVERSED
            for i in range(1, triangles.NbTriangles() + 1):
                a, b, c = triangles.Triangle(i).Get()
                faces.append((offset+a-1, offset+c-1, offset+b-1)
                             if reverse else (offset+a-1, offset+b-1, offset+c-1))
        explorer.Next()
    if not faces:
        raise ValueError("Selected STEP part has no triangles")
    mesh = trimesh.Trimesh(vertices=xyz_m(np.asarray(vertices)), faces=faces, process=True)
    if len(mesh.faces) > target_faces:
        mesh = mesh.simplify_quadric_decimation(face_count=target_faces)
    if len(mesh.faces) > target_faces:
        mesh = mesh.convex_hull
        if len(mesh.faces) > target_faces:
            mesh = mesh.simplify_quadric_decimation(face_count=target_faces)
    return mesh


def rod(a_mm, b_mm, radius_mm=15):
    a, b = xyz_m(np.asarray([a_mm, b_mm], dtype=float))
    return trimesh.creation.cylinder(radius=radius_mm/1000, segment=[a, b], sections=10)


def make_proxy_parts():
    """Replace intricate folding arm parts and propellers with simple geometry."""
    arms, props = [], []
    turn = trimesh.transformations.rotation_matrix(np.pi/2, [1, 0, 0])
    for side in (-1, 1):
        for front in (-1, 1):
            start = [side*100, 65 if front == 1 else 160, 245 if front == 1 else -90]
            motor = [side*490, 70 if front == 1 else 165, 415 if front == 1 else -415]
            arms.append(rod(start, motor))
            hub = xyz_m(np.asarray([motor], dtype=float))[0]
            cylinder = trimesh.creation.cylinder(radius=0.038, height=0.042, sections=16)
            cylinder.apply_transform(turn)
            cylinder.apply_translation(hub)
            arms.append(cylinder)
            disc = trimesh.creation.cylinder(radius=0.17, height=0.003, sections=28)
            disc.apply_transform(turn)
            disc.apply_translation(hub + [0, 0.023, 0])
            props.append(disc)
    for side in (-1, 1):
        x = side * 105
        arms.extend([
            rod([x, 30, 150], [x, -130, 150], 11),
            rod([x, 30, -100], [x, -130, -100], 11),
            rod([x, -130, -210], [x, -130, 240], 13),
        ])
    return trimesh.util.concatenate(arms), trimesh.util.concatenate(props)


def read_parts(path: Path):
    reader = STEPCAFControl_Reader()
    print("Reading STEP...", flush=True)
    if reader.ReadFile(str(path)) != 1:
        raise RuntimeError(f"Could not read {path}")
    doc = TDocStd_Document(TCollection_ExtendedString("drone"))
    print("Transferring assembly...", flush=True)
    if not reader.Transfer(doc):
        raise RuntimeError("STEP transfer failed")
    tool = XCAFDoc_DocumentTool.ShapeTool_s(doc.Main())
    labels = TDF_LabelSequence()
    tool.GetShapes(labels)
    result = {}
    for i in range(1, labels.Length()+1):
        label = labels.Value(i)
        name = name_of(label)
        if name in PARTS:
            result[name] = XCAFDoc_ShapeTool.GetShape_s(label)
    missing = PARTS.keys() - result.keys()
    if missing:
        raise RuntimeError(f"Missing STEP parts: {sorted(missing)}")
    return doc, result  # Retain the document while its shapes are meshed.


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    doc, shapes = read_parts(args.input)
    groups = {"body": [], "arms": [], "propellers": []}
    for name, (group, budget) in PARTS.items():
        print(f"Meshing {name}...", flush=True)
        try:
            mesh = mesh_shape(shapes[name], budget)
            groups[group].append(mesh)
            print(f"  {len(mesh.faces)} triangles", flush=True)
        except ValueError as error:
            print(f"  skipped: {error}", flush=True)
    rods, discs = make_proxy_parts()
    groups["arms"].append(rods)
    groups["propellers"].append(discs)
    groups = {key: trimesh.util.concatenate(value) for key, value in groups.items()}
    lo = np.min([mesh.bounds[0] for mesh in groups.values()], axis=0)
    hi = np.max([mesh.bounds[1] for mesh in groups.values()], axis=0)
    centre = (lo+hi)/2
    materials = {
        "body": (0.63, 0.67, 0.71, 1.0),
        "arms": (0.18, 0.21, 0.24, 1.0),
        "propellers": (0.07, 0.08, 0.09, 1.0),
    }
    scene = trimesh.Scene()
    total = 0
    for name, mesh in groups.items():
        mesh.apply_translation(-centre)
        mesh.visual = trimesh.visual.TextureVisuals(material=trimesh.visual.material.PBRMaterial(
            baseColorFactor=materials[name], metallicFactor=0.2, roughnessFactor=0.68))
        scene.add_geometry(mesh, geom_name=name)
        total += len(mesh.faces)
    if total > MAX_TRIANGLES:
        raise RuntimeError(f"Triangle limit exceeded: {total}")
    data = scene.export(file_type="glb")
    if len(data) > MAX_BYTES:
        raise RuntimeError(f"File size limit exceeded: {len(data)} bytes")
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_bytes(data)
    print(f"Saved {args.output}: {total} triangles, {len(data)} bytes, "
          f"bounds {(lo-centre).round(4).tolist()} to {(hi-centre).round(4).tolist()} m")


if __name__ == "__main__":
    main()
