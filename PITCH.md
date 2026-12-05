# KŪRO: the five-stage story

Evidence reviewed on 2026-12-05. This is a prototype and a proposed business, not an approved flight operation. The [claim ledger](docs/evidence/CLAIMS_LEDGER.md) distinguishes external facts, calculations, design assumptions, and unverified claims.

1. **The infrastructure has started.** METI reports commercial drone corridors opening in March 2025: 150 km in the Chichibu area and 30 km in Hamamatsu. These establish a concrete starting point for learning from corridor operators. They do not prove that comparable operations are approved in central Shibuya. [METI corridor programme](https://www.meti.go.jp/policy/mono_info_service/digital_architecture/uaslines.html).

2. **The urban problem is constrained access, not a proven fleet forecast.** KŪRO's Shibuya study explores routes above mapped carriageways while excluding modelled obstacles and official reference zones. It proposes 120 port candidates and connects 4,971 of their 7,140 unordered pairs. These are calculated results from building-use proxies and geometry, not measured parcel demand, operating ports, simultaneous aircraft capacity, or flight permissions. [Route decisions and data](docs/evidence/ROUTE_DECISIONS.md).

3. **An accepted network still needs a changing timetable.** Corridor specifications describe sections, reservations, and time slots. Our proposed role is to help an operator revise a schedule when operating inputs change, while keeping the accepted network fixed. An individual flight may use another path within that network. We have not measured operators' current replanning time or proved that every event can be handled without changing a route or its approval. [IPA corridor architecture](https://www.ipa.go.jp/digital/architecture/documents/nl10bi0000009pzx-att/annex-1-uaslines-architecture-and-specifications-including-landing-sites-and-systems.pdf), [implementation limits](docs/evidence/OPERATING_ASSUMPTIONS.md).

4. **The prototype generates, checks, and repairs schedules.** Today an operator edits structured inputs in `SPEC.md`; a general natural-language event interface is a product proposal. The engine creates timed OD paths, checks aircraft pairs at discrete time samples, and can repair conflicts through ground delays or alternative paths in the existing graph. The recorded default scenario goes from two detected near misses to zero after repair. The visual gate was skipped because no API key was available. This is evidence about that model and scenario, not a continuous-time or real-flight safety certificate. [Recorded integration result](app/public/airspace-expanded/road-smoothing-integration.json).

   The current handoff is route-candidate JSON/GeoJSON and timed `network.json` paths. The legacy mission exporter is not compatible with the current OD data. FlightHub 2/Matrice 400 import, a recipient-specific UTM interface, and DIPS submission are **not delivered or validated capabilities**. [Export audit](docs/evidence/CLAIMS_LEDGER.md).

5. **Start with a paid offline evaluation for an operator.** The first customer hypothesis is an existing corridor operator or UTM provider with a recurring replanning workload and permission to share past cases. Compare its baseline with KŪRO's proposed schedules, record reviewer corrections and elapsed work, and deliver a reproducible evaluation. Existing providers already offer corridor management; complementing them is a positioning hypothesis that needs customer confirmation. Municipal disaster response is a later use case. A scoped evaluation fee comes first; a network subscription is conditional on demonstrated recurring value. No list price, customer agreement, revenue forecast, or Shibuya fleet estimate is asserted. [Business decision, costs, and validation gates](docs/evidence/BUSINESS_PLAN.md).

## Claims we do not use

- Shibuya receives 20,000–60,000 parcels per day: no verified local observation supporting that range.
- Shibuya needs 800–2,400 simultaneous drones, or Tokyo needs more than 10,000: not established by the cited parcel or academic evidence.
- Manual scheduling takes days to months: no comparable operator benchmark obtained; approval lead time is a different quantity.
- Roads are intrinsically safe, three altitude layers prevent all conflicts, or 140 m in the viewer proves legal AGL compliance: not supported.
- A generated file can be flown or submitted unchanged: current interoperability and authorisation have not been demonstrated.

For every future public number, retain its source or input snapshot, unit, denominator, calculation, applicability, and uncertainty. Proposed targets and prices must be labelled as decisions or hypotheses until measured. [Evidence index](docs/evidence/README.md).
