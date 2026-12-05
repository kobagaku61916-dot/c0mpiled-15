# Business decision: paid offline replanning evaluation

Reviewed 2026-12-05. **Decision:** seek a scoped, paid evaluation with an existing corridor operator or UTM provider before offering a subscription. The deliverable is an offline comparison that a qualified operator can review, not flight control, permission to operate, or a replacement for an existing management system. This is the chosen validation direction; customer need and willingness to pay remain hypotheses.

## Why this customer and entry point

| Evidence | Business inference | What remains unproven |
|---|---|---|
| The March 2025 corridor announcement assigns commercial implementation in Chichibu to Grid Skyway and in Hamamatsu to Trajectory. It assigns reservations to KDDI Smart Drone and corridor definition/safety support to Intent Exchange. [Joint announcement hosted by NEC](https://jpn.nec.com/press/202503/20250325_01.html) | Start discovery with organisations that already manage corridors, scheduling interfaces or operating constraints | Public participation is not a purchasing commitment, a procurement contact, or evidence of an unsolved scheduling problem |
| Grid Skyway describes infrastructure inspection services, predefined routes and monitoring. [Company service description](https://www.gridskyway.com/) | Inspection scheduling may be a more accessible first workflow than speculative mass parcel delivery | Actual schedule-change frequency, workload, usable datasets, budget and integration access |
| MLIT announced initial recognised USP IDs for NTT DATA and KDDI Smart Drone on September 16, 2026. The framework includes flight-plan coordination support. [MLIT announcement](https://www.mlit.go.jp/report/press/kouku10_hh_000335.html) | Evaluate an integration with a responsible existing provider; do not claim KŪRO itself is a recognised USP | Whether they need, can procure, or would integrate the proposed capability |
| The current code generates hypothetical timed paths and performs sampled checks; current OD mission exports are incomplete. [Capability audit](CLAIMS_LEDGER.md), [implementation assumptions](OPERATING_ASSUMPTIONS.md) | An offline evaluation matches the maturity of the prototype better than promising autonomous operational dispatch | Customer-specific data ingestion, evaluation reporting and all production interfaces still require work |

Existing reservations, safety support and flight-plan coordination are already part of this ecosystem. Differentiation must be demonstrated against the customer's present workflow or an incumbent product. “We are not a competitor” is an intended partnership stance, not an established fact about feature overlap.

Municipal disaster response remains a later hypothesis. The current study does not establish live disaster maps, emergency prioritisation, operational approval, procurement demand, or the reliability required for such a service. The Shibuya viewer is a technical illustration, not evidence that an urban delivery business is ready.

## First evaluation: bounded scope and human acceptance

The proposed buyer is the manager accountable for corridor operations or flight-plan coordination, with a budget owner and an authorised technical reviewer. Qualify the account by obtaining a concrete recurring change case and its existing handling process. No named organisation above is a confirmed lead or customer.

Before quoting, agree the network, aircraft and operator constraints, permitted data use, scenario set, baseline method, workload cap, acceptance criteria, and reviewer responsibility. Include representative ordinary and disrupted cases, and failed or rejected cases; weekday/weekend/weather labels alone do not establish representative demand.

| Proposed paid work | Current starting point | Work required before promising delivery |
|---|---|---|
| Import a customer-owned fixed network and historical requests | Generic graph loader and synthetic Shibuya OD scenario | Coordinate conversion, schema mapping, data quality checks and customer-approved constraints; no Chichibu/Hamamatsu operational input has been obtained |
| Replan the same requests against the same constraints | Timed-path generation, reservations and deterministic repair | Model the selected event and the customer's operating rules; arbitrary natural-language events are not supported |
| Compare outcomes with the customer's baseline | Prototype logs and saved audit records | Produce a reviewable delta report: assignments, ground waits, cancellations/rejections, path changes, computation and review effort |
| Supply reproducible evidence for acceptance | JSON paths and candidate geometry | Versioned input/output package and agreed report format; recipient-specific APIs, FlightHub import and DIPS submission are separate work |

The operator reviews every proposed operational use. The first evaluation remains offline. Do not describe a prototype's sampled PASS as an operational safety approval, count SKIP as a completed check, or improve performance by silently discarding difficult requests.

## Measure value before setting a recurring price

Record these quantities for the same cases under the baseline and KŪRO-assisted process:

- Human preparation, coordination, correction and approval-review minutes, with a consistent start/end definition.
- Machine computation time separately from human time and regulatory waiting time; record hardware, input size and failed runs.
- All requested flights, assigned flights, rejected/unassigned flights, ground delays and any changed path. Record each rejection reason.
- Reviewer acceptance and required corrections; disagreements between prototype checks and the operator's accepted checks.
- Repeated integration/support effort and the actual frequency of relevant changes over the observed period.

**Advance to an evaluation contract** only when an authorised buyer supplies usable cases, an agreed baseline, a reviewer, a funded scope, and written acceptance criteria. **Advance to recurring service** only after repeat use establishes recurring net value, support cost and an accepted integration. These are decision gates, not claims that a particular number of interviews proves market fit. Decline or narrow the offer if no budget exists, no repeat problem is observed, the incumbent meets the need, integration dominates the benefit, or outcomes cannot meet the agreed checks.

No numerical speedup, percentage saving, fleet capacity or SLA is promised before measurement. An offline calculation is useful only if the total reviewed workflow improves.

## Pricing and unit economics

**Initial charging decision:** a fixed-scope evaluation quote, with an explicit change-request process. **Later hypothesis:** a per-network subscription with an included workload and priced excess work. Do not charge an undefined “event”: agree what constitutes a request, rerun, failure, cancellation and support incident first. Pricing per aircraft is not supported by the evidence collected here.

Use one currency and one accounting period consistently. Populate the following from the scoped work estimate, actual time records, supplier quotes, and a customer budget discussion:

```text
C_eval = Σ(hours_by_role × fully_loaded_hourly_cost_by_role)
         + measured_compute_and_API_cost
         + external_data_or_licence_cost
         + agreed_support_and_risk_contingency

Quoted evaluation price P_eval = C_eval / (1 - g)
where 0 <= g < 1 is an explicitly chosen target gross margin,
not an industry fact or a validated customer willingness to pay.

Monthly cost C_month = amortised_customer_integration_cost
                    + platform_and_data_cost
                    + request_count × measured_cost_per_request
                    + expected_support_cost

Monthly contribution = contracted_monthly_revenue - C_month
```

Customer value must be estimated independently of our costs:

```text
Net monthly workflow value V = relevant_cases_per_month
                              × verified_net_human_hours_saved_per_case
                              × customer's_realisable_value_per_hour
                              - customer's_added_integration_and_review_cost
```

Time saved is not automatically cash saved; identify whether it avoids spend or releases useful capacity. Avoided accidents, permit approval, and speculative additional delivery revenue are excluded from this initial valuation. A viable recurring quote must cover costs and fit the buyer's actual budget and accepted value. If no such range exists, reduce scope or reject the commercial hypothesis.

There is **no evidence-based yen list price yet**: supplier rates, case frequency, reviewer time, integration burden, margin target and budget have not been measured or agreed. Announcing a precise tariff now would create false precision. Sensitivity is explicit: doubling request volume doubles only its variable-cost term; halving verified time savings halves the corresponding benefit term; doubling onboarding effort raises the amortised integration term. Recompute the quote when those inputs change.

## Next evidence to obtain

Prepare a sample offline report from the existing demonstrator, then request a scoped discovery discussion through the team's chosen outreach process. This repository update has not contacted or represented any prospective customer. Obtain anonymised past change cases and the operator's current method, run the comparison without changing production systems, and ask the budget owner to evaluate a concrete scoped quote.

National parcel totals, hypothetical Shibuya fleet arithmetic, corridor kilometres and the number of generated routes are not revenue forecasts or a serviceable market estimate. Keep them in their original scope; see the [claim ledger](CLAIMS_LEDGER.md) and [route evidence](ROUTE_DECISIONS.md).
