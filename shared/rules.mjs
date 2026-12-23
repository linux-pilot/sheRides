// The rules of SheRides that the site and the server must agree on. Mounted at /shared in both containers, so it may
// not use packages, Node APIs or browser APIs.

/* ---------- Rides ---------- */

export const STATUS_LABEL = {
  requested: 'Finding a driver',
  driver_assigned: 'Driver assigned',
  otp_verified: 'Safety OTP verified',
  en_route: 'On the way',
  arrived: 'Arrived at destination',
  completed: 'Completed',
  cancelled: 'Cancelled',
};
export const RIDE_STATUS = Object.keys(STATUS_LABEL);
export const PAST_STATUSES = ['completed', 'cancelled'];
export const ACTIVE_STATUSES = RIDE_STATUS.filter((s) => !PAST_STATUSES.includes(s));
export const DRIVER_BUSY_STATUSES = ACTIVE_STATUSES.filter((s) => s !== 'requested');
// Deviation is only meaningful while the passenger is on board and the car is moving.
export const MONITORED_STATUSES = ['otp_verified', 'en_route'];
export const ON_BOARD_STATUSES = [...MONITORED_STATUSES, 'arrived'];
export const NEXT_STATUS = { otp_verified: 'en_route', en_route: 'arrived', arrived: 'completed' };
export const WAITING_STATUSES = ['requested', 'driver_assigned']; // she is not in the car yet
export const CANCELLABLE = { passenger: WAITING_STATUSES, driver: ['driver_assigned'] };

// ponytail: no surge pricing.
export const TIERS = [
  { id: 'lite', name: 'SheRides Lite', short: 'Lite', desc: 'Hatchback, 4 seats', base: 40, perKm: 12 },
  { id: 'prime', name: 'SheRides Prime', short: 'Prime', desc: 'Sedan, extra legroom', base: 60, perKm: 16 },
];
export const TIER_IDS = TIERS.map((t) => t.id);
// `night` is retired: it cannot be booked, but old rides keep its name.
export const TIER_NAME = { ...Object.fromEntries(TIERS.map((t) => [t.id, t.name])), night: 'Night Guardian' };

/* ---------- Places and distances ---------- */

// Geo-fence: every ride, at any hour, must start and end inside the service area.
// ponytail: one fixed service area. Upgrade: admin-editable polygons stored in Mongo.
export const SERVICE_AREA = { name: 'Ahmedabad', center: { lat: 23.0225, lng: 72.5714 }, radiusKm: 35 };
export const DEVIATION_M = 500;

// Straight-line (haversine) metres between two { lat, lng } points.
export function metres(a, b) {
  const rad = (d) => (d * Math.PI) / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2
    + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.sqrt(h));
}

// With the road router down at booking, a ride's `route` is only its two ends. Real roads stray far from that line, so
// the car cannot be checked against it.
export const hasRoadRoute = (ride) => ride.route?.length > 2;

export const mapUrl = ({ lat, lng }) => `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=17/${lat}/${lng}`;

/* ---------- Drivers, support, complaints ---------- */

export const REVIEW_STATUS = ['pending', 'approved', 'rejected'];
export const LICENCE = 'Driving licence';
export const DOC_TYPES = [LICENCE, 'Vehicle RC', 'Aadhaar (KYC)', 'Insurance'];
export const UPLOAD_MIME = { jpg: 'image/jpeg', png: 'image/png', pdf: 'application/pdf' };
export const UPLOAD_MAX_MB = 2;
export const TICKET_STATUS = ['open', 'in_progress', 'resolved'];
export const TICKET_CATEGORIES = ['Payment', 'Ride', 'Safety', 'KYC', 'Lost & found', 'App issue', 'Other'];
export const COMPLAINT_STATUS = ['open', 'investigating', 'resolved'];

/* ---------- What people may type ---------- */

export const MAX_CONTACTS = 5;
export const MAX_PLACES = 10;
export const TOP_UP = { min: 50, max: 10000 };
export const PASSWORD_MIN = 8;
// Longest text accepted, in characters.
export const MAX_TEXT = {
  name: 80, contactName: 60, relation: 30, email: 120, password: 72, // bcrypt only reads the first 72 bytes
  placeLabel: 30, address: 200, vehicleModel: 60,
  chat: 500, feedback: 300, cancelReason: 200, complaint: 1000, resolution: 1000,
  ticketSubject: 120, ticketMessage: 1000, ticketReply: 1000, search: 100,
};
// As regular-expression text, for `new RegExp` on the server and the `pattern` attribute on the site.
export const NAME_PATTERN = "\\p{L}[\\p{L}\\p{M}.'’ \\-]+";
export const PHONE_PATTERN = '(\\+?91 ?|0)?[789][0-9]{4} ?[0-9]{5}';
export const PHONE_HINT = '10-digit Indian mobile number starting with 7, 8 or 9';

export const inr = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;
