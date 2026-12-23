// The server's rules for what people type and upload, as input attributes.
import { MAX_TEXT, NAME_PATTERN, PHONE_HINT, PHONE_PATTERN, UPLOAD_MAX_MB, UPLOAD_MIME } from '../../shared/rules.mjs';

export const NAME_INPUT = { pattern: NAME_PATTERN, title: 'Letters only', maxLength: MAX_TEXT.name };
export const PHONE_INPUT = { type: 'tel', pattern: PHONE_PATTERN, title: PHONE_HINT, placeholder: '98765 43210' };

const MIME = Object.values(UPLOAD_MIME);
export const UPLOAD_ACCEPT = MIME.join(',');
export const UPLOAD_HINT = `JPG/PNG/PDF, max ${UPLOAD_MAX_MB} MB`;
// What is wrong with a chosen file, or ''.
export const uploadError = (file) =>
  (file && (!MIME.includes(file.type) || file.size > UPLOAD_MAX_MB * 1024 * 1024) ? `Upload a JPG, PNG or PDF of ${UPLOAD_MAX_MB} MB or less.` : '');
