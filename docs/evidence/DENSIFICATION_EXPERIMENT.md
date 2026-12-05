# Densification experiment: 162 ports and 10,032 primary candidates

Observed on 2026-12-05 in **`experiment/double-road-routes`**. This is a separate experiment; it does not authorize a change to `main` or a real flight. The change adds candidate endpoints inside the existing mapped network. It does not expand the geographic footprint, weaken obstacle clearances or establish more simultaneous aircraft capacity.

## What changed, and why

The objective was to exceed twice the previous primary-route count while preserving existing sites and paths. The experiment retains the 120 prior port IDs, site/attachment coordinates and all 7,140 prior pair outcomes, including 4,971 successful paths. It adds 42 proxy-selected sites, targeting 142 candidates in the principal connected component. [Preserved seed ports](../../app/public/airspace-expanded/seed-road-ports-120.json), [current settings](../../app/public/airspace-expanded/road-ports.json), [selection provenance](../../app/public/airspace-expanded/road-ports.provenance.json).

The main-component selection spacing changes from 50 m to **25 m for added port placements**; other-component spacing remains 180 m. This is not an aircraft separation threshold or a promise that every retained seed pair meets that spacing. The routing grid remains 5 m, horizontal envelope 2 m, building clearance 5 m and study levels 60/100/140 m. These remain design assumptions, not certified operational limits.

The building-use/size demand proxy and connected-component quota favor producing connected examples. No observed order dataset establishes that 162 is an optimal number of landing sites. [Selection rationale and parameters](ROUTE_DECISIONS.md).

| Quantity | Preserved 120-port baseline | Dense experiment |
|---|---:|---:|
| Candidate sites | 120 | 162 |
| Sites in main component | 100 | 142 |
| Sites in second component | 7 | 7 |
| Singleton sites | 13 | 13 |
| Unordered pair requests | 7,140 | 13,041 |
| Successful primary candidates | 4,971 | 10,032 |
| Disconnected requests retained | 2,169 | 3,009 |
| Model-clear site connectors | 117 | 159 |

Calculations: `162*161/2 = 13,041`; `142*141/2 + 7*6/2 = 10,032`. There are 5,061 additional successes, and `10,032 > 2*4,971`. These are directed requests stored once per unordered pair, not round trips, disjoint physical corridors, customers or concurrent aircraft.

Incremental primary-route generation was observed at **92.9 seconds**, reusing the 7,140 original outcomes. This is a local processing observation, not a full-pipeline benchmark, guaranteed service time or evidence about another machine's performance.

## Scope of geometry and mode data

The [primary-route audit](../../app/public/airspace-expanded/road-routes-validation.json) covers all 10,032 successful port-pair candidates and checks 23,045 distinct segments across its audit scope. There is also one separate synthetic demonstration, so a viewer can report 10,033 successful routes while the primary pair count is 10,032. The [port audit](../../app/public/airspace-expanded/road-ports-validation.json) reports PASS for 162 endpoints and confirms 162 selected source buildings.

The [connector screen](../../app/public/airspace-expanded/road-site-connectors.json) reports 159 `model_clear_candidate` results and three `MODEL_OBSTACLE_AT_SITE_CLEARANCE` failures. This screen does not validate rooftop launch/landing, ownership, actual terrain, wires, aircraft dynamics or permission. The timetable still begins at the aerial road attachment rather than the building site.

**The fixed-level and ramp datasets still describe the original 120-port subset:** 14,506 fixed-level successes and 4,127 ramp successes. They were not regenerated for the 42 additions. Their source hashes identify the earlier port/primary inputs and are not a complete hash match to the dense bundle. The original paths remain available for ID-based references, but that does not extend their audits to new pairs. Regenerate and validate a coherent bundle before claiming dense fixed/ramp coverage.

The offline HTML includes the updated 162 sites, 10,032 primary candidates, connector screen and mesh; its fixed/ramp modes retain the baseline subset. The historical 96.543% bend reduction in `road-smoothing-comparison.json` also concerns only the original 4,971 primary routes.

## Observed checks

These are local implementation observations, not flight certification or a performance SLA.

| Check | Observed result and evidence |
|---|---|
| Port geometry/source audit | PASS, 162 sites / 162 source buildings. [Saved report](../../app/public/airspace-expanded/road-ports-validation.json) |
| Primary route audit | `pass_with_unresolved_real_world_conditions`; 10,032/10,032 generated pair geometries validated; 23,045 distinct segments. [Saved report](../../app/public/airspace-expanded/road-routes-validation.json) |
| Connector screening | 159 model-clear / 162; three explicit obstacle-at-clearance failures. [Screen output](../../app/public/airspace-expanded/road-site-connectors.json) |
| `npm run build` | PASS; generated 13 synthetic trips. The loaded OD graph has 68,745 nodes and 78,202 usable edges. [Network snapshot](../../app/public/network.json) |
| `npm run demo` | SHIP on run 1, 13 trips, physics PASS with zero detected violations, visual SKIP. SPEC nominal headway 120 s; overrides remain empty |
| `npm run physics` | PASS on the generated dense snapshot |
| `npm test` | 28/28 passed after CPU-heavy work stopped; the reported complete run took about 6.4 s. Earlier concurrent runs exceeded the existing 3,000 ms timing assertion. This pass is not a guaranteed 3 s planning benchmark |
| `node --test --test-concurrency=1 tests/*.test.mjs` | 28/28 passed in a separate serialized run |
| `node app/scripts/road_routes_smoke.mjs` | PASS: 50 visible of 10,033 successful routes including the demonstration; 162 ports |
| Offline artifact smoke | PASS using the expanded HTML: 10,032 primary candidates, 162 ports, 159 model-clear connectors; fixed/ramp modes cover the baseline subset |

The local timeline records the new run independently of the historical two-run repair:

```text
[20:14:30] run-1 generate built 13 trips · 13 drones · headway 120s (SPEC)
[20:14:31] run-1 physics PASS 0 violations (70ms)
[20:14:32] run-1 visual SKIP (1ms)
[20:14:32] run-1 SHIP headway 120s (SPEC) · some gates skipped
```

This scenario did not need repair. The earlier [smoothing integration record](../../app/public/airspace-expanded/road-smoothing-integration.json) describes the 120-port baseline that went from two near misses to zero on its second run; it is not the current dense result. Physics uses discrete samples, and visual SKIP means that gate was not completed.

Recorded SHA-256 fingerprints:

| File | SHA-256 |
|---|---|
| `road-ports.json` | `57fc9ced5b4a29d9309e25d76f7a56e5a51a057d5f706a7beb2fcf7d2c5b166a` |
| `road-routes.json` | `20c0223a6cc8946c677a19ec7730fffa3ac63253ec3746284625a2f134b3634c` |
| `app/public/network.json` | `5d09889b9ec4c45d6aed528601e4a3515a528f89a961c9783c1758590132678f` |

Recount the current saved candidates without regeneration:

```powershell
python app/scripts/audit_route_evidence.py
```

The saved `route-counts.json` and `grid-study.json` in this evidence directory remain historical 120-port snapshots. See [dataset regeneration](../../app/public/airspace-expanded/README.md) before running commands that overwrite generated files. For the offline check in PowerShell:

```powershell
$env:KURO_ARTIFACT_PATH = (Resolve-Path 'app/public/airspace-expanded/kuro-claude-artifact.html').Path
node app/scripts/claude_artifact_smoke.mjs
```

The next decision is whether additional candidate sites serve observed demand and can become usable ports. More geometry alone does not establish that business case. Terrain, legal notices, aircraft limits, landing access and final assembled trajectories remain separate verification work.
