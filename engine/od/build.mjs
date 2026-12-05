// Build (gaku): SPEC.md + airway graph -> app/public/network.json.
// Usage: node engine/build.mjs (npm run build); factory: npm run factory.
// Read app/public/airways.json if supplied; otherwise build a graph and write airways.sample.json.
// Default KURO_GRAPH=roads imports app/public/airspace-expanded/road-routes.json.
// KURO_GRAPH=radial uses rings/spokes over a 4 km radius; grid uses 500 m spacing in that area.
// Roads use 60/100/140 m when altitude/ramp data exist; KURO_LAYERS=1 keeps only the primary layer.
// Road trips prefer low eastbound and high westbound layers, but other layers remain allowed.
// For radial/grid graphs, also load approximate facility circles from app/public/airspace/manifest.json.
// Write added exclusions to network.json no_fly so the physics gate checks the same inputs.
// Do not modify SPEC.md; these representative-point circles have unverified assumed radii.
// Concurrency is a synthetic target; rush demand increases it according to the mode-specific settings.
// Optional SPEC od: { concurrent, horizon_s, min_trip_m } overrides the defaults.
import { writeFileSync, readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { loadSpec } from '../spec.mjs';
import { flightStats } from '../metrics.mjs';
import { loadGraph, sampleGraph, radialRingGraph } from './graph.mjs';
import { planOD } from './plan.mjs';
import { applyWeather, applySunset, weatherNote } from '../weather.mjs';
import { roadGraph, officialZones } from './roads.mjs';

export const NORMAL_CONCURRENT = 10;
const MIN_TRIP_M = 1500; // Reject origin/destination pairs closer than this distance.
// Road defaults: normal concurrency, fraction of rush demand added, minimum trip distance.
export const ROADS_NORMAL_CONCURRENT = 3;
export const ROADS_RUSH_SHARE = 0.4;
const ROADS_MIN_TRIP_M = 1200;
const COLORS = ['#14a89a', '#e0961f', '#7464e8', '#e04f86', '#4c9be8', '#8fbf3f'];
// Show road-layer legends even without trips; height determines color and name.
const ROAD_LAYERS = { 60: { color: '#14a89a', name: 'eastbound cruise' }, 100: { color: '#7464e8', name: 'ports and short hops' }, 140: { color: '#e0961f', name: 'westbound cruise' } };

const specPath = new URL('../../SPEC.md', import.meta.url);
const outPath = new URL('../../app/public/network.json', import.meta.url);
const graphPath = new URL('../../app/public/airways.json', import.meta.url);
const samplePath = new URL('../../app/public/airways.sample.json', import.meta.url);
const spec = loadSpec(specPath);
const overrides = JSON.parse(readFileSync(new URL('../overrides.json', import.meta.url), 'utf8'));

const roadsDir = new URL('../../app/public/airspace-expanded/', import.meta.url);
const facilityPath = new URL('../../app/public/airspace/manifest.json', import.meta.url);
const readJson = (url) => JSON.parse(readFileSync(url, 'utf8'));
const hasRoads = existsSync(new URL('road-routes.json', roadsDir));
const kind = existsSync(graphPath) ? 'file' : process.env.KURO_GRAPH ?? (hasRoads ? 'roads' : 'radial');

let graphFile = 'airways.json';
let graphJson;
let extraZones = []; // OD-only exclusions, written to network.json and checked by physics.
if (kind === 'file') {
  graphJson = readJson(graphPath);
} else if (kind === 'roads') {
  // Road candidates already avoid reference polygons; include those polygons for gate checks.
  const routes = readJson(new URL('road-routes.json', roadsDir));
  // Add 60/140 m fixed-level and sloped transition candidates when available.
  const optional = (f) => (existsSync(new URL(f, roadsDir)) ? readJson(new URL(f, roadsDir)) : null);
  graphJson = roadGraph(routes, readJson(new URL('road-ports.json', roadsDir)), spec, {
    altitudes: process.env.KURO_LAYERS === '1' ? null : optional('road-route-altitudes.json'),
    ramps: process.env.KURO_LAYERS === '1' ? null : optional('road-route-ramps.json'),
  });
  extraZones = officialZones(readJson(new URL('official-zones.geojson', roadsDir)), routes.coordinate_system);
  graphFile = 'airways.sample.json';
} else {
  // Synthetic graphs avoid approximate facility circles from the screening mesh.
  extraZones = existsSync(facilityPath)
    ? (readJson(facilityPath).facilities ?? [])
      .filter((f) => Number.isFinite(f.x) && Number.isFinite(f.z) && Number.isFinite(f.radius_m))
      .map((f) => ({ name: f.name, center: [f.x, f.z], radius_m: f.radius_m }))
    : [];
  const odSpec = { ...spec, no_fly: [...(spec.no_fly ?? []), ...extraZones] };
  graphJson = kind === 'grid' ? sampleGraph(odSpec, { half: 4000, pitch: 500, radius: 4000 }) : radialRingGraph(odSpec);
  graphFile = 'airways.sample.json';
}
if (kind !== 'file') writeFileSync(samplePath, JSON.stringify(graphJson) + '\n');
const { spec: planSpec, weather } = applyWeather(spec); // Slower cruise changes graph edge travel times.
const graph = loadGraph(graphJson, { cruise: planSpec.safety.cruise_speed_mps });

const rush = Number.isFinite(spec.chaos?.rush_hour_drones) ? spec.chaos.rush_hour_drones : 0;
const plan = planOD(planSpec, graph, overrides, {
  concurrent: spec.od?.concurrent ?? (kind === 'roads' ? ROADS_NORMAL_CONCURRENT + Math.round(rush * ROADS_RUSH_SHARE) : NORMAL_CONCURRENT + rush),
  horizon: spec.od?.horizon_s,
  minTrip: spec.od?.min_trip_m ?? (kind === 'roads' ? ROADS_MIN_TRIP_M : MIN_TRIP_M),
});
const kept = applySunset(weather.suspended ? [] : plan.trips, weather.sunset_s);
const cancelled = plan.trips.length - kept.trips.length;

// One color-only line per horizontal cruise height; actual geometry is in graph.
const alts = [...new Set([...graph.layers, ...kept.trips.map((t) => Number(t.line.slice(1)))])].sort((a, b) => a - b);
const lines = alts.map((alt, i) => ({ id: `L${alt}`, name: (kind === 'roads' && ROAD_LAYERS[alt]?.name) || `${alt}m layer`, color: (kind === 'roads' && ROAD_LAYERS[alt]?.color) || COLORS[i % COLORS.length], operator: 'OD', layer: null, altitude_m: alt, stations: [], tracks: { down: [], up: [] } }));

const network = {
  spec_hash: createHash('sha1').update(readFileSync(specPath)).digest('hex'),
  mode: 'od',
  graph: { kind, file: graphFile, nodes: graph.nodes.length, edges: graph.edgeCount },
  no_fly: extraZones, // OD-only exclusions; physics combines these with the SPEC zones.
  stations: [],
  lines,
  through_service: [],
  trips: kept.trips,
  overrides,
};
if (weather.wind_mps != null || weather.sunset_s != null) network.weather = { ...weather, cancelled_trips: cancelled };
writeFileSync(outPath, JSON.stringify(network) + '\n');

const t = plan.stats;
const flight = flightStats(network);
const how = t.mode === 'reserved'
  ? `reservation mode (ground wait total ${t.ground_wait_total_s}s, max ${t.ground_wait_max_s}s, ${t.delayed_trips} delayed trips, ${t.rerouted_trips} rerouted trips)`
  : 'shortest paths at requested departure times';
console.log(`network.json: OD mode (${kind}); exclusion zones ${(spec.no_fly ?? []).length + extraZones.length}; nodes ${graph.nodes.length}; edges ${graph.edgeCount}; trips ${kept.trips.length}; concurrency ${t.concurrent_steady} (peak ${t.concurrent_peak}); ${how}; airborne waiting ${flight.hover_s}s; ${t.trips_per_hour} trips/hour${weatherNote(weather, cancelled)}`);
