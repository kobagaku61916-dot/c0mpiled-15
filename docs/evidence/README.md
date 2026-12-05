# Evidence and decisions

Reviewed on 2026-12-05. The current route densification work is on `experiment/double-road-routes`; `main` is unchanged. Earlier evidence and smoothing comparisons refer to their recorded 120-port baseline unless explicitly updated for the 162-port experiment.

## Read by question

| Question | Record |
|---|---|
| Why carriageways, these ports, these heights, and these paths? | [Route decisions](ROUTE_DECISIONS.md) |
| How were primary routes doubled within the same study area, and what passed validation? | [Densification experiment](DENSIFICATION_EXPERIMENT.md) |
| Are narrow streets missing, and how many more connections can a finer grid recover? | [Expansion feasibility](EXPANSION_FEASIBILITY.md) |
| Which public numbers and regulatory statements are supported? | [Claim ledger](CLAIMS_LEDGER.md) |
| Which timetable settings are assumptions rather than safety requirements? | [Operating assumptions](OPERATING_ASSUMPTIONS.md) |
| Who might pay, for what, and how will price be established? | [Business plan](BUSINESS_PLAN.md) |
| What can be recomputed from the current files? | [Audit script](../../app/scripts/audit_route_evidence.py); saved recount files remain the 120-port baseline |
| Did the English documentation change the scenario or timetable? | [Revalidation record](revalidation.json): parsed SPEC values and scheduled paths are unchanged; only the network's SPEC hash was refreshed |

## Decisions made now

1. Treat the Shibuya network as a candidate study. Carriageways provide a reproducible spatial constraint, not proof that the ground is unoccupied or that flight is authorised.
2. Keep numerical design settings as labelled comparison assumptions until aircraft- and operation-specific evidence supports operational values. Do not replace missing evidence with a legal-sounding threshold.
3. Investigate source coverage and grid discretisation before adding routes. More polyline variants do not establish more demand, capacity, or independent corridors. Do not reduce clearances merely to improve a route-count metric.
4. Start commercial validation with an offline operator evaluation. A recurring subscription is a later hypothesis; no validated price or revenue forecast exists yet.
5. Explain what the current software actually exports and checks. A sampled PASS, an optional-gate SKIP, a candidate GeoJSON, and an approved operational mission are different artifacts.

## Evidence labels

- **Verified external fact:** a linked primary source supports the exact statement within its stated geography, date, and scope.
- **Calculation / measured artifact:** inputs, units, denominator, formula or reproducible command, and version are provided. A simulation result is not an observed market result.
- **Design decision:** chosen for a documented prototype purpose. State the tradeoff and what could change the decision. A code constant alone is not validation.
- **Business hypothesis:** a proposed customer, workflow, price structure, or target awaiting customer evidence.
- **Unverified / obsolete:** do not use as a sales fact; identify the missing evidence or the historical version.

The inventory covers consequential published claims, route/port selection, operational thresholds, geometry counts, and commercial assumptions. It is not a citation for every coordinate, colour, UI dimension, historical log entry, or source-code literal. Generated geographical names and upstream provenance retain their source spelling.

Repository Markdown prose is in English. Source labels and historical artifacts may retain their original spelling; new code comments, runtime messages and documentation are in English. The SPEC's original proper names remain data identifiers. Its prose was translated without changing parsed values; fixed LF line endings preserve its byte-level hash across checkouts.

## Updating a claim

Retain the claim, status, primary URL or repository path, observation date/version, unit, denominator, calculation, limitations, and a trigger for revalidation. Update the pitch when the ledger changes. Do not infer customer endorsement from a public company page, current legality from an old map, or city demand from national parcel volume.

When inputs change, recompute artifact counts and re-run the relevant geometry and timetable checks. The existing SHA-256 records identify exact dataset bytes; they do not establish the completeness of their source maps or the correctness of every model assumption. Historical datasets and videos must remain labelled with their own version rather than silently inheriting current counts.
