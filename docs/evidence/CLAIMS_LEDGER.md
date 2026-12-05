# Claims and evidence ledger

Reviewed **2026-12-05 (JST)**: external claims and the `360f66f` baseline, updated for the separate `experiment/double-road-routes` branch. Current route counts refer to the 162-port experiment; historical comparisons retain their original scope. Regulations and product specifications can change; this review does not replace checks for an actual flight date.

Labels: **Verified** means a primary source supports the stated fact; **Calculated** identifies a reproducible result; **Design assumption** identifies a chosen model parameter; **Business hypothesis** requires customer validation; **Unverified** means evidence is missing; **Obsolete** means the statement must not describe the current implementation. Public statistics and regulations are not evidence of KŪRO operating commercially.

## Market and problem

| ID | Status and wording to use | Evidence and limits |
|---|---|---|
| C01 | **Verified:** On March 25, 2025, opening ceremonies and initial deployment began for government-program drone corridors in Chichibu, 150 km, and Hamamatsu, 30 km. | [METI UAS Lines Policy](https://www.meti.go.jp/policy/mono_info_service/digital_architecture/uaslines.html), updated July 14, 2025. This does not mean the government operates a delivery business. |
| C02 | **Verified:** Distinguish Hamamatsu's approximately 180 km of developed corridor from its initial approximately 30 km commercial operating section. | [NEDO project results](https://www.nedo.go.jp/content/800024974.pdf#page=6), p.6, footnote 1. Corridor length does not establish paying customers or completed paid deliveries. |
| C03 | **Verified:** Japan handled 5,161,780,000 courier parcels in fiscal 2025. | [MLIT release, November 13, 2026](https://www.mlit.go.jp/report/press/jidosha04_hh_000371.html). National fiscal-year parcel handling volume; not mail items, Shibuya arrivals, drone-eligible demand, or KŪRO revenue. |
| C04 | **Unverified; do not use:** Shibuya receives 20,000–60,000 parcels daily. | No primary district-level arrival count, carrier aggregation, or weekday/weekend measurement has been obtained. Population-based allocation of national totals is not an observation. Obtain destinations, weights, time windows, trip times, and usable landing locations. |
| C05 | **Unverified; do not use:** 800–2,400 simultaneous drones in Shibuya or over 10,000 in Tokyo's 23 wards. | C04 is unsupported; airborne, working, and owned fleet counts are different quantities. The arithmetic check below is not a market forecast. |
| C06 | **Verified research assumptions:** The Paris study assumes a 30-minute delivery round trip and an eight-hour delivery day. | Doole, Ellerbroek and Hoekstra, *Drone Delivery: Urban airspace traffic density estimation*, SESAR Innovation Days 2018, [original paper](https://www.sesarju.eu/sites/default/files/documents/sid/2018/papers/SIDs_2018_paper_3.pdf#page=2), sections II and III.E, PDF pp.2–4. It models 2035–2050 scenarios, not present-day Shibuya. Its Paris urban area is not geographically comparable to Shibuya Ward. |
| C07 | **Unverified; do not use:** Manual timetable changes take days to months. | Comparable operator work logs have not been obtained. Measure calculation, coordination, approval, and distribution separately; permit review time is not timetable computation time. Use “we will measure against the operator's existing workflow.” |
| C08 | **Verified specification; business hypothesis:** Existing corridor systems include section/time-based reservations. KŪRO proposes a replanning integration. | [IPA Annex 1 v1.1](https://www.ipa.go.jp/digital/architecture/documents/nl10bi0000009pzx-att/annex-1-uaslines-architecture-and-specifications-including-landing-sites-and-systems.pdf#page=12), section 1-4, corridor reservation. The specification does not prove willingness to buy KŪRO or a gap in an incumbent product. Validate the interface and differentiation with operators. |
| C09 | **Business hypothesis:** Corridor and UTM operators are prospective customers; municipal disaster response is a possible use case. | See the [business plan](BUSINESS_PLAN.md). No interview, contract, or deployment is implied. Network subscriptions and event charges are pricing hypotheses, not validated prices. |

### Counting drones without mixing units

Let `D` be deliveries/day, `q` the drone-eligible share, `H` operating hours/day, `τ_cycle` working hours per round trip, and `τ_air` airborne hours per delivery. Under uniform demand, the simplified calculation is:

```text
Average delivery rate λ = D × q / H             [deliveries/hour]
Average working drones = λ × τ_cycle            [drones]
Average airborne drones = λ × τ_air              [drones]
```

An owned fleet also needs assumptions for peak demand, ground service, charging, maintenance, reserves, weather interruptions, and multi-parcel loads.

**Arithmetic correction using unsupported inputs:** `D=20,000–60,000`, `q=1`, `H=8`, and `τ_cycle=0.5` give **1,250–3,750 average working drones**, or `D/16`, not 800–2,400. This checks the old arithmetic; it is not a Shibuya demand forecast, peak airborne count, or required owned fleet.

## Routes and safety

| ID | Status and wording to use | Evidence and limits |
|---|---|---|
| C10 | **Design assumption:** Restrict the route search to road-overhead candidates. | This narrows the search to explainable map geometry and avoids routing directly through building footprints. It does not establish that roads are unoccupied, safer overall, or exempt from aviation requirements. [NPA circular, June 30, 2021](https://www.npa.go.jp/laws/notification/koutuu/kisei/kisei20210630-1.pdf) distinguishes simple overflight from activities requiring road-use permission. That distinction does not grant aviation approval. |
| C11 | **Verified rule; applicability unverified:** The 150 m rule generally concerns height above the underlying ground/water. The demo's 60/100/140 m levels are model heights. | [MLIT flight rules](https://www.mlit.go.jp/koku/koku_tk10_000003.html) and [September 24, 2021 amendment explanation](https://www.mlit.go.jp/report/press/kouku10_hh_000201.html). This is a permission threshold with exceptions, not an absolute maximum altitude. Without terrain validation, “140 m is legally below the threshold” is unsupported. |
| C12 | **Verified:** Specified flights over third parties fall into Category III. | [MLIT permission/approval guidance](https://www.mlit.go.jp/koku/koku_fr10_000042.html), category overview. DID, BVLOS, no observers, and overflight of third parties are different conditions. The September 29, 2026 update also addresses Category II BVLOS routes unavoidably passing densely populated areas. Do not claim that every observer-free Shibuya operation has only one legal category. |
| C13 | **Verified rule; exact geometry requires checking:** The July 14, 2026 amendment expanded designated surrounding areas to approximately 1,000 m. | [NPA amendment notice](https://www.npa.go.jp/bureau/security/kogatamujinki/kouhou.html) and [regulatory overview](https://www.npa.go.jp/bureau/security/kogatamujinki/index.html). Gazette designations and maps determine boundaries. Statutory exceptions exist; the demo excludes these areas assuming no applicable consent or exception. Avoid “absolutely prohibited under every circumstance.” |
| C14 | **Verified:** Police notification for exception flights under that law is generally required at least 48 hours before flight. | [NPA notification procedure](https://www.npa.go.jp/bureau/security/kogatamujinki/tsuhou.html). Emergency provisions and additional facility-specific notifications exist. This is separate from DIPS flight-plan notification. The old report's unverified 48-hour statement can be resolved. |
| C15 | **Design assumptions:** 50 m horizontal/30 m vertical aircraft separation, 30 m building clearance, 15 m/s cruise speed, slowing above 5 m/s wind, suspension above 10 m/s. | [SPEC](../../SPEC.md), [weather model](../../engine/weather.mjs). These are not established universal legal or aircraft certification limits. The regulatory distance from third-party people/property is a different concept from vertical separation between aircraft. Reassess against aircraft, load, wind, navigation error, and operating conditions. |
| C16 | **Implementation verified:** The deterministic gate checks all aircraft pairs at sampled times, plus its other configured conditions. | [physics.mjs](../../engine/physics.mjs), `DT=0.5` seconds. This does not prove continuous-time separation between samples, aircraft dynamics, or actual flight safety. It is separate from continuous route-segment geometry audits. |
| C17 | **Calculated, current experiment:** 162 candidates, 13,041 unordered pairs, 10,032 successful primary routes and 3,009 disconnected requests. The 14,506 fixed-height and 4,127 ramp candidates still cover only the original 120-port subset. | [Densification record](DENSIFICATION_EXPERIMENT.md), [port selection provenance](../../app/public/airspace-expanded/road-ports.provenance.json), [route audit](../../app/public/airspace-expanded/road-routes-validation.json). `162×161/2=13,041`; `142×141/2+7×6/2=10,032`. All original 120 sites and 4,971 successful primary paths are retained. The 25 m setting controls added port spacing, not aircraft separation. No capacity, sales or approval claim. |
| C18 | **Calculated, historical 120-port comparison:** Horizontal bends above 15° fell by 96.5% across its 4,971 primary routes. | [Comparison record](../../app/public/airspace-expanded/road-smoothing-comparison.json): `(270232−9342)/270232×100=96.543...%`. It does not include the 42 added sites or compare all 10,032 dense candidates. It is not accident-risk reduction or measured aircraft-performance improvement. |
| C19 | **Obsolete or withdrawn:** Seven station requests with zero successes; 26,183 graph nodes; guaranteed first-pass success; subway “zero collisions”; guaranteed shipment within minutes; verify airspace once forever. | The historical [120-port integration record](../../app/public/airspace-expanded/road-smoothing-integration.json) has two initial near misses, zero after repair and visual SKIP. The [dense experiment](DENSIFICATION_EXPERIMENT.md) has an observed 13-trip run-1 physics PASS with visual SKIP; this does not guarantee future first-pass success. Subway practices are a design analogy. Changed data, regulations or aircraft conditions require reassessment. |

This ledger has not exhaustively rechecked older assertions that only one first-class type certificate exists, that every Level 4 operation used one aircraft type, that all of Shibuya has no DID exclusions, or that particular routes overlap particular facilities' 1,000 m areas. Do not reuse them as established current facts. Consult the [MLIT Level 4 certification portal](https://www.mlit.go.jp/koku/level4/certification/index.html) and the actual operation's conditions for aircraft certification, pilot qualifications, and permissions.

## Delivery formats: actual implementation

| ID | Finding | Product wording to use |
|---|---|---|
| C20 | DJI documents KMZ imports into FlightHub 2 and Matrice 400 integration with FlightHub 2. | [FlightHub 2 manual](https://fh.dji.com/user-manual/en/flight-route-library/import-flight-routes.html), November 24, 2026; [Matrice 400 support](https://www.dji.com/support/product/matrice-400). These establish platform capabilities, not KŪRO-file compatibility. Having two named files inside a KMZ is not an aircraft acceptance test. |
| C21 | Current OD `network.json` has `stations=[]`. The legacy CSV and KMZ exporters fail at runtime on it. | “Legacy-format prototype export code exists; current OD CSV/KMZ support, FlightHub 2 import, and aircraft validation are incomplete.” Do not claim Matrice 400 can fly the current output unchanged. |
| C22 | `toGeoJSON(network)` returns six features with empty coordinate arrays, because it exports legacy `line.tracks`, not each OD trip's `trip.path`. | The separate [road-routes.geojson](../../app/public/airspace-expanded/road-routes.geojson) contains candidate shapes. This is not verified compatibility with a UTM interface including timing, aircraft, and approval data. |
| C23 | No DIPS submission, API integration test, or accepted import has been established. | Do not promise a ready-to-submit DIPS deliverable. Distinguish flight-plan notification from permission applications, and confirm fields and submission method with operators. [MLIT application portal](https://www.mlit.go.jp/koku/permitapproval/index.html). A CSV extension does not establish government acceptance. |

C21–C22 were reproduced with the following read-only checks on December 5, 2026, against `360f66f`. Nothing was submitted to an external system or aircraft.

```javascript
// Run as a node --input-type=module script from the repository root.
import fs from 'node:fs';
import { toGeoJSON, toTripsCSV, toDjiWpmlKmz } from './app/export.js';
const n = JSON.parse(fs.readFileSync('app/public/network.json', 'utf8'));
console.log(n.stations.length, n.lines.length, n.trips.length);
for (const [name, fn] of [
  ['GeoJSON', () => toGeoJSON(n).features.length],
  ['CSV', () => toTripsCSV(n)],
  ['KMZ', () => toDjiWpmlKmz(n, n.trips[0].id)],
]) {
  try { console.log(name, fn()); }
  catch (e) { console.log(name, 'FAIL', e.message); }
}
```

```text
0 3 13
GeoJSON 6
CSV FAIL Unknown station or line in OD-0001
KMZ FAIL Invalid stops: OD-0001
```

After implementation changes, update the commit, input hashes, command, expected trips, and actual export counts. Record general platform support, code existence, successful generation from current inputs, receiver acceptance, and actual aircraft operation as separate verification stages.
