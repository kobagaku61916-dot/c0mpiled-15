/** Deterministic, screening-level 25 m airspace mesh for Shibuya. */
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.resolve(scriptDir, '..');
const outDir = process.argv.includes('--output-dir') ? path.resolve(process.argv[process.argv.indexOf('--output-dir') + 1]) : path.join(appDir, 'public', 'airspace');
const gridPath = process.argv.includes('--grid')
  ? path.resolve(process.argv[process.argv.indexOf('--grid') + 1])
  : path.resolve(appDir, '..', '..', 'plateau_out', 'luse_grid.json');
const buildingPath = process.argv.includes('--buildings') ? path.resolve(process.argv[process.argv.indexOf('--buildings') + 1]) : path.join(appDir, 'public', 'plateau_buildings.json');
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
const CONDITIONAL_CLASSES = {
  0: 'NO_DATA', 1: 'OFFICIAL_ZONE_REQUIRES_EXCEPTION', 2: 'BUILDING_MODEL_COLLISION',
  3: 'LOCAL_REVIEW_REQUIRED', 4: 'CONDITIONAL_CANDIDATE', 5: 'BUFFER_SCREEN_CANDIDATE',
};
export const REASONS = {
  1: 'OFFICIAL_ZONE', 2: 'APPROXIMATE_FACILITY', 4: 'BUILDING_MODEL_COLLISION',
  8: 'TERRAIN_UNVERIFIED', 16: 'LANDUSE_UNKNOWN', 32: 'THIRD_PARTIES_UNVERIFIED',
  64: 'AUTHORIZATION_UNVERIFIED', 128: 'WEATHER_UNVERIFIED',
  256: 'DESIGN_CLEARANCE_30M', 512: 'AIRCRAFT_ENVELOPE_UNVERIFIED',
  1024: 'REGULATORY_COVERAGE_UNVERIFIED',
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

function buildingClearanceGrid(buildings, grid, clearance = 30) {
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
    const i0 = Math.max(0, Math.ceil((minX - clearance - x0) / cell - 1));
    const i1 = Math.min(nx - 1, Math.floor((maxX + clearance - x0) / cell));
    const j0 = Math.max(0, Math.ceil((minZ - clearance - z0) / cell - 1));
    const j1 = Math.min(nz - 1, Math.floor((maxZ + clearance - z0) / cell));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const index = j * nx + i;
      if (h <= maxHeight[index]) continue;
      if (polygonNearCell(coords, x0 + i * cell, z0 + j * cell, cell, clearance)) maxHeight[index] = h;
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

export function polygonWithHolesIntersectsCell(rings, west, south, cell) {
  const east = west + cell, north = south + cell;
  const edges = [west, south, east, south, east, north, west, north, west, south];
  // All polygon boundaries (including hole boundaries) belong to the zone.
  for (const ring of rings) for (let k = 0; k < ring.length; k += 2) {
    const n = (k + 2) % ring.length;
    const ax = ring[k], az = ring[k + 1], bx = ring[n], bz = ring[n + 1];
    if (ax >= west && ax <= east && az >= south && az <= north) return true;
    for (let e = 0; e < 8; e += 2) {
      if (segmentsIntersect(ax, az, bx, bz, edges[e], edges[e + 1], edges[e + 2], edges[e + 3])) return true;
    }
  }
  // With no crossing, any cell corner in the filled polygon is sufficient.
  return pointInPolygon(west, south, rings[0]) && !rings.slice(1).some(r => pointInPolygon(west, south, r));
}

export function officialZoneMask(collection, grid) {
  const { x0, z0, nx, nz, cell_m: cell } = grid;
  const mask = new Uint8Array(nx * nz);
  for (const feature of collection.features) {
    const geometry = feature.geometry;
    if (!geometry || !['Polygon', 'MultiPolygon'].includes(geometry.type)) throw new Error('Official zones require Polygon/MultiPolygon geometry');
    const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
    for (const polygon of polygons) {
      if (!polygon.length || polygon.some(r => r.length < 4)) throw new Error('Invalid official zone ring');
      const rings = polygon.map(ring => ring.flatMap(([lon, lat]) => {
        if (!Number.isFinite(lon) || !Number.isFinite(lat) || Math.abs(lon) > 180 || Math.abs(lat) > 90) throw new Error('Invalid zone coordinates');
        return [(lon - LON0) * KX, (lat - LAT0) * KZ];
      }));
      const xs = rings[0].filter((_, i) => i % 2 === 0), zs = rings[0].filter((_, i) => i % 2 === 1);
      const i0 = Math.max(0, Math.ceil((Math.min(...xs) - x0) / cell - 1));
      const i1 = Math.min(nx - 1, Math.floor((Math.max(...xs) - x0) / cell));
      const j0 = Math.max(0, Math.ceil((Math.min(...zs) - z0) / cell - 1));
      const j1 = Math.min(nz - 1, Math.floor((Math.max(...zs) - z0) / cell));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        if (!mask[j * nx + i] && polygonWithHolesIntersectsCell(rings, x0 + i * cell, z0 + j * cell, cell)) mask[j * nx + i] = 1;
      }
    }
  }
  return mask;
}

export function makeConditionalLayer(alt, grid, luse, solidHeight, clearanceHeight, facilities, officialMask, conservative) {
  const layer = new Uint8Array(luse.length), reasons = new Uint16Array(luse.length);
  for (let j = 0; j < grid.nz; j++) for (let i = 0; i < grid.nx; i++) {
    const index = j * grid.nx + i;
    let reason = 8 | 32 | 64 | 128 | 512 | 1024;
    if (officialMask[index]) reason |= 1;
    if (facilities.some(f => circleIntersectsCell(f, grid.x0 + i * grid.cell_m, grid.z0 + j * grid.cell_m, grid.cell_m))) reason |= 2;
    if (solidHeight[index] > 0 && alt <= solidHeight[index]) reason |= 4;
    if (luse[index] === 0 || luse[index] === 31) reason |= 16;
    if (alt - clearanceHeight[index] < 30) reason |= 256;
    reasons[index] = reason;
    layer[index] = reason & 1 ? 1 : reason & 4 ? 2 : reason & 16 ? 0 : reason & (2 | 256) ? 3 : conservative[index] === 5 ? 5 : 4;
  }
  return { layer, reasons };
}

export function facilitiesWithoutOfficialVicinity(facilities, collection) {
  const covered = new Set(collection.features.filter(f => f.properties?.zone_type === 'yellow').map(f => f.properties.facility_name));
  return facilities.filter(f => !covered.has(f.name));
}

function geojson(layer, grid, alt, allClasses = false, classes = CLASSES, reasons = null) {
  const { x0, z0, nx, nz, cell_m: cell } = grid;
  const features = [];
  const xy = (x, z) => [Number((LON0 + x / KX).toFixed(7)), Number((LAT0 + z / KZ).toFixed(7))];
  // Merge consecutive cells of the same corridor class in each row.
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx;) {
    const cls = layer[j * nx + i];
    if (!allClasses && cls !== 4 && cls !== 5) { i++; continue; }
    let end = i + 1;
    while (end < nx && layer[j * nx + end] === cls && (!reasons || reasons[j * nx + end] === reasons[j * nx + i])) end++;
    const west = x0 + i * cell, east = x0 + end * cell;
    const south = z0 + j * cell, north = south + cell;
    const ring = [xy(west, south), xy(east, south), xy(east, north), xy(west, north), xy(west, south)];
    features.push({ type: 'Feature', properties: {
      class_id: cls, class: classes[cls], alt_m: alt,
      ...(reasons ? { reason_bits: reasons[j * nx + i], reasons: Object.entries(REASONS).filter(([bit]) => reasons[j * nx + i] & Number(bit)).map(([, name]) => name) } : {}),
      status: cls === 1 && classes === CONDITIONAL_CLASSES ? 'OFFICIAL_ZONE_REQUIRES_EXCEPTION' : cls === 1 || cls === 2 ? 'MODEL_EXCLUDED' : cls === 4 || cls === 5 ? 'CANDIDATE_REQUIRES_REVIEW' : 'REQUIRES_REVIEW',
      flight_authorized: false, altitude_verified: false,
    }, geometry: { type: 'Polygon', coordinates: [ring] } });
    i = end;
  }
  return JSON.stringify({ type: 'FeatureCollection', features });
}

function stats(layer, cell, classes = CLASSES) {
  const counts = new Uint32Array(6);
  for (const value of layer) counts[value]++;
  return Object.fromEntries(Object.entries(classes).map(([key, label]) => [label, {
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
  const solidHeight = buildingClearanceGrid(buildingData.b, grid, 0);
  let officialZones = { type: 'FeatureCollection', features: [] }, officialStatus = 'MISSING';
  try {
    officialZones = JSON.parse(await readFile(path.join(outDir, 'official-zones.geojson'), 'utf8'));
    if (officialZones.type !== 'FeatureCollection' || !Array.isArray(officialZones.features)) throw new Error('Invalid official zone collection');
    officialStatus = officialZones.features.length ? 'PARTIAL_OFFICIAL_GEOMETRY' : 'EMPTY';
  } catch (error) { if (error.code !== 'ENOENT') throw error; }
  const officialMask = officialZoneMask(officialZones, grid);
  const coveredNames = new Set(officialZones.features.map(f => f.properties?.facility_name).filter(Boolean));
  const approximateFacilities = facilitiesWithoutOfficialVicinity(facilities, officialZones);
  await mkdir(outDir, { recursive: true });
  await writeFile(path.join(outDir, 'luse.bin'), luse);
  const layers = [], allStats = {}, conditionalLayers = [], conditionalStats = {};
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
    const conditional = makeConditionalLayer(alt, grid, luse, solidHeight, maxHeight, approximateFacilities, officialMask, layer);
    const conditionalFile = `conditional-${alt}.bin`, reason_file = `conditional-${alt}-reasons.bin`;
    const conditionalMesh = `mesh-conditional-${alt}.geojson`, conditionalCorridors = `corridors-conditional-${alt}.geojson`;
    const reasonBuffer = Buffer.alloc(conditional.reasons.length * 2);
    conditional.reasons.forEach((reason, index) => reasonBuffer.writeUInt16LE(reason, index * 2));
    await writeFile(path.join(outDir, conditionalFile), conditional.layer);
    await writeFile(path.join(outDir, reason_file), reasonBuffer);
    await writeFile(path.join(outDir, conditionalMesh), geojson(conditional.layer, grid, alt, true, CONDITIONAL_CLASSES, conditional.reasons));
    await writeFile(path.join(outDir, conditionalCorridors), geojson(conditional.layer, grid, alt, false, CONDITIONAL_CLASSES, conditional.reasons));
    conditionalLayers.push({ alt_m: alt, file: conditionalFile, reason_file, mesh_file: conditionalMesh, corridors_file: conditionalCorridors });
    conditionalStats[alt] = stats(conditional.layer, cell_m, CONDITIONAL_CLASSES);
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
    schema_version: 3,
    default_mode: 'conditional',
    modes: [
      { id: 'conditional', label: '条件付き候補', classes: CONDITIONAL_CLASSES, layers: conditionalLayers, stats: conditionalStats, approximate_facilities: approximateFacilities },
      { id: 'conservative', label: '保守的比較', classes: CLASSES, layers, stats: allStats, wind_scenarios, approximate_facilities: facilities },
    ],
    reason_bits: REASONS,
    reason_encoding: 'uint16-little-endian; row-major j*nx+i',
    regulatory_coverage_note: '全セルで空港・緊急用務・臨時区域・告示境界との照合が未完了。公式地図データの有無によらず規制の網羅性を保証しない。',
    official_zones_file: officialStatus === 'MISSING' ? null : 'official-zones.geojson',
    official_zones: {
      file: officialStatus === 'MISSING' ? null : 'official-zones.geojson', status: officialStatus,
      provenance_file: officialStatus === 'MISSING' ? null : 'official-zones.provenance.json',
      feature_count: officialZones.features.length, coverage_complete: false,
      facilities_with_geometry: [...coveredNames],
      properties: officialZones.features.map(f => f.properties),
      note: '公式地図配信境界とのセル交差。source_dateは配信更新日で告示発効日ではない。例外手続・一時指定・網羅性・実運航時の最新性は別途確認が必要。臨時区域データ取得不能を区域なしと解釈しない。境界外は飛行許可を意味しない。',
    },
    conditional_model: {
      footprint_clearance_m: 0, collision_if: 'alt_m <= building_height_m',
      aircraft_radius_m: null, navigation_error_m: null,
      note: '機体包絡・位置誤差が未設定。点高度と建物実体の概略衝突検出のみで、非衝突でも安全ではなく実運航不可。水平30m＋高度差30m未満は法的禁止ではなく追加確認。',
    },
    evaluation: 'SCREENING_ONLY_NOT_FLIGHT_AUTHORIZATION',
    wind_scenarios,
    altitude_reference: '仮定の対地高度。DEM未取得のため地形起伏と建物基部標高を未補正。150m規制への適合を判定しない。',
    wind_model: { formula: 's=(v+w)*sqrt(2*h/g)', gravity_mps2: 9.80665, status: '計算・仮定', source_url: 'https://www.ipa.go.jp/digital/architecture/documents/nl10bi0000009pzx-att/annex-1-uaslines-architecture-and-specifications-including-landing-sites-and-systems.pdf', limitations: 'メーカー保証モデルではない。空気抵抗・故障モード・逸脱・開傘・風向・乱流を含まない。風速は機体の運航可能風速を意味しない。' },
    cell_m, x0, z0, nx, nz, layers, classes: CLASSES, facilities, stats: allStats,
    note: '飛行候補・モデル除外・要確認のメッシュ。全クラスで許認可・現地調査が必要。条件付きモードの市街地・公園候補も管理者調整と第三者評価を省略しない。',
    sources: [
      'PLATEAU 2025 13113 luse (Common_landUseType; ../plateau_out/luse_grid.json)',
      `PLATEAU 建物高さ・外形 (${path.relative(appDir, buildingPath).replaceAll('\\', '/')})`,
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
      '条件付きモードでは用途だけで市街地を除外しない。正式指定区域は例外手続要確認、建物実体交差はモデル衝突、施設仮円と30m設計余裕不足は追加確認とする。全セルで機体包絡・地形・第三者・許認可・気象が未検証。',
      '対象施設は代表点からの円で近似。敷地境界は未反映。正確な指定区域は最新の各告示図面・地理院地図で照合する。',
      '施設円はセル全体との交差（接触含む）で概略除外。半径は1,000mと仮定の敷地半径の合計。施設一覧の網羅性は未検証。',
      '保守的比較の施設仮円は既存7代表点。条件付きモードでは公式周辺区域が得られた施設の仮円を抑止する。どちらも指定施設の網羅性は保証せず、円外も飛行可能とは判定できない。',
      '建物はPLATEAU外形と高さで判定。保守的比較では水平30m以内かつ alt-h<30m をモデル除外とする設計仮定。条件付きでは建物実体衝突と30m追加確認を分ける。法的禁止の確定ではない。地形・電線・樹木・建物データの欠落は未評価。',
      '土地利用欠損0とCommon_landUseType 231（圧縮31、不明）は NO_DATA を維持。ただし施設・建物モデル除外を優先する。土地利用は既存25mラスタ入力でありセル全域の同一用途を保証しない。',
      'CORRIDOR_CANDIDATE は204水面・216交通施設用地（運輸倉庫施設）の分類のみ。216は鉄道そのものを表すコードではない。立入管理、第三者・列車・船舶の不在は未確認。',
      'BUFFER_SCREEN_CANDIDATE はセル全体をバッファ拡張した範囲に交差する全セルが候補帯であることを確認したもの。静的層はmax(高度,30m)、風層は仮定の落下式を使用。格子外や不明は不適格。立入管理の証明ではない。',
      '保守的比較の公園・市街地は REVIEW_REQUIRED。条件付きモードでは用途による除外を行わないが、用途情報だけでカテゴリーや飛行許可の可否を断定しない。',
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
