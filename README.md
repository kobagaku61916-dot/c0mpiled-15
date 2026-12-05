# KŪRO 空路

**Event-driven timetable planning for fixed drone corridors.**

KŪRO explores how the operating principles of a metro network—fixed routes, shared sections and coordinated departures—can support urban drone traffic. The prototype generates a timetable, checks its modeled constraints and repairs scheduling conflicts.

Built at c0mpiled-15 in Shibuya by 優矢, gaku and てった.

[3D viewer](#open-the-3d-viewer) · [Video](app/public/videos/README.md) · [Factory demo](docs/development.md#factory-demo) · [Data catalog](docs/data.md) · [Business story](PITCH.md)

## Open the 3D viewer

Requires **Node.js 22+**. The published study data and display model are included in the repository.

```sh
npm ci
npm run dev
```

Open **http://localhost:5173/?net=roads&airspaceData=expanded** in Chrome or Edge.

In **経路の高度**, select **斜め昇降 → 140 m 巡航**, then search for **RAMP140-P01-P03** to inspect a road-following climb from 100 m to 140 m and descent to 100 m. These heights use the study's assumed ground plane.

- [Watch the 48-second video](app/public/videos/shibuya-road-routes.mp4) or open `http://localhost:5173/videos/shibuya-road-routes.mp4` with the server running.
- [Download the standalone HTML](app/public/airspace-expanded/kuro-claude-artifact.html) and open it locally to explore the airspace mesh and six route modes offline.
- [Use the Matrice 400 display model](app/public/models/README.md), converted from DJI's official STEP geometry.

## Two working parts

| Part | Input / output | Current scope |
| --- | --- | --- |
| **Shibuya road study** | PLATEAU and reference-zone data → `app/public/airspace-expanded/` | Port candidates, road-overhead routes, altitude alternatives and geometry audits |
| **Timetable factory** | `SPEC.md` + `engine/overrides.json` → `app/public/network.json` | An 8-station, 4-line demo with timetable generation, conflict checks and repair |

**The road study is not yet an input to the timetable engine.** Use `airspace-expanded` for the latest road-route video; use the SPEC network for the scheduling demo.

The road study covers a 54.75 km² analysis grid and 120 candidate sites:

| Route family | Successful candidates |
| --- | ---: |
| Primary port-pair routes | 4,971 of 7,140 pairs |
| Fixed altitude: 60 / 100 / 140 m | 4,570 / 4,965 / 4,971 |
| Sloped transitions: 60 / 140 m cruise | 2,138 / 2,310 |

Alternative families overlap; these counts are not simultaneous flight capacity. The audits check the geometry under stated assumptions. Terrain-relative altitude, aircraft dynamics, landing connections and flight authorization remain unverified. See the [data catalog and audit boundaries](docs/data.md).

## Run the factory demo

```sh
npm run build
npm test
npm run physics
npm run demo
```

The factory uses Bash; on Windows, `npm run demo` selects Git for Windows' Bash. The visual gate needs `ANTHROPIC_API_KEY` and reports **SKIP** without it. A run with SKIP is not fully visually verified. See [setup, commands and the rush-hour scenario](docs/development.md).

```text
SPEC + overrides → routes and timetable → physics / visual checks → output
                         ↑                       │
                         └──── repair on FAIL ───┘
```

## Repository guide

| Location | Purpose |
| --- | --- |
| [docs/](docs/README.md) | Architecture, setup, data catalog and contribution notes |
| [SPEC.md](SPEC.md) | Machine-readable factory demo input |
| [PITCH.md](PITCH.md) | Business story, evidence and open assumptions |
| [engine/](engine/) | Route, trajectory and timetable calculations |
| [factory/](factory/) | Generation, verification and repair loop |
| [app/](app/) | Vite + Three.js viewer |
| [app/scripts/](app/scripts/) | Data generation, audits, export and recording tools |
| [app/public/](app/public/) | Published datasets, model and video |
| [tests/](tests/) | Core contract and behavior tests |

The prototype's clearances, separations and slopes are model assumptions, not regulatory minima or proof of operational safety. Source data and model attribution stay with their published artifacts.
