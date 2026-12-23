// Booking, the ride's steps, ratings and masked chat.
import { Router } from 'express';
import {
  ACTIVE_STATUSES, CANCELLABLE, DRIVER_BUSY_STATUSES, inr, MAX_TEXT, NEXT_STATUS, PAST_STATUSES, SERVICE_AREA, STATUS_LABEL,
  TIER_IDS, TIERS,
} from '../../shared/rules.mjs';
import { takeAttempt } from '../attempts.js';
import { requireRole } from '../middleware.js';
import { Driver, isDuplicate, ownedBy, Rating, Ride, RideMessage, User } from '../models.js';
import { emit } from '../realtime.js';
import { bookRide, cancelRide, moveRide } from '../rideFlow.js';
import { distanceKm, fareFor, insideServiceArea, MAX_OTP_ATTEMPTS, MIN_KM, otpMatches } from '../rideRules.js';
import { roadRoute } from '../routing.js';
import { HttpError, idParam, POINT, validate } from '../validation.js';

const router = Router();
const passenger = requireRole('passenger');
const driver = requireRole('driver');
const either = requireRole('passenger', 'driver');
const admin = requireRole('admin');
// A blocked account may still finish a ride already under way.
const driverBlockedOk = requireRole('driver', { blockedOk: true });
const eitherBlockedOk = requireRole('passenger', 'driver', { blockedOk: true });

/* ---------- Planning and booking ---------- */

const PLACE = { address: { required: true, max: MAX_TEXT.address }, ...POINT };
const CITY_KMH = 25;
// Validates both places and the geo-fence, then plans the route: the road route, or a straight line if the router
// is unavailable (fare distance follows the same choice).
async function readTrip(body) {
  const pickup = validate(body?.pickup, PLACE, 'pickup.');
  const drop = validate(body?.drop, PLACE, 'drop.');
  const straight = distanceKm(pickup, drop);
  if (straight < MIN_KM) throw new HttpError(400, 'Pickup and destination are too close together');
  const outside = [['Pickup', pickup], ['Destination', drop]].filter(([, p]) => !insideServiceArea(p)).map(([name]) => name);
  if (outside.length) {
    throw new HttpError(400, `${outside.join(' and ')} ${outside.length > 1 ? 'are' : 'is'} outside the SheRides service area. Rides must start and end within ${SERVICE_AREA.radiusKm} km of ${SERVICE_AREA.name} centre.`);
  }
  const way = await roadRoute(pickup, drop) || {
    km: straight, durationMin: Math.max(1, Math.round((straight / CITY_KMH) * 60)), route: [[pickup.lat, pickup.lng], [drop.lat, drop.lng]],
  };
  return { pickup, drop, ...way };
}
const faresFor = (km) => TIERS.map((t) => ({ ...t, fare: fareFor(t.id, km) }));

// Fare check for visitors who have not signed up yet. Each one asks the free road router, so it is limited per visitor
// and, because a caller can fake its address, for everyone together.
router.post('/fares', async (req, res) => {
  takeAttempt(`fares|${req.ip}`, 20, 'fare checks');
  takeAttempt('fares', 300, 'fare checks');
  const { km, durationMin } = await readTrip(req.body);
  res.json({ km, durationMin, fares: faresFor(km) });
});

router.post('/rides/estimate', passenger, async (req, res) => {
  const trip = await readTrip(req.body);
  res.json({ ...trip, fares: faresFor(trip.km) });
});

// Each side sees the other's name and the vehicle, never phone numbers (masked calling).
const PEOPLE = [{ path: 'driver', select: 'name vehicleModel vehiclePlate rating location' }, { path: 'user', select: 'name' }];
// Past rides: no driver location, or a former passenger could keep following a driver after the trip.
const PAST_PEOPLE = [{ path: 'driver', select: 'name vehicleModel vehiclePlate rating' }, { path: 'user', select: 'name' }];
// Lists leave out `route` (hundreds of map points per ride): only the active ride is drawn on a map.
const NO_ROUTE = '-route';

// The ride as its passenger or driver may see it. Only the passenger ever gets the code; the driver must hear it in the car.
const showRide = (filter, role) => Ride.findOne(filter).populate(PEOPLE).select(role === 'passenger' ? '+otp' : '');
// One active ride per person and one rating per side are unique indexes.
const conflict = (message) => (err) => { throw isDuplicate(err) ? new HttpError(409, message) : err; };

router.post('/rides', passenger, async (req, res) => {
  const trip = await readTrip(req.body);
  // `fare`: the price she was shown. The route is planned again here, so if it came out different (e.g. the road
  // router was down for the estimate), she must see the new price before paying it.
  const { tier, fare: quoted } = validate(req.body, { tier: { required: true, oneOf: TIER_IDS }, fare: { required: true, type: 'integer' } });
  const fare = fareFor(tier, trip.km);
  if (quoted !== fare) throw new HttpError(409, `The fare for this trip is now ${inr(fare)} (you were shown ${inr(quoted)}). Please check the new price and book again.`);
  const user = await User.findById(req.auth.id);
  if (user.walletBalance < fare) throw new HttpError(402, `Wallet balance is ${inr(user.walletBalance)}. Top up at least ${inr(fare - user.walletBalance)} to book this ride.`);

  const ride = await bookRide({ ...trip, tier, fare, user: req.auth.id }).catch(conflict('You already have an active ride'));
  res.status(201).json(await showRide({ _id: ride._id }, 'passenger'));
});

router.get('/rides/active', eitherBlockedOk, async (req, res) => {
  res.json(await showRide({ ...ownedBy(req.auth), status: { $in: ACTIVE_STATUSES } }, req.auth.role));
});

router.get('/rides', either, async (req, res) => {
  const rides = await Ride.find({ ...ownedBy(req.auth), status: { $in: PAST_STATUSES } })
    .select(NO_ROUTE).populate(PAST_PEOPLE).sort({ createdAt: -1 }).limit(50).lean();
  const mine = await Rating.find({ ride: { $in: rides.map((r) => r._id) }, ratedBy: req.auth.role }).lean();
  const byRide = new Map(mine.map((r) => [String(r.ride), r.stars]));
  res.json(rides.map((r) => ({ ...r, myRating: byRide.get(String(r._id)) ?? null })));
});

/* ---------- Requests ---------- */

const assertOnline = async (id) => {
  if (!(await Driver.exists({ _id: id, verificationStatus: 'approved', availability: 'online' }))) {
    throw new HttpError(403, 'Go online (approved drivers only) to see and accept ride requests');
  }
};
const openTo = (driverId) => ({ status: 'requested', declinedBy: { $ne: driverId } });

router.get('/driver/requests', driver, async (req, res) => {
  await assertOnline(req.auth.id);
  res.json(await Ride.find(openTo(req.auth.id)).select(NO_ROUTE).populate(PEOPLE).sort({ createdAt: 1 }).limit(20));
});

router.post('/driver/rides/:id/accept', driver, async (req, res) => {
  const id = idParam(req.params.id, 'Ride');
  await assertOnline(req.auth.id);
  const ride = await moveRide({ _id: id, ...openTo(req.auth.id) }, 'driver_assigned', { driver: req.auth.id })
    .catch(conflict('Finish your current ride before accepting another'));
  if (!ride) throw new HttpError(409, 'This ride is no longer available');
  res.json(await showRide({ _id: id }, 'driver'));
});

router.post('/driver/rides/:id/reject', driver, async (req, res) => {
  await Ride.updateOne({ _id: idParam(req.params.id, 'Ride'), status: 'requested' }, { $addToSet: { declinedBy: req.auth.id } });
  res.json({ ok: true });
});

/* ---------- Steps of the trip ---------- */

router.post('/rides/:id/start', driver, async (req, res) => {
  const id = idParam(req.params.id, 'Ride');
  const { otp } = validate(req.body, { otp: { required: true, pattern: /^\d{6}$/ } });
  // A driver rejected after accepting must not pick the passenger up (rejecting also cancels such rides).
  if (!(await Driver.exists({ _id: req.auth.id, verificationStatus: 'approved' }))) {
    throw new HttpError(403, 'Your account is not cleared to drive right now, so this ride cannot start');
  }
  const waiting = { _id: id, driver: req.auth.id, status: 'driver_assigned' };
  // Use up one attempt atomically BEFORE comparing, so parallel guesses can never exceed the cap.
  const ride = await Ride.findOneAndUpdate(
    { ...waiting, otpAttempts: { $lt: MAX_OTP_ATTEMPTS } },
    { $inc: { otpAttempts: 1 } },
    { new: true },
  ).select('+otp +otpAttempts');
  if (!ride && await Ride.exists(waiting)) throw new HttpError(423, 'Too many wrong codes. The passenger must cancel and book again.');
  if (ride && !otpMatches(ride.otp, otp)) {
    const left = MAX_OTP_ATTEMPTS - ride.otpAttempts;
    throw new HttpError(400, left > 0 ? `That code does not match. Ask her to read it again. ${left} attempt${left === 1 ? '' : 's'} left.` : 'That code does not match. No attempts left.');
  }
  if (!ride || !(await moveRide(waiting, 'otp_verified'))) throw new HttpError(409, 'This ride is not waiting for a code');
  res.json(await showRide({ _id: id }, 'driver'));
});

router.post('/rides/:id/status', driverBlockedOk, async (req, res) => {
  const id = idParam(req.params.id, 'Ride');
  const { status } = validate(req.body, { status: { required: true, oneOf: Object.values(NEXT_STATUS) } });
  const from = Object.keys(NEXT_STATUS).find((s) => NEXT_STATUS[s] === status);
  if (!(await moveRide({ _id: id, driver: req.auth.id, status: from }, status))) {
    throw new HttpError(409, `Ride must be "${STATUS_LABEL[from]}" to move to "${STATUS_LABEL[status]}"`);
  }
  res.json(await showRide({ _id: id }, 'driver'));
});

const REASON = { reason: { max: MAX_TEXT.cancelReason } };

router.post('/rides/:id/cancel', eitherBlockedOk, async (req, res) => {
  const id = idParam(req.params.id, 'Ride');
  const { role } = req.auth;
  const { reason } = validate(req.body, REASON);
  const ride = await cancelRide({ _id: id, ...ownedBy(req.auth), status: { $in: CANCELLABLE[role] } }, role, reason);
  if (!ride) throw new HttpError(409, 'This ride can no longer be cancelled');
  res.json(await showRide({ _id: id }, role));
});

// Control-room cancel for a ride nobody else can end (e.g. the driver vanished mid-trip): passengers and drivers
// cannot cancel after the OTP, and the one-active-ride index would otherwise lock both out of new rides.
router.post('/admin/rides/:id/cancel', admin, async (req, res) => {
  const { reason } = validate(req.body, REASON);
  const ride = await cancelRide({ _id: idParam(req.params.id, 'Ride') }, 'admin', reason);
  if (!ride) throw new HttpError(409, 'This ride is no longer active');
  res.json(ride);
});

router.get('/admin/rides', admin, async (req, res) => {
  res.json(await Ride.find({ status: { $in: ACTIVE_STATUSES } }).select(NO_ROUTE)
    .populate([{ path: 'driver', select: 'name phone vehicleModel vehiclePlate rating location' }, { path: 'user', select: 'name phone' }])
    .sort({ createdAt: -1 }).limit(200));
});

/* ---------- Ratings ---------- */

async function ratingsOfDriver(driverId) {
  const rides = await Ride.find({ driver: driverId, status: 'completed' }).distinct('_id');
  return { ride: { $in: rides }, ratedBy: 'passenger' };
}

router.get('/driver/ratings', driver, async (req, res) => {
  res.json(await Rating.find(await ratingsOfDriver(req.auth.id))
    .populate({ path: 'ride', select: 'user pickup drop', populate: { path: 'user', select: 'name' } })
    .sort({ createdAt: -1 }).limit(100));
});

router.post('/rides/:id/rate', either, async (req, res) => {
  const id = idParam(req.params.id, 'Ride');
  const { stars, feedback } = validate(req.body, { stars: { required: true, type: 'integer', range: [1, 5] }, feedback: { max: MAX_TEXT.feedback } });
  const ride = await Ride.findOne({ _id: id, ...ownedBy(req.auth), status: 'completed' });
  if (!ride) throw new HttpError(404, 'Only your completed rides can be rated');
  const rating = await Rating.create({ ride: id, ratedBy: req.auth.role, stars, feedback })
    .catch(conflict('You have already rated this ride'));
  if (req.auth.role === 'passenger') {
    const [{ avg }] = await Rating.aggregate([{ $match: await ratingsOfDriver(ride.driver) }, { $group: { _id: null, avg: { $avg: '$stars' } } }]);
    await Driver.updateOne({ _id: ride.driver }, { rating: Math.round(avg * 10) / 10 });
  }
  res.status(201).json(rating);
});

/* ---------- Masked chat: no phone numbers are exchanged ---------- */

async function chatRide(req) {
  const ride = await Ride.findOne({ _id: idParam(req.params.id, 'Ride'), ...ownedBy(req.auth) });
  if (!ride?.driver) throw new HttpError(404, 'Ride not found');
  return ride;
}

router.get('/rides/:id/messages', eitherBlockedOk, async (req, res) => {
  const ride = await chatRide(req);
  res.json(await RideMessage.find({ ride: ride._id }).sort({ sentAt: 1 }).limit(200));
});

router.post('/rides/:id/messages', eitherBlockedOk, async (req, res) => {
  const ride = await chatRide(req);
  if (!DRIVER_BUSY_STATUSES.includes(ride.status)) throw new HttpError(409, 'Chat is open only during an active trip');
  const { message } = validate(req.body, { message: { required: true, max: MAX_TEXT.chat } });
  const msg = await RideMessage.create({ ride: ride._id, sender: req.auth.role, message });
  emit('passenger', ride.user, 'chat:message', msg);
  emit('driver', ride.driver, 'chat:message', msg);
  res.status(201).json(msg);
});

export default router;
