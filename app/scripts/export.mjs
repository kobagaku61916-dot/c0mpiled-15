import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { toLatLon, toGeoJSON, toKML, toTripsCSV, toDjiWpmlKmz } from '../export.js';

const app = fileURLToPath(new URL('../', import.meta.url));
const input = resolve(process.argv[2] ?? join(app, 'public/network.json'));
const output = resolve(process.argv[3] ?? join(app, 'public/export'));
const network = JSON.parse(await readFile(input, 'utf8'));
const geojson = toGeoJSON(network);
const csv = toTripsCSV(network);
await mkdir(join(output, 'dji'), { recursive: true });
await writeFile(join(output, 'network.geojson'), JSON.stringify(geojson, null, 2) + '\n');
await writeFile(join(output, 'network.kml'), toKML(network));
await writeFile(join(output, 'trips.csv'), csv);
for (const trip of network.trips) await writeFile(join(output, 'dji', `${trip.id}.kmz`), toDjiWpmlKmz(network, trip.id));

const kx = 111319.49 * Math.cos(35.6580 * Math.PI / 180);
const samples = [
  ...network.stations.map(s => s.pos),
  ...network.lines.flatMap(l => [...l.tracks.down, ...l.tracks.up].map(p => [p[0], p[2]])),
];
const maxError = Math.max(...samples.map(([x, z]) => {
  const { lat, lon } = toLatLon(x, z);
  return Math.hypot((lon - 139.7016) * kx - x, (lat - 35.6580) * 110940 - z);
}));
if (maxError > 0.01) throw new Error(`Coordinate round-trip error ${maxError} m exceeds 0.01 m`);
const stopCount = network.trips.reduce((n, t) => n + t.stops.length, 0);
console.log(`Exported ${network.stations.length} stations, ${network.lines.length * 2} tracks, ${network.trips.length} trips, ${stopCount} stop rows, ${network.trips.length} KMZ files to ${output}`);
console.log(`Coordinate round-trip max error: ${maxError.toExponential(3)} m (${samples.length} points; limit 0.01 m)`);
