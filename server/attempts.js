// Limits how often something may be tried (sign-ins, password checks, fare checks): `max` times per key in 15 minutes.
// ponytail: in memory, one server process. Upgrade: Redis-backed limiter shared by every API instance.
import { HttpError } from './validation.js';

const WINDOW_MS = 15 * 60_000;
const attempts = new Map(); // key → { n, until }

// Counts one attempt, or throws 429 when none are left. `what` names the attempts in that message.
// Take it BEFORE the work it guards, so parallel tries cannot slip past the cap.
export function takeAttempt(key, max, what) {
  const now = Date.now();
  let a = attempts.get(key);
  if (!a || a.until <= now) {
    a = { n: 0, until: now + WINDOW_MS };
    attempts.set(key, a);
    if (attempts.size > 10_000) for (const [k, v] of attempts) if (v.until <= now) attempts.delete(k);
  }
  if (a.n >= max) throw new HttpError(429, `Too many ${what}. Try again in ${Math.ceil((a.until - now) / 60_000)} minutes.`);
  a.n += 1;
  return { giveBack: () => { a.n -= 1; }, clearAll: () => attempts.delete(key) };
}
