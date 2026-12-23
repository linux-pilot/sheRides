// Checking what callers send: the error format, field rules and the tiny schema check.
import mongoose from 'mongoose';
import { MAX_TEXT, NAME_PATTERN, PHONE_PATTERN, PHONE_HINT } from '../shared/rules.mjs';

export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export function idParam(value, what) {
  if (!mongoose.isValidObjectId(value)) throw new HttpError(404, `${what} not found`);
  return value;
}

// Returns the cleaned values or throws 400 listing every problem. `path` prefixes field names for nested objects
// ("pickup.lat is required").
// rules: { field: { required, type: 'string'|'email'|'number'|'integer'|'boolean', min, max, oneOf, pattern, format, hint, range: [lo, hi] } }
// `format` returns the value in its one stored spelling, or null if it is not valid; `hint` is the error shown.
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export function validate(body, rules, path = '') {
  const out = {};
  const errors = [];
  for (const [key, r] of Object.entries(rules)) {
    const field = path + key;
    let v = body?.[key];
    if (typeof v === 'string') v = v.trim();
    if (v === undefined || v === null || v === '') {
      if (r.required) errors.push(`${field} is required`);
      continue;
    }
    if (r.type === 'boolean') {
      if (typeof v !== 'boolean') errors.push(`${field} must be true or false`);
      else out[key] = v;
      continue;
    }
    if (r.type === 'number' || r.type === 'integer') {
      if (typeof v !== 'number' || !Number.isFinite(v)) errors.push(`${field} must be a number`);
      else if (r.type === 'integer' && !Number.isInteger(v)) errors.push(`${field} must be a whole number`);
      else if (r.range && (v < r.range[0] || v > r.range[1])) errors.push(`${field} is out of range`);
      else out[key] = v;
      continue;
    }
    if (typeof v !== 'string') { errors.push(`${field} must be text`); continue; }
    if (r.min && v.length < r.min) errors.push(`${field} must be at least ${r.min} characters`);
    if (v.length > (r.max || 200)) errors.push(`${field} is too long`);
    if (r.type === 'email' && !EMAIL.test(v)) errors.push(`${field} must be a valid email`);
    if (r.format) v = r.format(v);
    if (v === null || (r.pattern && !r.pattern.test(v))) errors.push(`${field} ${r.hint || 'is invalid'}`);
    if (r.oneOf && !r.oneOf.includes(v)) errors.push(`${field} must be one of: ${r.oneOf.join(', ')}`);
    out[key] = r.type === 'email' ? v.toLowerCase() : v;
  }
  if (errors.length) throw new HttpError(400, errors.join('; '));
  return out;
}

// Indian formats, checked for shape only: nobody is called and no register is looked up.
// "98765 43210", "+919876543210", "098765 43210" → "+91 98765 43210"; null for 12345…, 99999 99999 or a wrong length.
const MOBILE = new RegExp(`^${PHONE_PATTERN}$`);
function indianMobile(v) {
  const digits = v.replace(/[\s-]/g, '');
  const n = digits.slice(-10);
  return MOBILE.test(digits) && !/(\d)\1{6}/.test(n) ? `+91 ${n.slice(0, 5)} ${n.slice(5)}` : null;
}
// One spelling per plate so the unique index catches "GJ01MX4821" vs "gj 01 mx 4821" → "GJ 01 MX 4821".
export const canonicalPlate = (v) => (typeof v === 'string'
  ? v.replace(/[\s-]+/g, '').toUpperCase().replace(/([A-Z])(?=\d)/g, '$1 ').replace(/(\d)(?=[A-Z])/g, '$1 ')
  : v);
const STATE = '(?:AN|AP|AR|AS|BR|CG|CH|DD|DL|DN|GA|GJ|HP|HR|JH|JK|KA|KL|LA|LD|MH|ML|MN|MP|MZ|NL|OD|OR|PB|PY|RJ|SK|TG|TN|TR|TS|UA|UK|UP|WB)';
const PLATE = new RegExp(`^(?:${STATE} \\d{1,2} [A-Z]{1,3} \\d{4}|\\d{2} BH \\d{4} [A-Z]{1,2})$`);
const LICENCE_NO = new RegExp(`^(${STATE}\\d{2})((?:19|20)\\d{2}\\d{7})$`);

export const FIELD = {
  name: { max: MAX_TEXT.name, pattern: new RegExp(`^${NAME_PATTERN}$`, 'u'), hint: 'must be a real name: letters only' },
  email: { type: 'email', max: MAX_TEXT.email },
  phone: { format: indianMobile, hint: `must be a ${PHONE_HINT}` },
  vehiclePlate: { format: canonicalPlate, pattern: PLATE, hint: 'must look like GJ 01 AB 1234' },
  licenseNumber: { format: (v) => v.replace(/[\s-]/g, '').toUpperCase().match(LICENCE_NO)?.slice(1).join(' ') ?? null, hint: 'must look like GJ01 20190012345' },
};
export const required = (rule) => ({ ...rule, required: true });

export const POINT = {
  lat: { required: true, type: 'number', range: [-90, 90] },
  lng: { required: true, type: 'number', range: [-180, 180] },
};
