#!/usr/bin/env bash
# 生成エージェント（優矢）: SPEC.md と直前の feedback.md を渡して engine/ を直させる
# 使い方: factory/generate.sh <runDir> [<前の runDir>]
# claude が無ければ決定的な修復（運転間隔を計算で延ばす）に切り替える。
set -euo pipefail
RUN_DIR="$1"
PREV_DIR="${2:-}"

if [[ -n "$PREV_DIR" && -f "$PREV_DIR/feedback.md" ]]; then
  echo "TODO(優矢): $PREV_DIR/feedback.md を claude -p に渡して engine/ を直す"
fi
node engine/build.mjs
