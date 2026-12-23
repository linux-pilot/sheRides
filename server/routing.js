// Road routes from OSRM (open-source routing on OpenStreetMap data — same data as the map).
// ponytail: uses the free public demo server (light use, no SLA). Upgrade: self-hosted OSRM container.
const OSRM_URL = process.env.OSRM_URL || 'https://router.project-osrm.org';
const MAX_POINTS = 400; // enough to draw and check deviation; keeps ride documents small
const cache = new Map();

const round = (n, d) => Math.round(n * 10 ** d) / 10 ** d;

function thin(points) {
  if (points.length <= MAX_POINTS) return points;
  const k = Math.ceil(points.length / MAX_POINTS);
  return points.filter((_, i) => i % k === 0 || i === points.length - 1);
}

// → { km, durationMin, route: [[lat, lng], …] } or null when the router is unavailable.
export async function roadRoute(a, b) {
  const key = [a.lat, a.lng, b.lat, b.lng].map((n) => n.toFixed(5)).join(',');
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.way;
  try {
    const res = await fetch(`${OSRM_URL}/route/v1/driving/${a.lng},${a.lat};${b.lng},${b.lat}?overview=full&geometries=geojson`, { signal: AbortSignal.timeout(6000) });
    const data = await res.json();
    const best = data.code === 'Ok' && data.routes?.[0];
    if (!best) return null;
    const way = {
      km: round(best.distance / 1000, 1),
      durationMin: Math.max(1, Math.round(best.duration / 60)),
      route: thin(best.geometry.coordinates.map(([lng, lat]) => [round(lat, 6), round(lng, 6)])),
    };
    if (cache.size > 500) cache.delete(cache.keys().next().value);
    cache.set(key, { at: Date.now(), way });
    return way;
  } catch {
    return null;
  }
}
