// What the admin report says: the records that match its filters, and the figures worked out from them. The page and the
// Excel file both show this.
import mongoose from 'mongoose';
import { CHOICES, DAY_PARTS, dayPartOf, DEFAULTS, PEOPLE, RANGES, rangeText } from '../../shared/reportFilters.mjs';
import { ACTIVE_STATUSES, MAX_TEXT, STATUS_LABEL, TIER_NAME } from '../../shared/rules.mjs';
import { localDate, localHour } from '../localTime.js';
import { Complaint, Driver, Payment, Rating, Ride, SosAlert, User } from '../models.js';
import { HttpError, validate } from '../validation.js';
import { periodOf } from './period.js';

/* ---------- Filters ---------- */

const NUMBER = { format: (v) => (v >= 0 && Number.isFinite(Number(v)) ? Number(v) : null), hint: 'must be a non-negative number' };
const personRule = (fixed) => ({ format: (v) => (Object.hasOwn(fixed, v) || mongoose.isValidObjectId(v) ? v : null), hint: 'is not a known person' });
const RULES = {
  ...Object.fromEntries(Object.entries(CHOICES).map(([name, { options }]) => [name, { oneOf: Object.keys(options) }])),
  ...Object.fromEntries(Object.entries(PEOPLE).map(([name, { options }]) => [name, personRule(options)])),
  ...Object.fromEntries(Object.values(RANGES).flatMap(({ min, max }) => [[min, NUMBER], [max, NUMBER]])),
  search: { max: MAX_TEXT.search },
};

function readFilters(query) {
  const f = { search: '', ...DEFAULTS, ...validate(query, RULES) };
  for (const { min, max } of Object.values(RANGES)) if (f[min] > f[max]) throw new HttpError(400, `${min} cannot exceed ${max}`);
  return { ...f, period: periodOf(f.timeline, query) };
}

// { [field]: { $gte, $lte } } with only the ends that are given.
function between(field, from, to) {
  const ends = { ...(from != null && { $gte: from }), ...(to != null && { $lte: to }) };
  return Object.keys(ends).length ? { [field]: ends } : {};
}
const chosen = (field, value) => (value === 'all' ? {} : { [field]: value });

const words = {
  driver: (d) => [d?.name, d?.email, d?.phone, d?.vehiclePlate, d?.vehicleModel, d?.licenseNumber],
  passenger: (u) => [u?.name, u?.email, u?.phone],
  trip: (r) => [r?._id, r?.pickup?.address, r?.drop?.address],
};

// The filters that look at people, the clock and words, asked the same way of every kind of record.
function matcher(f) {
  const search = f.search.toLowerCase();
  const isDriver = (d) => f.driverId === 'all' || (f.driverId === 'unassigned' ? !d : String(d?._id) === f.driverId);
  const isPassenger = (u) => f.passengerId === 'all' || String(u?._id) === f.passengerId;
  const driverAccount = (d) => f.driverStatus === 'all' || (f.driverStatus === 'blocked' ? d?.status : d?.verificationStatus) === f.driverStatus;
  const passengerAccount = (u) => f.passengerStatus === 'all' || u?.status === f.passengerStatus;
  const says = (list) => !search || list.some((v) => String(v ?? '').toLowerCase().includes(search));
  return {
    // "Unassigned rides" narrows records, not the list of drivers.
    driver: (d) => (f.driverId === 'unassigned' || isDriver(d)) && driverAccount(d) && says([d._id, ...words.driver(d)]),
    passenger: (u) => isPassenger(u) && passengerAccount(u) && says([u._id, ...words.passenger(u)]),
    record: ({ at, user, driver, ride, text }) => (f.timeOfDay === 'all' || dayPartOf(localHour(at)).id === f.timeOfDay)
      && isDriver(driver) && isPassenger(user) && driverAccount(driver) && passengerAccount(user)
      && says([...text, ...words.driver(driver), ...words.passenger(user), ...words.trip(ride)]),
  };
}

const SAFETY = {
  all: () => true,
  sos: (r) => r.sosCount > 0,
  deviated: (r) => r.deviated,
  complaint: (r) => Boolean(r.complaintStatus),
  flagged: (r) => SAFETY.sos(r) || SAFETY.deviated(r) || SAFETY.complaint(r),
  clean: (r) => !SAFETY.flagged(r),
};

/* ---------- Figures ---------- */

const round1 = (n) => Math.round(n * 10) / 10;
const sum = (list, get) => list.reduce((total, x) => total + (get(x) || 0), 0);
const mean = (list, get) => {
  const known = list.map(get).filter((n) => n != null);
  return known.length ? round1(sum(known, (n) => n) / known.length) : null;
};
const percent = (part, whole) => Math.round((part / whole) * 100);
function groupBy(list, get) {
  const groups = new Map();
  for (const x of list) {
    const key = get(x);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(x);
  }
  return groups;
}
const minutes = (from, to) => (from && to ? round1(Math.max(0, (to - from) / 60_000)) : null);

// The figures of any set of rides: everyone's, one person's or one group's. Only completed rides earn a fare.
function tally(rides) {
  const completed = rides.filter((r) => r.status === 'completed');
  return {
    rides: rides.length,
    completed: completed.length,
    cancelled: rides.filter((r) => r.status === 'cancelled').length,
    fares: Math.round(sum(completed, (r) => r.fare)),
    km: round1(sum(rides, (r) => r.km)),
    sos: rides.filter(SAFETY.sos).length,
    deviated: rides.filter(SAFETY.deviated).length,
    rating: mean(rides, (r) => r.stars),
  };
}

function summarise(rides, sosAlerts, complaints, payments) {
  const all = tally(rides);
  const completed = rides.filter((r) => r.status === 'completed');
  const km = round1(sum(completed, (r) => r.km));
  const resolved = sosAlerts.filter((s) => s.status === 'resolved').length;
  const paid = (method) => Math.round(sum(payments.filter((p) => p.method === method && p.status === 'success'), (p) => p.amount));
  return {
    totalRides: all.rides,
    completed: all.completed,
    cancelled: all.cancelled,
    active: rides.filter((r) => ACTIVE_STATUSES.includes(r.status)).length,
    completionRate: all.rides ? percent(all.completed, all.rides) : 0,
    grossFares: all.fares,
    avgFare: all.completed ? Math.round(all.fares / all.completed) : 0,
    totalKm: km,
    avgKm: all.completed ? round1(km / all.completed) : 0,
    avgWaitMin: mean(rides, (r) => r.waitMin),
    avgDurationMin: mean(completed, (r) => r.actualMin),
    avgRating: all.rating,
    deviations: all.deviated,
    sosTotal: sosAlerts.length,
    sosActive: sosAlerts.length - resolved,
    sosResolvedPct: sosAlerts.length ? percent(resolved, sosAlerts.length) : 100,
    complaintsTotal: complaints.length,
    openComplaints: complaints.filter((c) => c.status !== 'resolved').length,
    topupsTotal: paid('topup'),
    walletDebitTotal: paid('wallet'),
  };
}

const inTime = (a, b) => a.key.localeCompare(b.key);
const biggest = (a, b) => b.rides - a.rides || b.fares - a.fares;
const MAX_BARS = 14;
// How each grouping names a ride's group and orders the groups. The chart has room for MAX_BARS: `latest` keeps the last ones.
const GROUPS = {
  month: { key: (r) => localDate(r.createdAt).slice(0, 7), label: (r) => localDate(r.createdAt).slice(0, 7), order: inTime, latest: true },
  day: { key: (r) => localDate(r.createdAt), label: (r) => localDate(r.createdAt).slice(5), order: inTime, latest: true },
  driver: { key: (r) => String(r.driver?._id), label: (r) => r.driver?.name || 'Unassigned', order: biggest },
  passenger: { key: (r) => String(r.user?._id), label: (r) => r.user?.name || 'Unknown', order: biggest },
  tier: { key: (r) => r.tier, label: (r) => TIER_NAME[r.tier], order: biggest },
  status: { key: (r) => r.status, label: (r) => STATUS_LABEL[r.status], order: biggest },
  hour: {
    key: (r) => dayPartOf(localHour(r.createdAt)).id,
    label: (r) => dayPartOf(localHour(r.createdAt)).name,
    order: (a, b) => DAY_PARTS.findIndex((p) => p.id === a.key) - DAY_PARTS.findIndex((p) => p.id === b.key),
  },
};
function breakDown(rides, { key, label, order, latest }) {
  const breakdown = [...groupBy(rides, key)].map(([k, group]) => ({ key: k, label: label(group[0]), ...tally(group) })).sort(order);
  return { breakdown, chart: latest ? breakdown.slice(-MAX_BARS) : breakdown.slice(0, MAX_BARS) };
}

const SORT = {
  newest: (a, b) => b.createdAt - a.createdAt,
  oldest: (a, b) => a.createdAt - b.createdAt,
  fare_desc: (a, b) => b.fare - a.fare,
  fare_asc: (a, b) => a.fare - b.fare,
  km_desc: (a, b) => (b.km || 0) - (a.km || 0),
  km_asc: (a, b) => (a.km || 0) - (b.km || 0),
};

/* ---------- The report ---------- */

const PASSENGER = { path: 'user', select: 'name email phone status' };
const DRIVER = { path: 'driver', select: 'name email phone vehicleModel vehiclePlate licenseNumber verificationStatus status rating' };
const RIDE = { path: 'ride', select: 'user driver pickup drop tier status', populate: [PASSENGER, DRIVER] };
// ponytail: filters on people, hours and words run in memory over the newest 10,000 records of each kind in the period.
// Upgrade: aggregation pipelines with $lookup, and paged previews.
const MAX_RECORDS = 10_000;
const newest = (Model, filter, at, ...populate) => Model.find(filter).select('-route').populate(populate).sort({ [at]: -1 }).limit(MAX_RECORDS).lean();

// Adds what the ratings, SOS alerts and complaints say about each ride.
async function withIncidents(rides) {
  const about = { ride: { $in: rides.map((r) => r._id) } };
  const [ratings, alerts, complaints] = (await Promise.all([
    Rating.find({ ...about, ratedBy: 'passenger' }).lean(),
    SosAlert.find(about).select('ride').lean(),
    Complaint.find(about).select('ride status').lean(),
  ])).map((list) => groupBy(list, (x) => String(x.ride)));
  return rides.map((r) => {
    const id = String(r._id);
    const rating = ratings.get(id)?.[0];
    return {
      ...r,
      deviated: r.wasDeviated || r.deviated, // `deviated` is only the live state; it is cleared when the trip ends
      stars: rating?.stars ?? null,
      feedback: rating?.feedback,
      sosCount: alerts.get(id)?.length || 0,
      complaintStatus: complaints.get(id)?.[0].status,
      waitMin: minutes(r.createdAt, r.acceptedAt),
      actualMin: minutes(r.startTime, r.endTime),
    };
  });
}

// The filters in words, for the Excel summary.
function describe(f, options) {
  const person = (name, people) => PEOPLE[name].options[f[name]] || people.find((p) => String(p._id) === f[name])?.name || f[name];
  return [
    ...Object.entries(CHOICES).map(([name, { label, options: o }]) => [label, name === 'timeline' ? f.period.label : o[f[name]]]),
    [PEOPLE.driverId.label, person('driverId', options.drivers)],
    [PEOPLE.passengerId.label, person('passengerId', options.passengers)],
    ...Object.values(RANGES).map(({ label, min, max }) => [label, f[min] == null && f[max] == null ? 'Any' : rangeText(f[min], f[max])]),
    ['Search', f.search || 'None'],
  ];
}

export async function buildReport(query) {
  const f = readFilters(query);
  const { start, end } = f.period;
  const [allDrivers, allPassengers, ridesFound, sosFound, complaintsFound, paymentsFound] = await Promise.all([
    Driver.find({ deletedAt: null }).select('-documents -location').sort({ name: 1 }).lean(),
    User.find({ deletedAt: null }).sort({ name: 1 }).lean(),
    newest(Ride, {
      ...between('createdAt', start, end), ...between('fare', f.minFare, f.maxFare), ...between('km', f.minKm, f.maxKm),
      ...chosen('status', f.status === 'active' ? { $in: ACTIVE_STATUSES } : f.status), ...chosen('tier', f.tier), ...chosen('cancel.by', f.cancelBy),
    }, 'createdAt', PASSENGER, DRIVER),
    newest(SosAlert, between('triggeredAt', start, end), 'triggeredAt', PASSENGER, DRIVER, RIDE),
    newest(Complaint, between('createdAt', start, end), 'createdAt', RIDE),
    newest(Payment, { ...between('createdAt', start, end), ...between('amount', f.minFare, f.maxFare), ...chosen('method', f.paymentMethod) }, 'createdAt', PASSENGER, RIDE),
  ]);

  const matches = matcher(f);
  const rides = (await withIncidents(ridesFound))
    .filter((r) => SAFETY[f.safety](r) && matches.record({ at: r.createdAt, user: r.user, driver: r.driver, ride: r, text: [r.tier, r.status, r.cancel?.reason] }))
    .sort(SORT[f.sort]);
  const sosAlerts = sosFound.filter((s) => matches.record({ at: s.triggeredAt, user: s.user, driver: s.driver, ride: s.ride, text: [s._id, s.raisedBy, s.status] }));
  const complaints = complaintsFound.filter((c) => matches.record({
    at: c.createdAt, user: c.ride?.user, driver: c.ride?.driver, ride: c.ride, text: [c._id, c.description, c.resolutionNotes, c.status, c.raisedBy],
  }));
  const payments = paymentsFound.filter((p) => matches.record({ at: p.createdAt, user: p.user, driver: p.ride?.driver, ride: p.ride, text: [p._id, p.method, p.status] }));

  // `period` is the person's own share of the matched rides.
  const ridesOf = (field) => { const by = groupBy(rides, (r) => String(r[field]?._id)); return (p) => tally(by.get(String(p._id)) || []); };
  const [ofDriver, ofPassenger] = [ridesOf('driver'), ridesOf('user')];
  const drivers = allDrivers.filter(matches.driver).map((d) => ({ ...d, period: ofDriver(d) }))
    .sort((a, b) => b.period.fares - a.period.fares || b.period.rides - a.period.rides);
  const passengers = allPassengers.filter(matches.passenger)
    .map(({ emergencyContacts, savedAddresses, preferences, ...u }) => ({
      ...u, contactsCount: emergencyContacts?.length || 0, placesCount: savedAddresses?.length || 0, period: ofPassenger(u),
    }))
    .sort((a, b) => b.period.rides - a.period.rides || b.period.fares - a.period.fares);

  const options = {
    drivers: allDrivers.map(({ _id, name, vehiclePlate }) => ({ _id, name, vehiclePlate })),
    passengers: allPassengers.map(({ _id, name, email }) => ({ _id, name, email })),
  };
  return {
    type: f.type,
    timelineLabel: f.period.label,
    groupedBy: CHOICES.groupBy.options[f.groupBy],
    appliedFilters: describe(f, options),
    options,
    summary: summarise(rides, sosAlerts, complaints, payments),
    ...breakDown(rides, GROUPS[f.groupBy]),
    sheets: { rides, drivers, passengers, sosAlerts, complaints, payments },
  };
}
