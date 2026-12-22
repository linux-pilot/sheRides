// Email over SMTP (nodemailer). In Docker dev, SMTP points at Mailpit: open http://localhost:8025 to read mail.
// ponytail: no SMTP_HOST → emails are logged instead of sent.
import nodemailer from 'nodemailer';

const { SMTP_HOST, SMTP_PORT = '1025', SMTP_USER, SMTP_PASS, MAIL_FROM = 'SheRides Safety <safety@sherides.test>' } = process.env;
const transport = SMTP_HOST
  ? nodemailer.createTransport({
    host: SMTP_HOST,
    port: Number(SMTP_PORT),
    secure: Number(SMTP_PORT) === 465,
    auth: SMTP_USER ? { user: SMTP_USER, pass: SMTP_PASS } : undefined,
    // An SOS must learn quickly that the mail server is unreachable (the defaults wait minutes).
    connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000,
  })
  : null;

// Mailpit (dev inbox) accepts any address, so demo `.test` emails stay visible there.
const isLocalSmtp = SMTP_HOST === 'mailpit';

// `to`: one address or a list (already validated at the API boundary). Never throws: a mail problem must not break
// a ride or an SOS. Returns true only if the mail server accepted the message for every address.
export async function sendMail(to, subject, text) {
  const valid = [...new Set([].concat(to).filter(Boolean))];
  // `.test` is a reserved, undeliverable domain (RFC 2606) used by the demo accounts: log instead of bouncing.
  const recipients = isLocalSmtp ? valid : valid.filter((a) => !/\.test$/i.test(a));
  const skipped = valid.filter((a) => !recipients.includes(a));
  if (skipped.length) console.log(`[mail skipped: demo address] to=${skipped.join(',')} subject=${subject}`);
  if (!recipients.length) return false;
  if (!transport) {
    console.log(`[mail disabled] to=${recipients.join(',')} subject=${subject}`);
    return false;
  }
  try {
    // Several recipients (emergency contacts) go in Bcc so no contact sees the others' addresses.
    const info = await transport.sendMail({ from: MAIL_FROM, ...(recipients.length > 1 ? { bcc: recipients } : { to: recipients }), subject, text });
    return !skipped.length && !info.rejected?.length;
  } catch (err) {
    console.error('[mail failed]', subject, err.message);
    return false;
  }
}
