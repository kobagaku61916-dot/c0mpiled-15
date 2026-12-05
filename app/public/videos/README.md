# 車道上空の経路候補動画

`shibuya-road-routes.mp4` は `airspace-expanded` の120地点・4,971本の主経路候補と、斜め昇降候補 `RAMP140-P01-P03` を表示する48秒の動画です。旧SPECのG/F/T/H路線の撮影とは別です。

選択例は仮高度100→140→100mを道路に沿って移動します。画面の機体は選択経路上の可視化用モデルで、見やすく拡大し移動時間を短縮しています。実飛行映像でも、機体性能のシミュレーションでもありません。全候補の同時運航を示すものでもありません。

最大勾配10%、水平余裕2m、建物上方余裕5mは未検証の設計仮定です。実際の対地高度、機体性能、許可、離着陸接続、風、旋回性能、同時運航は未確認です。斜め昇降候補は4,448本（60m巡航2,138本・140m巡航2,310本）ですが、動画の全体表示は100本に制限しています。

再撮影はリポジトリのルートで実行します。Chrome、Playwrightの録画用FFmpeg、PATH上のMP4変換用FFmpegが必要です。

```powershell
npx playwright install ffmpeg
node app/scripts/record_tour.mjs
```

Viteが起動していなければ自動起動します。既存サーバーを指定するときは `KURO_VIEWER_URL`、変換用実行ファイルを指定するときは `FFMPEG` を設定します。生WebM・MP4・入力SHA256付き撮影記録は `factory/logs/video/` に出力されます。確認済みMP4だけをこのディレクトリの固定名へコピーします。旧SPEC撮影は `node app/scripts/record_tour.mjs --legacy` です。
