// Who may call a route, and how errors are answered.
import jwt from 'jsonwebtoken';
import { ACCOUNT_MODEL, isDuplicate } from './models.js';
import { HttpError } from './validation.js';

const SECRET = process.env.JWT_SECRET;
if (!SECRET || SECRET.length < 16) throw new Error('JWT_SECRET missing or too short — set it in .env');

export const signToken = (account, role) => jwt.sign({ sub: String(account._id), role }, SECRET, { expiresIn: '7d' });

export const BLOCKED_MESSAGE = 'This account is blocked. Contact support.';

// Returns { id, role } for a valid token, otherwise null.
export function verifyToken(token) {
  try {
    const { sub, role } = jwt.verify(token, SECRET);
    return typeof sub === 'string' && typeof role === 'string' ? { id: sub, role } : null;
  } catch {
    return null;
  }
}

export function authorize(header, roles) {
  const [scheme, token] = (header || '').split(' ');
  if (scheme !== 'Bearer' || !token) throw new HttpError(401, 'Sign in required');
  const auth = verifyToken(token);
  if (!auth) throw new HttpError(401, 'Session expired — sign in again');
  if (!roles.includes(auth.role)) throw new HttpError(403, 'Not allowed for this account type');
  return auth;
}

// requireRole('admin'), requireRole('passenger', 'driver'), or with a trailing { blockedOk: true }.
// A token outlives changes to its account, so the account is re-checked on every request: a deleted account is signed out and
// a blocked one is refused, except on routes marked blockedOk — what safety needs (SOS, finishing a ride under way).
export function requireRole(...args) {
  const { blockedOk = false } = typeof args.at(-1) === 'object' ? args.pop() : {};
  return async (req, res, next) => {
    req.auth = authorize(req.headers.authorization, args);
    const account = await ACCOUNT_MODEL[req.auth.role].findById(req.auth.id).select('status deletedAt').lean();
    if (!account || account.deletedAt) throw new HttpError(401, 'Account no longer exists');
    if (account.status === 'blocked' && !blockedOk) throw new HttpError(403, BLOCKED_MESSAGE);
    next();
  };
}

export function errorHandler(err, req, res, next) {
  if (isDuplicate(err)) {
    const field = Object.keys(err.keyPattern || {})[0] || 'value';
    return res.status(409).json({ error: `That ${field} is already registered` });
  }
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON body' });
  const status = err.status || 500;
  if (status >= 500) console.error(err);
  res.status(status).json({ error: status >= 500 ? 'Something went wrong' : err.message });
}
