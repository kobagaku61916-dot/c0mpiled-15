/** Deterministic, screening-level 25 m airspace mesh for Shibuya. */
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.resolve(scriptDir, '..');
const outDir = path.join(appDir, 'public', 'airspace');
const gridPath = process.argv.includes('--grid')
  ? path.resolve(process.argv[process.argv.indexOf('--grid') + 1])
  : path.resolve(appDir, '..', '..', 'plateau_out', 'luse_grid.json');
const buildingPath = path.join(appDir, 'public', 'plateau_buildings.json');
const LAT0 = 35.6580;
const LON0 = 139.7016;
const KX = 111319.49 * Math.cos(LAT0 * Math.PI / 180);
const KZ = 110940;
const ALTS = [60, 100, 140];
const CLASSES = {
  0: 'NO_DATA',
  1: 'FACILITY_SCREEN_EXCLUDED',
  2: 'BUILDING_SCREEN_EXCLUDED',
  3: 'REVIEW_REQUIRED',
  4: 'CORRIDOR_CANDIDATE',
  5: 'BUFFER_SCREEN_CANDIDATE',
};

// Coordinates are representative address/map points, not surveyed site centroids.
// radius_m = 1,000 m statutory vicinity plus an approximate site radius.
const FACILITY_INPUT = [
  { name: '赤坂プレス・センター', address: '東京都港区六本木七丁目', lat: 35.663333, lon: 139.725556, site_radius_m: 100,
    source_url: 'https://www.mod.go.jp/j/presiding/law/drone/list_zaibeigun.html',
    point_source_url: 'https://www.city.minato.tokyo.jp/houdou/kuse/koho/press/202602/20260206_press01.html' },
  { name: 'ニューサンノー米軍センター', address: '東京都港区南麻布4-12-20', lat: 35.647254, lon: 139.724891, site_radius_m: 100,
    source_url: 'https://www.mod.go.jp/j/presiding/law/drone/list_zaibeigun.html',
    point_source_url: 'https://www.thenewsanno.com/location/location.html' },
  { name: '中華人民共和国大使館', address: '東京都港区元麻布3-4-33', lat: 35.65639, lon: 139.73000, site_radius_m: 100,
    source_url: 'https://www.mofa.go.jp/mofaj/na/na1/pagew_000001_00036.html',
    point_source_url: 'https://jp.china-embassy.gov.cn/jpn/sgjss/' },
  { name: '三宿駐屯地', address: '東京都世田谷区池尻1-2-24', lat: 35.64411, lon: 139.68433, site_radius_m: 250,
    source_url: 'https://www.mod.go.jp/gsdf/mss/drone.html',
    point_source_url: 'https://www.mod.go.jp/gsdf/station/ea/mishuku/' },
  { name: '日本共産党中央委員会', address: '東京都渋谷区千駄ヶ谷4-26-7', lat: 35.681333, lon: 139.704056, site_radius_m: 100,
    source_url: 'https://www.keishicho.metro.tokyo.lg.jp/kurashi/heion/drone.html',
    point_source_url: 'https://www.jcp.or.jp/web_info/html/map.html' },
  { name: '公明党本部', address: '東京都新宿区南元町17', lat: 35.679000, lon: 139.721361, site_radius_m: 100,
    source_url: 'https://www.keishicho.metro.tokyo.lg.jp/kurashi/heion/drone.html',
    point_source_url: 'https://www.komei.or.jp/about/access/' },
  { name: '赤坂御用地', address: '東京都港区元赤坂二丁目', lat: 35.67639, lon: 139.72417, site_radius_m: 500,
    source_url: 'https://www.kunaicho.go.jp/wp-content/uploads/2026/07/akasakatizu.pdf',
    point_source_url: 'https://www.kunaicho.go.jp/kunaicho/shinsei/pdf/akasaka.pdf' },
].map(({ site_radius_m, ...f }) => ({
  ...f,
  x: Math.round((f.lon - LON0) * KX * 10) / 10,
  z: Math.round((f.lat - LAT0) * KZ * 10) / 10,
  radius_m: 1000 + site_radius_m,
  geometry_status: 'UNVERIFIED_APPROXIMATE_CIRCLE',
  note: '未検証の概略除外円。代表点・敷地概略半径 ' + site_radius_m + ' m は設計仮定。告示境界との一致や完全包含は保証しない。',
}));

function pointInPolygon(x, z, coords) {
  let inside = false;
  for (let a = 0, b = coords.length - 2; a < coords.length; b = a, a += 2) {
    const ax = coords[a], az = coords[a + 1], bx = coords[b], bz = coords[b + 1];
    if ((az > z) !== (bz > z) && x < (bx - ax) * (z - az) / (bz - az) + ax) inside = !inside;
  }
  return inside;
}

function pointSegmentDist2(px, pz, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az;
  const t = dx * dx + dz * dz ? Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / (dx * dx + dz * dz))) : 0;
  return (px - ax - t * dx) ** 2 + (pz - az - t * dz) ** 2;
}

function segmentsIntersect(ax, az, bx, bz, cx, cz, dx, dz) {
  const cross = (px, pz, qx, qz, rx, rz) => (qx - px) * (rz - pz) - (qz - pz) * (rx - px);
  const a = cross(ax, az, bx, bz, cx, cz), b = cross(ax, az, bx, bz, dx, dz);
  const c = cross(cx, cz, dx, dz, ax, az), d = cross(cx, cz, dx, dz, bx, bz);
  return a * b <= 0 && c * d <= 0 &&
    Math.max(Math.min(ax, bx), Math.min(cx, dx)) <= Math.min(Math.max(ax, bx), Math.max(cx, dx)) &&
    Math.max(Math.min(az, bz), Math.min(cz, dz)) <= Math.min(Math.max(az, bz), Math.max(cz, dz));
}

function segmentDist2(ax, az, bx, bz, cx, cz, dx, dz) {
  if (segmentsIntersect(ax, az, bx, bz, cx, cz, dx, dz)) return 0;
  return Math.min(
    pointSegmentDist2(ax, az, cx, cz, dx, dz), pointSegmentDist2(bx, bz, cx, cz, dx, dz),
    pointSegmentDist2(cx, cz, ax, az, bx, bz), pointSegmentDist2(dx, dz, ax, az, bx, bz),
  );
}

export function polygonNearCell(coords, west, south, cell, clearance) {
  const east = west + cell, north = south + cell;
  const cx = west + cell / 2, cz = south + cell / 2;
  if (pointInPolygon(cx, cz, coords)) return true;
  const edges = [west, south, east, south, east, north, west, north, west, south];
  for (let k = 0; k < coords.length; k += 2) {
    const n = (k + 2) % coords.length;
    const ax = coords[k], az = coords[k + 1], bx = coords[n], bz = coords[n + 1];
    // A polygon wholly inside the cell does not intersect its boundary.
    if (ax >= west && ax <= east && az >= south && az <= north) return true;
    for (let e = 0; e < 8; e += 2) {
      if (segmentDist2(ax, az, bx, bz, edges[e], edges[e + 1], edges[e + 2], edges[e + 3]) <= clearance ** 2) return true;
    }
  }
  return false;
}

function buildingClearanceGrid(buildings, grid) {
  const { x0, z0, nx, nz, cell_m: cell } = grid;
  const maxHeight = new Float32Array(nx * nz);
  for (const b of buildings) {
    const h = Number(b[0]);
    if (!(h > 30) || b.length < 7 || b.length % 2 !== 1) continue;
    const coords = b.slice(1);
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (let k = 0; k < coords.length; k += 2) {
      minX = Math.min(minX, coords[k]); maxX = Math.max(maxX, coords[k]);
      minZ = Math.min(minZ, coords[k + 1]); maxZ = Math.max(maxZ, coords[k + 1]);
    }
    const i0 = Math.max(0, Math.ceil((minX - 30 - x0) / cell - 1));
    const i1 = Math.min(nx - 1, Math.floor((maxX + 30 - x0) / cell));
    const j0 = Math.max(0, Math.ceil((minZ - 30 - z0) / cell - 1));
    const j1 = Math.min(nz - 1, Math.floor((maxZ + 30 - z0) / cell));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const index = j * nx + i;
      if (h <= maxHeight[index]) continue;
      if (polygonNearCell(coords, x0 + i * cell, z0 + j * cell, cell, 30)) maxHeight[index] = h;
    }
  }
  return maxHeight;
}

export function strictOffsets(alt, cell) {
  const r = Math.ceil(alt / cell) + 1, offsets = [];
  for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) {
    // Distance between entire cell rectangles, not their centres.
    if (Math.max(0, (Math.abs(di) - 1) * cell) ** 2 + Math.max(0, (Math.abs(dj) - 1) * cell) ** 2 <= alt ** 2) offsets.push([di, dj]);
  }
  return offsets;
}

export function circleIntersectsCell(f, west, south, cell) {
  const dx = Math.max(west - f.x, 0, f.x - west - cell);
  const dz = Math.max(south - f.z, 0, f.z - south - cell);
  return dx * dx + dz * dz <= f.radius_m ** 2;
}

export function makeLayer(alt, grid, luse, maxHeight, facilities, buffer = Math.max(alt, 30)) {
  const { x0, z0, nx, nz, cell_m: cell } = grid;
  const layer = new Uint8Array(nx * nz);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const index = j * nx + i;
    if (facilities.some(f => circleIntersectsCell(f, x0 + i * cell, z0 + j * cell, cell))) layer[index] = 1;
    else if (alt - maxHeight[index] < 30) layer[index] = 2;
    else if (luse[index] === 0 || luse[index] === 31) layer[index] = 0;
    else layer[index] = luse[index] === 16 || luse[index] === 4 ? 4 : 3;
  }
  const offsets = strictOffsets(buffer, cell);
  const strict = [];
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    if (layer[j * nx + i] !== 4) continue;
    if (offsets.every(([di, dj]) => {
      const ii = i + di, jj = j + dj;
      return ii >= 0 && ii < nx && jj >= 0 && jj < nz && layer[jj * nx + ii] === 4;
    })) strict.push(j * nx + i);
  }
  for (const index of strict) layer[index] = 5;
  return layer;
}

function geojson(layer, grid, alt, allClasses = false) {
  const { x0, z0, nx, nz, cell_m: cell } = grid;
  const features = [];
  const xy = (x, z) => [Number((LON0 + x / KX).toFixed(7)), Number((LAT0 + z / KZ).toFixed(7))];
  // Merge consecutive cells of the same corridor class in each row.
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx;) {
    const cls = layer[j * nx + i];
    if (!allClasses && cls !== 4 && cls !== 5) { i++; continue; }
    let end = i + 1;
    while (end < nx && layer[j * nx + end] === cls) end++;
    const west = x0 + i * cell, east = x0 + end * cell;
    const south = z0 + j * cell, north = south + cell;
    const ring = [xy(west, south), xy(east, south), xy(east, north), xy(west, north), xy(west, south)];
    features.push({ type: 'Feature', properties: {
      class_id: cls, class: CLASSES[cls], alt_m: alt,
      status: cls === 1 || cls === 2 ? 'MODEL_EXCLUDED' : cls === 4 || cls === 5 ? 'CANDIDATE_REQUIRES_REVIEW' : 'REQUIRES_REVIEW',
      flight_authorized: false, altitude_verified: false,
    }, geometry: { type: 'Polygon', coordinates: [ring] } });
    i = end;
  }
  return JSON.stringify({ type: 'FeatureCollection', features });
}

function stats(layer, cell) {
  const counts = new Uint32Array(6);
  for (const value of layer) counts[value]++;
  return Object.fromEntries(Object.entries(CLASSES).map(([key, label]) => [label, {
    cells: counts[key], km2: Number((counts[key] * cell * cell / 1e6).toFixed(6)),
    pct: Number((counts[key] * 100 / layer.length).toFixed(4)),
  }]));
}

export function fallDistance(alt, wind, speed = 15) {
  return (speed + wind) * Math.sqrt(2 * alt / 9.80665);
}

async function readGrid() {
  try { return await readFile(gridPath, 'utf8').then(JSON.parse); }
  catch (error) {
    if (error.code !== 'ENOENT' || process.argv.includes('--grid')) throw error;
    // Committed raster plus manifest makes generation reproducible without the sibling dataset.
    const [manifest, bytes] = await Promise.all([
      readFile(path.join(outDir, 'manifest.json'), 'utf8').then(JSON.parse),
      readFile(path.join(outDir, 'luse.bin')),
    ]);
    return { ...manifest, cls: Array.from(bytes, value => value === 0 ? 0 : value + 200) };
  }
}

async function main() {
  const [grid, buildingData] = await Promise.all([
    readGrid(), readFile(buildingPath, 'utf8').then(JSON.parse),
  ]);
  const { cell_m, x0, z0, nx, nz } = grid;
  if (cell_m !== 25 || !Number.isInteger(nx) || !Number.isInteger(nz) || grid.cls.length !== nx * nz) {
    throw new Error('Unexpected land-use grid dimensions');
  }
  const luse = Uint8Array.from(grid.cls, value => value === 0 ? 0 : value - 200);
  if (grid.cls.some((value, index) => value !== 0 && (value < 200 || value > 255 || luse[index] !== value - 200))) {
    throw new Error('Land-use class cannot be encoded as Uint8(cls-200)');
  }
  const facilities = FACILITY_INPUT;
  const maxHeight = buildingClearanceGrid(buildingData.b, grid);
  await mkdir(outDir, { recursive: true });
  await writeFile(path.join(outDir, 'luse.bin'), luse);
  const layers = [], allStats = {};
  for (const alt of ALTS) {
    const layer = makeLayer(alt, grid, luse, maxHeight, facilities);
    const file = `layer-${alt}.bin`, geoFile = `corridors-${alt}.geojson`;
    const polygons = geojson(layer, grid, alt);
    if (Buffer.byteLength(polygons) > 5_000_000) throw new Error(`${geoFile} exceeds 5 MB`);
    await writeFile(path.join(outDir, file), layer);
    await writeFile(path.join(outDir, geoFile), polygons);
    const mesh_file = `mesh-${alt}.geojson`;
    await writeFile(path.join(outDir, mesh_file), geojson(layer, grid, alt, true));
    layers.push({ alt_m: alt, file, mesh_file, corridors_file: geoFile });
    allStats[alt] = stats(layer, cell_m);
  }
  const wind_scenarios = [];
  for (const wind of [0, 5, 10]) {
    const scenario = { id: `wind-${wind}`, wind_mps: wind, speed_mps: 15, label: `${wind} m/s（仮定）`, layers: [], stats: {} };
    for (const alt of ALTS) {
      const buffer = fallDistance(alt, wind);
      const layer = makeLayer(alt, grid, luse, maxHeight, facilities, buffer);
      const file = `layer-${alt}-wind-${wind}.bin`;
      await writeFile(path.join(outDir, file), layer);
      scenario.layers.push({ alt_m: alt, file, buffer_m: Number(buffer.toFixed(2)) });
      scenario.stats[alt] = stats(layer, cell_m);
    }
    wind_scenarios.push(scenario);
  }
  const manifest = {
    schema_version: 2,
    evaluation: 'SCREENING_ONLY_NOT_FLIGHT_AUTHORIZATION',
    wind_scenarios,
    altitude_reference: '仮定の対地高度。DEM未取得のため地形起伏と建物基部標高を未補正。150m規制への適合を判定しない。',
    wind_model: { formula: 's=(v+w)*sqrt(2*h/g)', gravity_mps2: 9.80665, status: '計算・仮定', source_url: 'https://www.ipa.go.jp/digital/architecture/documents/nl10bi0000009pzx-att/annex-1-uaslines-architecture-and-specifications-including-landing-sites-and-systems.pdf', limitations: 'メーカー保証モデルではない。空気抵抗・故障モード・逸脱・開傘・風向・乱流を含まない。風速は機体の運航可能風速を意味しない。' },
    cell_m, x0, z0, nx, nz, layers, classes: CLASSES, facilities, stats: allStats,
    note: '飛行候補・モデル除外・要確認のメッシュ。全クラスで許認可・現地調査が必要。公園は要確認とする。',
    sources: [
      'PLATEAU 2025 13113 luse (Common_landUseType; ../plateau_out/luse_grid.json)',
      'PLATEAU 建物高さ・外形 (app/public/plateau_buildings.json)',
      'https://www.npa.go.jp/bureau/security/kogatamujinki/index.html',
      'https://www.keishicho.metro.tokyo.lg.jp/kurashi/heion/drone.html',
      'https://www.keishicho.metro.tokyo.lg.jp/kurashi/heion/drone.files/Drones1000.pdf',
      'https://www.mofa.go.jp/mofaj/na/na1/pagew_000001_00036.html',
      'https://www.mod.go.jp/j/presiding/law/drone/index.html',
      'https://www.kunaicho.go.jp/wp-content/uploads/2026/07/akasakatizu.pdf',
      'https://www.soumu.go.jp/drone_seitou/index.html',
      'https://rtf.f-rei.go.jp/about-rtf/initiatives/guidelines',
      'https://www.kensetsu.metro.tokyo.lg.jp/ja/park/kouenannai/qanda',
    ],
    caveats: [
      'これは指定施設・建物・土地利用を重ねた概略スクリーニングであり、飛行許可・飛行可能区域の確定ではない。',
      '対象施設は代表点からの円で近似。敷地境界は未反映。正確な指定区域は最新の各告示図面・地理院地図で照合する。',
      '施設円はセル全体との交差（接触含む）で概略除外。半径は1,000mと仮定の敷地半径の合計。施設一覧の網羅性は未検証。',
      '施設は既存の7代表点のみ。メッシュ全域と周囲1,000m以上の指定施設を網羅的に調査したデータではない。円外も飛行可能とは判定できない。',
      '建物はPLATEAU外形と高さで判定。水平30m以内かつ alt-h<30m をモデル除外とする設計仮定。法的禁止の確定ではない。地形・電線・樹木・建物データの欠落は未評価。',
      '土地利用欠損0とCommon_landUseType 231（圧縮31、不明）は NO_DATA を維持。ただし施設・建物モデル除外を優先する。土地利用は既存25mラスタ入力でありセル全域の同一用途を保証しない。',
      'CORRIDOR_CANDIDATE は204水面・216交通施設用地（運輸倉庫施設）の分類のみ。216は鉄道そのものを表すコードではない。立入管理、第三者・列車・船舶の不在は未確認。',
      'BUFFER_SCREEN_CANDIDATE はセル全体をバッファ拡張した範囲に交差する全セルが候補帯であることを確認したもの。静的層はmax(高度,30m)、風層は仮定の落下式を使用。格子外や不明は不適格。立入管理の証明ではない。',
      '公園・市街地は REVIEW_REQUIRED。用途情報だけでカテゴリーや飛行許可の可否を断定しない。',
      '羽田の制限表面は未反映。海抜高度で座標ごとに要照合。',
      'DID、緊急用務空域、催し、時間帯別人流、機体・運航認証、離着陸点、管理者同意等は未反映。',
      '雨・雷・日没・臨時禁止区域・実測気象は未接続。風シナリオは候補帯幅の感度比較であり実際の運休判定や減速指示ではない。',
    ],
    generated_by: 'node app/scripts/airspace_mesh.mjs',
  };
  await writeFile(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  console.log(JSON.stringify({ stats: allStats, facilities: facilities.length }, null, 2));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
