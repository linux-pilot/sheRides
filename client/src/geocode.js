import { SERVICE_AREA } from '../../shared/rules.mjs';

// Places in and around the service area come first, so "CG Road" is not one in another city.
const { center, radiusKm } = SERVICE_AREA;
const reach = (radiusKm * 1.2) / 111; // in degrees; one degree is about 111 km
const NEARBY = [center.lng - reach, center.lat + reach, center.lng + reach, center.lat - reach].map((n) => n.toFixed(3)).join(',');

// Address → coordinates with OpenStreetMap's free Nominatim service (light use only, no key). The typed address is sent
// to OSM; nothing else about the user is.
export async function geocode(query) {
  const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&countrycodes=in&accept-language=en&viewbox=${NEARBY}&q=${encodeURIComponent(query)}`;
  let hits;
  try {
    hits = await fetch(url).then((r) => r.json());
  } catch {
    throw new Error('Address lookup is unavailable right now. Try again.');
  }
  if (!hits?.length) throw new Error(`We couldn't find "${query}". Try adding the area or city.`);
  return { address: query, lat: Number(hits[0].lat), lng: Number(hits[0].lon) };
}
