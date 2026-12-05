# Architecture

KŪRO currently has two workflows. They share a viewer, but use different inputs and validation boundaries.

## Timetable factory

```text
SPEC.md + engine/overrides.json
  → engine/build.mjs
  → app/public/network.json
  → factory/physics_gate.mjs + factory/visual_judge.mjs
  → output, or feedback and another generation pass
```

- `engine/spec.mjs` reads the fenced YAML block in SPEC.
- `engine/router.mjs` generates tracks around the demo's modeled obstacles.
- `engine/timetable.mjs` plans departures and reservations.
- `engine/trajectory.mjs` provides positions to both the viewer and physics gate.
- `factory/orchestrator.sh` runs up to three generation/check passes.
- `npm run demo` selects deterministic repair; the agent-backed factory uses the configured generator.

The physics gate samples positions every 0.5 seconds and checks separation, building clearance, prohibited zones and layer consistency under the SPEC model. Its station-zone exclusions and thresholds are part of that model, not certification rules. The visual gate checks rendered views when configured; SKIP is recorded explicitly.

Scheduling repair operates on the demo network. Changing SPEC can also change generated routes; the fixed-corridor objective does not mean the build ignores spatial inputs.

## Road-overhead study

```text
PLATEAU + reference-zone inputs
  → analysis grid and road graph
  → candidate sites and road attachment points
  → primary / fixed-altitude / sloped route candidates
  → geometry audits
  → viewer, standalone HTML and recorded video
```

Published inputs, provenance and outputs are in [airspace-expanded](../app/public/airspace-expanded/README.md). The original study is retained for comparison.

A candidate building site and its road-overhead attachment point are separate coordinates. A successful connection between attachment points does not establish a takeoff or landing connection to the building.

## Integration boundary

The timetable engine does not ingest the road-study JSON. Its 8-station G/F/T/H network and the 120-site road study must not be presented as one validated operating system.

Connecting them requires an explicit mapping of ports, route sections and shared resources into scheduling inputs, followed by timetable and conflict validation. The road geometry audits alone do not establish throughput or simultaneous operation.

## Coordinates and display

The local frame uses metres from the Shibuya reference origin: x east, z north, y altitude. The Three.js display maps this to `(x, y, -z)`. The study assumes a flat ground reference; y is not a verified terrain-relative altitude.

The Matrice 400 GLB is display geometry. Aircraft may be enlarged for visibility, including in the recorded tour. Display size must not be used as a physical clearance envelope.
