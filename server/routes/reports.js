// The control room's counts, and its filtered report as a page preview or an Excel download.
import { Router } from 'express';
import { localDate } from '../localTime.js';
import { requireRole } from '../middleware.js';
import { Driver, SosAlert } from '../models.js';
import { buildReport } from '../reports/data.js';
import { buildWorkbook } from '../reports/workbook.js';

const router = Router();
const admin = requireRole('admin');

router.get('/admin/counts', admin, async (req, res) => {
  const [sosActive, pendingDrivers] = await Promise.all([
    SosAlert.countDocuments({ status: 'active' }), Driver.countDocuments({ verificationStatus: 'pending' }),
  ]);
  res.json({ sosActive, pendingDrivers });
});

const PREVIEW_ROWS = 500;
router.get('/admin/reports/data', admin, async (req, res) => {
  const { sheets, appliedFilters, ...report } = await buildReport(req.query);
  const each = (get) => Object.fromEntries(Object.entries(sheets).map(([id, rows]) => [id, get(rows)]));
  res.json({ ...report, counts: each((rows) => rows.length), ...each((rows) => rows.slice(0, PREVIEW_ROWS)) });
});

router.get('/admin/reports/export', admin, async (req, res) => {
  const report = await buildReport(req.query);
  res.attachment(`sherides-report-${report.type}-${localDate(new Date())}.xlsx`);
  await buildWorkbook(report).xlsx.write(res);
  res.end();
});

export default router;
