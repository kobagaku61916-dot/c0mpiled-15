#!/usr/bin/env bash
# Reset generated demo state before recording (Yuya).
# Usage: npm run demo:reset
# Comment out rush_hour_drones in SPEC.md; the presenter can enable it during recording.
# Reset engine/overrides.json to {} and rebuild the normal scenario.
# Clear timeline.log and run-* logs for an empty dashboard.
# Record the measured baseline, enable rush demand, then run the repair demo; initial PASS is not guaranteed.
set -euo pipefail
cd "$(dirname "$0")/.."

sed -i.bak -E 's/^(  )rush_hour_drones:/\1# rush_hour_drones:/' SPEC.md && rm -f SPEC.md.bak
echo '{}' > engine/overrides.json
node engine/build.mjs >/dev/null
mkdir -p factory/logs
for d in factory/logs/run-1 factory/logs/run-2 factory/logs/run-3; do rm -rf "$d"; done
: > factory/logs/timeline.log

grep -n 'rush_hour_drones' SPEC.md
echo "ready: overrides {} · timeline.log empty · next: npm run demo"
