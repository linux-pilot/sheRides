// The days a report covers, in the service area's calendar.
import { CHOICES, TIMELINE_INPUTS } from '../../shared/reportFilters.mjs';
import { dayEnd, dayStart, localDate } from '../localTime.js';
import { HttpError, validate } from '../validation.js';

const addDays = (ymd, n) => new Date(Date.parse(ymd) + n * 86_400_000).toISOString().slice(0, 10);
const addMonths = (ym, n) => { const [y, m] = ym.split('-').map(Number); return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7); };
const month = (ym) => [`${ym}-01`, addDays(`${addMonths(ym, 1)}-01`, -1)];
const year = (y) => [`${y}-01-01`, `${y}-12-31`];
const lastMonths = (today, n) => [`${addMonths(today.slice(0, 7), 1 - n)}-01`, today]; // this month and the ones before it

// First and last day of each timeline; null = open-ended.
const DAYS = {
  all: () => [null, null],
  today: (today) => [today, today],
  yesterday: (today) => [addDays(today, -1), addDays(today, -1)],
  '7d': (today) => [addDays(today, -6), today],
  '30d': (today) => [addDays(today, -29), today],
  this_month: (today) => month(today.slice(0, 7)),
  last_month: (today) => month(addMonths(today.slice(0, 7), -1)),
  '3m': (today) => lastMonths(today, 3),
  '6m': (today) => lastMonths(today, 6),
  this_year: (today) => year(today.slice(0, 4)),
  date: (today, typed) => [typed.date, typed.date],
  month: (today, typed) => month(typed.month),
  year: (today, typed) => year(typed.year),
  custom: (today, typed) => [typed.dateFrom ?? null, typed.dateTo ?? null],
};

// new Date() turns 30 February into 2 March, so a real day is one that comes back unchanged.
const realDay = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && addDays(v, 0) === v ? v : null);
const DAY = { format: realDay, hint: 'must be a real date (YYYY-MM-DD)' };
const TYPED = {
  date: { ...DAY, required: true },
  month: { required: true, pattern: /^\d{4}-(0[1-9]|1[0-2])$/, hint: 'must be a month (YYYY-MM)' },
  year: { required: true, pattern: /^\d{4}$/, hint: 'must be a year (YYYY)' },
  dateFrom: DAY,
  dateTo: DAY,
};

// → { start, end, label } for a timeline and what was typed for it; `start` and `end` are moments, or null if open.
export function periodOf(timeline, query, now = new Date()) {
  const typed = validate(query, Object.fromEntries((TIMELINE_INPUTS[timeline] || []).map((name) => [name, TYPED[name]])));
  const [from, to] = DAYS[timeline](localDate(now), typed);
  if (timeline === 'custom' && !from && !to) throw new HttpError(400, 'Give a first or a last day for a custom date range');
  if (from && to && from > to) throw new HttpError(400, 'dateFrom cannot be after dateTo');

  const name = CHOICES.timeline.options[timeline];
  const days = from === to ? from : [from && (to ? from : `from ${from}`), to && `to ${to}`].filter(Boolean).join(' ');
  return { start: from && dayStart(from), end: to && dayEnd(to), label: days ? `${name} (${days})` : name };
}
