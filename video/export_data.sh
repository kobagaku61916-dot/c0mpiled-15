#!/usr/bin/env bash
# 最新の engine で、動画に使うデータを作り直す（優矢）
# 空路やダイヤが変わったら: bash video/export_data.sh → video/render_all.sh → python3 video/compose.py
#   normal.json      平常時
#   rush_fail.json   ラッシュ・修復前（run-1 で FAIL するダイヤ）と rush_fail_physics.json（ニアミスの一覧）
#   rush_fixed.json  ラッシュ・修復後（工場が出荷したダイヤ）
#   rush_timeline.log / spec_excerpt.txt  ターミナルの場面に使う実際のログと SPEC
#   agent/timeline.log  Claude のエージェントが直した回の実際のログ（KURO_GEN=claude。claude が無ければ決定的な修復の回）
# 途中で失敗したら video/data は前のまま残す
# 空路は車道上空の3層ネットワーク（gakuさんの engine/od。KURO_MODE は不要になった）
export KURO_MODE=${KURO_MODE:-}
set -euo pipefail
cd "$(dirname "$0")/.."
D=video/data
NEW=$(mktemp -d)
trap 'npm run -s demo:reset >/dev/null 2>&1 || true; git checkout -q app/public/network.json 2>/dev/null; git checkout -q app/public/airways.sample.json 2>/dev/null; rm -rf "$NEW"' EXIT
rush_on() { sed -i.bak -E 's/^(  )# rush_hour_drones:/\1rush_hour_drones:/' SPEC.md && rm SPEC.md.bak; }

npm run -s demo:reset >/dev/null
KURO_MODE=$KURO_MODE node engine/build.mjs >/dev/null
cp app/public/network.json "$NEW/normal.json"

# 1) 修復前（overrides なし）のラッシュ
rush_on
echo '{}' > engine/overrides.json && node engine/build.mjs >/dev/null
cp app/public/network.json "$NEW/rush_fail.json"
grep -n '' SPEC.md | sed -n '/^[0-9]*:buildings:/,/^[0-9]*:```/p' | cut -d: -f2- > "$NEW/spec_excerpt.txt"

# 2) 工場を回す（AI の修復。使えなければ決定的な修復）
GEN=claude; command -v claude >/dev/null || GEN=fallback
KURO_GEN=$GEN bash factory/orchestrator.sh >/dev/null 2>&1 || true
grep -q 'SHIP' factory/logs/timeline.log || { echo "rush の工場が SHIP しなかった。factory/logs/timeline.log を見ること"; exit 1; }
grep -q 'run-1 physics FAIL' factory/logs/timeline.log || echo "注意: run-1 が FAIL していない（デモの FAIL→PASS にならない）"
mkdir -p "$NEW/agent"
cp factory/logs/timeline.log "$NEW/agent/timeline.log"
cp factory/logs/timeline.log "$NEW/rush_timeline.log"
cp factory/logs/run-1/physics.json "$NEW/rush_fail_physics.json"
cp app/public/network.json "$NEW/rush_fixed.json"

npm run -s demo:reset >/dev/null
rm -rf "$D" && mv "$NEW" "$D" && mkdir -p "$NEW"
node video/sample.mjs
git status --short -- SPEC.md engine app/public | grep . && echo "注意: 上のファイルが元に戻っていない" || echo "data ready ($GEN で修復。SPEC・overrides は元に戻した)"
