// Admin reporting endpoints:
//   GET /admin/reports         admin  dashboard numbers + completed rides per month (last 6 months, IST)
//   GET /admin/reports/data    admin  filtered analytics, breakdown, filter options and row previews
//   GET /admin/reports/export  admin  download filtered report as an Excel (.xlsx) workbook
import { Router } from 'express';
import ExcelJS from 'exceljs';
import mongoose from 'mongoose';
import { Complaint, Driver, Payment, Rating, Ride, SosAlert, User } from '../models.js';
import { HttpError, requireRole } from '../middleware.js';
import { ACTIVE_STATUSES, localDate, RIDE_STATUS, TIME_ZONE } from '../rideRules.js';

const router = Router();
const admin = requireRole('admin');
const IST_OFFSET_MS = 330 * 60 * 1000;

export const REPORT_TYPES = ['all', 'rides', 'drivers', 'passengers', 'safety', 'payments'];
export const TIMELINES = ['all', 'today', 'yesterday', '7d', '30d', 'this_month', 'last_month', '3m', '6m', 'this_year', 'date', 'month', 'year', 'custom'];
export const TIME_OF_DAY = ['all', 'morning', 'afternoon', 'evening', 'night'];
export const SAFETY_FILTERS = ['all', 'flagged', 'sos', 'deviated', 'complaint', 'clean'];
export const GROUP_BY = ['month', 'day', 'driver', 'passenger', 'tier', 'status', 'hour'];
export const SORT_OPTIONS = ['newest', 'oldest', 'fare_desc', 'fare_asc', 'km_desc', 'km_asc'];

const TIER_LABEL = { lite: 'SheRides Lite', prime: 'SheRides Prime', night: 'Night Guardian' };
const STATUS_LABEL = {
  requested: 'Finding driver',
  driver_assigned: 'Driver assigned',
  otp_verified: 'OTP verified',
  en_route: 'On the way',
  arrived: 'Arrived',
  completed: 'Completed',
  cancelled: 'Cancelled',
};
const TIMELINE_LABEL = {
  all: 'All time',
  today: 'Today',
  yesterday: 'Yesterday',
  '7d': 'Last 7 days',
  '30d': 'Last 30 days',
  this_month: 'This month',
  last_month: 'Last month',
  '3m': 'Last 3 months',
  '6m': 'Last 6 months',
  this_year: 'This year',
  date: 'Specific date',
  month: 'Specific month',
  year: 'Specific year',
  custom: 'Custom range',
};
const TIME_OF_DAY_LABEL = {
  all: 'All hours',
  morning: 'Morning (06:00–11:59)',
  afternoon: 'Afternoon (12:00–16:59)',
  evening: 'Evening (17:00–20:59)',
  night: 'Night (21:00–05:59)',
};

// Wall-clock date/time helpers in fixed IST (+05:30).
const istWall = (d) => new Date(new Date(d).getTime() + IST_OFFSET_MS);
const istYmd = (d) => istWall(d).toISOString().slice(0, 10);
const istYm = (d) => istWall(d).toISOString().slice(0, 7);
const istTime = (d) => istWall(d).toISOString().slice(11, 16);
const istHour = (d) => istWall(d).getUTCHours();
const istFmt = (d) => (d ? `${istYmd(d)} ${istTime(d)}` : '');

const isValidYmd = (v) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v || '')) return false;
  const [y, m, day] = v.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, day));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() + 1 === m && dt.getUTCDate() === day;
};
const isValidYm = (v) => /^\d{4}-(0[1-9]|1[0-2])$/.test(v || '');
const isValidYear = (v) => /^\d{4}$/.test(v || '');

const istStart = (ymd) => new Date(`${ymd}T00:00:00.000+05:30`);
const istEnd = (ymd) => new Date(`${ymd}T23:59:59.999+05:30`);
const addDaysYmd = (ymd, delta) => {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + delta)).toISOString().slice(0, 10);
};
const monthBoundsYmd = (ym) => {
  const [y, m] = ym.split('-').map(Number);
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return [`${ym}-01`, `${ym}-${String(lastDay).padStart(2, '0')}`];
};

// Resolve timeline / date / month / year / custom dateFrom-dateTo into { start, end, label, timeline }.
export function resolveDateRange(query = {}, now = new Date()) {
  const today = istYmd(now);
  const [curYear, curMonth] = today.split('-').map(Number);
  const qDate = typeof query.date === 'string' ? query.date.trim() : '';
  const qMonth = typeof query.month === 'string' ? query.month.trim() : '';
  const qYear = typeof query.year === 'string' ? query.year.trim() : '';
  const qFrom = typeof query.dateFrom === 'string' ? query.dateFrom.trim() : '';
  const qTo = typeof query.dateTo === 'string' ? query.dateTo.trim() : '';
  let timeline = typeof query.timeline === 'string' ? query.timeline.trim() : '';

  if (timeline && !TIMELINES.includes(timeline)) throw new HttpError(400, 'Invalid timeline filter');
  if (!timeline) {
    if (qDate) timeline = 'date';
    else if (qMonth) timeline = 'month';
    else if (qYear) timeline = 'year';
    else if (qFrom || qTo) timeline = 'custom';
    else timeline = 'all';
  }

  let fromYmd = null;
  let toYmd = null;
  let label = TIMELINE_LABEL[timeline];

  if (timeline === 'today') {
    fromYmd = today; toYmd = today; label = `Today (${today})`;
  } else if (timeline === 'yesterday') {
    const y = addDaysYmd(today, -1);
    fromYmd = y; toYmd = y; label = `Yesterday (${y})`;
  } else if (timeline === '7d') {
    fromYmd = addDaysYmd(today, -6); toYmd = today; label = `Last 7 days (${fromYmd} to ${toYmd})`;
  } else if (timeline === '30d') {
    fromYmd = addDaysYmd(today, -29); toYmd = today; label = `Last 30 days (${fromYmd} to ${toYmd})`;
  } else if (timeline === 'this_month') {
    const ym = `${curYear}-${String(curMonth).padStart(2, '0')}`;
    [fromYmd, toYmd] = monthBoundsYmd(ym);
    label = `This month (${ym})`;
  } else if (timeline === 'last_month') {
    const d = new Date(Date.UTC(curYear, curMonth - 2, 1));
    const ym = d.toISOString().slice(0, 7);
    [fromYmd, toYmd] = monthBoundsYmd(ym);
    label = `Last month (${ym})`;
  } else if (timeline === '3m') {
    const d = new Date(Date.UTC(curYear, curMonth - 3, 1));
    fromYmd = `${d.toISOString().slice(0, 7)}-01`; toYmd = today;
    label = `Last 3 months (${fromYmd} to ${toYmd})`;
  } else if (timeline === '6m') {
    const d = new Date(Date.UTC(curYear, curMonth - 6, 1));
    fromYmd = `${d.toISOString().slice(0, 7)}-01`; toYmd = today;
    label = `Last 6 months (${fromYmd} to ${toYmd})`;
  } else if (timeline === 'this_year') {
    fromYmd = `${curYear}-01-01`; toYmd = `${curYear}-12-31`;
    label = `This year (${curYear})`;
  } else if (timeline === 'date') {
    if (!isValidYmd(qDate)) throw new HttpError(400, 'Valid date (YYYY-MM-DD) is required');
    fromYmd = qDate; toYmd = qDate; label = `Date: ${qDate}`;
  } else if (timeline === 'month') {
    if (!isValidYm(qMonth)) throw new HttpError(400, 'Valid month (YYYY-MM) is required');
    [fromYmd, toYmd] = monthBoundsYmd(qMonth);
    label = `Month: ${qMonth}`;
  } else if (timeline === 'year') {
    if (!isValidYear(qYear)) throw new HttpError(400, 'Valid year (YYYY) is required');
    fromYmd = `${qYear}-01-01`; toYmd = `${qYear}-12-31`;
    label = `Year: ${qYear}`;
  } else if (timeline === 'custom') {
    if (qFrom && !isValidYmd(qFrom)) throw new HttpError(400, 'Invalid dateFrom (expected YYYY-MM-DD)');
    if (qTo && !isValidYmd(qTo)) throw new HttpError(400, 'Invalid dateTo (expected YYYY-MM-DD)');
    if (!qFrom && !qTo) throw new HttpError(400, 'Provide at least dateFrom or dateTo for custom range');
    if (qFrom && qTo && qFrom > qTo) throw new HttpError(400, 'dateFrom cannot be after dateTo');
    fromYmd = qFrom || null; toYmd = qTo || null;
    label = fromYmd && toYmd ? `${fromYmd} to ${toYmd}` : fromYmd ? `From ${fromYmd}` : `Up to ${toYmd}`;
  }

  return {
    timeline,
    fromYmd,
    toYmd,
    start: fromYmd ? istStart(fromYmd) : null,
    end: toYmd ? istEnd(toYmd) : null,
    label,
  };
}

export function matchesTimeOfDay(date, bucket) {
  if (!bucket || bucket === 'all') return true;
  const h = istHour(date);
  if (bucket === 'morning') return h >= 6 && h < 12;
  if (bucket === 'afternoon') return h >= 12 && h < 17;
  if (bucket === 'evening') return h >= 17 && h < 21;
  if (bucket === 'night') return h >= 21 || h < 6;
  return true;
}

const parseOptNumber = (raw, name) => {
  if (raw === undefined || raw === null || raw === '') return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) throw new HttpError(400, `${name} must be a non-negative number`);
  return n;
};

const parseOneOf = (raw, allowed, fallback, name) => {
  const v = typeof raw === 'string' && raw.trim() ? raw.trim() : fallback;
  if (!allowed.includes(v)) throw new HttpError(400, `Invalid ${name}`);
  return v;
};

function parseFilters(query = {}) {
  const dateRange = resolveDateRange(query);
  const type = parseOneOf(query.type, REPORT_TYPES, 'all', 'report type');
  const timeOfDay = parseOneOf(query.timeOfDay, TIME_OF_DAY, 'all', 'timeOfDay');
  const status = parseOneOf(query.status, ['all', 'active', ...RIDE_STATUS], 'all', 'status');
  const tier = parseOneOf(query.tier, ['all', 'lite', 'prime', 'night'], 'all', 'tier');
  const cancelBy = parseOneOf(query.cancelBy, ['all', 'passenger', 'driver', 'admin'], 'all', 'cancelBy');
  const safety = parseOneOf(query.safety, SAFETY_FILTERS, 'all', 'safety');
  const driverStatus = parseOneOf(query.driverStatus, ['all', 'approved', 'pending', 'rejected', 'blocked'], 'all', 'driverStatus');
  const passengerStatus = parseOneOf(query.passengerStatus, ['all', 'active', 'blocked'], 'all', 'passengerStatus');
  const paymentMethod = parseOneOf(query.paymentMethod, ['all', 'wallet', 'topup'], 'all', 'paymentMethod');
  const groupBy = parseOneOf(query.groupBy, GROUP_BY, 'month', 'groupBy');
  const sort = parseOneOf(query.sort, SORT_OPTIONS, 'newest', 'sort');

  const driverId = typeof query.driverId === 'string' && query.driverId.trim() ? query.driverId.trim() : 'all';
  if (driverId !== 'all' && driverId !== 'unassigned' && !mongoose.isValidObjectId(driverId)) {
    throw new HttpError(400, 'Invalid driverId');
  }
  const passengerId = typeof query.passengerId === 'string' && query.passengerId.trim() ? query.passengerId.trim() : 'all';
  if (passengerId !== 'all' && !mongoose.isValidObjectId(passengerId)) {
    throw new HttpError(400, 'Invalid passengerId');
  }

  const minFare = parseOptNumber(query.minFare, 'minFare');
  const maxFare = parseOptNumber(query.maxFare, 'maxFare');
  if (minFare !== null && maxFare !== null && minFare > maxFare) throw new HttpError(400, 'minFare cannot exceed maxFare');

  const minKm = parseOptNumber(query.minKm, 'minKm');
  const maxKm = parseOptNumber(query.maxKm, 'maxKm');
  if (minKm !== null && maxKm !== null && minKm > maxKm) throw new HttpError(400, 'minKm cannot exceed maxKm');

  const search = typeof query.search === 'string' ? query.search.trim().slice(0, 100).toLowerCase() : '';

  return {
    ...dateRange,
    type, timeOfDay, status, tier, cancelBy, safety,
    driverId, passengerId, driverStatus, passengerStatus, paymentMethod,
    minFare, maxFare, minKm, maxKm, search, groupBy, sort,
  };
}

const dateFilterOn = (field, f) => {
  if (!f.start && !f.end) return {};
  const cond = {};
  if (f.start) cond.$gte = f.start;
  if (f.end) cond.$lte = f.end;
  return { [field]: cond };
};

const round1 = (n) => Math.round(n * 10) / 10;

// Build complete filtered dataset shared by JSON preview and Excel export.
async function buildReport(query) {
  const f = parseFilters(query);

  const rideMatch = { ...dateFilterOn('createdAt', f) };
  if (f.driverId === 'unassigned') rideMatch.driver = null;
  else if (f.driverId !== 'all') rideMatch.driver = f.driverId;
  if (f.passengerId !== 'all') rideMatch.user = f.passengerId;
  if (f.status === 'active') rideMatch.status = { $in: ACTIVE_STATUSES };
  else if (f.status !== 'all') rideMatch.status = f.status;
  if (f.tier !== 'all') rideMatch.tier = f.tier;
  if (f.cancelBy !== 'all') rideMatch['cancel.by'] = f.cancelBy;
  if (f.minFare !== null || f.maxFare !== null) {
    rideMatch.fare = { ...(f.minFare !== null ? { $gte: f.minFare } : {}), ...(f.maxFare !== null ? { $lte: f.maxFare } : {}) };
  }
  if (f.minKm !== null || f.maxKm !== null) {
    rideMatch.km = { ...(f.minKm !== null ? { $gte: f.minKm } : {}), ...(f.maxKm !== null ? { $lte: f.maxKm } : {}) };
  }

  const sosMatch = { ...dateFilterOn('triggeredAt', f) };
  if (f.driverId !== 'all' && f.driverId !== 'unassigned') sosMatch.driver = f.driverId;
  if (f.passengerId !== 'all') sosMatch.user = f.passengerId;

  const paymentMatch = { ...dateFilterOn('createdAt', f) };
  if (f.passengerId !== 'all') paymentMatch.user = f.passengerId;
  if (f.paymentMethod !== 'all') paymentMatch.method = f.paymentMethod;
  if (f.minFare !== null || f.maxFare !== null) {
    paymentMatch.amount = { ...(f.minFare !== null ? { $gte: f.minFare } : {}), ...(f.maxFare !== null ? { $lte: f.maxFare } : {}) };
  }

  const [allDrivers, allPassengers, rawRides, rawSos, rawComplaints, rawPayments] = await Promise.all([
    Driver.find().select('name email phone vehicleModel vehiclePlate licenseNumber verificationStatus availability rating status walletBalance createdAt').sort({ name: 1 }).lean(),
    User.find().select('name email phone status walletBalance emergencyContacts savedAddresses createdAt').sort({ name: 1 }).lean(),
    Ride.find(rideMatch)
      .populate('user', 'name email phone status')
      .populate('driver', 'name email phone vehicleModel vehiclePlate verificationStatus status rating')
      .sort({ createdAt: -1 })
      .limit(10000)
      .lean(),
    SosAlert.find(sosMatch)
      .populate('user', 'name email phone status')
      .populate('driver', 'name email phone vehicleModel vehiclePlate verificationStatus status')
      .populate('ride', 'pickup drop tier status')
      .sort({ triggeredAt: -1 })
      .limit(5000)
      .lean(),
    Complaint.find(dateFilterOn('createdAt', f))
      .populate({
        path: 'ride',
        select: 'user driver pickup drop tier status fare createdAt',
        populate: [
          { path: 'user', select: 'name email phone status' },
          { path: 'driver', select: 'name email phone vehicleModel vehiclePlate verificationStatus status' },
        ],
      })
      .sort({ createdAt: -1 })
      .limit(5000)
      .lean(),
    Payment.find(paymentMatch)
      .populate('user', 'name email phone status')
      .populate({ path: 'ride', select: 'driver pickup drop tier status', populate: { path: 'driver', select: 'name vehiclePlate verificationStatus status' } })
      .sort({ createdAt: -1 })
      .limit(10000)
      .lean(),
  ]);

  const rideIds = rawRides.map((r) => r._id);
  const [rideRatings, rideSos, rideComplaints] = rideIds.length
    ? await Promise.all([
      Rating.find({ ride: { $in: rideIds }, ratedBy: 'passenger' }).select('ride stars feedback').lean(),
      SosAlert.find({ ride: { $in: rideIds } }).select('ride status raisedBy triggeredAt').lean(),
      Complaint.find({ ride: { $in: rideIds } }).select('ride status raisedBy description').lean(),
    ])
    : [[], [], []];

  const ratingByRide = new Map(rideRatings.map((x) => [String(x.ride), x]));
  const sosByRide = new Map();
  for (const s of rideSos) {
    const k = String(s.ride);
    if (!sosByRide.has(k)) sosByRide.set(k, []);
    sosByRide.get(k).push(s);
  }
  const complaintByRide = new Map();
  for (const c of rideComplaints) {
    const k = String(c.ride);
    if (!complaintByRide.has(k)) complaintByRide.set(k, []);
    complaintByRide.get(k).push(c);
  }

  const matchesDriverStatus = (drv) => {
    if (f.driverStatus === 'all') return true;
    if (!drv) return false;
    return f.driverStatus === 'blocked' ? drv.status === 'blocked' : drv.verificationStatus === f.driverStatus;
  };
  const matchesPassengerStatus = (usr) => {
    if (f.passengerStatus === 'all') return true;
    if (!usr) return false;
    return usr.status === f.passengerStatus;
  };
  const matchesSearch = (haystack) => !f.search || haystack.some((v) => v && String(v).toLowerCase().includes(f.search));

  // Filter rides with post-join criteria (timeOfDay, account status, safety, text search).
  let rides = rawRides
    .map((r) => {
      const id = String(r._id);
      const rating = ratingByRide.get(id) || null;
      const sosList = sosByRide.get(id) || [];
      const compList = complaintByRide.get(id) || [];
      const waitMin = r.acceptedAt ? round1(Math.max(0, (new Date(r.acceptedAt) - new Date(r.createdAt)) / 60000)) : null;
      const actualMin = r.startTime && r.endTime ? round1(Math.max(0, (new Date(r.endTime) - new Date(r.startTime)) / 60000)) : null;
      return {
        ...r,
        stars: rating?.stars ?? null,
        feedback: rating?.feedback ?? '',
        sosCount: sosList.length,
        hasSos: sosList.length > 0,
        complaintCount: compList.length,
        complaintStatus: compList[0]?.status || '',
        waitMin,
        actualMin,
      };
    })
    .filter((r) => {
      if (!matchesTimeOfDay(r.createdAt, f.timeOfDay)) return false;
      if (!matchesDriverStatus(r.driver)) return false;
      if (!matchesPassengerStatus(r.user)) return false;
      if (f.safety === 'sos' && !r.hasSos) return false;
      if (f.safety === 'deviated' && !r.deviated) return false;
      if (f.safety === 'complaint' && !r.complaintCount) return false;
      if (f.safety === 'flagged' && !r.hasSos && !r.deviated && !r.complaintCount) return false;
      if (f.safety === 'clean' && (r.hasSos || r.deviated || r.complaintCount)) return false;
      return matchesSearch([
        r._id, r.pickup?.address, r.drop?.address, r.tier, r.status, r.cancel?.reason,
        r.user?.name, r.user?.email, r.user?.phone,
        r.driver?.name, r.driver?.email, r.driver?.phone, r.driver?.vehiclePlate, r.driver?.vehicleModel,
      ]);
    });

  const sorters = {
    newest: (a, b) => new Date(b.createdAt) - new Date(a.createdAt),
    oldest: (a, b) => new Date(a.createdAt) - new Date(b.createdAt),
    fare_desc: (a, b) => (b.fare || 0) - (a.fare || 0),
    fare_asc: (a, b) => (a.fare || 0) - (b.fare || 0),
    km_desc: (a, b) => (b.km || 0) - (a.km || 0),
    km_asc: (a, b) => (a.km || 0) - (b.km || 0),
  };
  rides.sort(sorters[f.sort]);

  // Filter SOS, Complaints, Payments consistently.
  const sosAlerts = rawSos.filter((s) => {
    if (!matchesTimeOfDay(s.triggeredAt, f.timeOfDay)) return false;
    if (!matchesDriverStatus(s.driver)) return false;
    if (!matchesPassengerStatus(s.user)) return false;
    if (f.driverId === 'unassigned' && s.driver) return false;
    return matchesSearch([
      s._id, s.raisedBy, s.status,
      s.user?.name, s.user?.email, s.driver?.name, s.driver?.vehiclePlate,
      s.ride?.pickup?.address, s.ride?.drop?.address,
    ]);
  });

  const complaints = rawComplaints.filter((c) => {
    if (!matchesTimeOfDay(c.createdAt, f.timeOfDay)) return false;
    if (f.driverId === 'unassigned' && c.ride?.driver) return false;
    if (f.driverId !== 'all' && f.driverId !== 'unassigned' && String(c.ride?.driver?._id) !== f.driverId) return false;
    if (f.passengerId !== 'all' && String(c.ride?.user?._id) !== f.passengerId) return false;
    if (!matchesDriverStatus(c.ride?.driver)) return false;
    if (!matchesPassengerStatus(c.ride?.user)) return false;
    return matchesSearch([
      c._id, c.description, c.resolutionNotes, c.status, c.raisedBy,
      c.ride?.user?.name, c.ride?.driver?.name, c.ride?.driver?.vehiclePlate,
      c.ride?.pickup?.address, c.ride?.drop?.address,
    ]);
  });

  const payments = rawPayments.filter((p) => {
    if (!matchesTimeOfDay(p.createdAt, f.timeOfDay)) return false;
    if (f.driverId === 'unassigned' && p.ride?.driver) return false;
    if (f.driverId !== 'all' && f.driverId !== 'unassigned' && String(p.ride?.driver?._id) !== f.driverId) return false;
    if (!matchesPassengerStatus(p.user)) return false;
    if (f.driverStatus !== 'all' && (!p.ride?.driver || !matchesDriverStatus(p.ride.driver))) return false;
    return matchesSearch([
      p._id, p.method, p.status, p.user?.name, p.user?.email,
      p.ride?._id, p.ride?.pickup?.address, p.ride?.drop?.address,
    ]);
  });

  // Aggregate driver & passenger scorecards over the filtered rides.
  const driverStats = new Map();
  const passengerStats = new Map();
  for (const r of rides) {
    if (r.driver?._id) {
      const k = String(r.driver._id);
      const cur = driverStats.get(k) || { rides: 0, completed: 0, cancelled: 0, earnings: 0, km: 0, sos: 0, deviated: 0, ratingSum: 0, ratingN: 0 };
      cur.rides += 1;
      if (r.status === 'completed') { cur.completed += 1; cur.earnings += r.fare || 0; }
      if (r.status === 'cancelled') cur.cancelled += 1;
      cur.km += r.km || 0;
      if (r.hasSos) cur.sos += 1;
      if (r.deviated) cur.deviated += 1;
      if (r.stars != null) { cur.ratingSum += r.stars; cur.ratingN += 1; }
      driverStats.set(k, cur);
    }
    if (r.user?._id) {
      const k = String(r.user._id);
      const cur = passengerStats.get(k) || { rides: 0, completed: 0, cancelled: 0, spent: 0, km: 0, sos: 0 };
      cur.rides += 1;
      if (r.status === 'completed') { cur.completed += 1; cur.spent += r.fare || 0; }
      if (r.status === 'cancelled') cur.cancelled += 1;
      cur.km += r.km || 0;
      if (r.hasSos) cur.sos += 1;
      passengerStats.set(k, cur);
    }
  }

  const drivers = allDrivers
    .filter((d) => {
      if (f.driverId !== 'all' && f.driverId !== 'unassigned' && String(d._id) !== f.driverId) return false;
      if (!matchesDriverStatus(d)) return false;
      return matchesSearch([d._id, d.name, d.email, d.phone, d.vehicleModel, d.vehiclePlate, d.licenseNumber]);
    })
    .map((d) => {
      const st = driverStats.get(String(d._id)) || { rides: 0, completed: 0, cancelled: 0, earnings: 0, km: 0, sos: 0, deviated: 0, ratingSum: 0, ratingN: 0 };
      return {
        ...d,
        periodRides: st.rides,
        periodCompleted: st.completed,
        periodCancelled: st.cancelled,
        periodEarnings: Math.round(st.earnings),
        periodKm: round1(st.km),
        periodSos: st.sos,
        periodDeviated: st.deviated,
        periodRating: st.ratingN ? round1(st.ratingSum / st.ratingN) : null,
      };
    })
    .sort((a, b) => b.periodEarnings - a.periodEarnings || b.periodRides - a.periodRides);

  const passengers = allPassengers
    .filter((u) => {
      if (f.passengerId !== 'all' && String(u._id) !== f.passengerId) return false;
      if (!matchesPassengerStatus(u)) return false;
      return matchesSearch([u._id, u.name, u.email, u.phone]);
    })
    .map((u) => {
      const st = passengerStats.get(String(u._id)) || { rides: 0, completed: 0, cancelled: 0, spent: 0, km: 0, sos: 0 };
      return {
        ...u,
        emergencyContactsCount: u.emergencyContacts?.length || 0,
        savedPlacesCount: u.savedAddresses?.length || 0,
        periodRides: st.rides,
        periodCompleted: st.completed,
        periodCancelled: st.cancelled,
        periodSpent: Math.round(st.spent),
        periodKm: round1(st.km),
        periodSos: st.sos,
      };
    })
    .sort((a, b) => b.periodRides - a.periodRides || b.periodSpent - a.periodSpent);

  // KPI summary.
  const completedRides = rides.filter((r) => r.status === 'completed');
  const cancelledRides = rides.filter((r) => r.status === 'cancelled');
  const activeRides = rides.filter((r) => ACTIVE_STATUSES.includes(r.status));
  const grossFares = completedRides.reduce((s, r) => s + (r.fare || 0), 0);
  const totalKm = round1(completedRides.reduce((s, r) => s + (r.km || 0), 0));
  const rated = rides.filter((r) => r.stars != null);
  const waits = rides.filter((r) => r.waitMin != null).map((r) => r.waitMin);
  const durations = completedRides.filter((r) => r.actualMin != null).map((r) => r.actualMin);
  const sosResolved = sosAlerts.filter((s) => s.status === 'resolved').length;
  const openComplaints = complaints.filter((c) => c.status !== 'resolved').length;
  const topupsTotal = payments.filter((p) => p.method === 'topup' && p.status === 'success').reduce((s, p) => s + p.amount, 0);
  const walletDebitTotal = payments.filter((p) => p.method === 'wallet' && p.status === 'success').reduce((s, p) => s + p.amount, 0);

  const summary = {
    totalRides: rides.length,
    completed: completedRides.length,
    cancelled: cancelledRides.length,
    active: activeRides.length,
    completionRate: rides.length ? Math.round((completedRides.length / rides.length) * 100) : 0,
    grossFares: Math.round(grossFares),
    avgFare: completedRides.length ? Math.round(grossFares / completedRides.length) : 0,
    totalKm,
    avgKm: completedRides.length ? round1(totalKm / completedRides.length) : 0,
    avgWaitMin: waits.length ? round1(waits.reduce((a, b) => a + b, 0) / waits.length) : null,
    avgDurationMin: durations.length ? round1(durations.reduce((a, b) => a + b, 0) / durations.length) : null,
    avgRating: rated.length ? round1(rated.reduce((a, b) => a + b.stars, 0) / rated.length) : null,
    deviations: rides.filter((r) => r.deviated).length,
    sosTotal: sosAlerts.length,
    sosActive: sosAlerts.length - sosResolved,
    sosResolvedPct: sosAlerts.length ? Math.round((sosResolved / sosAlerts.length) * 100) : 100,
    complaintsTotal: complaints.length,
    openComplaints,
    driversMatched: drivers.length,
    passengersMatched: passengers.length,
    paymentsTotal: payments.length,
    topupsTotal: Math.round(topupsTotal),
    walletDebitTotal: Math.round(walletDebitTotal),
  };

  // Grouping breakdown for chart + breakdown table.
  const buckets = new Map();
  const groupKey = (r) => {
    if (f.groupBy === 'month') return { key: istYm(r.createdAt), label: istYm(r.createdAt) };
    if (f.groupBy === 'day') return { key: istYmd(r.createdAt), label: istYmd(r.createdAt).slice(5) };
    if (f.groupBy === 'driver') return { key: r.driver?._id ? String(r.driver._id) : 'unassigned', label: r.driver?.name || 'Unassigned' };
    if (f.groupBy === 'passenger') return { key: r.user?._id ? String(r.user._id) : 'unknown', label: r.user?.name || 'Unknown' };
    if (f.groupBy === 'tier') return { key: r.tier, label: TIER_LABEL[r.tier] || r.tier };
    if (f.groupBy === 'status') return { key: r.status, label: STATUS_LABEL[r.status] || r.status };
    const h = istHour(r.createdAt);
    const b = h >= 6 && h < 12 ? ['morning', 'Morning'] : h >= 12 && h < 17 ? ['afternoon', 'Afternoon'] : h >= 17 && h < 21 ? ['evening', 'Evening'] : ['night', 'Night'];
    return { key: b[0], label: b[1] };
  };
  for (const r of rides) {
    const { key, label } = groupKey(r);
    const cur = buckets.get(key) || { key, label, total: 0, completed: 0, cancelled: 0, fares: 0, km: 0 };
    cur.total += 1;
    if (r.status === 'completed') { cur.completed += 1; cur.fares += r.fare || 0; }
    if (r.status === 'cancelled') cur.cancelled += 1;
    cur.km += r.km || 0;
    buckets.set(key, cur);
  }
  const breakdown = [...buckets.values()].map((b) => ({ ...b, fares: Math.round(b.fares), km: round1(b.km) }));
  if (f.groupBy === 'month' || f.groupBy === 'day') breakdown.sort((a, b) => a.key.localeCompare(b.key));
  else if (f.groupBy === 'hour') {
    const order = { morning: 0, afternoon: 1, evening: 2, night: 3 };
    breakdown.sort((a, b) => order[a.key] - order[b.key]);
  } else breakdown.sort((a, b) => b.total - a.total || b.fares - a.fares);

  // Human-readable summary of applied filters for UI & Excel metadata sheet.
  const driverLabel = f.driverId === 'all' ? 'All drivers' : f.driverId === 'unassigned' ? 'Unassigned' : (allDrivers.find((d) => String(d._id) === f.driverId)?.name || f.driverId);
  const passengerLabel = f.passengerId === 'all' ? 'All passengers' : (allPassengers.find((u) => String(u._id) === f.passengerId)?.name || f.passengerId);
  const appliedFilters = [
    ['Report Type', f.type.toUpperCase()],
    ['Timeline', f.label],
    ['Time of Day', TIME_OF_DAY_LABEL[f.timeOfDay]],
    ['Driver', driverLabel],
    ['Passenger', passengerLabel],
    ['Ride Status', f.status === 'all' ? 'All statuses' : (STATUS_LABEL[f.status] || f.status)],
    ['Tier', f.tier === 'all' ? 'All tiers' : (TIER_LABEL[f.tier] || f.tier)],
    ['Safety Filter', f.safety],
    ['Cancelled By', f.cancelBy],
    ['Driver Account Filter', f.driverStatus],
    ['Passenger Account Filter', f.passengerStatus],
    ['Payment Method', f.paymentMethod],
    ['Fare Range (₹)', f.minFare !== null || f.maxFare !== null ? `${f.minFare ?? 0} – ${f.maxFare ?? '∞'}` : 'Any'],
    ['Distance Range (km)', f.minKm !== null || f.maxKm !== null ? `${f.minKm ?? 0} – ${f.maxKm ?? '∞'}` : 'Any'],
    ['Search Query', f.search || 'None'],
  ];

  return {
    filters: f,
    appliedFilters,
    summary,
    breakdown,
    rides,
    drivers,
    passengers,
    sosAlerts,
    complaints,
    payments,
    options: {
      drivers: allDrivers.map((d) => ({ _id: d._id, name: d.name, vehiclePlate: d.vehiclePlate, verificationStatus: d.verificationStatus, status: d.status })),
      passengers: allPassengers.map((u) => ({ _id: u._id, name: u.name, email: u.email, status: u.status })),
    },
  };
}

// Guard against spreadsheet formula injection (=, +, -, @, tab, CR) on text cells.
export function safeExcelCell(v) {
  if (typeof v !== 'string') return v;
  return /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
}

const INR_FMT = '₹#,##0';

function styleHeaderRow(sheet, rowNumber = 1) {
  const row = sheet.getRow(rowNumber);
  row.font = { bold: true, color: { argb: 'FFEAD9C9' }, size: 11 };
  row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF213745' } };
  row.alignment = { vertical: 'middle', horizontal: 'left' };
  row.height = 24;
}

function autoFitColumns(sheet, wrapCols = []) {
  sheet.columns.forEach((col, i) => {
    let maxLen = String(col.header || '').length;
    col.eachCell({ includeEmpty: false }, (cell, rowNum) => {
      if (rowNum === 1 || cell.isMerged) return;
      const val = cell.value == null ? '' : String(cell.value);
      maxLen = Math.max(maxLen, Math.min(48, val.length));
    });
    col.width = Math.max(12, Math.min(44, maxLen + 4));
    if (wrapCols.includes(i + 1)) col.alignment = { wrapText: true, vertical: 'top' };
  });
}

function addTableSheet(wb, name, columns, rows, { currencyCols = [], wrapCols = [], totals = null } = {}) {
  const sheet = wb.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
  sheet.columns = columns;
  styleHeaderRow(sheet, 1);
  for (const r of rows) {
    const clean = {};
    for (const [k, v] of Object.entries(r)) clean[k] = safeExcelCell(v);
    sheet.addRow(clean);
  }
  if (rows.length) {
    sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: rows.length + 1, column: columns.length } };
  }
  if (totals && rows.length) {
    const totalRow = sheet.addRow(totals);
    totalRow.font = { bold: true, color: { argb: 'FF213745' } };
    totalRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF5ECE4' } };
  }
  for (const colIdx of currencyCols) {
    sheet.getColumn(colIdx).numFmt = INR_FMT;
  }
  autoFitColumns(sheet, wrapCols);
  return sheet;
}

async function buildWorkbook(report) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'SheRides Admin';
  wb.created = new Date();

  const { filters: f, summary: s, breakdown, appliedFilters } = report;

  // Sheet 1: Summary & Breakdown
  const sum = wb.addWorksheet('Report Summary');
  sum.mergeCells('A1:F1');
  sum.getCell('A1').value = 'SheRides — Admin Analytics Report';
  sum.getCell('A1').font = { bold: true, size: 16, color: { argb: 'FFFF5B8E' } };
  sum.getCell('A1').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF213745' } };
  sum.getRow(1).height = 30;

  sum.getCell('A2').value = `Generated at (IST): ${istFmt(new Date())}`;
  sum.getCell('A2').font = { italic: true, size: 10, color: { argb: 'FF555555' } };

  sum.addRow([]);
  const kpiHeader = sum.addRow(['Metric', 'Value', '', 'Applied Filter', 'Selection']);
  kpiHeader.font = { bold: true, color: { argb: 'FFEAD9C9' } };
  kpiHeader.eachCell((c, col) => {
    if (col !== 3) c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF213745' } };
  });

  const kpis = [
    ['Total Rides', s.totalRides],
    ['Completed Rides', s.completed],
    ['Cancelled Rides', s.cancelled],
    ['Active Rides', s.active],
    ['Completion Rate', `${s.completionRate}%`],
    ['Gross Fares (₹)', s.grossFares],
    ['Average Fare (₹)', s.avgFare],
    ['Total Distance (km)', s.totalKm],
    ['Average Distance (km)', s.avgKm],
    ['Avg Wait Time (min)', s.avgWaitMin ?? '—'],
    ['Avg Trip Duration (min)', s.avgDurationMin ?? '—'],
    ['Avg Driver Rating', s.avgRating ?? '—'],
    ['SOS Alerts (Total / Active)', `${s.sosTotal} / ${s.sosActive}`],
    ['SOS Resolved %', `${s.sosResolvedPct}%`],
    ['Route Deviations', s.deviations],
    ['Complaints (Total / Open)', `${s.complaintsTotal} / ${s.openComplaints}`],
    ['Wallet Ride Debits (₹)', s.walletDebitTotal],
    ['Wallet Top-ups (₹)', s.topupsTotal],
  ];

  const maxMeta = Math.max(kpis.length, appliedFilters.length);
  for (let i = 0; i < maxMeta; i++) {
    const [mLabel, mVal] = kpis[i] || ['', ''];
    const [fLabel, fVal] = appliedFilters[i] || ['', ''];
    const row = sum.addRow([mLabel, mVal, '', fLabel, safeExcelCell(fVal)]);
    row.getCell(1).font = { bold: true };
    row.getCell(4).font = { bold: true };
  }

  sum.addRow([]);
  const bdTitle = sum.addRow([`Breakdown by ${f.groupBy.toUpperCase()}`, 'Total Rides', 'Completed', 'Cancelled', 'Gross Fares (₹)', 'Distance (km)']);
  bdTitle.font = { bold: true, color: { argb: 'FFEAD9C9' } };
  bdTitle.eachCell((c) => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF213745' } }; });
  for (const b of breakdown) {
    const r = sum.addRow([safeExcelCell(b.label), b.total, b.completed, b.cancelled, b.fares, b.km]);
    r.getCell(5).numFmt = INR_FMT;
  }
  sum.columns.forEach((col, i) => { col.width = [28, 18, 12, 24, 34, 16][i] || 18; });

  const want = (section) => f.type === 'all' || f.type === section;

  if (want('rides')) {
    const rideRows = report.rides.map((r) => ({
      id: String(r._id),
      date: istYmd(r.createdAt),
      time: istTime(r.createdAt),
      status: STATUS_LABEL[r.status] || r.status,
      tier: TIER_LABEL[r.tier] || r.tier,
      passenger: r.user?.name || '—',
      passengerEmail: r.user?.email || '',
      passengerPhone: r.user?.phone || '',
      driver: r.driver?.name || 'Unassigned',
      driverPhone: r.driver?.phone || '',
      vehicle: r.driver?.vehicleModel || '',
      plate: r.driver?.vehiclePlate || '',
      pickup: r.pickup?.address || '',
      drop: r.drop?.address || '',
      km: r.km ?? '',
      estMin: r.durationMin ?? '',
      actualMin: r.actualMin ?? '',
      waitMin: r.waitMin ?? '',
      fare: r.fare ?? 0,
      rating: r.stars ?? '',
      feedback: r.feedback || '',
      deviated: r.deviated ? 'Yes' : 'No',
      sos: r.hasSos ? `Yes (${r.sosCount})` : 'No',
      complaint: r.complaintStatus || 'None',
      cancelBy: r.cancel?.by || '',
      cancelReason: r.cancel?.reason || '',
      acceptedAt: istFmt(r.acceptedAt),
      startedAt: istFmt(r.startTime),
      completedAt: istFmt(r.endTime),
    }));
    addTableSheet(wb, 'Rides', [
      { header: 'Ride ID', key: 'id' },
      { header: 'Date (IST)', key: 'date' },
      { header: 'Time (IST)', key: 'time' },
      { header: 'Status', key: 'status' },
      { header: 'Tier', key: 'tier' },
      { header: 'Passenger', key: 'passenger' },
      { header: 'Passenger Email', key: 'passengerEmail' },
      { header: 'Passenger Phone', key: 'passengerPhone' },
      { header: 'Driver', key: 'driver' },
      { header: 'Driver Phone', key: 'driverPhone' },
      { header: 'Vehicle', key: 'vehicle' },
      { header: 'Plate', key: 'plate' },
      { header: 'Pickup Address', key: 'pickup' },
      { header: 'Drop Address', key: 'drop' },
      { header: 'Distance (km)', key: 'km' },
      { header: 'Est. Min', key: 'estMin' },
      { header: 'Actual Min', key: 'actualMin' },
      { header: 'Wait Min', key: 'waitMin' },
      { header: 'Fare (₹)', key: 'fare' },
      { header: 'Rating', key: 'rating' },
      { header: 'Feedback', key: 'feedback' },
      { header: 'Deviated', key: 'deviated' },
      { header: 'SOS', key: 'sos' },
      { header: 'Complaint', key: 'complaint' },
      { header: 'Cancelled By', key: 'cancelBy' },
      { header: 'Cancel Reason', key: 'cancelReason' },
      { header: 'Accepted At', key: 'acceptedAt' },
      { header: 'Started At', key: 'startedAt' },
      { header: 'Completed At', key: 'completedAt' },
    ], rideRows, {
      currencyCols: [19],
      wrapCols: [13, 14, 21, 26],
      totals: {
        id: 'TOTAL',
        status: `${rideRows.length} rides`,
        km: round1(report.rides.reduce((a, r) => a + (r.km || 0), 0)),
        fare: report.rides.filter((r) => r.status === 'completed').reduce((a, r) => a + (r.fare || 0), 0),
      },
    });
  }

  if (want('drivers')) {
    const driverRows = report.drivers.map((d) => ({
      id: String(d._id),
      name: d.name,
      email: d.email,
      phone: d.phone,
      vehicle: d.vehicleModel,
      plate: d.vehiclePlate,
      license: d.licenseNumber,
      verification: d.verificationStatus,
      account: d.status,
      availability: d.availability,
      profileRating: d.rating || '—',
      periodRides: d.periodRides,
      completed: d.periodCompleted,
      cancelled: d.periodCancelled,
      earnings: d.periodEarnings,
      km: d.periodKm,
      periodRating: d.periodRating ?? '—',
      sos: d.periodSos,
      deviated: d.periodDeviated,
      wallet: d.walletBalance || 0,
      joined: istYmd(d.createdAt),
    }));
    addTableSheet(wb, 'Drivers', [
      { header: 'Driver ID', key: 'id' },
      { header: 'Name', key: 'name' },
      { header: 'Email', key: 'email' },
      { header: 'Phone', key: 'phone' },
      { header: 'Vehicle', key: 'vehicle' },
      { header: 'Plate', key: 'plate' },
      { header: 'License No', key: 'license' },
      { header: 'KYC Status', key: 'verification' },
      { header: 'Account', key: 'account' },
      { header: 'Availability', key: 'availability' },
      { header: 'Overall Rating', key: 'profileRating' },
      { header: 'Period Rides', key: 'periodRides' },
      { header: 'Completed', key: 'completed' },
      { header: 'Cancelled', key: 'cancelled' },
      { header: 'Period Earnings (₹)', key: 'earnings' },
      { header: 'Distance (km)', key: 'km' },
      { header: 'Period Rating', key: 'periodRating' },
      { header: 'SOS Count', key: 'sos' },
      { header: 'Deviations', key: 'deviated' },
      { header: 'Wallet Balance (₹)', key: 'wallet' },
      { header: 'Joined (IST)', key: 'joined' },
    ], driverRows, {
      currencyCols: [15, 20],
      totals: {
        id: 'TOTAL',
        name: `${driverRows.length} drivers`,
        periodRides: driverRows.reduce((a, d) => a + d.periodRides, 0),
        completed: driverRows.reduce((a, d) => a + d.completed, 0),
        cancelled: driverRows.reduce((a, d) => a + d.cancelled, 0),
        earnings: driverRows.reduce((a, d) => a + d.earnings, 0),
        km: round1(driverRows.reduce((a, d) => a + d.km, 0)),
      },
    });
  }

  if (want('passengers')) {
    const passengerRows = report.passengers.map((u) => ({
      id: String(u._id),
      name: u.name,
      email: u.email,
      phone: u.phone,
      account: u.status,
      wallet: u.walletBalance || 0,
      contacts: u.emergencyContactsCount,
      places: u.savedPlacesCount,
      rides: u.periodRides,
      completed: u.periodCompleted,
      cancelled: u.periodCancelled,
      spent: u.periodSpent,
      km: u.periodKm,
      sos: u.periodSos,
      joined: istYmd(u.createdAt),
    }));
    addTableSheet(wb, 'Passengers', [
      { header: 'Passenger ID', key: 'id' },
      { header: 'Name', key: 'name' },
      { header: 'Email', key: 'email' },
      { header: 'Phone', key: 'phone' },
      { header: 'Account', key: 'account' },
      { header: 'Wallet Balance (₹)', key: 'wallet' },
      { header: 'Emergency Contacts', key: 'contacts' },
      { header: 'Saved Places', key: 'places' },
      { header: 'Period Rides', key: 'rides' },
      { header: 'Completed', key: 'completed' },
      { header: 'Cancelled', key: 'cancelled' },
      { header: 'Total Spent (₹)', key: 'spent' },
      { header: 'Distance (km)', key: 'km' },
      { header: 'SOS Raised', key: 'sos' },
      { header: 'Joined (IST)', key: 'joined' },
    ], passengerRows, {
      currencyCols: [6, 12],
      totals: {
        id: 'TOTAL',
        name: `${passengerRows.length} passengers`,
        rides: passengerRows.reduce((a, u) => a + u.rides, 0),
        completed: passengerRows.reduce((a, u) => a + u.completed, 0),
        cancelled: passengerRows.reduce((a, u) => a + u.cancelled, 0),
        spent: passengerRows.reduce((a, u) => a + u.spent, 0),
        km: round1(passengerRows.reduce((a, u) => a + u.km, 0)),
      },
    });
  }

  if (want('safety')) {
    const sosRows = report.sosAlerts.map((a) => ({
      id: String(a._id),
      triggeredAt: istFmt(a.triggeredAt),
      status: a.status,
      raisedBy: a.raisedBy,
      passenger: a.user?.name || '—',
      passengerPhone: a.user?.phone || '',
      driver: a.driver?.name || '—',
      plate: a.driver?.vehiclePlate || '',
      route: a.ride ? `${a.ride.pickup?.address || ''} → ${a.ride.drop?.address || ''}` : 'Outside ride',
      lat: a.location?.lat ?? '',
      lng: a.location?.lng ?? '',
      resolvedAt: istFmt(a.resolvedAt),
    }));
    addTableSheet(wb, 'SOS Alerts', [
      { header: 'SOS ID', key: 'id' },
      { header: 'Triggered At (IST)', key: 'triggeredAt' },
      { header: 'Status', key: 'status' },
      { header: 'Raised By', key: 'raisedBy' },
      { header: 'Passenger', key: 'passenger' },
      { header: 'Passenger Phone', key: 'passengerPhone' },
      { header: 'Driver', key: 'driver' },
      { header: 'Vehicle Plate', key: 'plate' },
      { header: 'Route', key: 'route' },
      { header: 'Latitude', key: 'lat' },
      { header: 'Longitude', key: 'lng' },
      { header: 'Resolved At (IST)', key: 'resolvedAt' },
    ], sosRows, { wrapCols: [9] });

    const compRows = report.complaints.map((c) => ({
      id: String(c._id),
      createdAt: istFmt(c.createdAt),
      status: c.status,
      raisedBy: c.raisedBy,
      passenger: c.ride?.user?.name || '—',
      driver: c.ride?.driver?.name || '—',
      plate: c.ride?.driver?.vehiclePlate || '',
      route: c.ride ? `${c.ride.pickup?.address || ''} → ${c.ride.drop?.address || ''}` : '—',
      description: c.description,
      notes: c.resolutionNotes || '',
    }));
    addTableSheet(wb, 'Complaints', [
      { header: 'Complaint ID', key: 'id' },
      { header: 'Created At (IST)', key: 'createdAt' },
      { header: 'Status', key: 'status' },
      { header: 'Raised By', key: 'raisedBy' },
      { header: 'Passenger', key: 'passenger' },
      { header: 'Driver', key: 'driver' },
      { header: 'Plate', key: 'plate' },
      { header: 'Route', key: 'route' },
      { header: 'Description', key: 'description' },
      { header: 'Resolution Notes', key: 'notes' },
    ], compRows, { wrapCols: [8, 9, 10] });
  }

  if (want('payments')) {
    const payRows = report.payments.map((p) => ({
      id: String(p._id),
      date: istFmt(p.createdAt),
      method: p.method,
      status: p.status,
      amount: p.amount,
      passenger: p.user?.name || '—',
      passengerEmail: p.user?.email || '',
      rideId: p.ride?._id ? String(p.ride._id) : '',
      route: p.ride ? `${p.ride.pickup?.address || ''} → ${p.ride.drop?.address || ''}` : 'Wallet top-up',
    }));
    addTableSheet(wb, 'Payments', [
      { header: 'Payment ID', key: 'id' },
      { header: 'Date (IST)', key: 'date' },
      { header: 'Method', key: 'method' },
      { header: 'Status', key: 'status' },
      { header: 'Amount (₹)', key: 'amount' },
      { header: 'Passenger', key: 'passenger' },
      { header: 'Passenger Email', key: 'passengerEmail' },
      { header: 'Ride ID', key: 'rideId' },
      { header: 'Route / Description', key: 'route' },
    ], payRows, {
      currencyCols: [5],
      wrapCols: [9],
      totals: {
        id: 'TOTAL',
        method: `${payRows.length} txns`,
        amount: payRows.reduce((a, p) => a + (p.amount || 0), 0),
      },
    });
  }

  return wb;
}

// The last six calendar months in the service area's time zone: [{ key: 'YYYY-MM', m: 'Jun' }, …].
function lastSixMonths() {
  const [y, m] = localDate(Date.now()).split('-').map(Number);
  return Array.from({ length: 6 }, (_, i) => {
    const d = new Date(Date.UTC(y, m - 6 + i, 1));
    return { key: d.toISOString().slice(0, 7), m: d.toLocaleDateString('en-IN', { month: 'short', timeZone: 'UTC' }) };
  });
}

router.get('/admin/reports', admin, async (req, res) => {
  const months = lastSixMonths();
  const since = new Date(Date.now() - 200 * 86400000); // a little over six months; only the listed months are read
  const [byMonth, fares, statusCounts, sos, ratings, users, drivers, pendingDrivers, openComplaints] = await Promise.all([
    Ride.aggregate([
      { $match: { createdAt: { $gte: since }, status: 'completed' } },
      { $group: { _id: { $dateToString: { format: '%Y-%m', date: '$createdAt', timezone: TIME_ZONE } }, n: { $sum: 1 } } },
    ]),
    Ride.aggregate([{ $match: { status: 'completed' } }, { $group: { _id: null, total: { $sum: '$fare' } } }]),
    Ride.aggregate([{ $group: { _id: '$status', n: { $sum: 1 } } }]),
    SosAlert.aggregate([{ $group: { _id: '$status', n: { $sum: 1 } } }]),
    Rating.aggregate([{ $match: { ratedBy: 'passenger' } }, { $group: { _id: null, avg: { $avg: '$stars' } } }]),
    User.countDocuments(), Driver.countDocuments({ verificationStatus: 'approved' }),
    Driver.countDocuments({ verificationStatus: 'pending' }), Complaint.countDocuments({ status: { $ne: 'resolved' } }),
  ]);
  const count = (rows, k) => rows.find((r) => r._id === k)?.n || 0;
  const sosTotal = sos.reduce((s, r) => s + r.n, 0);
  res.json({
    monthly: months.map(({ key, m }) => ({ m, n: count(byMonth, key) })),
    completed: count(statusCounts, 'completed'),
    cancelled: count(statusCounts, 'cancelled'),
    active: statusCounts.filter((r) => ACTIVE_STATUSES.includes(r._id)).reduce((s, r) => s + r.n, 0),
    grossFares: fares[0]?.total || 0,
    sosActive: count(sos, 'active'),
    sosResolvedPct: sosTotal ? Math.round((count(sos, 'resolved') / sosTotal) * 100) : 100,
    avgRating: ratings[0] ? Math.round(ratings[0].avg * 10) / 10 : null,
    users, drivers, pendingDrivers, openComplaints,
  });
});

router.get('/admin/reports/data', admin, async (req, res) => {
  const report = await buildReport(req.query);
  const LIMIT = 500;
  res.json({
    meta: {
      timelineLabel: report.filters.label,
      fromYmd: report.filters.fromYmd,
      toYmd: report.filters.toYmd,
      appliedFilters: report.appliedFilters,
      groupBy: report.filters.groupBy,
      type: report.filters.type,
    },
    summary: report.summary,
    breakdown: report.breakdown,
    options: report.options,
    counts: {
      rides: report.rides.length,
      drivers: report.drivers.length,
      passengers: report.passengers.length,
      sosAlerts: report.sosAlerts.length,
      complaints: report.complaints.length,
      payments: report.payments.length,
    },
    rides: report.rides.slice(0, LIMIT),
    drivers: report.drivers.slice(0, LIMIT),
    passengers: report.passengers.slice(0, LIMIT),
    sosAlerts: report.sosAlerts.slice(0, LIMIT),
    complaints: report.complaints.slice(0, LIMIT),
    payments: report.payments.slice(0, LIMIT),
  });
});

router.get('/admin/reports/export', admin, async (req, res) => {
  const report = await buildReport(req.query);
  const wb = await buildWorkbook(report);
  const stamp = istYmd(new Date());
  const filename = `sherides-report-${report.filters.type}-${stamp}.xlsx`;
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  await wb.xlsx.write(res);
  res.end();
});

export default router;
