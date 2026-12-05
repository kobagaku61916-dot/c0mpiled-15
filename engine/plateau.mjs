// PLATEAU の実在ビルで「ビル余裕高」を検査する共通部品（物理ゲート・テスト・ビューアから使う）
// データ: app/public/plateau_buildings.json  { origin, crs, source, b: [[h, x0, z0, x1, z1, ...], ...] }
// 座標は渋谷駅原点のメートル（x = 東、z = 北）。h は実測高さ（m）。
import { readFileSync, existsSync } from 'node:fs';

const DEFAULT_PATH = new URL('../app/public/plateau_buildings.json', import.meta.url);
const CELL = 50;

export function loadPlateau(path = DEFAULT_PATH) {
  if (!existsSync(path)) return null;
  const raw = JSON.parse(readFileSync(path, 'utf8'));
  const buildings = raw.b.map((b) => {
    const pts = [];
    for (let i = 1; i < b.length; i += 2) pts.push([b[i], b[i + 1]]);
    const xs = pts.map((p) => p[0]), zs = pts.map((p) => p[1]);
    return { h: b[0], pts, minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs) };
  });
  const grid = new Map();
  buildings.forEach((b, i) => {
    for (let gx = Math.floor(b.minX / CELL); gx <= Math.floor(b.maxX / CELL); gx++)
      for (let gz = Math.floor(b.minZ / CELL); gz <= Math.floor(b.maxZ / CELL); gz++) {
        const k = `${gx},${gz}`;
        if (!grid.has(k)) grid.set(k, []);
        grid.get(k).push(i);
      }
  });
  return { source: raw.source, buildings, grid };
}

function inside(x, z, pts) {
  let c = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, zi] = pts[i], [xj, zj] = pts[j];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c;
  }
  return c;
}

// (x, z) の真下にあるビルの高さ（無ければ 0）
export function heightAt(plateau, x, z) {
  let h = 0;
  for (const i of plateau.grid.get(`${Math.floor(x / CELL)},${Math.floor(z / CELL)}`) ?? []) {
    const b = plateau.buildings[i];
    if (b.h > h && x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ && inside(x, z, b.pts)) h = b.h;
  }
  return h;
}

// 折れ線 [[x, y, z], ...] を step m ごとに見て、ビル高 + clearance > y の点を返す
export function buildingClearanceViolations(plateau, track, { clearance = 30, step = 5 } = {}) {
  const out = [];
  for (let i = 0; i < track.length - 1; i++) {
    const [ax, ay, az] = track[i], [bx, by, bz] = track[i + 1];
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / step));
    for (let k = 0; k <= n; k++) {
      const x = ax + ((bx - ax) * k) / n, y = ay + ((by - ay) * k) / n, z = az + ((bz - az) * k) / n;
      const h = heightAt(plateau, x, z);
      if (h + clearance > y) out.push({ x: Math.round(x), z: Math.round(z), y, building_h: h, short_m: +(h + clearance - y).toFixed(1) });
    }
  }
  return out;
}
