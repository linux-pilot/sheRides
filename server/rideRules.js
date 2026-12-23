// Pure ride rules only the server applies (no DB): fares, distances, the ride code and route checks.
import { randomInt, timingSafeEqual } from 'node:crypto';
import { metres, SERVICE_AREA, TIERS } from '../shared/rules.mjs';

export function fareFor(tierId, km) {
  const tier = TIERS.find((t) => t.id === tierId);
  if (!tier) throw new Error(`Unknown tier ${tierId}`);
  return Math.round(tier.base + tier.perKm * km);
}

export const distanceKm = (a, b) => Math.round(metres(a, b) / 100) / 10;
export const insideServiceArea = (p) => distanceKm(SERVICE_AREA.center, p) <= SERVICE_AREA.radiusKm;
// Shortest trip we accept; also stops "book a ride to where I already am". (The service area caps the longest.)
export const MIN_KM = 0.2;

export const makeOtp = () => String(randomInt(0, 1_000_000)).padStart(6, '0');
export const MAX_OTP_ATTEMPTS = 5;
// Constant-time compare so response timing does not leak how many digits matched.
export function otpMatches(expected, given) {
  if (typeof given !== 'string' || !/^\d{6}$/.test(given) || typeof expected !== 'string') return false;
  return timingSafeEqual(Buffer.from(expected), Buffer.from(given));
}

// A started ride whose driver sent no position for this long raises an alert: without GPS the route check is blind.
export const GPS_LOST_MS = Number(process.env.GPS_LOST_SEC || 120) * 1000;
// "Arrived" tapped further than this from the destination is reported.
export const ARRIVED_MAX_KM = 1;

// Metres from p to segment a→b (flat-earth projection, accurate to well under a metre at city scale).
function distanceToSegmentM(p, a, b) {
  const kx = 111320 * Math.cos((a.lat * Math.PI) / 180);
  const ky = 110540;
  const bx = (b.lng - a.lng) * kx;
  const by = (b.lat - a.lat) * ky;
  const px = (p.lng - a.lng) * kx;
  const py = (p.lat - a.lat) * ky;
  const len2 = bx * bx + by * by;
  const t = len2 ? Math.max(0, Math.min(1, (px * bx + py * by) / len2)) : 0;
  return Math.hypot(px - t * bx, py - t * by);
}

// Metres from p to the nearest point of a planned path [[lat, lng], …] (two or more points).
export function distanceToPathM(p, path) {
  const points = path.map(([lat, lng]) => ({ lat, lng }));
  return Math.min(...points.slice(1).map((b, i) => distanceToSegmentM(p, points[i], b)));
}
