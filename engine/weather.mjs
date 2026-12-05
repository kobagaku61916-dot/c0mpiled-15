// Weather and sunset adjust speed, cancellations and final arrivals; the airway network stays fixed.
// Optional SPEC inputs; absent values retain the default schedule:
// chaos.wind_mps: wind speed in m/s.
// service.sunset_s: sunset in seconds from the schedule origin.
//
// The prototype uses speed plus wind as a simplified scheduling proxy.
// Keep the network fixed and suspend service beyond the assumed wind limit.
// At or below WIND_FREE_MPS: retain nominal speed.
// Up to WIND_LIMIT_MPS: reduce cruise speed to keep cruise plus wind constant in this proxy.
// Above WIND_LIMIT_MPS: suspend all trips.
// Sunset rule assumes night flight is outside the operation's approval.
// Cancel trips arriving after sunset_s, including dependent through-service trips.
// Both 5 m/s and 10 m/s are prototype assumptions, not universal legal or aircraft limits.
export const WIND_FREE_MPS = 5;
export const WIND_LIMIT_MPS = 10;

// Returns { spec: planning SPEC with adjusted cruise speed, weather: wind/speed/status/sunset fields }.
export function applyWeather(spec) {
  const base = spec.safety.cruise_speed_mps;
  const wind = Number.isFinite(spec.chaos?.wind_mps) ? Math.max(0, spec.chaos.wind_mps) : null;
  const sunset = Number.isFinite(spec.service?.sunset_s) ? spec.service.sunset_s : null;
  const suspended = wind != null && wind > WIND_LIMIT_MPS;
  const cruise = wind == null || suspended ? base : Math.min(base, base + WIND_FREE_MPS - wind);
  const weather = { wind_mps: wind, cruise_mps: cruise, slowed: cruise < base, suspended, sunset_s: sunset };
  if (!weather.slowed) return { spec, weather };
  return { spec: { ...spec, safety: { ...spec.safety, cruise_speed_mps: cruise } }, weather };
}

// Remove trips that cannot arrive by sunset. Returns { trips, cancelled }.
export function applySunset(trips, sunset) {
  if (sunset == null) return { trips, cancelled: 0 };
  const gone = new Set();
  for (const t of trips) if (t.stops.at(-1).arr > sunset) gone.add(t.id);
  // Propagate through-service cancellations until stable, regardless of trip ordering.
  for (let grew = true; grew;) {
    grew = false;
    for (const t of trips) {
      if (t.through_from && gone.has(t.through_from) && !gone.has(t.id)) { gone.add(t.id); grew = true; }
    }
  }
  return { trips: trips.filter((t) => !gone.has(t.id)), cancelled: gone.size };
}

// Append a weather note to the build log, or return an empty string.
export function weatherNote(weather, cancelled) {
  const out = [];
  if (weather.suspended) out.push(`all flights suspended: wind ${weather.wind_mps}m/s exceeds limit ${WIND_LIMIT_MPS}m/s`);
  else if (weather.slowed) out.push(`cruise slowed to ${weather.cruise_mps}m/s for wind ${weather.wind_mps}m/s`);
  if (weather.sunset_s != null && !weather.suspended) out.push(`${cancelled} trips cancelled for sunset at ${weather.sunset_s}s`);
  return out.length ? `・${out.join('・')}` : '';
}
