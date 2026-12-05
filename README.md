# KŪRO 空路 — Event-driven timetable compiler for fixed, subway-grade drone airspaces

Tokyo's subway runs thousands of trains a day with zero collisions. It does this with fixed tracks, grade-separated crossings, through-service between operators, block signalling and a timetable. When something happens, the tracks do not change. Only the timetable does.

KŪRO brings that model to urban drone traffic. The airspace (lines, altitude layers, crossings) is verified once and then frozen. When a disaster, a big event or a demand spike hits, KŪRO recompiles **only the timetable** (headways, departures, extra or cancelled trips) and ships a new, verified schedule within minutes.

Built at c0mpiled-15 (Shibuya, 2026-12-05) by 優矢, gaku and てった. Target RFS: **AI for Local Governments**. City governments (B2G) and UTM operators (B2B) are the buyers. We do not run deliveries ourselves.

The current five-stage business story and its evidence are in [PITCH.md](./PITCH.md).

## Current road-airspace study

The latest Shibuya study covers 54.75 km² on a 25 m airspace grid and proposes 120 demand-proxy port sites. The 3D road-overhead planner produced 4,971 connected routes from 7,140 unordered port pairs; all 4,971 passed an independent continuous-geometry audit. Existing 40 port IDs and coordinates are preserved. These are planning candidates, not approved flights or verified landing sites.

Run `npm run dev` and open `http://localhost:5173/?net=roads` to inspect the latest routes. The standalone, offline [Claude Artifact HTML](./app/public/airspace-expanded/kuro-claude-artifact.html) includes the 60/100/140 m mesh, ports and routes. See [expanded data and validation](./app/public/airspace-expanded/README.md) for inputs and caveats. Add `&airspaceData=original` to the viewer URL to compare the earlier 40-port study.

For a video of the latest road study, use the viewer's road mode and select a route such as `RAMP140-P01-P03` to show a road-following climb and descent. The 8-station G/F/T/H network generated from `SPEC.md` is a separate factory demo with assumed station positions. `airspace-expanded` routes are planning candidates in the viewer; the timetable engine does not yet ingest them. The factory demo remains reproducible with `npm run build`, `npm test`, and `npm run demo` (the visual gate reports SKIP when its API key is unavailable).

## How it works: a factory, not an app

A human edits one file, `SPEC.md`. The factory does the rest.

```
SPEC.md ──▶ generate ──▶ physics gate ──▶ visual gate ──▶ SHIP
              ▲              │ FAIL            │ FAIL
              └── feedback.md ◀─────────────────┘   (up to 3 runs)
```

1. **Generate** (`engine/`): builds routes and a timetable from the SPEC. Routes detour around buildings and no-fly zones on fixed altitude layers. The timetable adds slack so the slowest drone in a ±30% gust still arrives on time.
2. **Physics gate** (`factory/physics_gate.mjs`): samples every drone position over time and checks every pair. It finds near misses (under 50 m horizontal *and* under 30 m vertical), building clearance under 30 m, no-fly zone entries and layer drift. It needs no AI and is deterministic.
3. **Visual gate** (`factory/visual_judge.mjs`): renders the 3D scene from three cameras with Playwright, and a vision model scores whether the crossings and clearances are visible and the UI is readable.
4. **Self-repair** (`factory/generate.sh`): on FAIL, the top violations and their hints go into `feedback.md`. A generator agent (`claude -p`) fixes `engine/overrides.json`. It may change the timetable, never the airspace, never the SPEC and never the gates. Without the agent, a deterministic repair lengthens the headway.
5. Every step is logged as one line in `factory/logs/timeline.log`, which the dashboard streams live.

Same SPEC + same seed means the same result, every time.

## The demo (reproducible)

```bash
npm install
npm run demo:reset      # rush line commented out, overrides cleared, timeline empty
npm run demo            # normal day: run-1 PASS → SHIP
```

Now uncomment `rush_hour_drones: 50` in `SPEC.md` and run `npm run demo` again:

```
run-1 generate built 89 trips · 78 drones · headway 120s (SPEC)
run-1 physics FAIL 6 violations          ← trailing drones catch up in a gust
run-1 feedback sent back to generator: near_miss×6
run-2 repair headway 120s → 180s to clear 6 near misses (timetable only, airspace unchanged)
run-2 physics PASS 0 violations
run-2 SHIP headway 180s
```

`npm run demo` uses the deterministic repair so every take is identical. `npm run factory` (`KURO_GEN=claude`) lets the Claude agent do the repair instead.

## Run it

```bash
npm run build     # SPEC.md → app/public/network.json
npm test          # node --test
npm run factory   # the full loop
npm run dev       # 3D viewer + control dashboard (http://localhost:5173/?cam=iso)
```

Node 22+. The visual gate needs `ANTHROPIC_API_KEY`. Without it, the visual gate reports SKIP and the factory still runs.

## Repository

| Path | What | Owner |
|---|---|---|
| `SPEC.md` | The only human input (machines read only the `yaml kuro` block) | 優矢 |
| `engine/` | SPEC loader, router, trajectory (`positionAt`), timetable, `network.json` | gaku |
| `factory/` | Orchestrator, generator, feedback and repair (優矢) · physics gate (gaku) · visual gate (てった) | all |
| `tests/` | Verification tests generated from the SPEC | gaku |
| `app/` | Vite + Three.js viewer: PLATEAU 3D buildings of Shibuya, lines, drones, timeline | てった |

Coordinates are metres from Shibuya Station (x = east, z = north, y = altitude). Express layers fly at 100 m and 140 m, local lines at 60 m, all under the 150 m limit of Japan's Civil Aeronautics Act. 3D building data comes from Project PLATEAU (MLIT).

## Not in scope today

Real-time re-planning after a drone failure, live map ingestion, authentication and hosting.
