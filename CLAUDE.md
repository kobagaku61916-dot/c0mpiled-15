# KŪRO Factory — 工場ルール

KŪRO（空路）は c0mpiled-15（2026-12-05、渋谷）のチーム制作物。
「SPEC.md を入れると、検証済みの空路とダイヤが出荷される工場」を作る。
チーム: 優矢・gakuさん・てった。正本の設計書はチームの共有ドキュメント「KŪRO（空路）チーム開発ベース」で、タブは次の4つ。

- **要件定義:** ゴール、プロダクト、機能要件・非機能要件、設計上の決定（下にサブタブ「てった担当」）
- **設計:** 工場ライン、リポジトリ構成、モジュール間の契約、SPEC.md の初版
- **当日の進め方:** 決めること、役割分担、タイムライン、90秒デモ台本
- **将来案 v2:** 今日は作らない案（高度層の作り直し・空中 JCT・オフライン検証）

このファイルとドキュメントが食い違ったら、ドキュメントに合わせる。

## 最終定義（要件定義より）

KŪRO は、地下鉄や高速道路と同じく一度検証して固定した空路の上で、イベントのたびにダイヤを組み直すコンパイラ（Event-driven timetable compiler for fixed, subway-grade drone airspaces）。

- 災害・大規模イベント・需要急増をきっかけに変わるのはダイヤ（運転間隔・発車時刻・増発・運休）だけ。空路は変えない。
- 工場が 生成 → 物理・視覚ゲート → 自己修復 を回し、検証済みの新しいダイヤを数分で出荷する。
- 売り先は自治体（B2G）と UTM 事業者（B2B）。配達代行はしない。

## 今の状態（骨組み）

- 下の構成どおりのフォルダと、各ファイルの骨組みがある。動くのは SPEC の読み込み（`engine/spec.mjs`）、`network.json` の書き出し、工場ラインの1周、駅と路線を描くだけのビューア。
- 経路と便は、`router.mjs` とダイヤ作りができるまで手書きの `tests/fixtures/network.handwritten.json`（路線4本・便10本、ビル余裕高と飛行禁止区域の違反 0）を `build.mjs` が使う。高度を SPEC で変えたら、この手書きデータも直す。
- 未実装の箇所には `TODO(担当者名)` が書いてある。ゲートは未実装のあいだ `SKIP` を返し、工場は「SKIP のゲートあり。未検査」と記録する。
- コマンド: `npm run build`（SPEC → network.json）、`npm test`、`npm run factory`（工場ライン）、`npm run dev`（ビューア）。
- リポジトリは https://github.com/kobagaku61916-dot/c0mpiled-15 （公開）。最初のコミットは 2026-12-05 13:27。

## git の進め方

- 自分の持ち場のフォルダ（優矢 `factory/`、gakuさん `engine/` と `tests/`、てった `app/`）だけを触る変更は、`git pull --rebase` してから `main` に直接 push する。コミットは小さく、30分に1回は push する。
- ファイルの形（`network.json`・ゲート出力・`trajectory.mjs` の引数と戻り値・`SPEC.md` の書式）を変えるときだけ PR にし、2人に声をかけて1人の OK でマージする。
- エージェントとして動くときは、指示された持ち場の外のファイルを書き換えない。
- push の前に `node --test` が通ることを確かめる（テストができるまでは省いてよい）。CI は入れない。
- 17:30 に `git tag demo-freeze`、提出する版に `git tag submit` を打つ。

## イベントの条件

- 提出は 19:30〜**20:30**。提出物は **90秒のデモ動画** と **GitHub の URL** の両方。
- 発表・動画は英語（チーム内の相談は日本語でよい）。
- 14:30 にオープニングがあり、作業が一度止まる。
- 当てる RFS は **AI for Local Governments**（YC Winter 2027。災害時に自治体が臨時空路を数分で立ち上げる）。チームで確定するまでは仮。
- イベントページ: https://luma.com/tptokyo2026_c0mpiled15

## 構成

```text
SPEC.md                 人間が書く唯一の入力（```yaml kuro ブロックだけを機械が読む）
engine/                 経路とダイヤを作る（gakuさん）
  trajectory.mjs        便 → 時刻ごとの位置。物理ゲートとビューアで共用
  router.mjs            路線・高度レイヤー・ビルの迂回の計算
  spec.mjs              SPEC.md の yaml kuro ブロックを読む（優矢）
  build.mjs             SPEC.md → app/public/network.json
  overrides.json        自己修復で書き換えるダイヤの調整（運転間隔など）
factory/                工場ライン（優矢）と検査ゲート
  orchestrator.sh       生成 → 物理ゲート → 視覚ゲート → 差し戻し（最大3周）
  generate.sh           生成エージェント（claude -p、無ければ決定的な修復）
  physics_gate.mjs      ニアミス・ビル・飛行禁止区域・高度レイヤーの総当たり検査（gakuさん）
  visual_judge.mjs      3アングル撮影 + VLM 採点（てった）
  gate.mjs              ゲートの出力を契約の形で書く共通部品
  logs/                 run-<n>/*.json, feedback.md, timeline.log（git には入れない）
tests/                  SPEC から作る検証テスト（node --test）
app/                    Vite + Three.js のビューアと管制ダッシュボード（てった）
```

技術: Node 22 の ESM（`.mjs`）、Vite + Three.js、Playwright。TypeScript は使わない。

## 生成エージェントとして動くとき

- 入力は `SPEC.md` と、直前の差し戻し `factory/logs/run-<n>/feedback.md`。
- 直してよいのは `engine/overrides.json` と `engine/` のコードだけ。`SPEC.md`・`factory/`・`tests/` は触らない。検査を緩めて通すのは禁止。
- 直したら `node engine/build.mjs` で `app/public/network.json` を作り直し、何をなぜ変えたかを1〜3行で出力する。

## ファイルの形（変えるときは全員に声をかける）

ドキュメントの「設計」タブにある「モジュール間の契約」の要約。

- `app/public/network.json` … `spec_hash`（元の SPEC）・`stations`・`lines`（方向ごとの経路 `tracks.down` / `tracks.up`）・`through_service`・`trips`（便。`stops` に駅ごとの `arr` / `dep`）。駅間は直線、駅で垂直に昇降する。
- ゲートの出力 `factory/logs/run-<n>/<gate>.json` … `{ gate, status: PASS|FAIL|SKIP, duration_ms, violations | scores, stats }`。
  - physics の `violations[].type` は `near_miss`・`building`（ビル余裕高 30m 未満）・`no_fly`・`layer`（巡航高度がレイヤーから ±5m 超）。各違反に関わった2便・時刻・位置・距離・`hint` を入れる。
  - visual は `scores`（`building_clearance` / `crossing_visible` / `ui_readable`、各 0〜10）と `notes`。全項目 7 以上で PASS、API キーが無ければ SKIP。
- 差し戻し `factory/logs/run-<n>/feedback.md` … FAIL したゲートの `violations` 上位10件と `hint` の箇条書き。
- 稼働ログ `factory/logs/timeline.log` … 1行1イベント（`[14:02:11] run-2 physics PASS 0 violations (398ms)`）。デモ画面にそのまま流す。

## 当日の段取り（ドキュメントの「当日の進め方」タブより）

- 13:00 に優矢が手書きの `network.json`（路線4本・便10本）を置き、13:30 に gakuさんが `engine/trajectory.mjs` を出す。
- 15:30 に各自の部品をつなぐ。17:30 までに FAIL→PASS が確実に再現できなければ、新機能を止めてそこだけに集中する。
- 17:30 以降は見た目・英語の動画・README だけを触り、ファイルの形と検査の仕組みは変えない。
- 20:00 に動画を書き出して提出（目標）、20:30 が締切。

## 決めてある設計（要件定義より）

- 座標は渋谷駅が原点。x = 東、z = 北、y = 高度。単位はメートルと秒。Three.js では `(x, y, -z)`。
- 急行は 110m（G 線）と 145m（F 線）の2層、各停は 75m。どの層も 35m 離れている（ニアミスの垂直 30m に余裕がある）。150m 以上は航空法の許可が要るので使わない。渋谷の出口で G と F を立体交差させる。
- 駅とビルは実在の位置。ビル判定の正本は `app/public/plateau_buildings.json`（PLATEAU 2025 渋谷区、36,707棟の外形と実測高さ）で、`engine/plateau.mjs` の `buildingClearanceViolations()` で検査できる。SPEC.md の `buildings` は目印の3棟。各停を 60m にすると、余裕高 30m を取ったまま渋谷の南を抜けられないので 75m にした。
- ニアミスは「水平 50m 未満かつ垂直 30m 未満」。駅から 150m 以内は駅の閉塞で管理し、判定の対象外。
- 上り・下りは進行方向の右へ 40m ずらした複線。
- 突風は巡航速度の ±30% のぶれ。ダイヤは一番遅い機体でも定時に着く速度で計画する（余裕時分）。
- 同じ SPEC と seed なら、毎回同じ結果になること（デモの FAIL→PASS を再現するため）。
- デモは `SPEC.md` の `rush_hour_drones: 50` の `#` を外すと run-1 が FAIL し、運転間隔を延ばした run-2 で PASS する流れ。ビルの迂回は最初から router が行い、平常時は PASS、ラッシュを足したときだけ FAIL になるようにする。
- 機体停止時の運転整理、認証・保存・公開サーバーは今日の対象外。
- 「将来案 v2」タブの内容（上り 70m・下り 90m、空中 JCT、オフライン検証）は今日は実装しない。現行の SPEC も変えない。
