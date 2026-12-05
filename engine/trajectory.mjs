// 便 → 時刻 t の位置（gakuさん・13:30 までに先に出す）
// 物理ゲートとビューアは必ずこの関数を使う。座標は渋谷駅原点のメートル（x = 東、z = 北、y = 高度）。
//
// positionAt(network, trip, t) -> { x, y, z } | null（その時刻に飛んでいなければ null）
// 駅間は直線、駅では垂直に昇降する。

export function positionAt(network, trip, t) {
  throw new Error('TODO(gaku): positionAt は未実装');
}
