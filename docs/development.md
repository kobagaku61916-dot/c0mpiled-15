# Development

Run commands from the repository root.

## Setup

- Node.js 22+ and npm for the viewer and factory.
- Bash for factory orchestration. On Windows, install Git for Windows; `npm run demo` locates its Bash. `KURO_BASH` can specify another Bash executable.
- Chrome for the browser smoke checks. Recording additionally needs Playwright's recording FFmpeg and a system FFmpeg; see the [video guide](../app/public/videos/README.md).
- Python is needed only to regenerate or audit GIS data. See the [expanded study](../app/public/airspace-expanded/README.md) for dependencies and external inputs.

```sh
npm ci
npm run dev
```

The viewer uses port 5173 by default. The included published data is sufficient to view the road study.

## Commands

| Command | Purpose |
| --- | --- |
| `npm run build` | Generate the SPEC demo's `app/public/network.json` |
| `npm test` | Run the core Node test suite |
| `npm run physics` | Check the generated SPEC network |
| `npm run viewer:build` | Build the frontend into `app/dist/` |
| `npm run dev` | Start the local viewer |
| `npm run demo` | Run the factory with deterministic repair |
| `npm run factory` | Run the factory with its configured generator; requires Bash on PATH |
| `node app/scripts/export.mjs` | Generate prototype exports from the SPEC network into `app/public/export/` |
| `node app/scripts/record_tour.mjs` | Record the current road study; see recording dependencies above |

Prototype exports have not been verified by import into FlightHub 2 / Matrice 400 or by submission to DIPS. They do not export the road study.

## Factory demo

```sh
npm run build
npm test
npm run physics
npm run demo
```

The visual gate needs `ANTHROPIC_API_KEY`. Without the key it reports SKIP, and the factory can finish with that skip explicitly recorded. Store credentials in your local environment, not committed files.

For the rush-hour scenario, enable `rush_hour_drones: 50` in SPEC and run `npm run demo`. Inspect the logged conflict and scheduling repair. The precise output follows the current SPEC and implementation.

**These commands write working files:** build rewrites `app/public/network.json`; the demo also resets or adjusts `engine/overrides.json` and replaces per-run logs. Check `git status` afterward and keep deliberate SPEC changes separate from generated output.

`npm run demo:reset` resets the rush-hour setting, overrides and demo logs. Use it only when those changes are intended. On Windows, run that Bash-based command from Git Bash.

## Browser and data checks

With the viewer running in another terminal:

```sh
node app/scripts/road_routes_smoke.mjs
node app/scripts/matrice400_smoke.mjs
```

The road check writes screenshots under `factory/logs/screenshots/`. Existing tracked PNG snapshots in `app/` are retained, but new checks do not overwrite them.

To check the expanded standalone HTML in PowerShell:

```powershell
$env:KURO_ARTIFACT_PATH = (Resolve-Path 'app/public/airspace-expanded/kuro-claude-artifact.html').Path
node app/scripts/claude_artifact_smoke.mjs
```

To rebuild that HTML, specify the dataset explicitly; the builder's default is the original study:

```sh
node app/scripts/build_claude_artifact.mjs --data-dir app/public/airspace-expanded
```

Python route tests and mesh tests:

```sh
python -m unittest discover -s app/scripts -p '*_test.py'
node --test app/scripts/airspace_mesh.test.mjs
```

Python tests require the dependencies documented with the expanded study. Full geometry audits are separate scripts listed there.

## Working with teammates

Follow the [team workflow](../CLAUDE.md). Inspect existing uncommitted changes before editing, and use a separate worktree for overlapping work. Keep dataset paths, SPEC syntax, network contracts and gate behavior stable unless a coordinated change is intended.

Stage explicit files instead of a blanket `git add .`. Preserve source attribution and input hashes when publishing new data. Include the validation actually run in a PR, and distinguish the road geometry audits from the factory physics gate.
