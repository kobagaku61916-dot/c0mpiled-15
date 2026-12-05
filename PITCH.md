# SKYRAIL（コードネーム KŪRO）の筋書き（5段）

1. **もう始まっている。** 2025年3月、国の事業で秩父エリア150kmと浜松市30kmのドローン航路が開通し、商用利用が始まった。SKYRAILは、この既存の航路で使える運航ダイヤの再編成から始め、都市への展開を目指す。([経済産業省](https://www.meti.go.jp/policy/mono_info_service/digital_architecture/uaslines.html))
2. **都市では、需要と使える空間がぶつかる。** 日本の宅配便は2025年度に51億6178万個だった。一方、渋谷区の配送個数とドローンに置き換えられる割合は、まだ確認できていない。渋谷のデモでは車道上空を候補に、建物と規制区域を考慮した固定航路を探索する。([国土交通省](https://www.mlit.go.jp/report/press/jidosha04_hh_000371.html)) 渋谷での実運航は、機体・操縦者・経路の個別審査と安全対策が前提になる。([国土交通省](https://www.mlit.go.jp/koku/koku_fr10_000042.html))
3. **詰まるのは、航路を使う順番と時刻だ。** 航路を固定しても、風・祭り・災害・離着陸地点の閉鎖・一時的な規制・ラッシュが起きれば、運航可能な便と区画の予約を見直す必要がある。国の航路仕様も区画と時間スロットで運航を管理する。SKYRAILは「許可済み航路を変えずに、変更可能な運航ダイヤを再計算する」という課題を狙う。([IPA ドローン航路運航ガイドライン](https://www.ipa.go.jp/digital/architecture/documents/nl10bi0000009q0p-att/guidelines-on-the-uas-operations-in-uaslines.pdf)、[同 附属書1](https://www.ipa.go.jp/digital/architecture/documents/nl10bi0000009pzx-att/annex-1-uaslines-architecture-and-specifications-including-landing-sites-and-systems.pdf))
4. **SKYRAIL がやること。** 運航担当者がイベントを1行で入力すると、ダイヤを生成し、全機の組み合わせを決定論的な物理ゲートで検査する。違反時は時刻や間隔を修正して再検査し、合格した結果を出力する。現在のデモには経路・時刻表の生成と物理ゲートがある。GeoJSON、DJI WPML/KMZ、飛行計画通報の準備用CSVは**試作出力**であり、FlightHub 2／Matrice 400への取り込みやDIPSへの提出は未検証。([DJI WPML仕様](https://developer.dji.com/doc/cloud-api-tutorial/en/api-reference/dji-wpml/overview.html)、[DIPS操作案内](https://www.ossportal.dips.mlit.go.jp/portal/manual?lang=ja))
5. **明日からの事業。** 最初の顧客候補は[グリッドスカイウェイ](https://www.gridskyway.com/)のような航路運営者とUTM事業者。自治体の災害対応も用途候補とする。航路網ごとの月額とイベントごとの再計算を料金仮説として、秩父・浜松の既存航路を題材に平日・週末・悪天候の3つのダイヤを作り、運営者へのヒアリングで時間短縮と必要な連携形式を測る。（事業仮説）

## 数字と製品表現の確認事項

- 「渋谷区に毎日2〜6万個」は一次資料で裏付けが取れていないため、実績値として使わない。（未検証）
- 「同時に800〜2,400機」はその荷物量から直接は導けない。パリを対象とする[学術試算](https://www.sesarju.eu/sites/default/files/documents/sid/2018/papers/SIDs_2018_paper_3.pdf)の「1機が1件を往復30分で配送」「1日8時間」の仮定を、2〜6万件**すべて**がドローン配送される仮想ケースにそのまま当てると、必要な稼働機数は **1,250〜3,750機**（2万〜6万 ÷ 16件/機日）になる。配送適格率、需要の時間偏在、充電・予備機、気象停止を入れると変わる。（計算・仮定）東京23区で1万機超という値も未検証。
- 「人手で数日〜数か月」は比較できる運航実測を確認できていない。許可申請の所要期間とダイヤ再計算時間は別の指標として扱う。（未検証）
- Matrice 400向けにファイルを生成できても、渋谷の第三者上空を飛べるという意味にはならない。[国土交通省の機体認証制度](https://www.mlit.go.jp/koku/level4/certification/index.html)と個別の許可・承認の確認が必要。現在のKMZと通報準備用CSVは既存の `network.json` から出力しており、今回の車道経路にはまだ接続していない。実機互換性試験とDIPS提出も未実施。（実装状況）
- 現在の車道上空3D探索では、指定駅間7区間はまだ**0区間成功**。実地の道路データ上で連続する約2.5kmの経路は、任意に選んだ道路内の始終点によるアルゴリズムの実証であり、駅間配送の実証ではない。（計算）
