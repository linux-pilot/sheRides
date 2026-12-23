// Registering and signing in. Admin and support accounts are never self-registered; they come from seed.js.
import { Router } from 'express';
import bcrypt from 'bcrypt';
import { MAX_TEXT, PASSWORD_MIN } from '../../shared/rules.mjs';
import { takeAttempt } from '../attempts.js';
import { BLOCKED_MESSAGE, requireRole, signToken } from '../middleware.js';
import { ACCOUNT_MODEL, hashPassword, ROLES } from '../models.js';
import { emitRole } from '../realtime.js';
import { FIELD, HttpError, required, validate } from '../validation.js';

const router = Router();
// Compared against when the email is unknown, so a miss costs the same time as a wrong password.
const DUMMY_HASH = await hashPassword('not-a-real-password');

const passengerFields = {
  name: required(FIELD.name),
  email: required(FIELD.email),
  phone: required(FIELD.phone),
  password: { required: true, min: PASSWORD_MIN, max: MAX_TEXT.password },
  gender: { required: true, oneOf: ['female'] }, // women-only platform
};
const REGISTER_FIELDS = {
  passenger: passengerFields,
  // drivers has no gender column in the data dictionary: checked here, dropped by the schema.
  driver: {
    ...passengerFields,
    licenseNumber: required(FIELD.licenseNumber),
    vehicleModel: { required: true, max: MAX_TEXT.vehicleModel },
    vehiclePlate: required(FIELD.vehiclePlate),
  },
};

router.post('/auth/register/:role', async (req, res) => {
  const { role } = req.params;
  if (!Object.hasOwn(REGISTER_FIELDS, role)) throw new HttpError(404, 'Unknown account type');
  const data = validate(req.body, REGISTER_FIELDS[role]);
  data.password = await hashPassword(data.password);
  const account = await ACCOUNT_MODEL[role].create(data);
  if (role === 'driver') emitRole('admin', 'drivers:changed', { id: account._id });
  res.status(201).json({ token: signToken(account, role), role, user: account });
});

// Failed sign-ins are capped per account AND client address, so a stranger's wrong guesses do not lock the real owner
// (e.g. the control-room admin) out. The address comes from X-Forwarded-For (set by the site's /api proxy), which a
// client calling the API directly can fake, so a higher account-wide ceiling still stops guessing from many addresses.
const MAX_FAILS = 10;
const MAX_ACCOUNT_FAILS = 100;

router.post('/auth/login/:role', async (req, res) => {
  const { role } = req.params;
  if (!ROLES.includes(role)) throw new HttpError(404, 'Unknown account type');
  const { email, password } = validate(req.body, {
    email: required(FIELD.email),
    password: { required: true, max: MAX_TEXT.password },
  });

  const fromHere = takeAttempt(`${role}:${email}|${req.ip}`, MAX_FAILS, 'failed sign-ins');
  const fromAnywhere = takeAttempt(`${role}:${email}`, MAX_ACCOUNT_FAILS, 'failed sign-ins');
  const account = await ACCOUNT_MODEL[role].findOne({ email }).select('+password');
  const ok = await bcrypt.compare(password, account?.password || DUMMY_HASH);
  if (!account || !ok) throw new HttpError(401, 'Wrong email or password');
  fromHere.clearAll();
  fromAnywhere.giveBack();
  if (account.status === 'blocked') throw new HttpError(403, BLOCKED_MESSAGE);

  res.json({ token: signToken(account, role), role, user: account });
});

router.get('/me', requireRole(...ROLES, { blockedOk: true }), async (req, res) => {
  const { id, role } = req.auth;
  res.json({ role, user: await ACCOUNT_MODEL[role].findById(id) });
});

export default router;
