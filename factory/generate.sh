#!/usr/bin/env bash
# Generator agent (Yuya): use SPEC.md and previous feedback.md to repair engine/.
# Usage: factory/generate.sh <runDir> [<previousRunDir>]
# Final stdout lines describe changes and appear in timeline.log.
#
# Generation mode (KURO_GEN environment variable):
# claude: repair via claude -p (default when the CLI is available).
# fallback: deterministic repair using factory/repair.mjs; use this for reproducible recordings.
# Unavailable/failed/timed-out Claude or forbidden edits trigger the fallback.
set -uo pipefail
cd "$(dirname "$0")/.."
RUN_DIR="$1"
PREV_DIR="${2:-}"
MODE="${KURO_GEN:-claude}"
TIMEOUT_S="${KURO_GEN_TIMEOUT:-180}"
mkdir -p "$RUN_DIR"

build() { node engine/build.mjs >"$RUN_DIR/build.log" 2>&1 || { cat "$RUN_DIR/build.log"; return 1; }; }
# English timeline summary; keep build.mjs output in build.log.
summary() {
  node --input-type=module -e 'import {readFileSync} from "node:fs";import {loadSpec} from "./engine/spec.mjs";const n=JSON.parse(readFileSync("app/public/network.json","utf8"));const d=new Set(n.trips.map(t=>t.drone)).size;const h=n.overrides?.headway_s;console.log(`generate built ${n.trips.length} trips · ${d} drones · headway ${h ? h+"s" : loadSpec().service.headway_s+"s (SPEC)"}`)'
}

# The first run, without feedback, only builds.
if [[ -z "$PREV_DIR" || ! -f "$PREV_DIR/feedback.md" ]]; then
  build || exit 1
  summary
  exit 0
fi

fallback() {
  node factory/repair.mjs "$PREV_DIR" || return 1
}

run_claude() {
  command -v claude >/dev/null || { echo "generate claude CLI not found → deterministic repair"; return 1; }

  # Back up protected files and restore them if the agent changes them.
  local guard; guard="$(mktemp -d)"
  cp SPEC.md "$guard/"
  rsync -a --exclude logs factory/ "$guard/factory/"
  rsync -a tests/ "$guard/tests/"

  local prompt
  prompt="You are the KŪRO factory generator. A physics or visual gate failed. Repair the timetable for the next run.

Rules:
- Edit only engine/overrides.json and engine/ source. Do not modify SPEC.md, factory/ or tests/.
- Never weaken checks to obtain PASS. Keep airway geometry and altitude layers fixed; solve through headways, departure times, additional service or cancellations.
- After changes, run node engine/build.mjs to regenerate app/public/network.json.
- Finish with only 1-3 English lines explaining what changed and why, at most 80 characters per line; these appear in the demo.

=== SPEC.md ===
$(cat SPEC.md)

=== Revision request $PREV_DIR/feedback.md ===
$(cat "$PREV_DIR/feedback.md")

=== Current engine/overrides.json ===
$(cat engine/overrides.json)"

  local out rc
  out="$(perl -e 'alarm shift; exec @ARGV' "$TIMEOUT_S" \
    claude -p "$prompt" \
      --allowedTools "Read" "Glob" "Grep" "Edit(engine/**)" "Bash(node engine/build.mjs)" \
      2>"$RUN_DIR/claude.err")"
  rc=$?
  printf '%s\n' "$out" >"$RUN_DIR/claude.out"

  local broke=0
  if ! cmp -s SPEC.md "$guard/SPEC.md"; then cp "$guard/SPEC.md" SPEC.md; broke=1; fi
  if ! diff -rq --exclude logs factory "$guard/factory" >/dev/null; then rsync -a --delete --exclude logs "$guard/factory/" factory/; broke=1; fi
  if ! diff -rq tests "$guard/tests" >/dev/null; then rsync -a --delete "$guard/tests/" tests/; broke=1; fi
  rm -rf "$guard"

  if (( broke )); then echo "generate agent touched SPEC/factory/tests → reverted, deterministic repair"; return 1; fi
  if (( rc != 0 )); then echo "generate agent failed (exit $rc: $(head -1 "$RUN_DIR/claude.err" | cut -c1-80)) → deterministic repair"; return 1; fi
  printf '%s\n' "$out" | grep -v '^[[:space:]]*$' | tail -3 | sed 's/^/generate agent: /'
}

if [[ "$MODE" == "claude" ]] && run_claude; then
  :
else
  fallback || { echo "generate cannot repair"; exit 1; }
fi
build || exit 1
summary
