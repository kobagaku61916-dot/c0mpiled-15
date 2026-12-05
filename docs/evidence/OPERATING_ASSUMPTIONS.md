# Timetable assumptions and the scope of checks

Reviewed 2026-12-05 against the `360f66f` road-OD baseline. A value found in source code is evidence of implementation, not evidence that the value is suitable for operations. **Design** below means a prototype setting, not a legal minimum, certified aircraft limit, or validated customer requirement.

## Decision

Retain the existing settings as a comparison baseline. Do not adopt them as operational limits. Aircraft performance, navigation error, communications, ground risk, permissions, and operator requirements must determine production values. This evidence update does not change numerical scenario inputs, engine algorithms, or gate thresholds.

## Numbers exposed in the product story

| Setting | Evidence and status | Meaning and decision boundary |
|---|---|---|
| Model heights 60 / 100 / 140 m; 40 m spacing | Design; [SPEC](../../SPEC.md), [route decisions](ROUTE_DECISIONS.md) | Candidate cruise/access layers. Terrain is absent, so these are not validated AGL heights. The calculated 10 m excess over the prototype's 30 m vertical threshold is not a certified error allowance. |
| Near miss: horizontal separation <50 m AND vertical separation <30 m | Design; [SPEC](../../SPEC.md), [physics](../../engine/physics.mjs) | A prototype rejection rule, distinct from aviation rules about distance to people or property. Requires aircraft- and operation-specific justification. |
| 30 m clearance from SPEC buildings | Design; same sources | Applies to the SPEC's simplified boxes. It does not mean every PLATEAU building is checked with 30 m clearance. Candidate-route 2 m/5 m assumptions concern a different stage and model. |
| Three named SPEC buildings, positions, box dimensions, heights 230 / 183 / 184 m | Design; [SPEC](../../SPEC.md) | The file explicitly describes the positions as hypothetical. Real names do not make these surveyed obstacles. |
| Park exclusion circle centred at [-300,2200], radius 600 m | Design; same source | A scenario exclusion, not an official legal boundary. Keep it distinct from the official reference polygons. |
| Cruise 15 m/s; vertical speed 5 m/s | Design; [SPEC](../../SPEC.md), [trajectory](../../engine/trajectory.mjs), [graph loader](../../engine/od/graph.mjs) | Edge duration is the greater of horizontal time and vertical time. These values do not validate turns, acceleration, payload, wind or battery performance. |
| Unchanged speed at wind <=5 m/s; slower above 5 through 10; suspended above 10 | Design; [weather](../../engine/weather.mjs) | Exact code boundaries. A rule for flying above events cannot justify a universal operating limit. At exactly 10 m/s the prototype still schedules flights. |
| Slowed speed = min(15, 15 + 5 - wind) m/s | Design/calculation; same source | A scalar scheduling rule. It does not prove fault-containment distance or controllability. |
| `sunset_s` | Design; same source | User-supplied seconds relative to timetable origin. Automatic astronomical lookup and checking night-flight approval are not implemented. |
| Eastbound lower layer, westbound upper layer; other-layer cost multiplied by 2 | Design; [planOD](../../engine/od/plan.mjs) | A soft preference. Other layers remain allowed, so opposite directions are not guaranteed to occupy separate heights. |
| `headway_s`: 120 to 180 seconds in the recorded repair | Design/execution; [SPEC](../../SPEC.md), [integration record](../../app/public/airspace-expanded/road-smoothing-integration.json) | Presence of a headway override switches the planner to reservation mode. It does not dispatch every aircraft exactly 180 seconds apart. |
| Normal concurrent target 3; rush addition round(50 x 0.4) = 20 | Design/calculation; [OD build](../../engine/od/build.mjs) | A synthetic target of 23 in the rush scenario, not observed demand or guaranteed achieved concurrency. |
| Demand horizon 600 s, minimum OD straight-line distance 1,200 m, seed 42 | Design; [planOD](../../engine/od/plan.mjs), [OD build](../../engine/od/build.mjs) | Reproducible scenario settings, not measured service hours, service area, or demand distribution. |
| 40 probe journeys estimate mean duration | Design; [makeDemand](../../engine/od/plan.mjs) | Arrival rate = concurrent target / mean duration; generated count approximately rate x 600 seconds. Route changes can change trip counts. This is not an order forecast. |

## Numerical implementation choices

| Setting | Implementation evidence | Limitation |
|---|---|---|
| Coordinates rounded to 1 cm | [roadGraph](../../engine/od/roads.mjs) | OD geometry is not byte-identical to candidate geometry. Combining edges from several candidates requires new checks of the assembled flight. |
| SPEC obstacle sampling at horizontal intervals <=5 m, with 5 m extra margin | Same source | Separate from continuous candidate-segment audits. Not a continuous collision proof against all PLATEAU buildings. |
| Official reference polygon coordinates rounded to 0.1 m, vertices thinned by approximately 2 m | Same source, `officialZones` | A simplified check shape, not a legal boundary survey. It differs from the source polygon used by the candidate planner. |
| Physics and reservation samples every 0.5 s | [physics](../../engine/physics.mjs), [planOD](../../engine/od/plan.mjs) | Not a continuous-time separation proof. At 15 m/s one aircraft travels 7.5 m between samples (calculation). 'All pairs' means all active pairs at sampled times. |
| Reservation buffers: horizontal +5 m, vertical +0.01 m | [planOD](../../engine/od/plan.mjs) | Numerical allowances; horizontal layers exactly at the vertical threshold have an exception. Not a bound on every real-world error. |
| Reservation cells 64 m; departure delay steps 2 s; delay limit 7,200 s | Same source | Search resolution and computation limits, not an acceptable commercial delay or SLA. |
| Alternative path attempted after 20 s wait; original-edge cost penalty 3 | Same source | Search heuristics, not a proof of a globally minimum-delay schedule. |
| At most three repair iterations | [orchestrator](../../factory/orchestrator.sh) | A stopping rule, not an observed customer-case success rate. |
| Three visual views; pass scores >=7/10 | [visual judge](../../factory/visual_judge.mjs) | Demo visibility/readability assessment, not flight certification. An unavailable API can return SKIP while the factory still reports SHIP. |

## Reproduced result versus a sales promise

The `360f66f` record shows a successful build from empty overrides, two initial sampled near misses, then zero detected violations and SHIP in the second `npm run demo` iteration. The visual gate was SKIP. The [integration record](../../app/public/airspace-expanded/road-smoothing-integration.json) retains input hashes and 37 Node / 40 Python passing checks. These are implementation results for that version, not universal safety evidence.

Do not claim guaranteed processing within minutes, validated capacity for thousands of aircraft, guaranteed direction separation, or completion of every gate. Evaluate computation time, reviewer effort, delays, unassigned flights, and disagreement with continuous-time checking on a customer's cases before agreeing a service level. [Commercial validation](BUSINESS_PLAN.md).

Reproduce in a separate checkout using `npm ci`, `node --test`, and `npm run demo`. Generation updates artifacts, overrides, and logs; do not run it in another contributor's active recording checkout.
