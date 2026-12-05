# 渋谷区既存データの拡張版

既存 PLATEAU ZIP の未使用部分を再処理した候補評価用データです。渋谷駅原点（緯度35.658、経度139.7016）、東向き x=[-4800,2500]、北向き z=[-2900,4600] m。25 m 格子292×300、87,600セル、54.75 km²です。

入力は `13113_shibuya-ku_pref_2025_citygml_1_op.zip`。建物89,170棟、道路5,709ポリゴンを収録しています。土地利用295,095要素を再処理し、未分類13セルは候補扱いにしません。既知の建物・公式区域との重なりでは除外区分を優先します。追加自治体の ZIP は取得していません。

GSI の公式参考区域は2026-12-05に全範囲の必要タイルを再取得し、37ポリゴン・19施設を抽出しました。詳細 URL・取得時刻・ハッシュは `official-zones.provenance.json`、全入力のハッシュと境界は `expanded-region.json` に記録しています。臨時区域レイヤーは取得不能（HTTP 404）で、規制なしを意味しません。

再生成（リポジトリ直下、Python標準ライブラリと Node.js、通信環境が必要）:

```powershell
python app/scripts/airspace_expand.py ../13113_shibuya-ku_pref_2025_citygml_1_op.zip
```

出力先はこの `airspace-expanded` ディレクトリで、現行 `airspace` は変更しません。基礎データ生成の実測は196.2秒でした。後続のポート・経路生成には numpy、scipy、shapely、PyYAML を導入した Python 環境が必要です。`road_ports.py` と `road_routes.py` の `--region` にこの `expanded-region.json`、`--input-dir` と `--output-dir` にこのディレクトリを指定します。候補数・選定距離などの設定は生成されたポートのメタデータを参照してください。

これは実飛行可能性の証明ではありません。建物は最初の LOD0 外形と measuredHeight、平坦な地盤を仮定しています。DEM、道路高架との垂直関係、電線、樹木、着陸地点と接続、許可承認、風雨、人流、臨時規制は未検証です。公式参考区域は告示図との照合が必要です。車道上空の経路接続点と離着陸候補地を区別します。

出典: [PLATEAU公式オープンデータ](https://www.mlit.go.jp/plateau/open-data/)、[国土地理院レイヤー定義](https://maps.gsi.go.jp/layers_txt/layers7.txt)。抽出件数・格子・処理時間は本生成処理の計算結果です。

## 需要候補の増員と車道上空の経路

拡張版は120候補、うち100候補が同じ連結車道成分に属します。81,439件の用途付き建物を需要代理指標の計算に使用しました。これは実際の荷物件数や顧客需要を測ったものではありません。既存40候補のID、建物内の仮候補座標、車道上空の接続座標は完全一致で保持しました。旧40候補は `seed-road-ports.json`、互換性の検査結果は `road-ports-compatibility.json` に保存しています。グラフのノード番号と成分番号は範囲拡張によって変わります。

主成分には50 m以上の接続点間隔で候補を追加し、その他の追加候補は180 m間隔で選びました。既存候補は移動していません。需要指標70%と地理分散30%のスコアによる貪欲選定で、候補数の数学的最大化や事業性を保証しません。

全120候補の異なる組合せ7,140要求に対し、4,971経路が生成成功、2,169要求は不接続で失敗しました。往復を二重計上せず各組合せに一方向の要求を作っています。既存SPECの駅間要求は引き続き0/7成功で、独立したデモ1本と需要候補間経路を区別しています。成功は車道上空の接続点同士に限り、建物の候補位置から車道までの接続や着陸を保証しません。

経路生成の実測は75.5秒でした。独立実装による `road-routes-validation.json` では、成功した需要候補間4,971経路すべてが幾何監査を通過しました。共有部分をまとめた3,665線分について、機体包絡の仮定を含む車道内包含・公式区域との非交差・建物モデルとの非干渉を検査しています。これは実飛行の承認ではありません。生成JSONは約23.2 MB、GeoJSONは約27.5 MBです。17件の選定・経路単体テストも通過しています。

再生成には numpy、scipy、shapely、PyYAML を導入した Python を使用します。以下はリポジトリ直下で実行し、現行 `airspace` を上書きしません。

```powershell
python app/scripts/road_ports.py --input-dir app/public/airspace-expanded --region app/public/airspace-expanded/expanded-region.json --output-dir app/public/airspace-expanded --count 120 --main-count 100 --main-spacing-m 50 --seed-ports app/public/airspace-expanded/seed-road-ports.json
python app/scripts/road_routes.py --input-dir app/public/airspace-expanded --region app/public/airspace-expanded/expanded-region.json --output-dir app/public/airspace-expanded --ports app/public/airspace-expanded/road-ports.json
python app/scripts/validate_road_routes.py --data-dir app/public/airspace-expanded --building-path app/public/airspace-expanded/plateau_buildings.json
python -m unittest discover -s app/scripts -p '*_test.py'
```

初回生成は昇格前の `app/public/airspace/road-ports.json` をseed入力としました。保存した `seed-road-ports.json` は同一内容で、互換監査にそのSHA-256を記録しています。元データの出典と計算条件・未検証事項は各provenance、region、ポートと経路JSONも参照してください。

## 定高度の代替候補ファイル

`road-route-altitudes.json` は既存の主経路を変更せず、60/100/140 mごとに同じ車道接続XYを使えるか検査する別成果物です。各高度のグラフから上下移動の辺を取り除き、その層内で連続する経路だけを生成します。端点は仮の屋上高さ+5 mより上で、道路・公式区域・建物の条件を満たす必要があります。成立しない端点を別のXYへ移しません。屋上からその高さまでの離着陸接続は未検証です。

JSONの `routes` は各高度×全ポート組合せの要求です。各項目は `id`、`kind: altitude_alternative`、`altitude_m`、`primary_route_id`、`from_port`、`to_port`、`status` を持ちます。成功時は `points: [[x,高度,z],...]` を保存します。ただし既存主経路が同じ高度・同じ端点で成立している場合は、座標の二重保存を避けて `geometry_ref: {file: road-routes.json, route_id: PORT-...}` で参照します。失敗は `failure_reason`、端点の失敗なら `endpoint_failures` に理由を保持します。高度別件数は `summary.by_altitude` にあり、新たな座標列と既存主経路への参照を区別します。

複数高度の候補は機体間離隔、航路容量、同時運航、ダイヤ競合を検証した結果ではありません。見た目のための上下動や未検証の屋上接続を付け足していません。

生成結果は60 mで4,570成功（適格端点114）、100 mで4,965成功（適格119、すべて既存主経路参照）、140 mで4,971成功（適格120）です。各高度7,140要求、合計21,420要求のうち14,506候補が成立し、新しい座標列は9,541本です。100 mの参照を新規経路として二重計上しません。生成時間は150.8秒、ファイルは約20.05 MBです。

`road-route-altitudes-validation.json` では14,506成功候補すべてについて端点XY・屋上高さ条件・定高度・参照先ハッシュを確認し、独立した幾何監査コードで10,064個の共有線分を検査して通過しました。上下辺を使わずに障害物を越えられないこと、低い端点を勝手に動かさないこと、参照の高度一致、端点改変の検出などを含め単体テスト22件も通過しています。

さらに別担当が作成した `validate_altitude_candidates.py` は生成器・前記監査器を読み込まず、全14,506成功候補・816,870頂点を含むポリラインを別構築の道路内側領域、公式区域、建物領域に照合しました。エラー0、実測9.9秒で、結果は `road-route-altitudes-independent-validation.json` に保存しています。

```powershell
python app/scripts/road_altitudes.py --data-dir app/public/airspace-expanded
python app/scripts/validate_road_altitudes.py --data-dir app/public/airspace-expanded
```

## 道路沿いの斜め上昇・下降

`road-route-ramps.json` は定高度候補のXY折れ線を維持し、元ポートの車道接続XYZを始終点とする斜め上昇・巡航・下降の候補です。`road-route-ramps-prototype.json` は先行した実データ3件の試作です。最大勾配10%は未検証の設計仮定で、20 mの高度変更に200 m、40 mに400 mの道路沿い水平距離を必要とします。100→140→100 mには合計800 m以上が必要です。距離不足を垂直線で補いません。

始終点は車道上空の接続点で、建物サイトとの離着陸接続ではありません。道路の角を斜めに横切る平滑化も行いません。区間全体が道路の内側2 mに収まり、公式区域から2 m超離れ、各直線区間の最低高度で建物高+5 mを上回ることを検査します。この建物判定は保守的で、実際には可能な上昇を不成立にする場合があります。水平旋回半径、速度、角での減速、加速度、風、電池、機体の上昇性能は未検証です。

各 `routes` 項目は `kind: sloped_altitude_alternative`、`base_altitude_candidate_id`、`cruise_altitude_m`、ポートID、成否を持ちます。成功時の `points` は連続的に変化する仮高度を含むXYZです。`profile` に進入・退出ランプの水平距離と巡航開始・終了の道程、`max_gradient` に計算した最大勾配を記録します。不成立は `failure_reason` に保存します。既存主経路と定高度候補は変更しません。

先行3件は140 m巡航2件、60 m巡航1件が成立し、別実装の幾何監査で498線分を検査して通過しました。端点XYZ保持、元XY折れ線との一致、勾配・高度プロファイルも検査しています。40 m・20 mの必要距離、曲がり角の保持、垂直辺や道路の隙間の拒否、保守的な建物判定、過大勾配の検出を含む単体テスト28件が通過しています。

全生成では60/140 m巡航の14,280要求から4,448候補が成立しました（60 m巡航2,138、140 m巡航2,310）。必要ランプ距離不足5,093件、元定高度候補が不成立4,739件は失敗理由を保持しています。生成17.5秒、約18.0 MB、成功候補の座標は計378,787頂点です。例 `RAMP140-P25-P119` は100→140 m、`RAMP140-P01-P03` は100→140→100 mの斜め遷移を含みます。

全件の独立監査 `road-route-ramps-validation.json` では4,448成功候補と40,320個の共有線分が通過しました。全要求の網羅、元接続XYZ、元XY折れ線、勾配・高度プロファイル、道路・公式区域・建物の全区間条件を確認しています。これは機体の実運航性能や離着陸・同時運航の検証を意味しません。

```powershell
python app/scripts/road_ramps.py --data-dir app/public/airspace-expanded --prototype
python app/scripts/validate_road_ramps.py --data-dir app/public/airspace-expanded --prototype
python app/scripts/road_ramps.py --data-dir app/public/airspace-expanded
python app/scripts/validate_road_ramps.py --data-dir app/public/airspace-expanded
```

別担当の独立実装 `validate_ramps_independent.py` でも、成功4,448件・全374,339辺を元の道路・公式区域・建物ポリゴンから再検査し、誤り0件でした。結果は `road-route-ramps-independent-validation.json` です。元の道路接続XYZ、道路境界2m、公式区域2m、建物高+5m、勾配10%以下を確認しています。実際の地形・機体性能・許可・同時運航は対象外です。
