# Can the network gain more routes without weakening its constraints?

**The current experiment more than doubles primary candidates by adding 42 port sites inside an already connected road component: 4,971 -> 10,032 successful pairs, with 162 total sites.** It retains the original geometry constraints and 5 m grid. This is a port-placement experiment, not proof of increased simultaneous capacity. [Densification results and checks](DENSIFICATION_EXPERIMENT.md).

Date: 2026-12-05. Two different experiments must be kept separate. The current `experiment/double-road-routes` branch updates port/primary-route data while leaving `main` untouched; its 25 m setting concerns added port spacing, not aircraft separation. The earlier read-only grid study below kept the original 120 endpoints and varied only lattice resolution. Its [saved output](grid-study.json) records baseline input hashes and timings. Neither experiment expands source-map coverage. [Route decisions](ROUTE_DECISIONS.md).

## Historical 120-port grid experiment

Both trials used the same source polygons, official zones, building model, 60/100/140 m levels, 2 m horizontal envelope and 5 m vertical clearance. All 120 original attachment coordinates remained exact valid endpoints: no moving a port into a newly reachable region. Only XY lattice spacing changed. Graph edges still receive continuous containment/interference checks from the existing planner.

| Metric | 5 m baseline | 2.5 m experiment |
|---|---:|---:|
| XY lattice points | 27,096 | 108,205 |
| Valid 3D nodes | 61,929 | 247,626 |
| Directed edges | 361,786 | 1,784,230 |
| Active graph components | 1,528 | 1,349 |
| Port groups | 100, 7, thirteen singletons | 100, 10, ten singletons |
| Reachable unordered pairs | 4,971 / 7,140 | 4,995 / 7,140 |
| Unavailable original endpoints | 0 | 0 |
| Local graph-construction time, saved observation | 3.276 s | 10.482 s |

All table values are **calculations/observations**, not external benchmarks. The increase is `4,995 - 4,971 = 24`, or `24 / 4,971 = 0.483%`. The smaller second component grows from seven to ten candidate ports; `C(10,2)-C(7,2)=45-21=24`. There are still 2,145 disconnected requests. Runtime depends on machine/load and excludes full all-pairs path extraction, smoothing, audit and packaging.

This graph has reciprocal connectivity: horizontal edges exist in both directions, and vertical edges exist both ways with different costs. Component membership therefore establishes graph reachability for these endpoints. It does not establish final smoothed candidates, ramp feasibility, dynamics, scheduling, ground risk or permission. Those stages must run before a candidate can replace a released route.

Reproduce from the repository root with the route-planner Python dependencies (`numpy`, `scipy`, `shapely >= 2`, `PyYAML`):

```powershell
python app/scripts/audit_route_evidence.py --grid-study
```

The command prints SHA-256 hashes of the actual input files and library version. It writes nothing unless `--output` is explicitly provided; it never rewrites route datasets. To reproduce this historical table, supply a matched baseline directory with `--data-dir`; the current default directory has 162 endpoints and is not expected to reproduce these 120-port counts. Ordinary recount mode needs only the Python standard library.

## Why a narrow street may be missing

| Stage | What the evidence says | Correct next action |
|---|---|---|
| Source detail | The archive contains 28,544 `Road` objects, but only 3,343 have extracted explicit LOD2 carriageway polygons. A Road object without those polygons can disappear from this routing input | Inspect that street's source GML, LOD coverage and classification; acquire an authoritative detailed boundary or survey. Do not infer that it legally is not a road |
| Classification | Accepted codes already include carriageway, lanes, intersections, transition sections, passing places and service roads. Source counts show `1000` carriageway 3,456 and `1020` carriageway-intersection 1,900. `2000` sidewalk 3,505 is excluded | Determine whether a specific missing feature is genuinely a sidewalk or merely lacks explicit carriageway detail. Narrowness itself is not an exclusion code |
| Structures | Tunnels/underpasses are excluded; bridges/elevated-road heights remain unresolved | Obtain vertical geometry and obstacle evidence; do not treat a plan-view crossing as clear airspace |
| Envelope | Insetting each side by 2 m removes a simple corridor roughly 4 m wide or narrower. Raw union area is 1,202,003.695 m2; after the inset, 676,391.086 m2, before zone/building exclusion | Keep the envelope unless aircraft/position-error evidence supports another value. The removed area is not a legal no-fly-area estimate |
| Grid | Some surviving narrow corridors fall between 5 m lattice lines. The 2.5 m trial confirms that sampling accounts for some lost connections | Evaluate finer/adaptive sampling or geometry-derived connectivity, with the same continuous edge checks |
| Restrictions/obstacles | Official zones and building intersections can still block the link | Verify source accuracy and applicable authorization; do not silently erase constraints |
| Endpoints | Current ports occupy a small subset of graph components | Choose new sites using actual demand and verified connectors, then separately measure coverage and reachability |

Counts of Road objects, TrafficAreas and output polygons refer to different entities. The extracted output has 5,709 polygons; repaired/unioned raw carriageway geometry has 52 polygon components. These 52 are not the 1,528 valid 3D graph components: inset, source shape, grid, zones and buildings can fragment the graph further. Sources: [road provenance](../../app/public/airspace-expanded/roads.provenance.json), [extractor](../../app/scripts/airspace_roads.py), [planner](../../app/scripts/road_routes.py), and the reproducible experiment above.

## Next decisions after densification

Keep `main` unchanged while reviewing the dense experiment. Its 10,032 primary candidates and 159 model-clear connectors have been checked, but fixed-level/ramp files still cover the original 120-port subset. Regenerate and audit those modes before treating new ports as having the same coverage. The old 2.5 m study is a separate opportunity: its 24 recovered baseline pairs were a graph-connectivity result, not additional published smoothed routes. Inspect actual source geometry around disconnected sites with observed demand. Missing source coverage and corridors eliminated by the envelope cannot be fixed by increasing lattice density.

More parallel variants, more altitude candidates and more ports should be reported separately. None is a proxy for simultaneous capacity or revenue. A bigger geographic rectangle also does not add source coverage from adjacent municipalities.
