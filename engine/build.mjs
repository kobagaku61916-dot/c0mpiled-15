// SPEC.md + 車道上空の空路グラフ → app/public/network.json（生成エージェントが直したあとに必ず実行する）
// 中身は engine/od/build.mjs。個別の発着点・出現時刻を持つ機体を、空路グラフの上に流す。
await import('./od/build.mjs');
