# KŪRO — timetable replanning for a fixed drone corridor network

KŪRO is a prototype that generates and checks timetables on a fixed candidate airway graph. Its inspiration is railway scheduling: change departures, ground waits, cancellations, or the path chosen within an accepted network when conditions change. Railway safety performance does not establish drone safety, and the current Shibuya network is a research candidate, not an approved operational corridor.

Built at c0mpiled-15, Shibuya, on 2026-12-05 by Yuya, gaku, and tetta. The proposed first business is a paid offline evaluation for corridor operators or UTM providers. Municipal disaster response is a later use case. Customer demand, willingness to pay, and recurring subscription economics remain unvalidated.

- [Five-stage pitch](PITCH.md)
- [Evidence index and decisions](docs/evidence/README.md)
- [Why these routes and ports were chosen](docs/evidence/ROUTE_DECISIONS.md)
- [Can the network expand, including narrow streets?](docs/evidence/EXPANSION_FEASIBILITY.md)
- [Numerical claims and external sources](docs/evidence/CLAIMS_LEDGER.md)
- [Business plan and validation gates](docs/evidence/BUSINESS_PLAN.md)

## Current road-airspace study

The study covers a 54.75 km² rectangle on a 25 m screening mesh. A separate 5 m route-search lattice explores mapped carriageways. There are 120 proposed port sites, selected using building-use and floor-area proxies rather than measured orders. Of 7,140 unordered pairs, 4,971 have successful primary routes. Fixed-altitude candidates total 14,506 across 60/100/140 m; ramp candidates total 4,127. These counts overlap in their endpoints and geometry and must not be added as independent customers, corridors, or simultaneous aircraft capacity. [Inputs, audit files, and regeneration](app/public/airspace-expanded/README.md).

The smoothing update reduced horizontal turns greater than 15° from 270,232 to 9,342 across the primary routes, a calculated reduction of 96.543%. Roads and obstacles still constrain the retained corners. The 10 m fillet radius is a geometry assumption, not a certified turn radius or a flight-speed guarantee. [Measured comparison](app/public/airspace-expanded/road-smoothing-comparison.json).

Run `npm run dev` and open `http://localhost:5173/?net=roads&airspaceData=expanded`. Select `PORT-P01-P03` for a smoothed route, or switch to the 140 m ramp mode and select `RAMP140-P01-P03` for a climb and descent. The [standalone HTML](app/public/airspace-expanded/kuro-claude-artifact.html) includes the mesh, ports, and route modes. The checked-in MP4 predates smoothing; use the viewer or HTML for the updated geometry. `airspaceData=original` selects the earlier study.

Cyan markers are provisional building sites; orange rings are road-airspace attachments. Dashed links now show [model-clear site-to-road connector candidates](app/public/airspace-expanded/road-site-connectors-method.md): 38/40 in the original study and 117/120 in the expanded study. Pink dashes mark the first 5 m of unverified rooftop departure. These short transfers may pass outside the carriageway; they are separate from the road-overhead route, and the timetable engine still starts at the aerial attachment. Neither the dashed link nor a blue marker establishes a usable landing site or authorized flight.

## How the prototype works

A human edits the structured block in `SPEC.md`. General natural-language event intake, operational approval workflows, and production customer integrations are not implemented.

```text
SPEC.md -> generate -> sampled physics gate -> visual gate -> output
              ^                | FAIL             | FAIL
              +----------------+------------------+
                         up to three runs
```

1. **Generate:** `engine/od/roads.mjs` combines successful road, altitude, and ramp candidates into a directed graph. The scheduler generates synthetic OD demand and timed `trips[].path` arrays. Eastbound low-altitude and westbound high-altitude routes receive a cost preference; other layers are still allowed. Departure and arrival occur at aerial road attachment points, not verified landing pads.
2. **Check:** `engine/physics.mjs` checks all active aircraft pairs at 0.5-second samples. The prototype thresholds are 50 m horizontal and 30 m vertical, jointly, plus the SPEC building and no-fly checks. They are design assumptions, not regulatory separation minima. The gate does not certify continuous-time separation or aircraft dynamics.
3. **Review the visualisation:** `factory/visual_judge.mjs` renders three views and asks a vision model to score visibility and readability. With no API key, this gate returns SKIP. SHIP can therefore mean that an optional gate was skipped; it is not approval to fly.
4. **Repair:** the deterministic demo can switch to space-time reservation and delay departures on the ground or choose another path in the existing graph. The network stays fixed; a flight's path need not. `npm run factory` can invoke the generator agent instead. Logs record each iteration.

The checked-in repaired snapshot contains 13 trips. Its loaded graph has 64,398 nodes and 72,682 usable edges; the serialized graph has 72,684 entries, including two self-loops ignored by the loader, and 101 attachment nodes marked as pads. These are results for this input version, not capacity claims. [Recorded result](app/public/airspace-expanded/road-smoothing-integration.json), [implementation assumptions](docs/evidence/OPERATING_ASSUMPTIONS.md).

Route geometry audits and timetable checks have different scopes. The route audits cover the supplied road and obstacle models. The OD converter rounds coordinates and can join edges from different candidates. Neither a candidate's audit nor a sampled timetable PASS automatically validates a completed real flight.

## Reproduce the demo

Use a separate checkout if someone else is recording or editing the project: these commands update generated files, overrides, and logs. Node.js 22 or newer and Bash are required; `npm run demo` locates Git Bash on Windows.

```bash
npm ci
node --test
npm run demo
npm run dev
```

For the recorded `360f66f` baseline, the default scenario starts with 13 trips and two detected near misses. The deterministic repair switches to reservation mode; the second iteration has zero detected violations. The visual gate is SKIP without `ANTHROPIC_API_KEY`. Older claims of an initial normal-day PASS or an exact 96-trip/95-conflict rush scenario do not describe this route snapshot.

`npm run build` only generates a timetable; success does not imply a physics PASS. `npm run physics` checks the currently generated timetable. `npm run demo` performs generation, checking, and repair. To explore synthetic rush demand, enable `rush_hour_drones` in a separate copy of `SPEC.md`; measure that run instead of reusing an old screenshot's numbers.

## Data handoff and limits

The usable research handoff is route JSON/GeoJSON, the airway graph, and timed OD paths in `network.json`. The legacy export functions do not correctly export the current OD format. FlightHub 2/Matrice 400 import, operational UTM interoperability, and DIPS submission remain unimplemented or unvalidated for this dataset. [Export findings](docs/evidence/CLAIMS_LEDGER.md).

Coordinates are metres from a Shibuya reference point: x east, z north, y model height. The model has no terrain elevation, so 60/100/140 m cannot establish the actual height above local ground. The legal 150 m threshold is a permission condition, not an absolute flight ceiling. Carriageway geometry alone does not establish third-party exclusion, obstacle clearance, permission, or safe emergency landing. [Source and legal scope](app/public/airspace/sources.md).

## Repository

| Path | Responsibility |
|---|---|
| `SPEC.md` | Structured scenario input |
| `engine/` | Graph loading, synthetic demand, trajectory and timetable generation |
| `factory/` | Generation, gates, feedback, repair, and logs |
| `tests/` | Implementation checks |
| `app/` | Viewer, road candidate data, geometry generation and audits |
| `docs/evidence/` | Sources, assumptions, calculations, business decisions, and expansion findings |

Not delivered today: live regulation/weather ingestion, real-flight control, aircraft-failure recovery, verified landing connections, certified operational risk assessment, authentication, or hosted production service.
