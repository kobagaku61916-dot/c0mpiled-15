// 動画用（優矢）: network.json の便を 1 秒ごとに positionAt で位置にして書き出す
// 使い方: node video/sample.mjs  →  video/data/<name>.samples.json
import { readFileSync, writeFileSync } from 'node:fs';
import { positionAt, tripSpan } from '../engine/trajectory.mjs';
const dir = new URL('./data/', import.meta.url);
for (const name of ['normal', 'rush_fail', 'rush_fixed']) {
  const net = JSON.parse(readFileSync(new URL(`${name}.json`, dir), 'utf8'));
  const colors = Object.fromEntries(net.lines.map((l) => [l.id, l.color]));
  const trips = [];
  for (const trip of net.trips) {
    const span = tripSpan(net, trip);
    if (!span) continue;
    const pts = [];
    for (let t = Math.floor(span.start); t <= Math.ceil(span.end); t += 1) {
      const p = positionAt(net, trip, Math.min(Math.max(t, span.start), span.end));
      if (p) pts.push([t, +p.x.toFixed(2), +p.y.toFixed(2), +p.z.toFixed(2)]);
    }
    trips.push({ id: trip.id, line: trip.line, color: colors[trip.line], pts });
  }
  const out = { stations: net.stations, lines: net.lines.map(({ id, color, altitude_m, tracks }) => ({ id, color, altitude_m, tracks })), trips };
  writeFileSync(new URL(`${name}.samples.json`, dir), JSON.stringify(out));
  console.log(name, trips.length, 'trips');
}
