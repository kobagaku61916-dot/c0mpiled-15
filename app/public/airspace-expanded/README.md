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

## 現在の経路データ

120候補ポートのIDと車道接続点を保持し、7,140組合せのうち4,971主経路を生成しています。残る2,169要求は不接続です。候補は建物用途などの代理指標から選定したもので、実需要や施設利用の合意ではありません。既存40候補との一致は `road-ports-compatibility.json`、選定条件は `road-ports.json` を参照してください。

| 用途 | ファイル |
|---|---|
| 主経路 | `road-routes.json` / `road-routes.geojson` |
| 60・100・140 mの定高度候補 | `road-route-altitudes.json` |
| 60・140 m巡航への斜め昇降 | `road-route-ramps.json` |
| 旧版39e9442との全主経路比較 | `road-smoothing-comparison.json` |
| メッシュ込みのオフライン表示 | `kuro-claude-artifact.html` |

JSONの座標は `[x, y, z]`（東、仮高度、北、単位m）。Three.jsでは `(x, y, -z)` です。`status: success` を選び、定高度候補の `geometry_ref` は同梱の主経路から解決してください。GeoJSONは経緯度と別の高度配列です。ID・端点・要求方向・失敗要求も保持しています。逆方向の飛行許可を意味しません。

## 格子状のうねりの修正

5 m格子の探索後に、全区間を検査して通れる直線へ置き換えます。残す角が元の角より鋭くならない条件を付け、直線化による折り返しを防ぎます。余裕がある角には接線でつながる半径10 mの円弧を入れます。この半径は設計仮定で、Matrice 400の認証値ではありません。

短い区間や狭い車道では半径を縮めず、角を残します。円弧は最大5度・弧長2 mごとに分割して折れ線で出力します。曲線と弦の差・座標丸め誤差を含む範囲が、道路内側2 mに収まり、公式区域と対象建物を避けることを確認します。出力する全線分も再検査し、端点と既存の垂直遷移は移動しません。

`validation.smoothing_metrics` に直線化前後の頂点数・丸めた角数・残った角数を記録します。円弧の分割点が増えるため、頂点数だけでは改善を判断できません。15度を超える水平の折れ曲がりは、全4,971主経路で270,232箇所から9,342箇所へ96.5%減り、90度超の折り返しは0件です（角度の数値誤差0.0001度を除く）。P01→P03は62箇所から0箇所です。入力ハッシュと検査結果は `road-smoothing-comparison.json` にあります。

旋回半径を経路全体で保証したものではありません。残った角の減速・停止・旋回方法、速度・加速度・風・電池・実機性能は別途検証が必要です。

## 定高度と斜め昇降

定高度候補も同じ直線化と角の処理を行います。接続XYを移さず、候補の仮屋上高+5 mより上であることを確認します。各高度7,140要求の成否・追加座標列・主経路参照件数は `summary.by_altitude` に記録しています。

斜め昇降は更新した定高度経路のXYを保持して高さを付けます。100→140→100 mには、仮定の勾配10%で道路沿いに計800 m以上必要です。直線化で距離が短くなると成立しなくなる候補もあります。距離不足を垂直線や遠回りで補いません。全14,280要求の成否と理由は `road-route-ramps.json` の `summary` に記録します。

各線分の最低高度を使って建物高+5 mとの干渉を保守的に判定します。`road-route-ramps-prototype.json` の3例も同じ最新版から生成します。P01→P03の140 m候補では100→140→100 mの昇降を確認できます。

再生成では4,127候補が成立しました（60 m巡航1,985、140 m巡航2,142）。旧版から321件減った理由は、直線化で水平距離が短くなり、勾配10%で昇降するための必要距離を確保できなくなったことです。距離不足5,414件、元の定高度候補が不成立4,739件を失敗として保持しています。定高度候補は従来どおり14,506件です。

## 検査とダイヤ側への受け渡し

`road-routes-validation.json`、`road-route-altitudes-validation.json`、`road-route-ramps-validation.json` は全成功経路の全線分を検査します。定高度・昇降には生成器を読み込まない別実装の `*-independent-validation.json` もあります。ハッシュが一致するデータ一式で使用してください。

ハッシュはファイルの実バイト列から計算します。このフォルダのJSON・GeoJSONと `../network.json` は `.gitattributes` で改行の自動変換を無効にし、別環境での取り出しでも入力と監査記録の対応を保ちます。既存のポート・区域データの差分の一部は、この改行保持だけによるものです。

現行mainの `engine/od/roads.mjs` は主経路・定高度候補・昇降候補を読み込んでダイヤ用グラフを作ります。OD側は座標を1 cmに丸め、複数経路の辺をつなぎ替えます。このフォルダの幾何監査と旋回角の比較は元の各候補に対するもので、組み替えたOD軌道の旋回性能や道路内包含を保証しません。取り込んだ版で `npm run build` とダイヤの検査を実行してください。

本版は、空の `engine/overrides.json` で `npm run build` すると、初回の素直組みでニアミス2件になります。`npm run demo` の既存自動修復は予約方式（`headway_s: 180`）へ切り替え、2周目で物理ゲートの違反0件・SHIPになりました。視覚AIゲートはAPIキーなしでSKIPです。同梱 `../network.json` はその修復後の記録で、再生成時は `npm run demo` を実行してください。エンジンやSPECのコードは変更していません。結果と入力ハッシュは `road-smoothing-integration.json` に記録します。

駅・路線がない現行のOD形式SPECでは旧G/F/T/Hの要求を生成しません。任意道路内点の実演1本はポート間4,971本に含めません。既存の `../videos/shibuya-road-routes.mp4` は旧経路の記録です。修正後はビューアまたは同梱HTMLで確認してください。

## 再生成

numpy、scipy、shapely 2以上、PyYAMLを導入したPythonを使い、リポジトリ直下で順に実行します。ポートの再選定は不要です。元の `airspace` は変更しません。

```powershell
python -m unittest discover -s app/scripts -p '*_test.py'
python app/scripts/road_routes.py --input-dir app/public/airspace-expanded --region app/public/airspace-expanded/expanded-region.json --output-dir app/public/airspace-expanded --ports app/public/airspace-expanded/road-ports.json
python app/scripts/road_altitudes.py --data-dir app/public/airspace-expanded
python app/scripts/road_ramps.py --data-dir app/public/airspace-expanded
python app/scripts/road_ramps.py --data-dir app/public/airspace-expanded --prototype
python app/scripts/validate_road_routes.py --data-dir app/public/airspace-expanded --building-path app/public/airspace-expanded/plateau_buildings.json
python app/scripts/validate_road_altitudes.py --data-dir app/public/airspace-expanded
python app/scripts/validate_altitude_candidates.py --data-dir app/public/airspace-expanded
python app/scripts/validate_road_ramps.py --data-dir app/public/airspace-expanded
python app/scripts/validate_ramps_independent.py --data-dir app/public/airspace-expanded
python app/scripts/validate_road_ramps.py --data-dir app/public/airspace-expanded --prototype
node app/scripts/build_claude_artifact.mjs --data-dir app/public/airspace-expanded
```

`npm run dev` の後、`http://localhost:5173/?net=roads&airspaceData=expanded` で確認できます。実際の地形・対地高度・電線・許可・離着陸接続や同時運航の可否を証明するデータではありません。
