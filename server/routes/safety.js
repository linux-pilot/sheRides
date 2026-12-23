// SOS: raising it, telling her people and the control room, and standing it down.
// Admins receive `sos:alert` when an SOS is raised ({ id, status: 'active', name, raisedBy, location }) or resolved
// ({ id, status: 'resolved' }); whoever raised it receives the second one too. The passenger and admins receive `sos:mail` { id, ok, name }: were her contacts emailed?
import { Router } from 'express';
import { ACTIVE_STATUSES, ON_BOARD_STATUSES } from '../../shared/rules.mjs';
import { requireRole } from '../middleware.js';
import { ACCOUNT_MODEL, isDuplicate, ownedBy, OWNER_FIELD, Ride, SosAlert, User } from '../models.js';
import { driverLine, mailContacts, mapLink, notifyUser } from '../notify.js';
import { emit, emitRole } from '../realtime.js';
import { endedWithin } from '../rideFlow.js';
import { HttpError, idParam, POINT, validate } from '../validation.js';

const router = Router();
// Safety never stops at a blocked account.
const raiser = requireRole('passenger', 'driver', { blockedOk: true });
const activeSos = (auth) => ({ ...ownedBy(auth), raisedBy: auth.role, status: 'active' });

// The passenger's contacts and the passenger hear about both kinds of SOS, so the words must say whose it is.
// `her` = the passenger's name, `driver` = the driver's name, `self` = closed by whoever raised it (else the control room).
const WORDS = {
  passenger: {
    raised: {
      subject: (her) => `URGENT: SOS from ${her} on SheRides`,
      text: (her) => `${her} has pressed SOS.`,
      notice: 'SOS sent',
    },
    located: (her) => `from ${her}`,
    closed: {
      subject: (her) => `Update: ${her} is safe`,
      text: (her, self) => `${her}'s SOS has been ${self ? 'stood down — she marked herself safe' : 'resolved by the SheRides control room'}.`,
      notice: (self) => (self ? 'SOS stood down. Glad you are safe.' : 'Your SOS was resolved by the control room.'),
    },
  },
  driver: {
    raised: {
      subject: (her) => `URGENT: SOS on ${her}'s SheRides trip`,
      text: (her, driver) => `${driver}, the driver on ${her}'s trip, has pressed SOS.`,
      notice: 'Your driver raised an SOS',
    },
    located: (her) => `raised by the driver on ${her}'s trip`,
    // Her driver's SOS says nothing about the passenger, who may still need help (or have her own SOS active).
    closed: {
      subject: (her) => `Update: driver's SOS on ${her}'s trip closed`,
      text: (her, self) => `The SOS raised by the driver on ${her}'s trip was closed by ${self ? 'the driver' : 'the SheRides control room'}. This does not confirm that ${her} is safe: please contact her.`,
      notice: (self) => `Your driver's SOS was ${self ? 'closed by the driver' : 'resolved by the control room'}. Use SOS if you feel unsafe.`,
    },
  },
};
const CALL_112 = '\nThe SheRides control room has been alerted. If you cannot reach her, call 112.';

const RECENT_RIDE_MS = 2 * 60 * 60_000;
const FRESH_GPS_MS = 10 * 60_000;
const DRIVER = { path: 'driver', select: 'name vehicleModel vehiclePlate location locationAt' };

// A passenger's SOS must name her driver even if the driver just ended or cancelled the trip (the driver decides when
// a trip is "completed"), so with no driver on an active ride her last ride of the past two hours counts.
async function rideForSos(auth) {
  const active = await Ride.findOne({ ...ownedBy(auth), status: { $in: ACTIVE_STATUSES } }).populate(DRIVER);
  if (active?.driver || auth.role !== 'passenger') return active;
  const recent = await Ride.findOne({ ...ownedBy(auth), driver: { $ne: null }, ...endedWithin(RECENT_RIDE_MS) })
    .sort({ updatedAt: -1 }).populate(DRIVER);
  return recent || active;
}

// The driver's position stands in for a missing one only when it is recent and really is where the person is:
// the driver herself, or a passenger already in the car. Before pickup the car can be kilometres away from her.
function carLocation(role, ride) {
  const d = ride?.driver;
  if (d?.location?.lat == null || !(Date.now() - d.locationAt < FRESH_GPS_MS)) return undefined;
  return role === 'driver' || ON_BOARD_STATUSES.includes(ride.status) ? d.location : undefined;
}

// Emails the contacts and says honestly whether it worked. Not awaited: the reply must not wait on a slow mail server,
// so it must not throw.
async function mailSos(sos, passenger, subject, text) {
  try {
    const ok = await mailContacts(passenger, subject, text);
    await SosAlert.updateOne({ _id: sos._id }, { contactsEmailed: ok });
    const event = { id: String(sos._id), ok, name: passenger.name };
    emit('passenger', passenger._id, 'sos:mail', event);
    emitRole('admin', 'sos:mail', event);
    if (!ok && passenger.emergencyContacts.length) {
      await notifyUser(passenger._id, 'We could not email all of your emergency contacts about the SOS. Call them or 112 now.', { alert: true });
    }
  } catch (err) {
    console.error('[mailSos]', err);
  }
}

router.post('/sos', raiser, async (req, res) => {
  const { role, id } = req.auth;
  // Location is optional: SOS must go out even when the browser cannot locate her.
  const p = validate(req.body, { lat: { ...POINT.lat, required: false }, lng: { ...POINT.lng, required: false } });
  const point = p.lat != null && p.lng != null ? p : null;
  const existing = await SosAlert.findOne(activeSos(req.auth));
  if (existing) return res.json(existing); // a second tap must not spam contacts

  const ride = await rideForSos(req.auth);
  const location = point || carLocation(role, ride);
  let sos;
  try {
    sos = await SosAlert.create({ user: ride?.user, driver: ride?.driver?._id, ...activeSos(req.auth), ride: ride?._id, location });
  } catch (err) {
    if (isDuplicate(err)) return res.json(await SosAlert.findOne(activeSos(req.auth)));
    throw err;
  }

  const { name } = await ACCOUNT_MODEL[role].findById(id);
  emitRole('admin', 'sos:alert', { id: String(sos._id), status: 'active', name, raisedBy: role, location });

  // ponytail: police control room call is mocked; upgrade path is Twilio.
  const passenger = sos.user && (await User.findById(sos.user));
  if (passenger) {
    const { subject, text, notice } = WORDS[role].raised;
    mailSos(sos, passenger, subject(passenger.name), [
      text(passenger.name, name),
      `Location: ${mapLink(location)}`,
      ride ? `${ACTIVE_STATUSES.includes(ride.status) ? 'Trip' : 'Last trip (just ended)'}: ${ride.pickup.address} → ${ride.drop.address}` : 'Not on a SheRides trip right now.',
      ride?.driver && driverLine(ride.driver),
      CALL_112,
    ].filter(Boolean).join('\n'));
    const contacts = passenger.emergencyContacts.length ? 'Your emergency contacts are being emailed.' : 'You have no emergency contacts saved: call 112 if you are in danger.';
    await notifyUser(passenger._id, `${notice}. The SheRides control room has been alerted. ${contacts}`);
  }
  res.status(201).json(sos);
});

router.get('/sos/active', raiser, async (req, res) => {
  res.json(await SosAlert.findOne(activeSos(req.auth)));
});

router.post('/sos/:id/resolve', requireRole('passenger', 'driver', 'admin', { blockedOk: true }), async (req, res) => {
  const self = req.auth.role !== 'admin';
  const filter = { _id: idParam(req.params.id, 'SOS'), ...(self ? activeSos(req.auth) : { status: 'active' }) };
  const sos = await SosAlert.findOneAndUpdate(filter, { status: 'resolved', resolvedAt: new Date() }, { new: true });
  if (!sos) throw new HttpError(404, 'No active SOS to resolve');
  const event = { id: String(sos._id), status: 'resolved' };
  emit(sos.raisedBy, sos[OWNER_FIELD[sos.raisedBy]], 'sos:alert', event);
  emitRole('admin', 'sos:alert', event);

  const passenger = sos.user && (await User.findById(sos.user));
  if (passenger) {
    const { subject, text, notice } = WORDS[sos.raisedBy].closed;
    mailContacts(passenger, subject(passenger.name), text(passenger.name, self));
    await notifyUser(passenger._id, notice(self));
  }
  res.json(sos);
});

router.get('/admin/sos', requireRole('admin'), async (req, res) => {
  const { status = 'all' } = validate(req.query, { status: { oneOf: ['active', 'resolved', 'all'] } });
  res.json(await SosAlert.find(status === 'all' ? {} : { status })
    .populate([{ path: 'user', select: 'name phone' }, { path: 'driver', select: 'name vehicleModel vehiclePlate phone' }, { path: 'ride', select: 'pickup drop status' }])
    .sort({ status: 1, triggeredAt: -1 }).limit(200));
});

// WebSocket `sos:location`: keep the active SOS's location current for the control room. If the SOS went out without
// a location (browser too slow, not on a ride), the first fix is also emailed to the passenger's emergency contacts.
export async function sosLocation(auth, data) {
  if (!WORDS[auth.role]) throw new HttpError(403, 'Only passengers and drivers raise SOS');
  const location = validate(data, POINT);
  // Returns the alert as it was BEFORE this update, so exactly one update sees "no location yet".
  const before = await SosAlert.findOneAndUpdate(activeSos(auth), { location });
  if (!before) return;
  emitRole('admin', 'sos:location', { id: String(before._id), location });
  const passenger = before.location?.lat == null && before.user && (await User.findById(before.user));
  if (passenger) {
    mailContacts(passenger, `URGENT: location for ${passenger.name}'s SOS`, [
      `The SOS ${WORDS[auth.role].located(passenger.name)} is still active. The location is now known:`,
      mapLink(location),
      CALL_112,
    ].join('\n'));
  }
}

export default router;
