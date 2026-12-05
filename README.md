# KŪRO（空路） — c0mpiled-15

`SPEC.md` を1行変えると、検証済みのドローン空路とダイヤが出荷される工場。
東京の地下鉄の「過密でも衝突ゼロ・分単位ダイヤ」の仕組み（立体交差・相互直通・閉塞・運転整理）を、ドローンの3次元空域に移す。

> 提出前（17:30〜）に英語の README に書き換える。設計の正本はチームの共有ドキュメント「KŪRO（空路）チーム開発ベース」。

## はじめかた

```bash
npm install
npm run build     # SPEC.md → app/public/network.json
npm test          # SPEC の読み込みと network.json の形を確かめる
npm run factory   # 生成 → 物理ゲート → 視覚ゲート → 差し戻し（最大3周）
npm run dev       # 3D ビューア（http://localhost:5173/?cam=iso）
```

Node 22 以上。視覚ゲートの VLM 採点には `ANTHROPIC_API_KEY` が要る（無ければ SKIP）。

## 構成と担当

| 場所 | 中身 | 担当 |
|---|---|---|
| `SPEC.md` | 人間が書く唯一の入力（`yaml kuro` ブロックだけを機械が読む） | 優矢 |
| `engine/` | SPEC の読み込み、経路（`router.mjs`）、位置の補間（`trajectory.mjs`）、`network.json` の生成（`build.mjs`） | gakuさん |
| `factory/` | 工場ライン（`orchestrator.sh`・`generate.sh`）と検査ゲート（`physics_gate.mjs`・`visual_judge.mjs`） | 優矢・gakuさん・てった |
| `tests/` | `node --test` の検証テスト | gakuさん |
| `app/` | Vite + Three.js のビューアと管制ダッシュボード | てった |

いまは骨組みだけで、`TODO(名前)` の箇所をそれぞれが埋める。ゲートは未実装のあいだ `SKIP` を返す。
ファイルの形とエージェントのルールは `CLAUDE.md` を見る。
