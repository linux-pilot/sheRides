// Ways to reach a passenger and her people: in-app notifications and email.
import { mapUrl } from '../shared/rules.mjs';
import { sendMail } from './mailer.js';
import { Notification } from './models.js';
import { emit } from './realtime.js';

export const mapLink = (p) => (p?.lat != null ? mapUrl(p) : 'not available yet');
export const driverLine = (d) => `Driver: ${d.name} · ${d.vehicleModel} · ${d.vehiclePlate}`;

// Email a passenger's emergency contacts. Never throws; true only if all of them were emailed.
export const mailContacts = (user, subject, text) => sendMail(user.emergencyContacts.map((c) => c.email), subject, text);

// `alert` marks it urgent. `trip` is the new ride status when that is the news: the Ride screen already shows it.
export async function notifyUser(userId, message, { alert = false, trip } = {}) {
  const n = await Notification.create({ user: userId, message });
  emit('passenger', userId, 'notification', { ...n.toObject(), alert, trip });
}
