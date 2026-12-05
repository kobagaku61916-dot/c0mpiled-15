#!/usr/bin/env bash
# 録画の前に、デモを始められる状態に戻す（優矢）
# 使い方: npm run demo:reset
#   - SPEC.md の rush_hour_drones を # でコメントに戻す（録画中に人が # を外す）
#   - engine/overrides.json を {} に戻し、平常時のダイヤで network.json を作り直す
#   - 稼働ログ（timeline.log）と run-* を消して、ダッシュボードを空にする
# 録画中の流れ: npm run demo（平常時 PASS）→ SPEC の # を外す → npm run demo（FAIL → 修復 → PASS）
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
