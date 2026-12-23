// Watching the car during a ride: live position, leaving the planned route, lost GPS and "arrived" far from the drop.
import { DEVIATION_M, DRIVER_BUSY_STATUSES, hasRoadRoute, MONITORED_STATUSES } from '../shared/rules.mjs';
import { Driver, Ride } from './models.js';
import { notifyUser } from './notify.js';
import { emit, emitRole } from './realtime.js';
import { ARRIVED_MAX_KM, distanceKm, distanceToPathM, GPS_LOST_MS } from './rideRules.js';
import { HttpError, POINT, validate } from './validation.js';

// Tells both people on the ride and the control room.
function emitRide(ride, type, data) {
  emit('passenger', ride.user, type, data);
  emit('driver', ride.driver, type, data);
  emitRole('admin', type, data);
}

async function rideAlert(ride, toPassenger, toOthers, alert = true) {
  emitRide(ride, 'ride:alert', { rideId: String(ride._id), text: toOthers, alert });
  await notifyUser(ride.user, toPassenger, { alert });
}

// Changes a flag on the ride; true for exactly one caller, so a burst of GPS points raises one alert.
const flip = async (filter, set) => (await Ride.updateOne(filter, set)).modifiedCount === 1;

// Route checks rely on the driver's phone, so a driver who blocks location or closes the page would silently switch
// them off: one alert per started ride that has had no position for GPS_LOST_MS.
async function checkLostGps() {
  try {
    const cutoff = new Date(Date.now() - GPS_LOST_MS);
    const waiting = { status: { $in: MONITORED_STATUSES }, gpsLost: { $ne: true }, startTime: { $lt: cutoff } };
    const rides = await Ride.find(waiting).select('user driver');
    const heard = await Driver.find({ _id: { $in: rides.map((r) => r.driver) }, locationAt: { $gte: cutoff } }).distinct('_id');
    for (const ride of rides) {
      if (heard.some((id) => id.equals(ride.driver))) continue;
      if (await flip({ ...waiting, _id: ride._id }, { gpsLost: true })) {
        await rideAlert(ride, 'We lost your car\'s GPS signal, so route alerts are paused. Our control room has been notified. Use SOS if you feel unsafe.',
          'GPS signal lost: the driver\'s phone has stopped sending its location. Route alerts are paused.');
      }
    }
  } catch (err) {
    console.error('[checkLostGps]', err);
  }
}
export const startGpsWatch = () => setInterval(checkLostGps, GPS_LOST_MS / 4);

// The driver decides when a trip has "arrived"; tapped far from the destination (or with no recent GPS to tell), the
// passenger and the control room hear about it. The trip still moves on: GPS can be wrong and must not trap anyone.
export async function checkArrival(ride) {
  try {
    const d = await Driver.findById(ride.driver).select('location locationAt');
    const known = d?.location?.lat != null && Date.now() - d.locationAt < GPS_LOST_MS;
    const km = known ? distanceKm(d.location, ride.drop) : null;
    if (known && km <= ARRIVED_MAX_KM) return;
    const where = known ? `${km} km from the destination` : 'without sending the car\'s location';
    await rideAlert(ride, `Your driver marked the trip as arrived ${where}. If you are not at your destination, use SOS.`,
      `Trip marked as arrived ${where}.`);
  } catch (err) {
    console.error('[checkArrival]', err);
  }
}

// WebSocket `driver:location`
export async function driverLocation(auth, data) {
  if (auth.role !== 'driver') throw new HttpError(403, 'Only drivers send location');
  const loc = validate(data, POINT);
  // A socket opened before she deleted her account must not store her position again.
  await Driver.updateOne({ _id: auth.id, deletedAt: null }, { location: loc, locationAt: new Date() });
  const ride = await Ride.findOne({ driver: auth.id, status: { $in: DRIVER_BUSY_STATUSES } });
  if (!ride) return;

  if (ride.gpsLost && await flip({ _id: ride._id, gpsLost: true }, { gpsLost: false })) {
    await rideAlert(ride, 'Your car\'s GPS signal is back.', 'GPS signal is back.', false);
  }

  const watched = MONITORED_STATUSES.includes(ride.status) && hasRoadRoute(ride);
  const offM = watched ? Math.round(distanceToPathM(loc, ride.route)) : 0;
  const deviated = watched ? offM > DEVIATION_M : ride.deviated;
  const position = { rideId: String(ride._id), ...loc, deviated, offM };
  emit('passenger', ride.user, 'driver:location', position);
  emitRole('admin', 'driver:location', position);

  if (deviated === ride.deviated) return;
  if (!await flip({ _id: ride._id, deviated: !deviated }, deviated ? { deviated, wasDeviated: true } : { deviated })) return;
  emitRide(ride, 'deviation:alert', position);
  await notifyUser(ride.user, deviated
    ? `Route alert: your car is ${offM} m off the planned route. Our control room has been notified. Use SOS if you feel unsafe.`
    : 'Your car is back on the planned route.', { alert: deviated });
}
