# KŪRO Factory — working rules

KŪRO is the c0mpiled-15 team project, built in Shibuya on December 5, 2026 by Yuya, gaku, and tetta. The goal is a factory that turns `SPEC.md` into routes and timetables checked against explicit model constraints. These checks do not certify actual flight safety.

The team's shared design document, “KŪRO team development base,” is the authoritative project design. It contains four tabs:

- **Requirements:** goals, product, functional/nonfunctional requirements, decisions, and a tetta workstream subtab.
- **Design:** factory flow, repository layout, module contracts, and the initial SPEC.
- **Event workflow:** decisions, ownership, schedule, and the 90-second demo script.
- **Future v2:** ideas outside the initial scope, including redesigning layers, aerial junctions, and offline verification.

If this file conflicts with that document, follow the document. Runtime behavior and measured claims must also be checked against the current implementation and recorded inputs; historical demo targets are not current test results.

## Product definition

KŪRO recompiles timetables over a fixed candidate airway graph, taking inspiration from railway and highway infrastructure. Events change headways, departures, extra services, and cancellations within a timetable run, rather than changing its input airspace. Changing regulations, data, aircraft, or operating conditions can require a separate route reassessment.

The generation → physics/visual gates → repair loop aims to shorten replanning. “Within minutes” is an original target, not a measured universal guarantee. Corridor/UTM operators are prospective customers; municipal disaster response is a proposed use case. KŪRO does not operate deliveries itself. See [PITCH](PITCH.md) and the [evidence ledger](docs/evidence/CLAIMS_LEDGER.md).

## Current implementation

- Road-overhead candidates in `app/public/airspace-expanded/`, at model heights 60/100/140 m and with ramps, are converted to a directed graph. The G/F/T/H station-line demo was removed on the evening of December 5, 2026.
- `npm run build` reads SPEC and the graph and writes OD trips to `app/public/network.json`. Each trip has `path: [[x,y,z,t], ...]`.
- Initial planning uses shortest paths and requested spawn times. A `headway_s` override selects space-time reservation, delaying ground departures or choosing alternative routes instead of intentional airborne holding.
- An unavailable/unimplemented gate reports `SKIP`; this must be disclosed as unchecked. The visual AI gate skips when its API key is absent.
- Commands: `npm run build`, `npm test`, `npm run factory`, and `npm run dev`.
- Public repository: https://github.com/kobagaku61916-dot/c0mpiled-15.

## Git workflow

The user's current instruction (2026-12-05) is to keep `main` unchanged and perform further research and experiments on a separate branch. This overrides the historical direct-to-main convention below until the user explicitly changes it. This evidence update uses `docs/evidence-and-business-plan`.

- For changes limited to your owned folders—Yuya: `factory/`; gaku: `engine/` and `tests/`; tetta: `app/`—run `git pull --rebase` before pushing directly to main. Keep commits small; the event working convention was to push at least every 30 minutes.
- Changes to shared formats (`network.json`, gate outputs, `trajectory.mjs` interfaces, SPEC format) use a PR. Notify the two other teammates and obtain one approval before merging. Do not send external messages without session authorization.
- Agents stay within their assigned files unless the user explicitly expands the task.
- Run `node --test` before pushing. The initial exception applied only before tests existed. Do not add CI under these project rules.
- Historical event tag plan: `demo-freeze` at 17:30 and `submit` for the submitted version. Do not create or move these merely because they are mentioned here.

## Event brief (historical planning record)

- Submission window: 19:30–20:30; deliver a 90-second demo video and GitHub URL.
- Presentation/video language: English; internal discussion may be Japanese.
- Opening session: 14:30.
- Original provisional RFS target: AI for Local Governments, YC Winter 2027. The example of establishing disaster-response airways within minutes was an ambition, not proven operational capability.
- Event page: https://luma.com/tptokyo2026_c0mpiled15. The schedule above is retained from the team's brief, not independently reverified in this documentation update.

## Layout

```text
SPEC.md                 Human input; machines read only its yaml kuro block
engine/                 Route/graph and timetable generation (gaku)
  trajectory.mjs        Trip position over time, shared by gate and viewer
  od/roads.mjs          Road candidates to three-layer graph; reference zones
  od/graph.mjs          Graph loading
  od/plan.mjs           OD demand and initial/reserved planning
  od/build.mjs          Build implementation
  weather.mjs           Model wind slowdown/suspension and sunset filtering
  spec.mjs              SPEC yaml kuro parser (Yuya)
  build.mjs             SPEC to app/public/network.json
  overrides.json        Repair-adjustable timetable settings
factory/                Orchestration (Yuya) and gates
  orchestrator.sh       Generate, check, return feedback; at most three runs
  generate.sh           Agent generation or deterministic fallback repair
  physics_gate.mjs      Configured sampled physics checks (gaku)
  visual_judge.mjs      Three camera views and visual-model scoring (tetta)
  gate.mjs              Shared output contract
  logs/                 Run JSON, feedback, timeline; not committed
tests/                  node --test verification
app/                    Vite + Three.js viewer and dashboard (tetta)
```

Stack: Node 22+ ESM (`.mjs`), Vite, Three.js, and Playwright. No TypeScript.

## When acting as the repair generator

- Inputs: `SPEC.md` and the previous `factory/logs/run-<n>/feedback.md`.
- Allowed changes: `engine/overrides.json` and `engine/` code only. Do not edit SPEC, factory gates, or tests. Never weaken checks to obtain PASS.
- Rebuild with `node engine/build.mjs` and describe what changed and why in one to three lines.

## Shared contracts

- `network.json`: `spec_hash`, `mode:"od"`, graph metadata, reference `no_fly` polygons, and `trips`. Trip stops contain two endpoint `arr`/`dep` values; the trajectory is `[[x,y,z,t], ...]`. `stations` is empty; `lines` supplies layer colors with empty tracks; `through_service` is empty.
- Gate JSON: `{ gate, status: PASS|FAIL|SKIP, duration_ms, violations | scores, stats }`.
- Physics violation types include `near_miss`, `building`, and `no_fly`, with relevant trips, time, positions/distances, and hints. The 30 m building clearance and separation distances are configured model thresholds.
- Visual scores cover `building_clearance`, `crossing_visible`, and `ui_readable`, each 0–10. All must reach 7 for PASS; no API key yields SKIP. These are visual rubric scores, not aviation certification.
- Feedback lists up to ten leading violations and hints from failed gates.
- Timeline logs one event per line, for example `[14:02:11] run-2 physics PASS 0 violations (398ms)`. Example times and durations are illustrative.

## Event workflow (historical plan)

- 13:30: gaku supplies `trajectory.mjs`.
- 15:30: integrate components. If FAIL→PASS is not reproducible by 17:30, stop new features and focus on that flow.
- After 17:30: prioritize presentation, English video, and README; avoid contract/gate changes.
- 20:00: target video export/submission; 20:30 deadline.

## Model decisions and measurement limits

- Origin: Shibuya Station; x east, z north, y model height, metres/seconds. Three.js uses `(x,y,-z)`.
- Model layers: 60/100/140 m, separated by 40 m. Terrain is not verified, so these values do not establish compliance with an AGL-based 150 m rule.
- Attachments are at 100 m. East/west layer preferences are costs in the graph, not a guarantee that opposing traffic always occupies different layers. Ramp candidates use a 10% maximum grade assumption.
- A near miss is horizontal distance below 50 m **and** vertical distance below 30 m, checked at 0.5-second samples. This does not establish separation between samples or real aircraft performance.
- Edges conflicting with SPEC building/no-fly filters are removed. The current expanded snapshot includes 37 official reference polygons in the gate's no-fly input. These are reference data, not proof of regulatory completeness.
- Reproducibility requires matching SPEC, seed, graph/input files, overrides, and code—not just SPEC and seed.
- The historical rush-hour example reported approximately 23 simultaneous drones and 95 near misses, with about three simultaneous drones in its normal example. These were prior demo figures, not acceptance targets for the current dataset. The current smoothed-route integration records two initial near misses and zero after repair; consult the [integration report](app/public/airspace-expanded/road-smoothing-integration.json).
- Model weather rules slow above 5 m/s and suspend above 10 m/s; arrivals after configured `service.sunset_s` are canceled. These are design assumptions, not universal aircraft/legal limits.
- Gust-induced speed variation, in-flight failure recovery, authentication, persistence, and public hosting remain outside the initial scope.
