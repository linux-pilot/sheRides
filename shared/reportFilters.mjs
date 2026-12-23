// The admin report's filters, each described once: the site draws its form and chips from this, the server checks the
// query and labels the Excel file with it. The first option of a filter is its default.
// A new filter also needs its rule in server/reports/data.js and its place in client/src/pages/Reports.jsx.
import { ACTIVE_STATUSES, STATUS_LABEL, TIER_NAME } from './rules.mjs';

// Each part of the day runs until the next one starts; hours in the service area's time.
export const DAY_PARTS = [
  { id: 'morning', name: 'Morning', from: 6 }, { id: 'afternoon', name: 'Afternoon', from: 12 },
  { id: 'evening', name: 'Evening', from: 17 }, { id: 'night', name: 'Night', from: 21 },
];
const clock = (hour) => `${String(hour).padStart(2, '0')}:00`;
export const dayPartOf = (hour) => DAY_PARTS.findLast(({ from }) => hour >= from) || DAY_PARTS.at(-1);

export const CHOICES = {
  type: {
    label: 'Report type / Excel sheets',
    options: {
      all: 'Full report (all sheets)', rides: 'Rides & revenue', drivers: 'Drivers performance',
      passengers: 'Passengers activity', safety: 'Safety (SOS & complaints)', payments: 'Payments & wallet',
    },
  },
  timeline: {
    label: 'Timeline',
    options: {
      all: 'All time', today: 'Today', yesterday: 'Yesterday', '7d': 'Last 7 days', '30d': 'Last 30 days',
      this_month: 'This month', last_month: 'Last month', '3m': 'Last 3 months', '6m': 'Last 6 months', this_year: 'This year',
      date: 'Specific date', month: 'Specific month', year: 'Specific year', custom: 'Custom date range',
    },
  },
  timeOfDay: {
    label: 'Time of day',
    options: {
      all: 'All hours',
      ...Object.fromEntries(DAY_PARTS.map(({ id, name, from }, i) => {
        const next = DAY_PARTS[(i + 1) % DAY_PARTS.length];
        return [id, `${name} (${clock(from)}–${clock(next.from)})`];
      })),
    },
  },
  status: {
    label: 'Ride status',
    options: {
      all: 'All statuses', completed: STATUS_LABEL.completed, cancelled: STATUS_LABEL.cancelled, active: 'Active (in progress)',
      ...Object.fromEntries(ACTIVE_STATUSES.map((s) => [s, STATUS_LABEL[s]])),
    },
  },
  tier: { label: 'Ride tier', options: { all: 'All tiers', ...TIER_NAME, night: `${TIER_NAME.night} (retired)` } },
  safety: {
    label: 'Safety / incident filter',
    options: {
      all: 'All rides', flagged: 'Any safety flag', sos: 'SOS triggered', deviated: 'Off-route deviation',
      complaint: 'Has complaint', clean: 'Clean rides only',
    },
  },
  cancelBy: { label: 'Cancelled by', options: { all: 'Any', passenger: 'Passenger', driver: 'Driver', admin: 'Admin' } },
  driverStatus: {
    label: 'Driver account / KYC',
    options: { all: 'All drivers', approved: 'Approved', pending: 'Pending KYC', rejected: 'Rejected', blocked: 'Blocked' },
  },
  passengerStatus: { label: 'Passenger account', options: { all: 'All passengers', active: 'Active', blocked: 'Blocked' } },
  paymentMethod: { label: 'Payment method', options: { all: 'All methods', wallet: 'Wallet (ride debit)', topup: 'Wallet top-up' } },
  groupBy: {
    label: 'Group breakdown by',
    options: { month: 'Month', day: 'Day', driver: 'Driver', passenger: 'Passenger', tier: 'Tier', status: 'Status', hour: 'Time of day' },
  },
  sort: {
    label: 'Sort rides by',
    options: {
      newest: 'Newest first', oldest: 'Oldest first', fare_desc: 'Highest fare', fare_asc: 'Lowest fare',
      km_desc: 'Longest distance', km_asc: 'Shortest distance',
    },
  },
};

// Filters whose options are the people in the database.
export const PEOPLE = {
  driverId: { label: 'Driver', options: { all: 'All drivers', unassigned: 'Unassigned rides' } },
  passengerId: { label: 'Passenger', options: { all: 'All passengers' } },
};

export const RANGES = {
  fare: { label: 'Fare range (₹)', min: 'minFare', max: 'maxFare', step: 1 },
  km: { label: 'Distance (km)', min: 'minKm', max: 'maxKm', step: 0.1 },
};
// Either end may be a number, typed text, or missing ('' or undefined).
export const rangeText = (min, max) => `${min || 0}–${String(max ?? '') || '∞'}`;

// What each timeline needs typed in; the other timelines need nothing.
export const TIMELINE_INPUTS = { date: ['date'], month: ['month'], year: ['year'], custom: ['dateFrom', 'dateTo'] };

const firstOption = (list) => Object.fromEntries(Object.entries(list).map(([name, { options }]) => [name, Object.keys(options)[0]]));
export const DEFAULTS = { ...firstOption(CHOICES), ...firstOption(PEOPLE) };

// The report's sheets, and the report type that narrows it to them.
export const SHEETS = {
  rides: { name: 'Rides', type: 'rides' },
  drivers: { name: 'Drivers', type: 'drivers' },
  passengers: { name: 'Passengers', type: 'passengers' },
  sosAlerts: { name: 'SOS alerts', type: 'safety' },
  complaints: { name: 'Complaints', type: 'safety' },
  payments: { name: 'Payments', type: 'payments' },
};
export const sheetsOf = (type) => Object.keys(SHEETS).filter((id) => type === 'all' || SHEETS[id].type === type);
