// Drivers: KYC documents, availability and earnings; admin approval, document review and blocking.
import { Router } from 'express';
import { DOC_TYPES, DRIVER_BUSY_STATUSES, LICENCE, REVIEW_STATUS } from '../../shared/rules.mjs';
import { localDate, TIME_ZONE } from '../localTime.js';
import { requireRole } from '../middleware.js';
import { ACCOUNT_STATUS, AVAILABILITY, Driver, Ride } from '../models.js';
import { emit, emitRole } from '../realtime.js';
import { releaseWaitingRide } from '../rideFlow.js';
import { receiveFile, removeUpload, saveUpload, sendUpload } from '../uploads.js';
import { HttpError, idParam, validate } from '../validation.js';

const router = Router();
const driver = requireRole('driver');
const admin = requireRole('admin');
const DECISIONS = REVIEW_STATUS.filter((s) => s !== 'pending');

const driversChanged = (d) => emitRole('admin', 'drivers:changed', { id: String(d._id) });

router.post('/driver/documents', driver, receiveFile, async (req, res) => {
  const { type } = validate(req.body, { type: { required: true, oneOf: DOC_TYPES } });
  const me = await Driver.findById(req.auth.id);
  // An approved driver replacing her driving licence is driving on a document nobody has reviewed: she goes offline
  // and back into the review queue. Not mid-ride, where it would strand a passenger.
  const recheck = type === LICENCE && me.verificationStatus === 'approved';
  if (recheck && (await Ride.exists({ driver: me._id, status: { $in: DRIVER_BUSY_STATUSES } }))) {
    throw new HttpError(409, 'Finish your current trip before replacing your driving licence');
  }

  const name = await saveUpload(req.file);
  const old = me.documents.find((d) => d.type === type);
  const oldPath = old?.path;
  if (old) Object.assign(old, { path: name, status: 'pending' });
  else me.documents.push({ type, path: name, status: 'pending' });
  if (type === LICENCE) me.licensePhoto = name;
  if (me.verificationStatus === 'rejected') me.verificationStatus = 'pending';
  if (recheck) Object.assign(me, { verificationStatus: 'pending', availability: 'offline' });

  try {
    await me.save();
  } catch (err) {
    await removeUpload(name);
    throw err;
  }
  await removeUpload(oldPath);
  driversChanged(me);
  res.status(201).json(me);
});

router.put('/driver/availability', driver, async (req, res) => {
  const { availability } = validate(req.body, { availability: { required: true, oneOf: AVAILABILITY } });
  const filter = availability === 'online' ? { _id: req.auth.id, verificationStatus: 'approved' } : { _id: req.auth.id };
  const { matchedCount } = await Driver.updateOne(filter, { availability });
  if (!matchedCount) throw new HttpError(403, 'Your account must be approved by an admin before you can go online');
  res.json({ availability });
});

router.get('/driver/earnings', driver, async (req, res) => {
  const rides = await Ride.find({ driver: req.auth.id, status: 'completed' }).select('fare endTime').lean();
  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(Date.now() - (6 - i) * 86400000);
    return { key: localDate(d), day: d.toLocaleDateString('en-IN', { weekday: 'short', timeZone: TIME_ZONE }), amount: 0, trips: 0 };
  });
  const byKey = new Map(days.map((d) => [d.key, d]));
  let weekTrips = 0;
  for (const r of rides) {
    const d = byKey.get(localDate(r.endTime));
    if (d) { d.amount += r.fare; d.trips += 1; weekTrips += 1; }
  }
  const me = await Driver.findById(req.auth.id).select('walletBalance');
  res.json({
    today: days[6].amount,
    todayTrips: days[6].trips,
    week: days.reduce((s, d) => s + d.amount, 0),
    weekTrips,
    totalTrips: rides.length,
    walletBalance: me.walletBalance,
    daily: days.map(({ day, amount }) => ({ day, amount })),
  });
});

router.get('/files/:name', requireRole('driver', 'admin'), async (req, res) => {
  const { name } = req.params;
  if (req.auth.role === 'driver' && !(await Driver.exists({ _id: req.auth.id, 'documents.path': name }))) {
    throw new HttpError(404, 'File not found');
  }
  sendUpload(res, name);
});

router.get('/admin/drivers', admin, async (req, res) => {
  const { status = 'pending' } = validate(req.query, { status: { oneOf: [...REVIEW_STATUS, 'all'] } });
  res.json(await Driver.find({ deletedAt: null, ...(status === 'all' ? {} : { verificationStatus: status }) }).sort({ createdAt: -1 }).limit(200));
});

// After any admin decision: if she may no longer drive, the ride she accepted is cancelled (one under way continues, for the
// passenger's safety); then she and the control room are told.
async function adminDecided(d) {
  if (d.verificationStatus !== 'approved' || d.status === 'blocked') await releaseWaitingRide({ driver: d._id }, 'your driver is no longer available');
  emit('driver', d._id, 'driver:update', { verificationStatus: d.verificationStatus, status: d.status });
  driversChanged(d);
}

// Approving the driver approves every document on file (including ones rejected earlier), so the account and its
// documents never disagree; it needs a driving licence on file, and the files must still be the ones the admin was
// shown. Rejecting the driver rejects the documents still awaiting review and takes her offline.
router.put('/admin/drivers/:id', admin, async (req, res) => {
  const id = idParam(req.params.id, 'Driver');
  const { verificationStatus: status } = validate(req.body, { verificationStatus: { required: true, oneOf: DECISIONS } });
  const approve = status === 'approved';
  const seen = req.body.documents;
  if (approve && !(Array.isArray(seen) && seen.every((p) => typeof p === 'string'))) throw new HttpError(400, 'documents must list the files you reviewed');
  const d = approve
    ? await Driver.findOneAndUpdate({ _id: id, 'documents.type': LICENCE, 'documents.path': { $all: seen }, documents: { $size: seen.length } }, { $set: { verificationStatus: status, 'documents.$[].status': 'approved' } }, { new: true })
    : await Driver.findOneAndUpdate({ _id: id }, { $set: { verificationStatus: status, availability: 'offline', 'documents.$[d].status': 'rejected' } }, { new: true, arrayFilters: [{ 'd.status': 'pending' }] });
  if (!d) {
    if (await Driver.exists({ _id: id, 'documents.type': LICENCE })) throw new HttpError(409, 'The driver just changed her documents. Review them again.');
    if (await Driver.exists({ _id: id })) throw new HttpError(409, 'Cannot approve: no driving licence uploaded yet');
    throw new HttpError(404, 'Driver not found');
  }
  await adminDecided(d);
  res.json(d);
});

// Review one document. A rejected driving licence means she cannot drive: the account is rejected and taken offline
// until she uploads a new one (re-uploading puts her back in the review queue).
router.put('/admin/drivers/:id/documents/:docId', admin, async (req, res) => {
  const id = idParam(req.params.id, 'Driver');
  const docId = idParam(req.params.docId, 'Document');
  const { status } = validate(req.body, { status: { required: true, oneOf: DECISIONS } });
  const doc = (await Driver.findOne({ _id: id, 'documents._id': docId }).select('documents'))?.documents.id(docId);
  if (!doc) throw new HttpError(404, 'Document not found');
  const licenceRejected = status === 'rejected' && doc.type === LICENCE;
  const d = await Driver.findOneAndUpdate(
    // Same document id and file as when we looked: a re-upload in between is not overwritten by a stale decision.
    { _id: id, documents: { $elemMatch: { _id: doc._id, path: doc.path } } },
    { $set: { 'documents.$.status': status, ...(licenceRejected ? { verificationStatus: 'rejected', availability: 'offline' } : {}) } },
    { new: true },
  );
  if (!d) throw new HttpError(409, 'The driver just uploaded a new version of this document. Review it again.');
  await adminDecided(d);
  res.json(d);
});

router.put('/admin/drivers/:id/status', admin, async (req, res) => {
  const id = idParam(req.params.id, 'Driver');
  const { status } = validate(req.body, { status: { required: true, oneOf: ACCOUNT_STATUS } });
  const d = await Driver.findByIdAndUpdate(id, { status, ...(status === 'blocked' ? { availability: 'offline' } : {}) }, { new: true });
  if (!d) throw new HttpError(404, 'Driver not found');
  await adminDecided(d);
  res.json(d);
});

export default router;
