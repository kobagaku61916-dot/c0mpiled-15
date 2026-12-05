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
  note: 'Unverified approximate exclusion circle. The representative point and assumed site radius of ' + site_radius_m + ' m are design assumptions. Alignment with, or full coverage of, the legal notice boundary is not guaranteed.',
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
    const scenario = { id: `wind-${wind}`, wind_mps: wind, speed_mps: 15, label: `${wind} m/s (assumed)`, layers: [], stats: {} };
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
      { id: 'conditional', label: 'Conditional candidate', classes: CONDITIONAL_CLASSES, layers: conditionalLayers, stats: conditionalStats, approximate_facilities: approximateFacilities },
      { id: 'conservative', label: 'Conservative comparison', classes: CLASSES, layers, stats: allStats, wind_scenarios, approximate_facilities: facilities },
    ],
    reason_bits: REASONS,
    reason_encoding: 'uint16-little-endian; row-major j*nx+i',
    regulatory_coverage_note: 'Airport restrictions, emergency-use airspace, temporary zones, and legal notice boundaries have not been checked for every cell. Regulatory coverage is not guaranteed, regardless of official map data availability.',
    official_zones_file: officialStatus === 'MISSING' ? null : 'official-zones.geojson',
    official_zones: {
      file: officialStatus === 'MISSING' ? null : 'official-zones.geojson', status: officialStatus,
      provenance_file: officialStatus === 'MISSING' ? null : 'official-zones.provenance.json',
      feature_count: officialZones.features.length, coverage_complete: false,
      facilities_with_geometry: [...coveredNames],
      properties: officialZones.features.map(f => f.properties),
      note: 'Cell intersections with published official-map boundaries. source_date is the map update date, not the legal notice effective date. Exceptions, temporary designations, completeness, and currency at operation time require separate checks. Unavailable temporary-zone data does not mean no zones exist. Being outside a boundary does not grant flight permission.',
    },
    conditional_model: {
      footprint_clearance_m: 0, collision_if: 'alt_m <= building_height_m',
      aircraft_radius_m: null, navigation_error_m: null,
      note: 'Aircraft envelope and positioning error are not modeled. Only approximate point-altitude collisions with building volumes are detected; a noncollision result is not proof of safety or readiness for actual flight. Horizontal clearance under 30 m together with vertical clearance under 30 m requires further review, rather than indicating a legal prohibition.',
    },
    evaluation: 'SCREENING_ONLY_NOT_FLIGHT_AUTHORIZATION',
    wind_scenarios,
    altitude_reference: 'Assumed altitude above ground. Terrain variation and building-base elevation are uncorrected because no DEM was obtained. This does not assess compliance with the 150 m rule.',
    wind_model: { formula: 's=(v+w)*sqrt(2*h/g)', gravity_mps2: 9.80665, status: 'Calculated assumption', source_url: 'https://www.ipa.go.jp/digital/architecture/documents/nl10bi0000009pzx-att/annex-1-uaslines-architecture-and-specifications-including-landing-sites-and-systems.pdf', limitations: 'This is not a manufacturer-guaranteed model. It omits drag, failure modes, deviation, parachute deployment, wind direction, and turbulence. Wind speed does not represent the aircraft operating limit.' },
    cell_m, x0, z0, nx, nz, layers, classes: CLASSES, facilities, stats: allStats,
    note: 'Mesh of flight candidates, model exclusions, and review requirements. Every class requires approvals and site surveys. Urban and park candidates in conditional mode still require manager coordination and third-party assessment.',
    sources: [
      'PLATEAU 2025 13113 luse (Common_landUseType; ../plateau_out/luse_grid.json)',
      `PLATEAU building heights and footprints (${path.relative(appDir, buildingPath).replaceAll('\\', '/')})`,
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
      'This is approximate screening of designated facilities, buildings, and land use; it does not grant flight permission or establish flyable areas.',
      'Conditional mode does not exclude urban areas solely by land use. Official designated zones require exception checks; building-volume intersections are model collisions; approximate facility circles and insufficient 30 m design clearance require further review. Aircraft envelope, terrain, third parties, approvals, and weather remain unverified for every cell.',
      'Facilities are approximated as circles around representative points; site boundaries are not modeled. Check exact designated areas against current legal notice drawings and GSI maps.',
      'A cell is approximately excluded if any part touches a facility circle. Each radius combines 1,000 m with an assumed site radius. Completeness of the facility list is unverified.',
      'Conservative comparison uses approximate circles for seven existing representative points. Conditional mode suppresses a circle when an official vicinity zone is available for that facility. Neither mode guarantees a complete designated-facility list, and cells outside circles are not confirmed flyable.',
      'Buildings are screened with PLATEAU footprints and heights. In conservative comparison, horizontal distance within 30 m and alt-h < 30 m is a design-assumption model exclusion. Conditional mode separates building-volume collisions from 30 m further review. Neither establishes a legal prohibition. Terrain, power lines, trees, and missing building data are unassessed.',
      'Missing land-use code 0 and Common_landUseType 231 (compressed to 31, unknown) remain NO_DATA, unless facility or building model exclusions take precedence. Land use comes from an existing 25 m raster and does not guarantee uniform use across a cell.',
      'CORRIDOR_CANDIDATE uses only classifications 204 (water) and 216 (transport facility land / transport and warehouse facilities). Code 216 does not specifically denote railways. Access control and the absence of third parties, trains, and vessels are unverified.',
      'BUFFER_SCREEN_CANDIDATE means every cell intersecting the tested full-cell buffer is in the candidate band. Static layers use max(altitude, 30 m); wind layers use an assumed fall-distance formula. Off-grid and unknown cells fail. This does not prove access control.',
      'Parks and urban areas are REVIEW_REQUIRED in conservative comparison. Conditional mode does not exclude them by land use alone, but land-use data alone cannot establish flight category or permission.',
      'Haneda restriction surfaces are not modeled; check altitude above sea level at each coordinate.',
      'DID, emergency-use airspace, events, time-dependent pedestrian flows, aircraft and operator certification, takeoff and landing sites, and manager consent are not modeled.',
      'Rain, lightning, sunset, temporary prohibited zones, and observed weather are not connected. Wind scenarios compare candidate-band width sensitivity; they are not actual service suspension decisions or speed instructions.',
    ],
    generated_by: 'node app/scripts/airspace_mesh.mjs',
  };
  await writeFile(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  console.log(JSON.stringify({ stats: allStats, facilities: facilities.length }, null, 2));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
