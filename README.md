# SKYRAIL — Event-driven timetable compiler for fixed, subway-grade drone airspaces

> Codename during the hackathon: KŪRO (空路, "sky road"). The repository, file names and environment variables (`KURO_GEN`) still use `kuro`.

Tokyo's subway runs thousands of trains a day with zero collisions. It does this with fixed tracks, grade-separated crossings, through-service between operators, block signalling and a timetable. When something happens, the tracks do not change. Only the timetable does.

SKYRAIL brings that model to urban drone traffic. The airspace (lines, altitude layers, crossings) is verified once and then frozen. When a disaster, a big event or a demand spike hits, SKYRAIL recompiles **only the timetable** (headways, departures, extra or cancelled trips) and ships a new, verified schedule within minutes.

Built at c0mpiled-15 (Shibuya, 2026-12-05) by 優矢, gaku and てった. Target RFS: **AI for Local Governments**. City governments (B2G) and UTM operators (B2B) are the buyers. We do not run deliveries ourselves.

The current five-stage business story and its evidence are in [PITCH.md](./PITCH.md).

## Current road-airspace study

The latest Shibuya study covers 54.75 km² on a 25 m airspace grid and proposes 120 demand-proxy port sites. The 3D road-overhead planner produced 4,971 connected routes from 7,140 unordered port pairs; all 4,971 passed an independent continuous-geometry audit. Existing 40 port IDs and coordinates are preserved. These are planning candidates, not approved flights or verified landing sites.

Run `npm run dev` and open `http://localhost:5173/?net=roads` to inspect the latest routes. The standalone, offline [Claude Artifact HTML](./app/public/airspace-expanded/kuro-claude-artifact.html) includes the 60/100/140 m mesh, ports and routes. See [expanded data and validation](./app/public/airspace-expanded/README.md) for inputs and caveats. Add `&airspaceData=original` to the viewer URL to compare the earlier 40-port study.

For a video of the latest road study, use the viewer's road mode and select a route such as `RAMP140-P01-P03` to show a road-following climb and descent. The timetable engine now runs on these routes: `engine/od/roads.mjs` turns the 60/100/140 m road-overhead routes and their ramps into one directed airway graph (64,398 nodes), and the factory schedules port-to-port drones on it. The factory demo is reproducible with `npm run build`, `npm test`, and `npm run demo` (the visual gate reports SKIP when its API key is unavailable).

## How it works: a factory, not an app

A human edits one file, `SPEC.md`. The factory does the rest.

```
SPEC.md ──▶ generate ──▶ physics gate ──▶ visual gate ──▶ SHIP
              ▲              │ FAIL            │ FAIL
              └── feedback.md ◀─────────────────┘   (up to 3 runs)
```

1. **Generate** (`engine/`): loads the fixed road-overhead airway graph and builds a timetable from the SPEC. Each drone gets a start port, a goal port and a spawn time (seeded, steady flow). Eastbound drones cruise at 60 m and westbound at 140 m, so head-on traffic is always on different layers. Edges that violate the SPEC's buildings or no-fly zones are dropped from the graph.
2. **Physics gate** (`factory/physics_gate.mjs`): samples every drone position over time and checks every pair. It finds near misses (under 50 m horizontal *and* under 30 m vertical), building clearance under 30 m and no-fly zone entries (the SPEC's zones plus 37 official reference zones). It needs no AI and is deterministic.
3. **Visual gate** (`factory/visual_judge.mjs`): renders the 3D scene from three cameras with Playwright, and a vision model scores whether the crossings and clearances are visible and the UI is readable.
4. **Self-repair** (`factory/generate.sh`): on FAIL, the top violations and their hints go into `feedback.md`. A generator agent (`claude -p`) fixes `engine/overrides.json`. It may change the timetable, never the airspace, never the SPEC and never the gates. Without the agent, a deterministic repair switches the timetable to space-time reservation: each drone takes the earliest spawn time (or an alternative route) that keeps it clear of every drone already booked. Drones wait on the ground only, never in the air.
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
run-1 generate built 102 trips · 102 drones · headway 120s (SPEC)
run-1 physics FAIL 80 violations         ← 23 drones in the air at once, flying shortest paths at their wanted times
run-1 feedback sent back to generator: near_miss×80
run-2 repair headway 120s → 180s to clear 80 near misses (timetable only, airspace unchanged)
run-2 physics PASS 0 violations          ← same 102 drones, ground waits up to 154 s, no hovering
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
| `engine/` | SPEC loader, airway graph from the road routes, demand and space-time reservation timetable (`engine/od/`), trajectory (`positionAt`), `network.json` | gaku |
| `factory/` | Orchestrator, generator, feedback and repair (優矢) · physics gate (gaku) · visual gate (てった) | all |
| `tests/` | Verification tests generated from the SPEC | gaku |
| `app/` | Vite + Three.js viewer: PLATEAU 3D buildings of Shibuya, road airways, drones, timeline | てった |

Coordinates are metres from Shibuya Station (x = east, z = north, y = altitude). Airways run at 60 m, 100 m and 140 m, all under the 150 m limit of Japan's Civil Aeronautics Act. 3D building data comes from Project PLATEAU (MLIT).

## Not in scope today

Real-time re-planning after a drone failure, live map ingestion, authentication and hosting.
