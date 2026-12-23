import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { metres, MONITORED_STATUSES, SERVICE_AREA } from '../../../shared/rules.mjs';

// Where the car is along the planned route: index of the nearest route point, and the share of the way still to go.
export function progress(route, car) {
  if (!car || !(route?.length > 1)) return null;
  const pts = route.map(([lat, lng]) => ({ lat, lng }));
  const from = pts.reduce((best, p, i) => (metres(p, car) < metres(pts[best], car) ? i : best), 0);
  const length = (list) => list.slice(1).reduce((sum, p, i) => sum + metres(list[i], p), 0);
  return { from, left: length(pts.slice(from)) / (length(pts) || 1) };
}

// Where to draw a ride's car: the latest live position for this ride, else the last one stored with it.
export const liveCar = (ride, live) => (live?.rideId === ride._id ? live
  : ride.driver?.location?.lat != null ? { ...ride.driver.location, deviated: ride.deviated } : null);

const tripMarkers = ({ pickup, drop }, car, carLabel) => [
  { pos: [pickup.lat, pickup.lng], kind: 'pickup', label: `Pick up: ${pickup.address}` },
  { pos: [drop.lat, drop.lng], kind: 'drop', label: `Drop: ${drop.address}` },
  ...(car?.lat != null ? [{ pos: [car.lat, car.lng], kind: car.deviated ? 'sos' : 'car', label: carLabel }] : []),
];

// MapView props for one trip: its pins, its route and how far along it the car is.
export const tripView = (trip, car, carLabel) => ({
  markers: tripMarkers(trip, car, carLabel),
  route: trip.route,
  from: MONITORED_STATUSES.includes(trip.status) && !car?.deviated ? progress(trip.route, car)?.from : 0,
});

const pinIcon = (kind) => L.divIcon({ className: '', html: `<div class="pin ${kind}"></div>`, iconSize: [22, 22], iconAnchor: [11, 11] });

// Plain Leaflet + OpenStreetMap. markers: [{pos:[lat,lng], kind:'pickup'|'drop'|'car'|'sos', label}]
// route: [[lat,lng], …]; `from` is the route point the car has reached (the part behind it is drawn paler).
// circle: { center: {lat,lng}, radiusKm } draws the service area. `wheel`: zoom with the mouse wheel (off where the page scrolls).
// `focus`: {id,lat,lng}, moved to when its id changes (e.g. the alert picked from a list).
export function MapView({ markers = [], route, from = 0, circle, wheel = false, focus, label = 'Map' }) {
  const el = useRef(null);
  const map = useRef(null);
  const layer = useRef(null);
  const fitted = useRef('');
  const bounds = useRef(null); // what the view was last fitted to, until she drags the map herself

  // No zoom animation: Leaflet drops a second view change that arrives while the first one is still animating.
  const fit = (b, options) => { bounds.current = [b, { ...options, animate: false }]; map.current.fitBounds(...bounds.current); };

  useEffect(() => {
    map.current = L.map(el.current, { scrollWheelZoom: wheel }).setView(SERVICE_AREA.center, 13); // until markers, a route or the fence decide the view
    fitted.current = ''; // a new map (e.g. StrictMode remount) has not been fitted yet
    map.current.on('dragstart', () => { bounds.current = null; });
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19, attribution: '&copy; OpenStreetMap contributors',
    }).addTo(map.current);
    layer.current = L.layerGroup().addTo(map.current);
    // The sheet over the map grows and shrinks with each step of the trip: keep the whole trip in view.
    const ro = new ResizeObserver(() => {
      if (!el.current?.clientWidth) return; // hidden (phone screens without a map)
      map.current.invalidateSize({ animate: false });
      if (bounds.current) map.current.fitBounds(...bounds.current);
    });
    ro.observe(el.current);
    return () => { ro.disconnect(); map.current.remove(); };
  }, []);

  useEffect(() => {
    layer.current.clearLayers();
    // Re-zoom only when the route, area or set of pins changes, not every time the car moves.
    const fitKey = JSON.stringify([route, circle, route ? null : markers.map((m) => `${m.kind}:${m.label}`)]);
    const refit = fitKey !== fitted.current;
    fitted.current = fitKey;
    if (circle) {
      const c = L.circle([circle.center.lat, circle.center.lng], { radius: circle.radiusKm * 1000, color: 'var(--leaf-text)', weight: 2, dashArray: '6 8', fillOpacity: 0.04 }).addTo(layer.current);
      if (refit && !route && !markers.length) fit(c.getBounds(), { padding: [10, 10] });
    }
    if (route) {
      const line = L.polyline(route, { color: '#fff', weight: 11, opacity: 0.95 }).addTo(layer.current);
      L.polyline(route.slice(0, from + 1), { color: '#d9ae82', weight: 6 }).addTo(layer.current);
      L.polyline(route.slice(from), { color: 'var(--cider)', weight: 6 }).addTo(layer.current);
      if (refit) fit(line.getBounds(), { padding: [40, 40] });
    }
    markers.forEach((m) => {
      const mk = L.marker(m.pos, { icon: pinIcon(m.kind), keyboard: false, zIndexOffset: m.kind === 'car' || m.kind === 'sos' ? 500 : 0 }).addTo(layer.current);
      // Labels hold user-typed names and addresses: pass Leaflet an element with textContent,
      // never a string (Leaflet inserts strings as HTML → stored XSS).
      if (m.label) { const tip = document.createElement('span'); tip.textContent = m.label; mk.bindTooltip(tip); }
    });
    if (refit && !route && markers.length) fit(L.latLngBounds(markers.map((m) => m.pos)), { padding: [50, 50], maxZoom: 15 });
  }, [JSON.stringify(markers), JSON.stringify(route), from, JSON.stringify(circle)]);

  useEffect(() => {
    if (focus?.lat == null) return;
    bounds.current = null;
    map.current.setView([focus.lat, focus.lng], 15, { animate: false });
  }, [focus?.id]);

  return <div ref={el} className="map" role="region" aria-label={label} />;
}
