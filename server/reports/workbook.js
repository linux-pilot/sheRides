// The Excel file: a summary sheet and one sheet per kind of record.
import ExcelJS from 'exceljs';
import { SHEETS, sheetsOf } from '../../shared/reportFilters.mjs';
import { STATUS_LABEL, TIER_NAME } from '../../shared/rules.mjs';
import { localDate, localTime } from '../localTime.js';

const dateTime = (d) => (d ? `${localDate(d)} ${localTime(d)}` : '');
const route = (ride, none) => (ride ? `${ride.pickup.address} → ${ride.drop.address}` : none);
const id = (header) => ({ header, value: (x) => String(x._id), total: () => 'TOTAL' });
const count = (header, value, noun) => ({ header, value, total: (rows) => `${rows.length} ${noun}` });
const summed = (header, value, extra) => ({ header, value, total: (rows) => Math.round(rows.reduce((t, x) => t + (value(x) || 0), 0) * 10) / 10, ...extra });
const money = { money: true };
const wrap = { wrap: true };

// Each sheet's columns, left to right. `total` fills the bottom row; a sheet with none has no such row.
const COLUMNS = {
  rides: [
    id('Ride ID'),
    { header: 'Date (IST)', value: (r) => localDate(r.createdAt) },
    { header: 'Time (IST)', value: (r) => localTime(r.createdAt) },
    count('Status', (r) => STATUS_LABEL[r.status], 'rides'),
    { header: 'Tier', value: (r) => TIER_NAME[r.tier] },
    { header: 'Passenger', value: (r) => r.user?.name || '—' },
    { header: 'Passenger Email', value: (r) => r.user?.email },
    { header: 'Passenger Phone', value: (r) => r.user?.phone },
    { header: 'Driver', value: (r) => r.driver?.name || 'Unassigned' },
    { header: 'Driver Phone', value: (r) => r.driver?.phone },
    { header: 'Vehicle', value: (r) => r.driver?.vehicleModel },
    { header: 'Plate', value: (r) => r.driver?.vehiclePlate },
    { header: 'Pickup Address', value: (r) => r.pickup.address, ...wrap },
    { header: 'Drop Address', value: (r) => r.drop.address, ...wrap },
    summed('Distance (km)', (r) => r.km),
    { header: 'Est. Min', value: (r) => r.durationMin },
    { header: 'Actual Min', value: (r) => r.actualMin },
    { header: 'Wait Min', value: (r) => r.waitMin },
    // Only completed rides are paid, so only they count towards the total.
    { header: 'Fare (₹)', value: (r) => r.fare, total: (rows) => rows.reduce((t, r) => t + (r.status === 'completed' ? r.fare : 0), 0), ...money },
    { header: 'Rating', value: (r) => r.stars },
    { header: 'Feedback', value: (r) => r.feedback, ...wrap },
    { header: 'Deviated', value: (r) => (r.deviated ? 'Yes' : 'No') },
    { header: 'SOS', value: (r) => (r.sosCount ? `Yes (${r.sosCount})` : 'No') },
    { header: 'Complaint', value: (r) => r.complaintStatus || 'None' },
    { header: 'Cancelled By', value: (r) => r.cancel?.by },
    { header: 'Cancel Reason', value: (r) => r.cancel?.reason, ...wrap },
    { header: 'Accepted At', value: (r) => dateTime(r.acceptedAt) },
    { header: 'Started At', value: (r) => dateTime(r.startTime) },
    { header: 'Completed At', value: (r) => dateTime(r.endTime) },
  ],
  drivers: [
    id('Driver ID'),
    count('Name', (d) => d.name, 'drivers'),
    { header: 'Email', value: (d) => d.email },
    { header: 'Phone', value: (d) => d.phone },
    { header: 'Vehicle', value: (d) => d.vehicleModel },
    { header: 'Plate', value: (d) => d.vehiclePlate },
    { header: 'License No', value: (d) => d.licenseNumber },
    { header: 'KYC Status', value: (d) => d.verificationStatus },
    { header: 'Account', value: (d) => d.status },
    { header: 'Availability', value: (d) => d.availability },
    { header: 'Overall Rating', value: (d) => d.rating || '—' },
    summed('Period Rides', (d) => d.period.rides),
    summed('Completed', (d) => d.period.completed),
    summed('Cancelled', (d) => d.period.cancelled),
    summed('Period Earnings (₹)', (d) => d.period.fares, money),
    summed('Distance (km)', (d) => d.period.km),
    { header: 'Period Rating', value: (d) => d.period.rating ?? '—' },
    { header: 'SOS Count', value: (d) => d.period.sos },
    { header: 'Deviations', value: (d) => d.period.deviated },
    { header: 'Wallet Balance (₹)', value: (d) => d.walletBalance, ...money },
    { header: 'Joined (IST)', value: (d) => localDate(d.createdAt) },
  ],
  passengers: [
    id('Passenger ID'),
    count('Name', (u) => u.name, 'passengers'),
    { header: 'Email', value: (u) => u.email },
    { header: 'Phone', value: (u) => u.phone },
    { header: 'Account', value: (u) => u.status },
    { header: 'Wallet Balance (₹)', value: (u) => u.walletBalance, ...money },
    { header: 'Emergency Contacts', value: (u) => u.contactsCount },
    { header: 'Saved Places', value: (u) => u.placesCount },
    summed('Period Rides', (u) => u.period.rides),
    summed('Completed', (u) => u.period.completed),
    summed('Cancelled', (u) => u.period.cancelled),
    summed('Total Spent (₹)', (u) => u.period.fares, money),
    summed('Distance (km)', (u) => u.period.km),
    { header: 'SOS Raised', value: (u) => u.period.sos },
    { header: 'Joined (IST)', value: (u) => localDate(u.createdAt) },
  ],
  sosAlerts: [
    { header: 'SOS ID', value: (s) => String(s._id) },
    { header: 'Triggered At (IST)', value: (s) => dateTime(s.triggeredAt) },
    { header: 'Status', value: (s) => s.status },
    { header: 'Raised By', value: (s) => s.raisedBy },
    { header: 'Passenger', value: (s) => s.user?.name || '—' },
    { header: 'Passenger Phone', value: (s) => s.user?.phone },
    { header: 'Driver', value: (s) => s.driver?.name || '—' },
    { header: 'Vehicle Plate', value: (s) => s.driver?.vehiclePlate },
    { header: 'Route', value: (s) => route(s.ride, 'Outside ride'), ...wrap },
    { header: 'Latitude', value: (s) => s.location?.lat },
    { header: 'Longitude', value: (s) => s.location?.lng },
    { header: 'Resolved At (IST)', value: (s) => dateTime(s.resolvedAt) },
  ],
  complaints: [
    { header: 'Complaint ID', value: (c) => String(c._id) },
    { header: 'Created At (IST)', value: (c) => dateTime(c.createdAt) },
    { header: 'Status', value: (c) => c.status },
    { header: 'Raised By', value: (c) => c.raisedBy },
    { header: 'Passenger', value: (c) => c.ride?.user?.name || '—' },
    { header: 'Driver', value: (c) => c.ride?.driver?.name || '—' },
    { header: 'Plate', value: (c) => c.ride?.driver?.vehiclePlate },
    { header: 'Route', value: (c) => route(c.ride, '—'), ...wrap },
    { header: 'Description', value: (c) => c.description, ...wrap },
    { header: 'Resolution Notes', value: (c) => c.resolutionNotes, ...wrap },
  ],
  payments: [
    id('Payment ID'),
    { header: 'Date (IST)', value: (p) => dateTime(p.createdAt) },
    count('Method', (p) => p.method, 'txns'),
    { header: 'Status', value: (p) => p.status },
    summed('Amount (₹)', (p) => p.amount, money),
    { header: 'Passenger', value: (p) => p.user?.name || '—' },
    { header: 'Passenger Email', value: (p) => p.user?.email },
    { header: 'Ride ID', value: (p) => p.ride && String(p.ride._id) },
    { header: 'Route / Description', value: (p) => route(p.ride, 'Wallet top-up'), ...wrap },
  ],
};

const DARK = 'FF213745';
const LIGHT = 'FFEAD9C9';
const INR_FORMAT = '₹#,##0';
const fill = (argb) => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });

function headerRow(row) {
  row.eachCell((cell) => {
    if (!cell.value) return;
    cell.font = { bold: true, color: { argb: LIGHT }, size: 11 };
    cell.fill = fill(DARK);
  });
}

function addTable(wb, sheetId, records) {
  const columns = COLUMNS[sheetId];
  const sheet = wb.addWorksheet(SHEETS[sheetId].name, { views: [{ state: 'frozen', ySplit: 1 }] });
  // Text such as "=1+1" is safe here: ExcelJS stores strings as text cells, never as formulas (unlike CSV).
  const rows = [columns.map((c) => c.header), ...records.map((x) => columns.map((c) => c.value(x) ?? ''))];
  sheet.addRows(rows);
  headerRow(sheet.getRow(1));
  sheet.getRow(1).alignment = { vertical: 'middle', horizontal: 'left' };
  sheet.getRow(1).height = 24;
  if (records.length) {
    sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: rows.length, column: columns.length } };
    if (columns.some((c) => c.total)) {
      const total = sheet.addRow(columns.map((c) => c.total?.(records)));
      total.font = { bold: true, color: { argb: DARK } };
      total.fill = fill('FFF5ECE4');
    }
  }
  columns.forEach((c, i) => {
    const column = sheet.getColumn(i + 1);
    column.width = Math.max(12, Math.min(44, Math.max(...rows.map((r) => String(r[i]).length)) + 4));
    if (c.money) column.numFmt = INR_FORMAT;
    if (c.wrap) column.alignment = { wrapText: true, vertical: 'top' };
  });
}

function addSummary(wb, { summary: s, breakdown, groupedBy, appliedFilters }) {
  const sheet = wb.addWorksheet('Report Summary');
  [28, 18, 12, 24, 34, 16].forEach((width, i) => { sheet.getColumn(i + 1).width = width; });

  sheet.mergeCells('A1:F1');
  Object.assign(sheet.getCell('A1'), { value: 'SheRides — Admin Analytics Report', font: { bold: true, size: 16, color: { argb: 'FFFF5B8E' } }, fill: fill(DARK) });
  sheet.getRow(1).height = 30;
  Object.assign(sheet.getCell('A2'), { value: `Generated at (IST): ${dateTime(new Date())}`, font: { italic: true, size: 10, color: { argb: 'FF555555' } } });

  sheet.addRow([]);
  headerRow(sheet.addRow(['Metric', 'Value', '', 'Applied Filter', 'Selection']));
  const figures = [
    ['Total Rides', s.totalRides],
    ['Completed Rides', s.completed],
    ['Cancelled Rides', s.cancelled],
    ['Active Rides', s.active],
    ['Completion Rate', `${s.completionRate}%`],
    ['Gross Fares (₹)', s.grossFares],
    ['Average Fare (₹)', s.avgFare],
    ['Total Distance (km)', s.totalKm],
    ['Average Distance (km)', s.avgKm],
    ['Avg Wait Time (min)', s.avgWaitMin ?? '—'],
    ['Avg Trip Duration (min)', s.avgDurationMin ?? '—'],
    ['Avg Driver Rating', s.avgRating ?? '—'],
    ['SOS Alerts (Total / Active)', `${s.sosTotal} / ${s.sosActive}`],
    ['SOS Resolved %', `${s.sosResolvedPct}%`],
    ['Route Deviations', s.deviations],
    ['Complaints (Total / Open)', `${s.complaintsTotal} / ${s.openComplaints}`],
    ['Wallet Ride Debits (₹)', s.walletDebitTotal],
    ['Wallet Top-ups (₹)', s.topupsTotal],
  ];
  for (let i = 0; i < Math.max(figures.length, appliedFilters.length); i++) {
    const row = sheet.addRow([...(figures[i] || ['', '']), '', ...(appliedFilters[i] || [])]);
    for (const col of [1, 4]) row.getCell(col).font = { bold: true };
  }

  sheet.addRow([]);
  headerRow(sheet.addRow([`Breakdown by ${groupedBy.toLowerCase()}`, 'Total Rides', 'Completed', 'Cancelled', 'Gross Fares (₹)', 'Distance (km)']));
  for (const b of breakdown) sheet.addRow([b.label, b.rides, b.completed, b.cancelled, b.fares, b.km]).getCell(5).numFmt = INR_FORMAT;
}

export function buildWorkbook(report) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'SheRides Admin';
  wb.created = new Date();
  addSummary(wb, report);
  for (const sheetId of sheetsOf(report.type)) addTable(wb, sheetId, report.sheets[sheetId]);
  return wb;
}
