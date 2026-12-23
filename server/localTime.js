// Dates and clock times in the service area, whatever time zone the server runs in.
export const TIME_ZONE = 'Asia/Kolkata';
const UTC_OFFSET = '+05:30'; // India has no daylight saving

const YMD = new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' });
const HM = new Intl.DateTimeFormat('en-GB', { timeZone: TIME_ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

export const localDate = (d) => YMD.format(new Date(d)); // 'YYYY-MM-DD'
export const localTime = (d) => HM.format(new Date(d)); // 'HH:MM'
export const localHour = (d) => Number(localTime(d).slice(0, 2));
export const dayStart = (ymd) => new Date(`${ymd}T00:00:00.000${UTC_OFFSET}`);
export const dayEnd = (ymd) => new Date(`${ymd}T23:59:59.999${UTC_OFFSET}`);
