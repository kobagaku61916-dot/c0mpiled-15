#!/usr/bin/env bash
# 全カットを video/out/<shot>.mp4 に書き出す（優矢）
cd "$(dirname "$0")/.."
rm -rf video/out/preview  # 確認用の静止画は毎回消す
B=/Applications/Blender.app/Contents/MacOS/Blender
for s in ${@:-flythrough nearmiss fixed overview rushfail finale station}; do
  S=$(date +%s)
  $B -b video/city.blend -P video/shot.py -- "$s" 2>&1 | grep -E 'Error|Traceback|done' 
  echo "$s $(( $(date +%s) - S ))s"
done
