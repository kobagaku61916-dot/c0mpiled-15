# Published data and artifacts

## Which dataset should I use?

| Location | Role | Viewer |
| --- | --- | --- |
| [airspace-expanded/](../app/public/airspace-expanded/README.md) | **Current road study** with 120 candidate sites | `/?net=roads&airspaceData=expanded` |
| [airspace/](../app/public/airspace/README.md) | Earlier 40-site comparison study | `/?net=roads&airspaceData=original` |
| [network.json](../app/public/network.json) | Generated SPEC scheduling demo | `/?cam=iso` |
| [aco/](../app/public/aco/) | Separate conceptual network, outside the factory physics gate | `/?net=aco` |

All viewer URLs are relative to the local Vite server. The expanded study's mesh can also be viewed with `/?net=airspace&airspaceData=expanded`.

## Current road study files

All files below live in [app/public/airspace-expanded/](../app/public/airspace-expanded/).

| Files | Meaning |
| --- | --- |
| `road-ports.json`, `road-ports.geojson` | Candidate building sites and road attachment coordinates |
| `road-routes.json`, `road-routes.geojson` | Primary paths; distinguish port pairs from station requests and the synthetic demonstration |
| `road-route-altitudes.json` | Fixed-altitude alternatives, including references to primary geometry |
| `road-route-ramps.json` | Road-following sloped alternatives; preserves original attachment endpoints |
| `road-route-ramps-prototype*.json` | Initial three-route prototype and its audit, retained as a development record |
| `*-validation.json`, `*-independent-validation.json` | Audit outputs; consult the corresponding generator/audit documentation for scope |
| `manifest.json`, `*.bin`, `mesh-*.geojson` | Airspace grid and display layers |
| `expanded-region.json`, `*.provenance.json` | Input references, bounds, source timestamps and hashes |
| `kuro-claude-artifact.html` | Offline viewer with mesh and all six route modes |

A route with `status: success` satisfies the study's geometric checks. It is not an approved flight, an operational port or a capacity guarantee. Counts by altitude are overlapping alternatives.

For the model assumptions and reproducible generation commands, use the [dataset README](../app/public/airspace-expanded/README.md). Audits do not cover all terrain, wires, trees, wind, aircraft dynamics, permissions or simultaneous traffic.

## Presentation assets

- [Video](../app/public/videos/README.md): the published road-study MP4, recording instructions and input hashes.
- [Aircraft model](../app/public/models/README.md): official DJI STEP source and the derived display GLB. The raw STEP is downloaded separately.
- [Offline HTML](../app/public/airspace-expanded/kuro-claude-artifact.html): download and open locally, or serve through Vite. Updating this file does not update an existing claude.ai Artifact URL.
- [PLATEAU building tiles](../app/public/lod2/manifest.json): viewer assets; the expanded building dataset is cataloged with its study.

## Published files versus working output

Published datasets, provenance, audits, model and final MP4 remain versioned so a clone can display the project without regenerating GIS data.

Temporary exports go to `app/public/export/`. Screenshots and recording attempts go to `factory/logs/`. These are ignored by Git. To publish an approved new asset, copy it deliberately into its published directory and update its README and provenance.

GitHub treats files under `app/public/` as generated artifacts for diff presentation and language statistics; their Markdown documentation stays reviewable. This does not remove files or change their URLs.
