// SPEC.md + airway graph -> app/public/network.json; run after generator repairs.
// Implementation: engine/od/build.mjs schedules individual origins, destinations and departure times.
await import('./od/build.mjs');
