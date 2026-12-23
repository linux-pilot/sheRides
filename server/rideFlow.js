// The life of a ride. Every booking and status change goes through here, so the timestamps, the money and the messages
// always go with it.
import { ACTIVE_STATUSES, inr, MONITORED_STATUSES, STATUS_LABEL, WAITING_STATUSES } from '../shared/rules.mjs';
import { sendMail } from './mailer.js';
import { Driver, Payment, Ride, User } from './models.js';
import { driverLine, mailContacts, mapLink, notifyUser } from './notify.js';
import { emit, emitRole } from './realtime.js';
import { makeOtp } from './rideRules.js';
import { checkArrival } from './tracking.js';

const PAYMENT_TEXT = {
  success: 'paid from your wallet',
  failed: 'could not be debited — please top up your wallet',
  missing: 'payment is being checked; we will contact you if anything is due',
};
const CANCELLED_TEXT = {
  passenger: () => 'Ride cancelled.',
  driver: () => 'Ride cancelled by the driver. Please book again.',
  admin: ({ reason }) => `Ride cancelled by the SheRides control room${reason ? ` (${reason})` : ''}. Please book again if you still need a ride.`,
};
// What each status means for everyone else.
//   text: the passenger's notification       subject: also emailed to her under this subject (only what is worth an inbox)
//   share: emailed to her emergency contacts when she shares trips       stamp: the ride field that records the time
//   requests: drivers' lists of open requests change
const NEWS = {
  requested: { text: () => 'Ride booked. Looking for a verified woman driver near you.', requests: true },
  driver_assigned: {
    text: (r) => `${r.driver.name} accepted your ride — ${r.driver.vehicleModel}, ${r.driver.vehiclePlate}. Match the plate, get in, then tell her your code.`,
    subject: (r) => `${r.driver.name} accepted your ride`, share: true, requests: true, stamp: 'acceptedAt',
  },
  otp_verified: { text: () => 'Safety OTP verified. Your ride has started.', share: true, stamp: 'startTime' },
  en_route: { text: () => 'You are on the way.' },
  arrived: { text: (r) => `You have arrived at ${r.drop.address}.` },
  completed: {
    text: (r, payment) => `Trip completed. ${inr(r.fare)} ${PAYMENT_TEXT[payment?.status || 'missing']}. Rate your driver in Trips.`,
    subject: () => 'Trip completed', share: true, stamp: 'endTime',
  },
  cancelled: { text: (r) => CANCELLED_TEXT[r.cancel.by](r.cancel), subject: () => 'Ride cancelled', share: true, requests: true, stamp: 'cancel.at' },
};

const shareText = (r, status) => [
  `${r.user.name}'s SheRides trip update: ${STATUS_LABEL[status]}.`,
  `From: ${r.pickup.address}`,
  `To:   ${r.drop.address}`,
  r.driver && driverLine(r.driver),
  `Driver's last known location: ${mapLink(r.driver?.location)}`,
  'You receive this because you are listed as an emergency contact on SheRides.',
].filter(Boolean).join('\n');

// Tells everyone concerned that a ride moved to `status`. Not awaited by callers, so it must not throw. The status is
// passed in because the driver's one "Finish trip" tap makes two changes in a row: by the time the first is read back
// here the ride may already say `completed`, and the receipt and contact emails would go out twice.
async function announce(rideId, status) {
  try {
    const r = await Ride.findById(rideId)
      .populate({ path: 'driver', select: 'name vehicleModel vehiclePlate location' })
      .populate({ path: 'user', select: 'name email emergencyContacts preferences' });
    const news = NEWS[status];
    const event = { id: String(rideId), status };

    emit('passenger', r.user._id, 'ride:update', event);
    emit('driver', r.driver?._id, 'ride:update', event);
    emitRole('admin', 'ride:update', event);
    if (news.requests) emitRole('driver', 'ride:request', event);

    const payment = status === 'completed' ? await Payment.findOne({ ride: rideId, method: 'wallet' }).lean() : null;
    const text = news.text(r, payment);
    await notifyUser(r.user._id, text, { trip: status });

    const { emailUpdates, shareTrips } = r.user.preferences;
    if (emailUpdates && news.subject) await sendMail(r.user.email, `SheRides: ${news.subject(r)}`, text);
    if (shareTrips && news.share) await mailContacts(r.user, `SheRides trip update for ${r.user.name}`, shareText(r, status));
  } catch (err) {
    console.error('[announce]', err);
  }
}

// Auto-debit the fare from the passenger's wallet and credit the driver. The conditional update means the balance
// can never go negative; a failed debit is recorded as a failed payment.
// ponytail: completion, wallet debit, payment record and driver credit are separate writes (standalone Mongo has no
// transactions), so a failure between them is logged with the ride id for a manual check; the trip still ends and
// both sides are told. Upgrade: run Mongo as a replica set and wrap this in session.withTransaction().
async function settleFare(ride) {
  try {
    const { modifiedCount } = await User.updateOne({ _id: ride.user, walletBalance: { $gte: ride.fare } }, { $inc: { walletBalance: -ride.fare } });
    const paid = modifiedCount === 1;
    await Payment.create({ user: ride.user, ride: ride._id, amount: ride.fare, method: 'wallet', status: paid ? 'success' : 'failed' });
    if (paid) await Driver.updateOne({ _id: ride.driver }, { $inc: { walletBalance: ride.fare } });
  } catch (err) {
    console.error(`[settleFare] ride ${ride._id} completed but payment needs a manual check`, err);
  }
}

export async function bookRide(trip) {
  const ride = await Ride.create({ ...trip, otp: makeOtp() });
  announce(ride._id, 'requested');
  return ride;
}

// Moves the ride matching `filter` to `status`, or returns null if there is none. One conditional update, so races have
// one winner. The fare is settled before anyone is told, so the message can say whether it was paid.
export async function moveRide(filter, status, set = {}) {
  const { stamp } = NEWS[status];
  const ride = await Ride.findOneAndUpdate(filter, {
    ...set, status,
    ...(stamp && { [stamp]: new Date() }),
    ...(!MONITORED_STATUSES.includes(status) && { deviated: false, gpsLost: false }),
  }, { new: true });
  if (!ride) return null;
  if (status === 'completed') await settleFare(ride);
  announce(ride._id, status);
  if (status === 'arrived') checkArrival(ride);
  return ride;
}

// Filter for rides that ended, either way, in the last `ms`.
export function endedWithin(ms) {
  const since = { $gte: new Date(Date.now() - ms) };
  return { $or: [{ [NEWS.completed.stamp]: since }, { [NEWS.cancelled.stamp]: since }] };
}

export const cancelRide = (filter, by, reason) => moveRide(
  { status: { $in: ACTIVE_STATUSES }, ...filter },
  'cancelled',
  { 'cancel.by': by, 'cancel.reason': reason },
);

// Someone is blocked or no longer cleared to drive: her ride that has not started is cancelled, so the other side can
// go on at once. A ride already under way continues (admin can cancel it).
export const releaseWaitingRide = (owner, reason) => cancelRide({ ...owner, status: { $in: WAITING_STATUSES } }, 'admin', reason);
