// KŪRO coordinates: x east, z north, y height in metres. Same constants as plateau_to_json.py.
const LAT0 = 35.6580, LON0 = 139.7016;
const KX = 111319.49 * Math.cos(LAT0 * Math.PI / 180), KZ = 110940;
const enc = new TextEncoder();

export function toLatLon(x, z) {
  return { lat: LAT0 + z / KZ, lon: LON0 + x / KX };
}

const stationsById = network => new Map(network.stations.map(s => [s.id, s]));
const coord = (x, z, h) => { const { lon, lat } = toLatLon(x, z); return [lon, lat, h]; };
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]);
const tag = (name, value) => `<${name}>${esc(value)}</${name}>`;
const fmt = n => Number(n.toFixed(9));
const ll = (x, z) => { const p = toLatLon(x, z); return `${fmt(p.lon)},${fmt(p.lat)}`; };

export function toGeoJSON(network) {
  const features = [];
  for (const line of network.lines) for (const direction of ['down', 'up']) {
    features.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: line.tracks[direction].map(([x, h, z]) => coord(x, z, h)) }, properties: { line: line.id, name: line.name, color: line.color, altitude_m: line.altitude_m, direction } });
  }
  for (const station of network.stations) {
    const [x, z] = station.pos;
    features.push({ type: 'Feature', geometry: { type: 'Point', coordinates: coord(x, z, station.roof_m) }, properties: { station_id: station.id, name: station.name, altitude_m: station.roof_m, lines: network.lines.filter(l => l.stations.includes(station.id)).map(l => l.id) } });
  }
  return { type: 'FeatureCollection', features };
}

export function toKML(network) {
  const styles = network.lines.map(l => {
    const hex = l.color.replace('#', '');
    const bgr = `${hex.slice(4, 6)}${hex.slice(2, 4)}${hex.slice(0, 2)}`;
    return `<Style id="line-${esc(l.id)}"><LineStyle><color>ff${bgr}</color><width>3</width></LineStyle></Style>`;
  }).join('');
  const lines = network.lines.flatMap(l => ['down', 'up'].map(d => `<Placemark>${tag('name', `${l.name} ${d}`)}<styleUrl>#line-${esc(l.id)}</styleUrl><ExtendedData>${data('line', l.id)}${data('direction', d)}${data('altitude_m', l.altitude_m)}</ExtendedData><LineString><altitudeMode>relativeToGround</altitudeMode><coordinates>${l.tracks[d].map(([x, h, z]) => `${ll(x, z)},${h}`).join(' ')}</coordinates></LineString></Placemark>`)).join('');
  const stops = network.stations.map(s => `<Placemark>${tag('name', s.name)}<ExtendedData>${data('station_id', s.id)}${data('altitude_m', s.roof_m)}</ExtendedData><Point><altitudeMode>relativeToGround</altitudeMode><coordinates>${ll(...s.pos)},${s.roof_m}</coordinates></Point></Placemark>`).join('');
  return `<?xml version="1.0" encoding="UTF-8"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document>${styles}${lines}${stops}</Document></kml>`;
}
const data = (name, value) => `<Data name="${esc(name)}"><value>${esc(value)}</value></Data>`;
const csv = v => { const s = String(v ?? ''); return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const hms = s => { const n = Math.floor(s); return `${String(Math.floor(n / 3600)).padStart(2, '0')}:${String(Math.floor(n % 3600 / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`; };

export function toTripsCSV(network) {
  const header = ['trip_id', 'line', 'direction', 'drone_id', 'stop_seq', 'station_id', 'station_name', 'lat', 'lon', 'arr_s', 'dep_s', 'arr_hhmmss', 'dep_hhmmss', 'cruise_alt_m'];
  const byId = stationsById(network), lines = new Map(network.lines.map(l => [l.id, l]));
  const rows = network.trips.flatMap(t => t.stops.map((stop, i) => {
    const station = byId.get(stop.station), line = lines.get(t.line);
    if (!station || !line) throw new Error(`Unknown station or line in ${t.id}`);
    const { lat, lon } = toLatLon(...station.pos);
    return [t.id, t.line, t.direction, t.drone ?? '', i + 1, station.id, station.name, lat, lon, stop.arr, stop.dep, hms(stop.arr), hms(stop.dep), line.altitude_m].map(csv).join(',');
  }));
  return [header.join(','), ...rows].join('\r\n') + '\r\n';
}

// A route point is a local x/z position with altitude measured from the first station roof.
function missionPoints(network, trip) {
  const line = network.lines.find(l => l.id === trip.line);
  if (!line) throw new Error(`Unknown line: ${trip.line}`);
  const track = line.tracks[trip.direction];
  if (!track) throw new Error(`Unknown direction: ${trip.direction}`);
  const byId = stationsById(network), stops = trip.stops.map(s => ({ ...s, stationData: byId.get(s.station) }));
  if (stops.length < 2 || stops.some(s => !s.stationData)) throw new Error(`Invalid stops: ${trip.id}`);
  const originRoof = stops[0].stationData.roof_m;
  const nearest = s => track.reduce((best, p, i) => { const d = Math.hypot(p[0] - s.pos[0], p[2] - s.pos[1]); return d < best.d ? { i, d } : best; }, { i: -1, d: Infinity }).i;
  const indices = stops.map(s => nearest(s.stationData));
  if (indices.some((n, i) => i && n <= indices[i - 1])) throw new Error(`Track order does not match stops: ${trip.id}`);
  const points = [], add = (x, z, h, speed) => points.push({ x, z, h: h - originRoof, speed });
  const first = stops[0].stationData;
  add(...first.pos, first.roof_m, 2);
  for (let leg = 0; leg < stops.length - 1; leg++) {
    const a = stops[leg], b = stops[leg + 1], cruise = line.altitude_m;
    const path = [[...a.stationData.pos], ...track.slice(indices[leg], indices[leg + 1] + 1).map(p => [p[0], p[2]]), [...b.stationData.pos]];
    const dist = path.slice(1).reduce((sum, p, i) => sum + Math.hypot(p[0] - path[i][0], p[1] - path[i][1]), 0);
    const duration = b.arr - a.dep;
    if (duration <= 0) throw new Error(`Nonpositive leg duration: ${trip.id}`);
    const speed = Math.max(0.1, dist / duration);
    add(...a.stationData.pos, cruise, 2);
    for (const p of path.slice(1)) add(...p, cruise, speed);
    add(...b.stationData.pos, b.stationData.roof_m, 2);
  }
  return { points, cruiseSpeed: Math.max(0.1, points.reduce((s, p) => s + p.speed, 0) / points.length) };
}

const wp = (p, i, template) => `<Placemark><Point><coordinates>${ll(p.x, p.z)}</coordinates></Point><wpml:index>${i}</wpml:index>${template ? `<wpml:height>${fmt(p.h)}</wpml:height><wpml:useGlobalHeight>0</wpml:useGlobalHeight><wpml:useGlobalSpeed>0</wpml:useGlobalSpeed><wpml:waypointSpeed>${fmt(p.speed)}</wpml:waypointSpeed>` : `<wpml:executeHeight>${fmt(p.h)}</wpml:executeHeight><wpml:waypointSpeed>${fmt(p.speed)}</wpml:waypointSpeed>`}<wpml:waypointHeadingParam><wpml:waypointHeadingMode>followWayline</wpml:waypointHeadingMode></wpml:waypointHeadingParam><wpml:waypointTurnParam><wpml:waypointTurnMode>toPointAndStopWithDiscontinuityCurvature</wpml:waypointTurnMode><wpml:waypointTurnDampingDist>0</wpml:waypointTurnDampingDist></wpml:waypointTurnParam></Placemark>`;

function xmlFiles(network, trip) {
  const { points, cruiseSpeed } = missionPoints(network, trip);
  const config = `<wpml:missionConfig><wpml:flyToWaylineMode>safely</wpml:flyToWaylineMode><wpml:finishAction>noAction</wpml:finishAction><wpml:exitOnRCLost>executeLostAction</wpml:exitOnRCLost><wpml:executeRCLostAction>hover</wpml:executeRCLostAction><wpml:takeOffSecurityHeight>10</wpml:takeOffSecurityHeight><wpml:globalTransitionalSpeed>${fmt(cruiseSpeed)}</wpml:globalTransitionalSpeed><wpml:droneInfo><wpml:droneEnumValue>103</wpml:droneEnumValue><wpml:droneSubEnumValue>0</wpml:droneSubEnumValue></wpml:droneInfo></wpml:missionConfig>`;
  const head = `<?xml version="1.0" encoding="UTF-8"?><kml xmlns="http://www.opengis.net/kml/2.2" xmlns:wpml="http://www.dji.com/wpmz/1.0.2"><Document>`;
  // DJI's public aircraft enum lists Matrice 400 as type 103, sub_type 0.
  // 要確認: Pilot 2/Matrice 400 import on the target firmware, installed payload info,
  // roof take-off datum and mission finish action. WPML speeds do not schedule absolute
  // departure times or station dwell; those remain in trips.csv for the operator.
  const template = `${head}<wpml:author>SKYRAIL</wpml:author><wpml:createTime>0</wpml:createTime><wpml:updateTime>0</wpml:updateTime>${config}<Folder><wpml:templateType>waypoint</wpml:templateType><wpml:templateId>0</wpml:templateId><wpml:waylineCoordinateSysParam><wpml:coordinateMode>WGS84</wpml:coordinateMode><wpml:heightMode>relativeToStartPoint</wpml:heightMode><wpml:positioningType>GPS</wpml:positioningType></wpml:waylineCoordinateSysParam><wpml:autoFlightSpeed>${fmt(cruiseSpeed)}</wpml:autoFlightSpeed>${points.map((p, i) => wp(p, i, true)).join('')}</Folder></Document></kml>`;
  const waylines = `${head}${config}<Folder><wpml:templateId>0</wpml:templateId><wpml:waylineId>0</wpml:waylineId><wpml:executeHeightMode>relativeToStartPoint</wpml:executeHeightMode><wpml:autoFlightSpeed>${fmt(cruiseSpeed)}</wpml:autoFlightSpeed>${points.map((p, i) => wp(p, i, false)).join('')}</Folder></Document></kml>`;
  return { template, waylines };
}

// ZIP method 0 (STORE), with CRC32 and UTF-8 file names; valid KMZ without dependencies.
const crcTable = Uint32Array.from({ length: 256 }, (_, i) => { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = bytes => { let c = 0xffffffff; for (const b of bytes) c = crcTable[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function zip(files) {
  const chunks = [], central = []; let offset = 0;
  const u16 = (v, n, x) => v.setUint16(n, x, true), u32 = (v, n, x) => v.setUint32(n, x, true);
  for (const [name, content] of files) {
    const nb = enc.encode(name), body = enc.encode(content), crc = crc32(body);
    const local = new Uint8Array(30 + nb.length), lv = new DataView(local.buffer);
    u32(lv, 0, 0x04034b50); u16(lv, 4, 20); u16(lv, 6, 0x800); u16(lv, 8, 0); u32(lv, 14, crc); u32(lv, 18, body.length); u32(lv, 22, body.length); u16(lv, 26, nb.length); local.set(nb, 30);
    chunks.push(local, body);
    const cd = new Uint8Array(46 + nb.length), cv = new DataView(cd.buffer);
    u32(cv, 0, 0x02014b50); u16(cv, 4, 20); u16(cv, 6, 20); u16(cv, 8, 0x800); u16(cv, 10, 0); u32(cv, 16, crc); u32(cv, 20, body.length); u32(cv, 24, body.length); u16(cv, 28, nb.length); u32(cv, 42, offset); cd.set(nb, 46); central.push(cd);
    offset += local.length + body.length;
  }
  const centralSize = central.reduce((n, b) => n + b.length, 0), end = new Uint8Array(22), ev = new DataView(end.buffer);
  u32(ev, 0, 0x06054b50); u16(ev, 8, files.length); u16(ev, 10, files.length); u32(ev, 12, centralSize); u32(ev, 16, offset);
  const out = new Uint8Array(offset + centralSize + end.length); let at = 0;
  for (const b of [...chunks, ...central, end]) { out.set(b, at); at += b.length; }
  return out;
}

export function toDjiWpmlKmz(network, tripId) {
  const trip = network.trips.find(t => t.id === tripId);
  if (!trip) throw new Error(`Unknown trip: ${tripId}`);
  const { template, waylines } = xmlFiles(network, trip);
  return zip([['wpmz/template.kml', template], ['wpmz/waylines.wpml', waylines]]);
}
