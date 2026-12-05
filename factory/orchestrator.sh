#!/usr/bin/env bash
# 工場ライン（優矢）: 生成 → 物理ゲート → 視覚ゲート → 差し戻し を最大3周回す
set -uo pipefail
cd "$(dirname "$0")/.."
LOG=factory/logs/timeline.log
log() { echo "[$(date +%H:%M:%S)] $*" | tee -a "$LOG"; }

PREV=""
for n in 1 2 3; do
  RUN="factory/logs/run-$n"
  rm -rf "$RUN" && mkdir -p "$RUN"
  log "run-$n generate start"
  bash factory/generate.sh "$RUN" "$PREV" || { log "run-$n generate ERROR"; exit 1; }

  if ! node factory/physics_gate.mjs "$RUN"; then
    log "run-$n physics FAIL"
    # TODO(優矢): physics.json の violations 上位10件と hint から feedback.md を作る
    PREV="$RUN"; continue
  fi
  log "run-$n physics $(node -p "require('./$RUN/physics.json').status")"

  if ! node factory/visual_judge.mjs "$RUN"; then
    log "run-$n visual FAIL"
    PREV="$RUN"; continue
  fi
  log "run-$n visual $(node -p "require('./$RUN/visual.json').status")"
  if grep -q "\"SKIP\"" "$RUN"/*.json; then log "run-$n SHIP（SKIP のゲートあり。未検査）"; else log "run-$n SHIP"; fi
  exit 0
done
log "3周で PASS しなかったので止める。人間の判断が必要"
exit 1
