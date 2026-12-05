#!/usr/bin/env bash
# 生成エージェント（優矢）: SPEC.md と直前の feedback.md を渡して engine/ を直させる
# 使い方: factory/generate.sh <runDir> [<前の runDir>]
# 標準出力の最後の数行が timeline.log に載る（何をなぜ変えたか）。
#
# 生成モード（環境変数 KURO_GEN）:
#   claude   … claude -p で直す（既定。claude コマンドがあるとき）
#   fallback … 決定的な修復（factory/repair.mjs で運転間隔を延ばす）。デモ録画はこちら
# claude が無い・失敗・時間切れ・触ってはいけないファイルを変えた → fallback に切り替える。
set -uo pipefail
cd "$(dirname "$0")/.."
RUN_DIR="$1"
PREV_DIR="${2:-}"
MODE="${KURO_GEN:-claude}"
TIMEOUT_S="${KURO_GEN_TIMEOUT:-180}"
mkdir -p "$RUN_DIR"

build() { node engine/build.mjs >"$RUN_DIR/build.log" 2>&1 || { cat "$RUN_DIR/build.log"; return 1; }; }
# timeline に載せる英語の要約（build.mjs の出力は build.log に残す）
summary() {
  node --input-type=module -e 'import {readFileSync} from "node:fs";import {loadSpec} from "./engine/spec.mjs";const n=JSON.parse(readFileSync("app/public/network.json","utf8"));const d=new Set(n.trips.map(t=>t.drone)).size;const h=n.overrides?.headway_s;console.log(`generate built ${n.trips.length} trips · ${d} drones · headway ${h ? h+"s" : loadSpec().service.headway_s+"s (SPEC)"}`)'
}

# run-1（差し戻しなし）は作るだけ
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

  # 触ってはいけないファイルの控え（claude が変えたら戻す）
  local guard; guard="$(mktemp -d)"
  cp SPEC.md "$guard/"
  rsync -a --exclude logs factory/ "$guard/factory/"
  rsync -a tests/ "$guard/tests/"

  local prompt
  prompt="あなたは KŪRO 工場の生成エージェント。物理・視覚ゲートが FAIL したので、ダイヤを直して次の run で PASS させる。

ルール:
- 直してよいのは engine/overrides.json と engine/ のコードだけ。SPEC.md・factory/・tests/ は触らない。
- 検査を緩めて通すのは禁止。空路（経路・高度レイヤー）は変えず、ダイヤ（運転間隔・発車時刻・増発・運休）で解く。
- 直したら必ず node engine/build.mjs を実行して app/public/network.json を作り直す。
- 最後に、何をなぜ変えたかを英語で1〜3行だけ出力する（デモ画面にそのまま流れる。1行80文字以内）。

=== SPEC.md ===
$(cat SPEC.md)

=== 差し戻し $PREV_DIR/feedback.md ===
$(cat "$PREV_DIR/feedback.md")

=== 今の engine/overrides.json ===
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
