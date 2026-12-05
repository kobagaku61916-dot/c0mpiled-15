// 開発用の偽 PLATEAU ビルデータを作る（てった）。本物は app/public/plateau_buildings.json（plateau_to_json.py で作る）。
// 使い方: node app/scripts/fake_plateau.mjs [出力先=app/public/plateau_buildings.fake.json]
// 形式は本物と同じ: { origin, crs, source, b: [[h, x0,z0, x1,z1, ...], ...] }（x = 東、z = 北、渋谷駅原点のメートル）
// 街区ごとに少し傾いた道路網 + 区画ごとの低層ビル（約 3.6 万棟）+ 渋谷駅まわりの実在の超高層を 60m 角の箱で置く。
// 乱数は固定 seed なので毎回同じものができる。出力はコミットしない（app/.gitignore）。
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = resolve(process.argv[2] ?? resolve(dirname(fileURLToPath(import.meta.url)), '../public/plateau_buildings.fake.json'));
const X0 = -1200, X1 = 2700, Z0 = -2400, Z1 = 3800;

let seed = 15;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
const r1 = (v) => Math.round(v * 10) / 10;

// 実在の超高層（h, 重心 x, z）。上5棟は実データの値、下は「500m 以内に 100m 級」の雰囲気で置いた架空の位置
const TALL = [
  [220, 58, 43], [173.6, 198, 132], [172.4, 12, -126], [171.3, 131, -79], [164, -175, -171],
  [116, 420, -380], [115, -260, 320], [113, 350, 520], [104, -420, -60], [101, 250, -430],
];
const PARKS = [{ c: [-300, 2200], r: 620 }, { c: [1250, 2150], r: 260 }]; // 代々木公園・明治神宮 / 外苑あたり

const buildings = [];
const occupied = (x, z) =>
  TALL.some(([, tx, tz]) => Math.abs(x - tx) < 48 && Math.abs(z - tz) < 48) ||
  PARKS.some((p) => Math.hypot(x - p.c[0], z - p.c[1]) < p.r);

function rect(cx, cz, w, d, ang) {
  const c = Math.cos(ang), s = Math.sin(ang);
  return [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]].map(([u, v]) => [cx + u * c - v * s, cz + u * s + v * c]);
}
function lShape(cx, cz, w, d, ang) {
  const c = Math.cos(ang), s = Math.sin(ang);
  const cw = w * (0.35 + rnd() * 0.3), cd = d * (0.35 + rnd() * 0.3);
  const loc = [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2 - cd], [w / 2 - cw, d / 2 - cd], [w / 2 - cw, d / 2], [-w / 2, d / 2]];
  return loc.map(([u, v]) => [cx + u * c - v * s, cz + u * s + v * c]);
}
function height(x, z) {
  const dc = Math.hypot(x - 80, z - 20);
  const core = Math.max(0, 1 - dc / 1100); // 渋谷駅に近いほど高い
  const avenue = Math.max(0, 1 - Math.abs((z - 0.55 * x) / 120)) * 0.5; // 青山通りっぽい帯
  const mu = Math.log(10.5) + 0.9 * core + 0.6 * avenue;
  let h = Math.exp(mu + 0.52 * gauss());
  if (rnd() < 0.004 + 0.02 * core) h *= 2.2 + rnd() * 1.5; // ときどき中高層
  return Math.min(98, Math.max(3.5, h));
}

// 800m 角の街区ごとに道路網の向きを変える
const D = 800;
for (let dx = X0; dx < X1; dx += D) {
  for (let dz = Z0; dz < Z1; dz += D) {
    const ang = (rnd() - 0.5) * 0.7;
    const c = Math.cos(ang), s = Math.sin(ang);
    const cx = dx + D / 2, cz = dz + D / 2;
    // 街区のローカル座標 (u, v) で道路に囲まれたブロックを並べ、少しはみ出して隙間なく覆う
    for (let u = -D / 2 - 60; u < D / 2 + 60; ) {
      const bw = 60 + rnd() * 50;
      for (let v = -D / 2 - 60; v < D / 2 + 60; ) {
        const bd = 55 + rnd() * 45;
        // ブロック内を区画に割る
        const nu = Math.max(1, Math.round(bw / (15 + rnd() * 8)));
        const nv = Math.max(1, Math.round(bd / (16 + rnd() * 8)));
        const lw = (bw - 10) / nu, ld = (bd - 10) / nv;
        for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
          if (rnd() < 0.2) continue; // 駐車場・空地
          const lu = u + 5 + lw * (i + 0.5), lv = v + 5 + ld * (j + 0.5);
          const x = cx + lu * c - lv * s, z = cz + lu * s + lv * c;
          if (x < dx || x >= dx + D || z < dz || z >= dz + D) continue; // 隣の街区とは重ねない
          if (x < X0 || x > X1 || z < Z0 || z > Z1 || occupied(x, z)) continue;
          const w = lw - 1.5 - rnd() * 3, d = ld - 1.5 - rnd() * 3;
          const ring = rnd() < 0.18 && w > 10 && d > 10 ? lShape(x, z, w, d, ang) : rect(x, z, w, d, ang + (rnd() - 0.5) * 0.06);
          buildings.push([r1(height(x, z)), ...ring.flat().map(r1)]);
        }
        v += bd + 8 + rnd() * 8; // 道路幅
      }
      u += bw + 8 + rnd() * 10;
    }
  }
}
for (const [h, x, z] of TALL) buildings.push([h, ...rect(x, z, 60, 60, 0.1).flat().map(r1)]);

const out = {
  origin: [35.658, 139.7016],
  crs: 'local m: x=east z=north',
  source: 'FAKE dev data (app/scripts/fake_plateau.mjs) — same shape as PLATEAU 2025 13113 bldg',
  b: buildings,
};
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify(out));
const hs = buildings.map((b) => b[0]);
const n = (t) => hs.filter((h) => h >= t).length;
console.log(`${buildings.length} buildings → ${OUT} (${(JSON.stringify(out).length / 1e6).toFixed(1)} MB)  ≥20m ${n(20)} · ≥40m ${n(40)} · ≥60m ${n(60)} · ≥100m ${n(100)} · ≥140m ${n(140)}`);
