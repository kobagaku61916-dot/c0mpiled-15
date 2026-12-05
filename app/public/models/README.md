# DJI Matrice 400 display geometry

`drone.glb` is tessellated from DJI's **Matrice 400 - 3D Model** STEP, listed on the [official downloads page](https://enterprise.dji.com/matrice-400/downloads) with publication date 2025-06-12. Source checked 2026-12-05.

- Source: https://dl.djicdn.com/downloads/Matrice_400/DJI_Matrice_400_3D_Model.stp
- Source size: 164,495,496 bytes; the STEP is not stored in this repository.
- SHA-256: `1986e70924a3a8589be30d835c15c1883efca0645252785b48bc726636366f9f`
- Display GLB: 2,510,724 bytes, one mesh, 100,000 triangles, 54,554 vertices. Display bounds after simplification: approximately 1.494 × 0.483 × 0.938 m (X × Y × Z); these are the supplied pose's geometry bounds, not the manufacturer's operating envelope.
- Geometry belongs to its original rights holders; no new license is asserted for DJI's model.

Rebuild from the repository root (Python with `cadquery-ocp==8.0.1.1.0`, `fast-simplification==0.2.0` and `numpy`):

```powershell
curl.exe -L "https://dl.djicdn.com/downloads/Matrice_400/DJI_Matrice_400_3D_Model.stp" -o "$env:TEMP/DJI_Matrice_400_3D_Model.stp"
python app/scripts/convert_matrice400.py "$env:TEMP/DJI_Matrice_400_3D_Model.stp"
```

Conversion tessellates CAD surfaces at 2 mm chord deflection and 0.35 rad angular tolerance, joins shared face-boundary vertices, simplifies toward 100,000 triangles, combines them into one mesh, changes millimetres to metres, and centres the geometry. This STEP already uses Y-up, which is retained. The result is an approximation for display, not a precision CAD replacement. It uses a neutral grey material; STEP materials, textures, assembly semantics and animations are not retained. Propellers and movable parts are represented only where included in the supplied STEP, at its fixed pose; no invented propellers or rotor animation are added. The viewer recognizes this source and preserves the model's metre dimensions, while the existing main view enlarges distant aircraft for visibility. These enlarged display sizes are not physical clearance envelopes or a statement about aircraft suitability for these routes.

With `npm run dev` running, `node app/scripts/matrice400_smoke.mjs` checks the application loader and writes an inspection screenshot to the system temporary directory.
