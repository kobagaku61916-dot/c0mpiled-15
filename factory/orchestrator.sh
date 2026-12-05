#!/usr/bin/env bash
# Factory loop (Yuya): generate, physics gate, visual gate, feedback; at most three runs.
# Usage: npm run factory; use KURO_GEN=fallback for deterministic demo repair.
# Environment: KURO_GEN (see generate.sh), KURO_KEEP_OVERRIDES=1 to retain previous repairs.
set -uo pipefail
cd "$(dirname "$0")/.."
mkdir -p factory/logs
LOG=factory/logs/timeline.log
log() { echo "[$(date +%H:%M:%S)] $*" | tee -a "$LOG"; }

# Clear previous repairs so each ordinary run starts from the baseline schedule.
if [[ "${KURO_KEEP_OVERRIDES:-}" != "1" ]]; then echo '{}' > engine/overrides.json; fi

# Run a gate, append its last output line to the timeline, and preserve its exit code.
gate() {
  local n="$1" name="$2" script="$3" out rc
  out="$(node "$script" "factory/logs/run-$n" 2>&1)"; rc=$?
  log "run-$n $(printf '%s\n' "$out" | grep "^$name " | tail -1 | sed 's/ — .*//' || echo "$name ERROR")"
  [[ $rc -eq 0 ]] || printf '%s\n' "$out" >"factory/logs/run-$n/$name.out"
  return $rc
}

reject() {
  local n="$1"
  log "run-$n $(node factory/feedback.mjs "factory/logs/run-$n")"
  PREV="factory/logs/run-$n"
}

headway() { node --input-type=module -e "import {loadSpec} from './engine/spec.mjs'; import o from './engine/overrides.json' with {type:'json'}; console.log(o.headway_s ? o.headway_s+'s' : loadSpec().service.headway_s+'s (SPEC)')"; }

log "factory start (repair: ${KURO_GEN:-claude})"
PREV=""
for n in 1 2 3; do
  RUN="factory/logs/run-$n"
  rm -rf "$RUN" && mkdir -p "$RUN"
  log "run-$n generate start"
  if ! out="$(bash factory/generate.sh "$RUN" "$PREV" 2>&1)"; then
    printf '%s\n' "$out" | while IFS= read -r l; do log "run-$n $l"; done
    log "run-$n generate ERROR"; exit 1
  fi
  printf '%s\n' "$out" | grep '^\(generate\|repair\)' | while IFS= read -r l; do log "run-$n $l"; done

  if ! gate "$n" physics factory/physics_gate.mjs; then reject "$n"; continue; fi
  if ! gate "$n" visual factory/visual_judge.mjs; then reject "$n"; continue; fi

  if grep -q '"status": "SKIP"' "$RUN"/*.json; then
    log "run-$n SHIP headway $(headway) · some gates skipped"
  else
    log "run-$n SHIP headway $(headway) · verified"
  fi
  exit 0
done
log "no PASS after 3 runs, stopping. A human needs to decide"
exit 1
