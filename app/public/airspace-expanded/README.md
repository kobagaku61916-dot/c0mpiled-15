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
