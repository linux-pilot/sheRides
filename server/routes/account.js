// Accounts: own profile, contacts, places, wallet, notifications; admin list and block.
//   PUT    /me                       passenger          { name?, phone?, preferences? };  driver { phone? }
//   DELETE /me           { password } passenger|driver  delete her account (personal details wiped, trip records kept)
//   POST   /me/contacts              passenger          { name, relation, phone, email }  (max 5)
//   DELETE /me/contacts/:cid         passenger
//   POST   /me/addresses             passenger          { label, address, lat, lng }      (max 10)
//   DELETE /me/addresses/:aid        passenger
//   GET    /me/stats                 passenger          dashboard numbers
//   GET    /wallet                   passenger          { balance, payments }
//   POST   /wallet       { amount }  passenger          mock top-up (₹50–₹10,000)
//   GET    /notifications            passenger
//   PUT    /notifications/read       passenger
//   GET    /admin/users              admin              passengers + completed ride counts
//   PUT    /admin/users/:id          admin              { status: active|blocked }; blocking cancels a ride not yet started
import { Router } from 'express';
import bcrypt from 'bcrypt';
import { ACCOUNT_MODEL, ACCOUNT_STATUS, Complaint, Notification, OWNER_FIELD, Payment, Ride, SosAlert, User } from '../models.js';
import { FIELD, HttpError, idParam, POINT, required, requireRole, validate } from '../middleware.js';
import { inr, notifyUser } from '../notify.js';
import { releaseBookedRide } from './rides.js';
import { takeAttempt } from './auth.js';
import { removeUpload } from '../uploads.js';
import { ACTIVE_STATUSES } from '../rideRules.js';

const router = Router();
const passenger = requireRole('passenger');
const admin = requireRole('admin');
const MAX_CONTACTS = 5;
const MAX_ADDRESSES = 10;

// A driver's name was checked against her licence at approval and is what passengers are shown, so she cannot change it.
// Blocked accounts may still edit their profile (e.g. switch trip sharing on during a ride).
router.put('/me', requireRole('passenger', 'driver', { blockedOk: true }), async (req, res) => {
  const update = validate(req.body, req.auth.role === 'driver' ? { phone: FIELD.phone } : { name: FIELD.name, phone: FIELD.phone });
  if (req.auth.role === 'passenger' && req.body?.preferences !== undefined) {
    const prefs = validate(req.body.preferences, { shareTrips: { type: 'boolean' }, emailUpdates: { type: 'boolean' } }, 'preferences.');
    for (const [k, v] of Object.entries(prefs)) update[`preferences.${k}`] = v;
  }
  const doc = await ACCOUNT_MODEL[req.auth.role].findByIdAndUpdate(req.auth.id, { $set: update }, { new: true, runValidators: true });
  res.json({ role: req.auth.role, user: doc });
});

// Deleting an account. Rides, payments, SOS alerts and complaints still point at her and are needed by the other side and
// the control room, so the row stays without anything that identifies her. Her email (and plate) are freed, so she can
// register again. Not for a blocked account, which could otherwise sign up again at once.
const WIPE = {
  passenger: () => ({
    $set: { name: 'Deleted user', emergencyContacts: [], savedAddresses: [], preferences: { shareTrips: false, emailUpdates: false } },
    $unset: { profilePhoto: '' },
  }),
  driver: (id) => ({
    // The plate is unique and shown with her past trips: a reference number from her id takes its place.
    $set: {
      name: 'Deleted driver', licenseNumber: '', vehicleModel: '—', vehiclePlate: `REF ${parseInt(id.slice(-8), 16)}`,
      documents: [], availability: 'offline', verificationStatus: 'rejected',
    },
    $unset: { licensePhoto: '', location: '', locationAt: '' },
  }),
};
const DRIVER_WAIT_MS = 24 * 60 * 60_000;

// A driver must not vanish before a passenger can report her: she waits 24 hours after her last trip, and until every
// SOS and complaint on her trips is closed. The refusal does not say which, so it never reveals that she was reported.
async function assertDriverMayLeave(id) {
  const since = { $gte: new Date(Date.now() - DRIVER_WAIT_MS) };
  if (await Ride.exists({ driver: id, $or: [{ endTime: since }, { 'cancel.at': since }] })) {
    throw new HttpError(409, 'You can delete your account 24 hours after your last trip');
  }
  const rides = await Ride.find({ driver: id }).distinct('_id');
  if (await SosAlert.exists({ driver: id, status: 'active' }) || await Complaint.exists({ ride: { $in: rides }, status: { $ne: 'resolved' } })) {
    throw new HttpError(409, 'Your account cannot be deleted right now. Please raise a ticket in Support');
  }
}

router.delete('/me', requireRole('passenger', 'driver'), async (req, res) => {
  const { id, role } = req.auth;
  const Account = ACCOUNT_MODEL[role];
  const { password } = validate(req.body, { password: { required: true, max: 72 } });
  takeAttempt(`delete:${id}`); // a stolen session must not be able to guess the password
  const account = await Account.findById(id).select('+password');
  // 403, not 401: the site signs out on 401.
  if (!(await bcrypt.compare(password, account.password))) throw new HttpError(403, 'Wrong password');
  if (await Ride.exists({ [OWNER_FIELD[role]]: id, status: { $in: ACTIVE_STATUSES } })) throw new HttpError(409, 'Finish or cancel your current ride first');
  if (role === 'driver') await assertDriverMayLeave(id);
  else if (await SosAlert.exists({ user: id, status: 'active' })) throw new HttpError(409, 'You have an active SOS. Close it first');

  const { $set, $unset } = WIPE[role](id);
  await Account.updateOne({ _id: id }, {
    $set: { ...$set, email: `deleted-${id}@sherides.test`, phone: '', password: '-', walletBalance: 0, deletedAt: new Date() }, $unset,
  });
  if (role === 'driver') await Promise.all(account.documents.map((d) => removeUpload(d.path)));
  else await Notification.deleteMany({ user: id });
  res.json({ ok: true });
});

router.post('/me/contacts', passenger, async (req, res) => {
  const c = validate(req.body, {
    name: { ...required(FIELD.name), max: 60 }, relation: { ...required(FIELD.name), max: 30, hint: 'must be letters only' },
    phone: required(FIELD.phone), email: required(FIELD.email),
  });
  // ponytail: the address is not verified, so trip and SOS emails go to whoever she types (at most MAX_CONTACTS).
  // Upgrade: email a confirmation link and send trip updates only to confirmed contacts (SOS should still go to all).
  // Capacity check and insert in one atomic update.
  const doc = await User.findOneAndUpdate(
    { _id: req.auth.id, [`emergencyContacts.${MAX_CONTACTS - 1}`]: { $exists: false }, 'emergencyContacts.email': { $ne: c.email } },
    { $push: { emergencyContacts: c } }, { new: true },
  );
  if (!doc) {
    const dup = await User.exists({ _id: req.auth.id, 'emergencyContacts.email': c.email });
    throw new HttpError(409, dup ? 'That contact is already saved' : `You can save up to ${MAX_CONTACTS} emergency contacts`);
  }
  res.status(201).json({ role: 'passenger', user: doc });
});

router.delete('/me/contacts/:cid', passenger, async (req, res) => {
  const doc = await User.findByIdAndUpdate(req.auth.id, { $pull: { emergencyContacts: { _id: idParam(req.params.cid, 'Contact') } } }, { new: true });
  res.json({ role: 'passenger', user: doc });
});

router.post('/me/addresses', passenger, async (req, res) => {
  const a = validate(req.body, { label: { required: true, max: 30 }, address: { required: true, max: 200 }, ...POINT });
  const doc = await User.findOneAndUpdate(
    { _id: req.auth.id, [`savedAddresses.${MAX_ADDRESSES - 1}`]: { $exists: false } },
    { $push: { savedAddresses: a } }, { new: true },
  );
  if (!doc) throw new HttpError(409, `You can save up to ${MAX_ADDRESSES} places`);
  res.status(201).json({ role: 'passenger', user: doc });
});

router.delete('/me/addresses/:aid', passenger, async (req, res) => {
  const doc = await User.findByIdAndUpdate(req.auth.id, { $pull: { savedAddresses: { _id: idParam(req.params.aid, 'Place') } } }, { new: true });
  res.json({ role: 'passenger', user: doc });
});

// Safety score = share of completed rides with no SOS.
router.get('/me/stats', passenger, async (req, res) => {
  const user = req.auth.id;
  const completed = await Ride.find({ user, status: 'completed' }).select('_id').lean();
  const accepted = await Ride.find({ user, acceptedAt: { $exists: true } }).select('acceptedAt createdAt').lean();
  const sosRides = await SosAlert.distinct('ride', { user, ride: { $in: completed.map((r) => r._id) } });
  const waits = accepted.map((r) => (r.acceptedAt - r.createdAt) / 60000);
  res.json({
    ridesCompleted: completed.length,
    safetyScore: completed.length ? Math.round(((completed.length - sosRides.length) / completed.length) * 100) : 100,
    avgWaitMin: waits.length ? Math.round((waits.reduce((a, b) => a + b, 0) / waits.length) * 10) / 10 : null,
  });
});

router.get('/wallet', passenger, async (req, res) => {
  const user = await User.findById(req.auth.id);
  const payments = await Payment.find({ user: req.auth.id }).sort({ createdAt: -1 }).limit(50);
  res.json({ balance: user.walletBalance, payments });
});

// ponytail: mock top-up — money appears instantly. Upgrade: Razorpay order + webhook-verified capture.
router.post('/wallet', passenger, async (req, res) => {
  const { amount } = validate(req.body, { amount: { required: true, type: 'integer', range: [50, 10000] } });
  const user = await User.findByIdAndUpdate(req.auth.id, { $inc: { walletBalance: amount } }, { new: true });
  const payment = await Payment.create({ user: req.auth.id, amount, method: 'topup', status: 'success' });
  await notifyUser(req.auth.id, `${inr(amount)} added to your wallet.`);
  res.status(201).json({ balance: user.walletBalance, payment });
});

router.get('/notifications', passenger, async (req, res) => {
  res.json(await Notification.find({ user: req.auth.id }).sort({ createdAt: -1 }).limit(50));
});

router.put('/notifications/read', passenger, async (req, res) => {
  await Notification.updateMany({ user: req.auth.id, isRead: false }, { isRead: true });
  res.json({ ok: true });
});

router.get('/admin/users', admin, async (req, res) => {
  const users = await User.find({ deletedAt: null }).select('name email phone status walletBalance createdAt').sort({ createdAt: -1 }).limit(500).lean();
  const counts = await Ride.aggregate([{ $match: { status: 'completed' } }, { $group: { _id: '$user', n: { $sum: 1 } } }]);
  const byUser = new Map(counts.map((c) => [String(c._id), c.n]));
  res.json(users.map((u) => ({ ...u, rides: byUser.get(String(u._id)) || 0 })));
});

router.put('/admin/users/:id', admin, async (req, res) => {
  const { status } = validate(req.body, { status: { required: true, oneOf: ACCOUNT_STATUS } });
  const user = await User.findByIdAndUpdate(idParam(req.params.id, 'User'), { status }, { new: true }).select('name email phone status walletBalance');
  if (!user) throw new HttpError(404, 'User not found');
  if (status === 'blocked') await releaseBookedRide(user._id);
  res.json(user);
});

export default router;
