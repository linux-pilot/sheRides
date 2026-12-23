import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Badge, Bars, Card, Empty, fmtDate, Icon, inr, PageHead, Stat } from '../components/ui.jsx';
import { FaqPage } from '../components/Faq.jsx';
import { liveCar, MapView } from '../components/MapView.jsx';
import { downloadFile, localEmit, openFile, request, useApi, useLive } from '../api.js';
import { COMPLAINT_STATUS, REVIEW_FILTERS, RIDE_STATES, STATE_LABEL, TIER_NAME } from '../constants.js';

const sosTint = { background: 'var(--sos-soft)', color: 'var(--sos)' };
const LIVE = ['ride:update', 'deviation:alert', 'ride:alert'];

// Active rides with live driver positions (WebSocket `driver:location` moves the pins without refetching).
function useLiveRides() {
  const rides = useApi('/admin/rides', { on: LIVE });
  const [pos, setPos] = useState({});
  useLive(({ type, data }) => {
    if (type === 'driver:location') setPos((p) => ({ ...p, [data.rideId]: data }));
  });
  const list = (rides.data || []).map((r) => {
    const car = liveCar(r, pos[r._id]);
    return { ...r, car, deviated: car ? car.deviated : r.deviated };
  });
  return { ...rides, list };
}
const rideMarkers = (list) => list.flatMap((r) => (r.car
  ? [{ pos: [r.car.lat, r.car.lng], kind: r.deviated ? 'sos' : 'car', label: `${r.user?.name} · ${r.driver?.name}${r.deviated ? ' · OFF ROUTE' : ''}` }]
  : [{ pos: [r.pickup.lat, r.pickup.lng], kind: 'pickup', label: `${r.user?.name} · ${STATE_LABEL[r.status]}` }]));

function Dashboard() {
  const reports = useApi('/admin/reports', { on: ['ride:update', 'sos:alert'] });
  const sos = useApi('/admin/sos?status=active', { on: ['sos:alert'] });
  const rides = useLiveRides();
  const r = reports.data;
  const active = sos.data || [];
  return (
    <>
      <PageHead title="Control room" sub="Live overview of SheRides" />
      {reports.error && <div className="error" role="alert">{reports.error}</div>}
      <div className="grid g4" style={{ marginBottom: '1.1rem' }}>
        <Stat icon="car" label="Live rides" value={r ? r.active : '…'} />
        <Stat icon="users" label="Pending drivers" value={r ? r.pendingDrivers : '…'} />
        <Stat icon="alert" label="Active SOS" value={r ? r.sosActive : '…'} />
        <Stat icon="ticket" label="Open complaints" value={r ? r.openComplaints : '…'} />
      </div>
      {active.map((s) => (
        <div key={s._id} className="card row alert-card" style={{ marginBottom: '1.1rem' }} role="alert">
          <div className="stat-icon" style={sosTint}><Icon name="alert" /></div>
          <div className="grow"><strong>SOS active — {s.user?.name || s.driver?.name} ({s.raisedBy})</strong><div className="muted small">{s.driver ? `Driver ${s.driver.name} · ${s.driver.vehiclePlate} · ` : ''}{fmtDate(s.triggeredAt)}</div></div>
          <Link className="btn btn-sos btn-sm" to="/admin/sos">View</Link>
        </div>
      ))}
      <div className="grid g2">
        <Card title="Live rides" action={<Link className="small" to="/admin/rides">Open</Link>}>
          <MapView height={300} markers={rideMarkers(rides.list)} />
          {!rides.list.length && <p className="muted small" style={{ marginTop: '.6rem' }}>{rides.loading ? 'Loading…' : 'No rides in progress.'}</p>}
        </Card>
        <Card title="Completed rides per month">{r ? <Bars data={r.monthly} label={(d) => d.m} value={(d) => d.n} /> : <Empty loading={reports.loading} />}</Card>
      </div>
    </>
  );
}


function Drivers() {
  const [filter, setFilter] = useState('pending');
  const { data: list, error: loadError, loading, setData, reload } = useApi(`/admin/drivers?status=${filter}`);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState(null);

  const save = async (d, path, body) => {
    setError('');
    setBusyId(d._id);
    try {
      const updated = await request(`/admin/drivers/${d._id}${path}`, { method: 'PUT', body });
      // Still matches this tab (the "all" tab, or docs approved for an already-approved driver) → update in place.
      const stays = filter === 'all' || filter === updated.verificationStatus;
      setData((l) => (stays ? l.map((x) => (x._id === d._id ? updated : x)) : l.filter((x) => x._id !== d._id)));
      localEmit('drivers:changed');
    } catch (err) {
      setError(`${d.name}: ${err.message}`);
      if (err.status === 409) reload(); // show the documents as they are now
    }
    setBusyId(null);
  };
  const decide = (d, verificationStatus) => save(d, '', { verificationStatus, documents: d.documents.map((x) => x.path) });
  const reviewDoc = (d, doc, status) => save(d, `/documents/${doc._id}`, { status });
  const block = (d) => {
    const status = d.status === 'blocked' ? 'active' : 'blocked';
    if (status === 'blocked' && !window.confirm(`Block ${d.name}? She goes offline and cannot sign in or take new rides. A ride she accepted but has not started is cancelled; one already under way continues (cancel it from Live rides if needed).`)) return;
    save(d, '/status', { status });
  };

  return (
    <>
      <PageHead title="Driver approvals" sub="Review KYC documents before drivers can go online" />
      <div className="tabs" role="tablist" style={{ maxWidth: 480 }}>
        {REVIEW_FILTERS.map((f) => <button key={f} type="button" role="tab" aria-selected={filter === f} className={filter === f ? 'active' : ''} onClick={() => { setFilter(f); setError(''); }}>{f}</button>)}
      </div>
      {(error || loadError) && <div className="error" role="alert">{error || loadError}</div>}
      <Card>
        {loading && !list ? <p className="muted">Loading…</p> : !list?.length ? <p className="muted">No {filter === 'all' ? '' : filter} drivers.</p> : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Name</th><th>Vehicle</th><th>Plate</th><th>Documents</th><th>Applied</th><th>Status</th><th /></tr></thead>
              <tbody>
                {list.map((d) => (
                  <tr key={d._id}>
                    <td><strong>{d.name}</strong><div className="muted small">{d.email}</div></td>
                    <td>{d.vehicleModel}</td><td>{d.vehiclePlate}</td>
                    <td>
                      {d.documents.length ? (
                        <ul className="doc-list">
                          {d.documents.map((doc) => (
                            <li key={doc._id}>
                              <button className="btn btn-ghost btn-sm" onClick={() => openFile(doc.path)} title="Open document">{doc.type}</button>
                              <Badge value={doc.status} />
                              {doc.status !== 'approved' && <button className="icon-btn ok" disabled={busyId === d._id} onClick={() => reviewDoc(d, doc, 'approved')} aria-label={`Approve ${doc.type}`} title={`Approve ${doc.type}`}><Icon name="check" size={16} /></button>}
                              {doc.status !== 'rejected' && <button className="icon-btn bad" disabled={busyId === d._id} onClick={() => reviewDoc(d, doc, 'rejected')} aria-label={`Reject ${doc.type}`} title={`Reject ${doc.type}`}><Icon name="x" size={16} /></button>}
                            </li>
                          ))}
                        </ul>
                      ) : <span className="muted small">None uploaded</span>}
                    </td>
                    <td>{new Date(d.createdAt).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })}</td>
                    <td><Badge value={d.verificationStatus} />{d.status === 'blocked' && <> <Badge value="blocked" /></>}</td>
                    <td>
                      <div className="row">
                        {(d.verificationStatus !== 'approved' || d.documents.some((x) => x.status !== 'approved')) && (
                          <button className="btn btn-ok btn-sm" disabled={busyId === d._id} onClick={() => decide(d, 'approved')}>{d.verificationStatus === 'approved' ? 'Approve all docs' : 'Approve'}</button>
                        )}
                        {d.verificationStatus !== 'rejected' && <button className="btn btn-ghost btn-sm" disabled={busyId === d._id} onClick={() => decide(d, 'rejected')}>Reject</button>}
                        <button className={`btn btn-sm ${d.status === 'blocked' ? 'btn-ok' : 'btn-ghost'}`} disabled={busyId === d._id} onClick={() => block(d)}>{d.status === 'blocked' ? 'Unblock' : 'Block'}</button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}

function Users() {
  const { data, loading, error, setData } = useApi('/admin/users');
  const [msg, setMsg] = useState('');
  const flip = async (u) => {
    const status = u.status === 'blocked' ? 'active' : 'blocked';
    if (status === 'blocked' && !window.confirm(`Block ${u.name}? She will not be able to sign in or book.`)) return;
    setMsg('');
    try {
      const updated = await request(`/admin/users/${u._id}`, { method: 'PUT', body: { status } });
      setData((list) => list.map((x) => (x._id === u._id ? { ...x, status: updated.status } : x)));
    } catch (err) {
      setMsg(err.message);
    }
  };
  return (
    <>
      <PageHead title="Users" sub="Passengers" />
      {msg && <div className="error" role="alert">{msg}</div>}
      <Card>
        {!data?.length ? <Empty loading={loading} error={error}>No passengers yet.</Empty> : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Name</th><th>Email</th><th>Phone</th><th>Rides</th><th>Wallet</th><th>Status</th><th /></tr></thead>
              <tbody>
                {data.map((u) => (
                  <tr key={u._id}>
                    <td>{u.name}</td><td>{u.email}</td><td>{u.phone}</td><td>{u.rides}</td><td>{inr(u.walletBalance)}</td><td><Badge value={u.status} /></td>
                    <td><button className={`btn btn-sm ${u.status === 'blocked' ? 'btn-ok' : 'btn-ghost'}`} onClick={() => flip(u)}>{u.status === 'blocked' ? 'Unblock' : 'Block'}</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}

function Rides() {
  const rides = useLiveRides();
  const config = useApi('/safety/config');
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState(null);
  const cancel = async (r) => {
    const reason = window.prompt(`Cancel ${r.user?.name}'s ride? No fare is charged. Reason (optional):`, '');
    if (reason === null) return;
    setError('');
    setBusyId(r._id);
    try {
      await request(`/admin/rides/${r._id}/cancel`, { method: 'POST', body: reason.trim() ? { reason: reason.trim() } : {} });
      rides.reload();
    } catch (err) {
      setError(err.message);
    }
    setBusyId(null);
  };
  return (
    <>
      <PageHead title="Live rides" sub={config.data ? `Red pins are more than ${config.data.deviationM} m off the planned route` : 'Red pins are off the planned route'} />
      <Card style={{ marginBottom: '1.1rem' }}><MapView height={380} markers={rideMarkers(rides.list)} circle={config.data?.serviceArea} /></Card>
      {error && <div className="error" role="alert">{error}</div>}
      <Card>
        {!rides.list.length ? <Empty loading={rides.loading} error={rides.error}>No rides in progress.</Empty> : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Passenger</th><th>Driver</th><th>Tier</th><th>Route</th><th>Status</th><th>Safety</th><th /></tr></thead>
              <tbody>
                {rides.list.map((r) => (
                  <tr key={r._id}>
                    <td>{r.user?.name}</td><td>{r.driver ? `${r.driver.name} · ${r.driver.vehiclePlate}` : '—'}</td><td>{TIER_NAME[r.tier]}</td>
                    <td className="small">{r.pickup.address} → {r.drop.address}</td>
                    <td><Badge value={r.status} /></td>
                    <td>{r.deviated ? <Badge value="deviation" label="Off route" /> : r.gpsLost ? <Badge value="deviation" label="No GPS" /> : <Badge value="active" label="On route" />}</td>
                    <td><button className="btn btn-ghost btn-sm" disabled={busyId === r._id} onClick={() => cancel(r)}>Cancel</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}

function Complaints() {
  const { data, loading, error, setData } = useApi('/admin/complaints');
  const [msg, setMsg] = useState('');
  const save = async (c, patch) => {
    setMsg('');
    try {
      const updated = await request(`/admin/complaints/${c._id}`, { method: 'PUT', body: patch });
      setData((list) => list.map((x) => (x._id === c._id ? { ...x, ...updated, ride: x.ride } : x)));
    } catch (err) {
      setMsg(err.message);
    }
  };
  return (
    <>
      <PageHead title="Complaints & disputes" />
      {msg && <div className="error" role="alert">{msg}</div>}
      <Card>
        {!data?.length ? <Empty loading={loading} error={error}>No complaints.</Empty> : (
          <ul className="list">
            {data.map((c) => (
              <li key={c._id} style={{ alignItems: 'flex-start' }}>
                <div className="grow">
                  <strong>{c.ride ? `${c.ride.pickup.address} → ${c.ride.drop.address}` : 'Ride'}</strong>
                  <div className="muted small">Raised by {c.raisedBy} · passenger {c.ride?.user?.name || '—'} · driver {c.ride?.driver?.name || '—'} · {fmtDate(c.createdAt)}</div>
                  <p style={{ margin: '.4rem 0' }}>{c.description}</p>
                  <input aria-label="Resolution notes" placeholder="Resolution notes" maxLength={1000} defaultValue={c.resolutionNotes || ''}
                    onBlur={(e) => e.target.value !== (c.resolutionNotes || '') && save(c, { resolutionNotes: e.target.value })} />
                </div>
                <select aria-label="Complaint status" value={c.status} className="select-sm" onChange={(e) => save(c, { status: e.target.value })}>
                  {COMPLAINT_STATUS.map((s) => <option key={s}>{s}</option>)}
                </select>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}

function Sos() {
  const { data, loading, error, reload } = useApi('/admin/sos', { on: ['sos:alert', 'sos:location', 'sos:mail'] });
  const [msg, setMsg] = useState('');
  const resolve = async (s) => {
    setMsg('');
    try {
      await request(`/sos/${s._id}/resolve`, { method: 'POST' });
      reload();
    } catch (err) {
      setMsg(err.message);
    }
  };
  const located = (data || []).filter((s) => s.status === 'active' && s.location?.lat != null);
  return (
    <>
      <PageHead title="SOS alerts" sub="Emergency contacts are emailed automatically; resolve once the person is safe" />
      {msg && <div className="error" role="alert">{msg}</div>}
      {located.length > 0 && <Card style={{ marginBottom: '1.1rem' }}><MapView height={300} markers={located.map((s) => ({ pos: [s.location.lat, s.location.lng], kind: 'sos', label: s.user?.name || s.driver?.name }))} /></Card>}
      <Card>
        {!data?.length ? <Empty loading={loading} error={error}>No SOS alerts.</Empty> : (
          <ul className="list">
            {data.map((s) => (
              <li key={s._id}>
                <div className="stat-icon" style={sosTint}><Icon name="alert" /></div>
                <div className="grow">
                  <strong>{s.user?.name || '—'}{s.raisedBy === 'driver' ? ` · raised by driver ${s.driver?.name}` : ''}</strong>
                  <div className="muted small">
                    {s.driver ? `Driver ${s.driver.name} · ${s.driver.vehicleModel} · ${s.driver.vehiclePlate} · ` : ''}
                    {s.ride ? `${s.ride.pickup.address} → ${s.ride.drop.address} · ` : ''}{fmtDate(s.triggeredAt)}
                  </div>
                  {s.location?.lat != null && <a className="small" href={`https://www.openstreetmap.org/?mlat=${s.location.lat}&mlon=${s.location.lng}#map=17/${s.location.lat}/${s.location.lng}`} target="_blank" rel="noreferrer">Open location</a>}
                  {s.contactsEmailed === false && <div className="small" style={{ color: 'var(--sos-text)' }}>Emergency contacts not all emailed. Call her{s.user?.phone ? `: ${s.user.phone}` : ''}.</div>}
                </div>
                <Badge value={s.status === 'active' ? 'sos' : 'resolved'} label={s.status === 'active' ? 'Active' : 'Resolved'} />
                {s.status === 'active' && <button className="btn btn-ok btn-sm" onClick={() => resolve(s)}>Resolve</button>}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}

function Zones() {
  const { data, loading, error } = useApi('/safety/config');
  return (
    <>
      <PageHead title="Safety zones & geo-fence" sub="Rules the server enforces on every booking and trip" />
      <div className="grid g2">
        <Card>{data ? <MapView height={360} circle={data.serviceArea} /> : <Empty loading={loading} error={error} />}</Card>
        <Card title="Active rules">
          {data && (
            <ul className="list">
              <li><div className="stat-icon"><Icon name="shield" /></div><div className="grow"><strong>Geo-fence</strong><div className="muted small">Every ride, all day: pickup and drop must be within {data.serviceArea.radiusKm} km of {data.serviceArea.name} centre</div></div><Badge value="active" label="On" /></li>
              <li><div className="stat-icon"><Icon name="route" /></div><div className="grow"><strong>Route deviation</strong><div className="muted small">Alert passenger + control room when the car is more than {data.deviationM} m off the planned route</div></div><Badge value="active" label="On" /></li>
            </ul>
          )}
          {/* ponytail: one fixed service area from server config. Upgrade: admin-editable polygons stored in Mongo. */}
        </Card>
      </div>
    </>
  );
}

const DEFAULT_REPORT_FILTERS = {
  type: 'all',
  timeline: 'all',
  date: '',
  month: '',
  year: '',
  dateFrom: '',
  dateTo: '',
  timeOfDay: 'all',
  driverId: 'all',
  passengerId: 'all',
  driverStatus: 'all',
  passengerStatus: 'all',
  status: 'all',
  tier: 'all',
  safety: 'all',
  cancelBy: 'all',
  paymentMethod: 'all',
  minFare: '',
  maxFare: '',
  minKm: '',
  maxKm: '',
  groupBy: 'month',
  sort: 'newest',
  search: '',
};

const REPORT_TYPES = [
  ['all', 'Full report (all sheets)'],
  ['rides', 'Rides & revenue'],
  ['drivers', 'Drivers performance'],
  ['passengers', 'Passengers activity'],
  ['safety', 'Safety (SOS & complaints)'],
  ['payments', 'Payments & wallet'],
];

const TIMELINE_OPTIONS = [
  ['all', 'All time'],
  ['today', 'Today'],
  ['yesterday', 'Yesterday'],
  ['7d', 'Last 7 days'],
  ['30d', 'Last 30 days'],
  ['this_month', 'This month'],
  ['last_month', 'Last month'],
  ['3m', 'Last 3 months'],
  ['6m', 'Last 6 months'],
  ['this_year', 'This year'],
  ['date', 'Specific date'],
  ['month', 'Specific month'],
  ['year', 'Specific year'],
  ['custom', 'Custom date range'],
];

const QUICK_TIMELINES = [
  ['all', 'All time'],
  ['today', 'Today'],
  ['7d', '7 days'],
  ['30d', '30 days'],
  ['this_month', 'This month'],
  ['last_month', 'Last month'],
];

const buildReportQuery = (f) => {
  const ready =
    (f.timeline === 'date' && !f.date) ||
    (f.timeline === 'month' && !f.month) ||
    (f.timeline === 'year' && String(f.year).length !== 4) ||
    (f.timeline === 'custom' && !f.dateFrom && !f.dateTo)
      ? 'all'
      : f.timeline;
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries({ ...f, timeline: ready })) {
    if (v === '' || v == null) continue;
    if (v === 'all' && k !== 'timeline' && k !== 'type') continue;
    if (k === 'date' && ready !== 'date') continue;
    if (k === 'month' && ready !== 'month') continue;
    if (k === 'year' && ready !== 'year') continue;
    if ((k === 'dateFrom' || k === 'dateTo') && ready !== 'custom') continue;
    p.set(k, String(v));
  }
  return p.toString();
};

const PAGE_SIZE = 25;

function Reports() {
  const [filters, setFilters] = useState(DEFAULT_REPORT_FILTERS);
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [moreOpen, setMoreOpen] = useState(false);
  const [sheet, setSheet] = useState('rides');
  const [page, setPage] = useState(0);
  const [exporting, setExporting] = useState(false);
  const [exportMsg, setExportMsg] = useState({ error: '', ok: '' });

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(filters.search), 250);
    return () => clearTimeout(t);
  }, [filters.search]);

  const effective = { ...filters, search: debouncedSearch };
  const qs = buildReportQuery(effective);
  const { data: r, loading, error, reload } = useApi(`/admin/reports/data?${qs}`, { on: ['ride:update', 'sos:alert'] });

  const set = (patch) => {
    setPage(0);
    setFilters((f) => {
      const next = { ...f, ...patch };
      if ('timeline' in patch && !['date', 'month', 'year', 'custom'].includes(patch.timeline)) {
        next.date = '';
        next.month = '';
        next.year = '';
        next.dateFrom = '';
        next.dateTo = '';
      }
      return next;
    });
  };

  // Keep active preview tab aligned with chosen report type.
  const visibleTabs = filters.type === 'all'
    ? ['rides', 'drivers', 'passengers', 'sosAlerts', 'complaints', 'payments']
    : filters.type === 'safety'
      ? ['sosAlerts', 'complaints']
      : [filters.type];
  const activeSheet = visibleTabs.includes(sheet) ? sheet : visibleTabs[0];

  const onExport = async (overrideType) => {
    setExportMsg({ error: '', ok: '' });
    setExporting(true);
    try {
      const exportQs = buildReportQuery(overrideType ? { ...effective, type: overrideType } : effective);
      const filename = await downloadFile(`/admin/reports/export?${exportQs}`, 'sherides-report.xlsx');
      setExportMsg({ error: '', ok: `Downloaded ${filename}` });
    } catch (err) {
      setExportMsg({ error: err.message, ok: '' });
    } finally {
      setExporting(false);
    }
  };

  const reset = () => {
    setPage(0);
    setFilters(DEFAULT_REPORT_FILTERS);
    setDebouncedSearch('');
    setExportMsg({ error: '', ok: '' });
  };

  const s = r?.summary;
  const rows = r?.[activeSheet] || [];
  const totalPages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages - 1);
  const pageRows = rows.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);

  // Active filter chips for quick inspection and one-click removal.
  const chips = [];
  if (filters.timeline !== 'all') chips.push([`Timeline: ${r?.meta?.timelineLabel || filters.timeline}`, { timeline: 'all', date: '', month: '', year: '', dateFrom: '', dateTo: '' }]);
  if (filters.timeOfDay !== 'all') chips.push([`Time: ${filters.timeOfDay}`, { timeOfDay: 'all' }]);
  if (filters.driverId !== 'all') {
    const dName = filters.driverId === 'unassigned' ? 'Unassigned' : (r?.options?.drivers?.find((d) => d._id === filters.driverId)?.name || 'Driver');
    chips.push([`Driver: ${dName}`, { driverId: 'all' }]);
  }
  if (filters.passengerId !== 'all') {
    const pName = r?.options?.passengers?.find((u) => u._id === filters.passengerId)?.name || 'Passenger';
    chips.push([`Passenger: ${pName}`, { passengerId: 'all' }]);
  }
  if (filters.status !== 'all') chips.push([`Status: ${filters.status}`, { status: 'all' }]);
  if (filters.tier !== 'all') chips.push([`Tier: ${TIER_NAME[filters.tier] || filters.tier}`, { tier: 'all' }]);
  if (filters.safety !== 'all') chips.push([`Safety: ${filters.safety}`, { safety: 'all' }]);
  if (filters.cancelBy !== 'all') chips.push([`Cancelled by: ${filters.cancelBy}`, { cancelBy: 'all' }]);
  if (filters.driverStatus !== 'all') chips.push([`Driver status: ${filters.driverStatus}`, { driverStatus: 'all' }]);
  if (filters.passengerStatus !== 'all') chips.push([`Passenger status: ${filters.passengerStatus}`, { passengerStatus: 'all' }]);
  if (filters.paymentMethod !== 'all') chips.push([`Payment: ${filters.paymentMethod}`, { paymentMethod: 'all' }]);
  if (filters.minFare !== '' || filters.maxFare !== '') chips.push([`Fare: ₹${filters.minFare || 0}–${filters.maxFare || '∞'}`, { minFare: '', maxFare: '' }]);
  if (filters.minKm !== '' || filters.maxKm !== '') chips.push([`Distance: ${filters.minKm || 0}–${filters.maxKm || '∞'} km`, { minKm: '', maxKm: '' }]);
  if (filters.search) chips.push([`Search: "${filters.search}"`, { search: '' }]);

  const tabLabels = {
    rides: `Rides (${r?.counts?.rides ?? 0})`,
    drivers: `Drivers (${r?.counts?.drivers ?? 0})`,
    passengers: `Passengers (${r?.counts?.passengers ?? 0})`,
    sosAlerts: `SOS (${r?.counts?.sosAlerts ?? 0})`,
    complaints: `Complaints (${r?.counts?.complaints ?? 0})`,
    payments: `Payments (${r?.counts?.payments ?? 0})`,
  };

  // At most 14 bars: the latest days or months (sorted oldest first), otherwise the biggest groups (sorted first).
  const chartData = (r?.breakdown || []).slice(...(['day', 'month'].includes(r?.meta.groupBy) ? [-14] : [0, 14]));

  return (
    <>
      <PageHead title="Reports & Excel export" sub={r ? `${r.meta.timelineLabel} · ${r.counts.rides} rides matched` : 'Build custom filtered reports'}>
        <button type="button" className="btn btn-ghost btn-sm" onClick={reset} disabled={!chips.length && filters.type === 'all'}>Reset filters</button>
        <button type="button" className="btn btn-primary btn-sm" onClick={() => onExport()} disabled={exporting || loading}>
          <Icon name="download" size={16} />{exporting ? 'Preparing Excel…' : 'Download Excel (.xlsx)'}
        </button>
      </PageHead>

      {(error || exportMsg.error) && <div className="error" role="alert">{exportMsg.error || error}</div>}
      {exportMsg.ok && <div className="ok-msg" role="status">{exportMsg.ok}</div>}

      <Card title="Report filters" style={{ marginBottom: '1.1rem' }}
        action={(
          <div className="row wrap">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setMoreOpen((v) => !v)}>
              <Icon name="filter" size={15} />{moreOpen ? 'Fewer filters' : 'More filters'}
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={reload} disabled={loading}>Refresh</button>
          </div>
        )}>
        <div className="row wrap" style={{ marginBottom: '.9rem', gap: '.4rem' }}>
          {QUICK_TIMELINES.map(([val, lbl]) => (
            <button key={val} type="button"
              className={`btn btn-sm ${filters.timeline === val ? 'btn-primary' : 'btn-ghost'}`}
              onClick={() => set({ timeline: val })}>{lbl}</button>
          ))}
        </div>

        <div className="grid g4" style={{ marginBottom: '.85rem' }}>
          <div>
            <label htmlFor="rep-type">Report type / Excel sheets</label>
            <select id="rep-type" value={filters.type} onChange={(e) => set({ type: e.target.value })}>
              {REPORT_TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="rep-timeline">Timeline</label>
            <select id="rep-timeline" value={filters.timeline} onChange={(e) => set({ timeline: e.target.value })}>
              {TIMELINE_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="rep-month">Specific month</label>
            <input id="rep-month" type="month" value={filters.month}
              onChange={(e) => set({ month: e.target.value, date: '', year: '', dateFrom: '', dateTo: '', timeline: e.target.value ? 'month' : 'all' })} />
          </div>
          <div>
            <label htmlFor="rep-date">Specific date</label>
            <input id="rep-date" type="date" value={filters.date}
              onChange={(e) => set({ date: e.target.value, month: '', year: '', dateFrom: '', dateTo: '', timeline: e.target.value ? 'date' : 'all' })} />
          </div>
        </div>

        <div className="grid g4" style={{ marginBottom: '.85rem' }}>
          <div>
            <label htmlFor="rep-from">From date</label>
            <input id="rep-from" type="date" value={filters.dateFrom}
              onChange={(e) => set({ dateFrom: e.target.value, date: '', month: '', year: '', timeline: e.target.value || filters.dateTo ? 'custom' : 'all' })} />
          </div>
          <div>
            <label htmlFor="rep-to">To date</label>
            <input id="rep-to" type="date" value={filters.dateTo}
              onChange={(e) => set({ dateTo: e.target.value, date: '', month: '', year: '', timeline: filters.dateFrom || e.target.value ? 'custom' : 'all' })} />
          </div>
          <div>
            <label htmlFor="rep-driver">Driver</label>
            <select id="rep-driver" value={filters.driverId} onChange={(e) => set({ driverId: e.target.value })}>
              <option value="all">All drivers</option>
              <option value="unassigned">Unassigned rides</option>
              {(r?.options?.drivers || []).map((d) => (
                <option key={d._id} value={d._id}>{d.name} · {d.vehiclePlate}</option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="rep-passenger">Passenger</label>
            <select id="rep-passenger" value={filters.passengerId} onChange={(e) => set({ passengerId: e.target.value })}>
              <option value="all">All passengers</option>
              {(r?.options?.passengers || []).map((u) => (
                <option key={u._id} value={u._id}>{u.name} · {u.email}</option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid g4">
          <div>
            <label htmlFor="rep-status">Ride status</label>
            <select id="rep-status" value={filters.status} onChange={(e) => set({ status: e.target.value })}>
              <option value="all">All statuses</option>
              <option value="completed">Completed</option>
              <option value="cancelled">Cancelled</option>
              <option value="active">Active (in progress)</option>
              {RIDE_STATES.filter((st) => st !== 'completed').map((st) => (
                <option key={st} value={st}>{STATE_LABEL[st]}</option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="rep-tier">Ride tier</label>
            <select id="rep-tier" value={filters.tier} onChange={(e) => set({ tier: e.target.value })}>
              <option value="all">All tiers</option>
              <option value="lite">SheRides Lite</option>
              <option value="prime">SheRides Prime</option>
              <option value="night">Night Guardian (retired)</option>
            </select>
          </div>
          <div>
            <label htmlFor="rep-tod">Time of day</label>
            <select id="rep-tod" value={filters.timeOfDay} onChange={(e) => set({ timeOfDay: e.target.value })}>
              <option value="all">All hours</option>
              <option value="morning">Morning (06:00–12:00)</option>
              <option value="afternoon">Afternoon (12:00–17:00)</option>
              <option value="evening">Evening (17:00–21:00)</option>
              <option value="night">Night (21:00–06:00)</option>
            </select>
          </div>
          <div>
            <label htmlFor="rep-search">Search (name, plate, route, ID)</label>
            <input id="rep-search" placeholder="e.g. Priya, Navrangpura, GJ 01…" value={filters.search}
              onChange={(e) => set({ search: e.target.value })} />
          </div>
        </div>

        {moreOpen && (
          <div style={{ marginTop: '.9rem', paddingTop: '.9rem', borderTop: '1px solid var(--line)' }}>
            <div className="grid g4" style={{ marginBottom: '.85rem' }}>
              <div>
                <label htmlFor="rep-safety">Safety / incident filter</label>
                <select id="rep-safety" value={filters.safety} onChange={(e) => set({ safety: e.target.value })}>
                  <option value="all">All rides</option>
                  <option value="flagged">Any safety flag</option>
                  <option value="sos">SOS triggered</option>
                  <option value="deviated">Off-route deviation</option>
                  <option value="complaint">Has complaint</option>
                  <option value="clean">Clean rides only</option>
                </select>
              </div>
              <div>
                <label htmlFor="rep-cancelby">Cancelled by</label>
                <select id="rep-cancelby" value={filters.cancelBy} onChange={(e) => set({ cancelBy: e.target.value })}>
                  <option value="all">Any</option>
                  <option value="passenger">Passenger</option>
                  <option value="driver">Driver</option>
                  <option value="admin">Admin</option>
                </select>
              </div>
              <div>
                <label htmlFor="rep-drvstat">Driver account / KYC</label>
                <select id="rep-drvstat" value={filters.driverStatus} onChange={(e) => set({ driverStatus: e.target.value })}>
                  <option value="all">All drivers</option>
                  <option value="approved">Approved</option>
                  <option value="pending">Pending KYC</option>
                  <option value="rejected">Rejected</option>
                  <option value="blocked">Blocked</option>
                </select>
              </div>
              <div>
                <label htmlFor="rep-paxstat">Passenger account</label>
                <select id="rep-paxstat" value={filters.passengerStatus} onChange={(e) => set({ passengerStatus: e.target.value })}>
                  <option value="all">All passengers</option>
                  <option value="active">Active</option>
                  <option value="blocked">Blocked</option>
                </select>
              </div>
            </div>
            <div className="grid g4">
              <div>
                <label htmlFor="rep-paymethod">Payment method</label>
                <select id="rep-paymethod" value={filters.paymentMethod} onChange={(e) => set({ paymentMethod: e.target.value })}>
                  <option value="all">All methods</option>
                  <option value="wallet">Wallet (ride debit)</option>
                  <option value="topup">Wallet top-up</option>
                </select>
              </div>
              <div>
                <label htmlFor="rep-year">Specific year</label>
                <input id="rep-year" type="number" min="2020" max="2099" placeholder="e.g. 2026" value={filters.year}
                  onChange={(e) => set({ year: e.target.value, date: '', month: '', dateFrom: '', dateTo: '', timeline: e.target.value ? 'year' : 'all' })} />
              </div>
              <div>
                <label htmlFor="rep-fare">Fare range (₹ min / max)</label>
                <div className="row" style={{ gap: '.4rem' }}>
                  <input aria-label="Min fare" type="number" min="0" placeholder="Min" value={filters.minFare} onChange={(e) => set({ minFare: e.target.value })} />
                  <input aria-label="Max fare" type="number" min="0" placeholder="Max" value={filters.maxFare} onChange={(e) => set({ maxFare: e.target.value })} />
                </div>
              </div>
              <div>
                <label htmlFor="rep-km">Distance (km min / max)</label>
                <div className="row" style={{ gap: '.4rem' }}>
                  <input aria-label="Min km" type="number" min="0" step="0.1" placeholder="Min" value={filters.minKm} onChange={(e) => set({ minKm: e.target.value })} />
                  <input aria-label="Max km" type="number" min="0" step="0.1" placeholder="Max" value={filters.maxKm} onChange={(e) => set({ maxKm: e.target.value })} />
                </div>
              </div>
            </div>
            <div className="grid g4" style={{ marginTop: '.85rem' }}>
              <div>
                <label htmlFor="rep-group">Group breakdown by</label>
                <select id="rep-group" value={filters.groupBy} onChange={(e) => set({ groupBy: e.target.value })}>
                  <option value="month">Month</option>
                  <option value="day">Day</option>
                  <option value="driver">Driver</option>
                  <option value="passenger">Passenger</option>
                  <option value="tier">Tier</option>
                  <option value="status">Status</option>
                  <option value="hour">Time of day</option>
                </select>
              </div>
              <div>
                <label htmlFor="rep-sort">Sort rides by</label>
                <select id="rep-sort" value={filters.sort} onChange={(e) => set({ sort: e.target.value })}>
                  <option value="newest">Newest first</option>
                  <option value="oldest">Oldest first</option>
                  <option value="fare_desc">Highest fare</option>
                  <option value="fare_asc">Lowest fare</option>
                  <option value="km_desc">Longest distance</option>
                  <option value="km_asc">Shortest distance</option>
                </select>
              </div>
            </div>
          </div>
        )}

        {chips.length > 0 && (
          <div className="chip-list" style={{ marginTop: '.9rem' }}>
            {chips.map(([lbl, patch]) => (
              <span key={lbl} className="chip">{lbl} <button type="button" aria-label={`Remove ${lbl}`} onClick={() => set(patch)}>×</button></span>
            ))}
          </div>
        )}
      </Card>

      {!s ? <Card><Empty loading={loading} error={error}>No report data.</Empty></Card> : (
        <>
          <div className="grid g4" style={{ marginBottom: '1.1rem' }}>
            <Stat icon="car" label={`Completed / Total (${s.completionRate}%)`} value={`${s.completed} / ${s.totalRides}`} />
            <Stat icon="wallet" label={`Gross fares (avg ${inr(s.avgFare)})`} value={inr(s.grossFares)} />
            <Stat icon="route" label={`Distance (avg ${s.avgKm} km)`} value={`${s.totalKm} km`} />
            <Stat icon="star" label={`Avg rating (${s.sosResolvedPct}% SOS resolved)`} value={s.avgRating ?? '—'} />
          </div>
          <div className="grid g4" style={{ marginBottom: '1.1rem' }}>
            <Stat icon="x" label="Cancelled / Active" value={`${s.cancelled} / ${s.active}`} />
            <Stat icon="alert" label={`SOS alerts (${s.sosActive} active)`} value={s.sosTotal} />
            <Stat icon="ticket" label={`Complaints (${s.openComplaints} open)`} value={s.complaintsTotal} />
            <Stat icon="clock" label="Avg wait / trip (min)" value={`${s.avgWaitMin ?? '—'} / ${s.avgDurationMin ?? '—'}`} />
          </div>

          <div className="grid g2" style={{ marginBottom: '1.1rem' }}>
            <Card title={`Rides by ${filters.groupBy}`}
              action={(
                <select aria-label="Group by" className="select-sm" value={filters.groupBy} onChange={(e) => set({ groupBy: e.target.value })}>
                  <option value="month">Month</option>
                  <option value="day">Day</option>
                  <option value="driver">Driver</option>
                  <option value="passenger">Passenger</option>
                  <option value="tier">Tier</option>
                  <option value="status">Status</option>
                  <option value="hour">Time of day</option>
                </select>
              )}>
              {chartData.length ? <Bars data={chartData} label={(d) => d.label} value={(d) => d.total} /> : <p className="muted">No matching rides for chart.</p>}
            </Card>
            <Card title="Breakdown summary">
              {!r.breakdown.length ? <p className="muted">No records match the active filters.</p> : (
                <div className="table-wrap" style={{ maxHeight: 220, overflowY: 'auto' }}>
                  <table>
                    <thead><tr><th>{filters.groupBy}</th><th>Rides</th><th>Done</th><th>Cancel</th><th>Fares</th><th>km</th></tr></thead>
                    <tbody>
                      {r.breakdown.map((b) => (
                        <tr key={b.key}>
                          <td><strong>{b.label}</strong></td>
                          <td>{b.total}</td>
                          <td>{b.completed}</td>
                          <td>{b.cancelled}</td>
                          <td>{inr(b.fares)}</td>
                          <td>{b.km}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
          </div>

          <Card title="Report preview"
            action={(
              <div className="row wrap">
                {filters.type !== 'all' && (
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => onExport('all')} disabled={exporting}>
                    <Icon name="download" size={15} />Export all sheets (.xlsx)
                  </button>
                )}
                <button type="button" className="btn btn-primary btn-sm" onClick={() => onExport()} disabled={exporting}>
                  <Icon name="download" size={15} />Download Excel
                </button>
              </div>
            )}>
            {visibleTabs.length > 1 && (
              <div className="tabs" role="tablist" style={{ marginBottom: '1rem' }}>
                {visibleTabs.map((t) => (
                  <button key={t} type="button" role="tab" aria-selected={activeSheet === t}
                    className={activeSheet === t ? 'active' : ''}
                    onClick={() => { setSheet(t); setPage(0); }}>
                    {tabLabels[t]}
                  </button>
                ))}
              </div>
            )}

            {!pageRows.length ? <p className="muted">No records match the current filters.</p> : (
              <div className="table-wrap">
                {activeSheet === 'rides' && (
                  <table>
                    <thead><tr><th>Date</th><th>Passenger</th><th>Driver</th><th>Route</th><th>Tier</th><th>km</th><th>Fare</th><th>Status</th><th>Safety</th></tr></thead>
                    <tbody>
                      {pageRows.map((x) => (
                        <tr key={x._id}>
                          <td className="small">{fmtDate(x.createdAt)}</td>
                          <td>{x.user?.name || '—'}</td>
                          <td>{x.driver ? `${x.driver.name} · ${x.driver.vehiclePlate}` : '—'}</td>
                          <td className="small">{x.pickup?.address} → {x.drop?.address}</td>
                          <td>{TIER_NAME[x.tier] || x.tier}</td>
                          <td>{x.km ?? '—'}</td>
                          <td>{inr(x.fare)}</td>
                          <td><Badge value={x.status} /></td>
                          <td>
                            {x.hasSos && <><Badge value="sos" label="SOS" /> </>}
                            {x.deviated && <><Badge value="deviation" label="Off route" /> </>}
                            {x.complaintStatus && <Badge value="open" label={`Complaint: ${x.complaintStatus}`} />}
                            {!x.hasSos && !x.deviated && !x.complaintStatus && <span className="muted small">Clear</span>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
                {activeSheet === 'drivers' && (
                  <table>
                    <thead><tr><th>Driver</th><th>Vehicle</th><th>KYC</th><th>Account</th><th>Period rides</th><th>Completed</th><th>Earnings</th><th>km</th><th>Rating</th></tr></thead>
                    <tbody>
                      {pageRows.map((d) => (
                        <tr key={d._id}>
                          <td><strong>{d.name}</strong><div className="muted small">{d.email}</div></td>
                          <td>{d.vehicleModel}<div className="muted small">{d.vehiclePlate}</div></td>
                          <td><Badge value={d.verificationStatus} /></td>
                          <td><Badge value={d.status} /></td>
                          <td>{d.periodRides}</td>
                          <td>{d.periodCompleted}</td>
                          <td>{inr(d.periodEarnings)}</td>
                          <td>{d.periodKm}</td>
                          <td>{d.periodRating ?? d.rating ?? '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
                {activeSheet === 'passengers' && (
                  <table>
                    <thead><tr><th>Passenger</th><th>Phone</th><th>Account</th><th>Wallet</th><th>Period rides</th><th>Completed</th><th>Spent</th><th>SOS</th></tr></thead>
                    <tbody>
                      {pageRows.map((u) => (
                        <tr key={u._id}>
                          <td><strong>{u.name}</strong><div className="muted small">{u.email}</div></td>
                          <td>{u.phone}</td>
                          <td><Badge value={u.status} /></td>
                          <td>{inr(u.walletBalance)}</td>
                          <td>{u.periodRides}</td>
                          <td>{u.periodCompleted}</td>
                          <td>{inr(u.periodSpent)}</td>
                          <td>{u.periodSos}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
                {activeSheet === 'sosAlerts' && (
                  <table>
                    <thead><tr><th>Triggered</th><th>Raised by</th><th>Passenger</th><th>Driver</th><th>Route</th><th>Status</th><th>Resolved</th></tr></thead>
                    <tbody>
                      {pageRows.map((a) => (
                        <tr key={a._id}>
                          <td className="small">{fmtDate(a.triggeredAt)}</td>
                          <td>{a.raisedBy}</td>
                          <td>{a.user?.name || '—'}</td>
                          <td>{a.driver ? `${a.driver.name} · ${a.driver.vehiclePlate}` : '—'}</td>
                          <td className="small">{a.ride ? `${a.ride.pickup?.address} → ${a.ride.drop?.address}` : 'Outside ride'}</td>
                          <td><Badge value={a.status === 'active' ? 'sos' : 'resolved'} label={a.status} /></td>
                          <td className="small">{a.resolvedAt ? fmtDate(a.resolvedAt) : '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
                {activeSheet === 'complaints' && (
                  <table>
                    <thead><tr><th>Date</th><th>Raised by</th><th>Passenger</th><th>Driver</th><th>Description</th><th>Status</th></tr></thead>
                    <tbody>
                      {pageRows.map((c) => (
                        <tr key={c._id}>
                          <td className="small">{fmtDate(c.createdAt)}</td>
                          <td>{c.raisedBy}</td>
                          <td>{c.ride?.user?.name || '—'}</td>
                          <td>{c.ride?.driver?.name || '—'}</td>
                          <td className="small">{c.description}</td>
                          <td><Badge value={c.status} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
                {activeSheet === 'payments' && (
                  <table>
                    <thead><tr><th>Date</th><th>Passenger</th><th>Method</th><th>Amount</th><th>Status</th><th>Route / note</th></tr></thead>
                    <tbody>
                      {pageRows.map((p) => (
                        <tr key={p._id}>
                          <td className="small">{fmtDate(p.createdAt)}</td>
                          <td>{p.user?.name || '—'}</td>
                          <td>{p.method}</td>
                          <td>{inr(p.amount)}</td>
                          <td><Badge value={p.status === 'success' ? 'completed' : 'cancelled'} label={p.status} /></td>
                          <td className="small">{p.ride ? `${p.ride.pickup?.address} → ${p.ride.drop?.address}` : 'Wallet top-up'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            )}

            {rows.length > PAGE_SIZE && (
              <div className="row spread" style={{ marginTop: '.9rem' }}>
                <span className="muted small">Showing {safePage * PAGE_SIZE + 1}–{Math.min(rows.length, (safePage + 1) * PAGE_SIZE)} of {rows.length}</span>
                <div className="row">
                  <button type="button" className="btn btn-ghost btn-sm" disabled={safePage === 0} onClick={() => setPage((p) => Math.max(0, p - 1))}>Prev</button>
                  <span className="small muted">{safePage + 1} / {totalPages}</span>
                  <button type="button" className="btn btn-ghost btn-sm" disabled={safePage >= totalPages - 1} onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}>Next</button>
                </div>
              </div>
            )}
          </Card>
        </>
      )}
    </>
  );
}

function useAdminCounts() {
  const r = useApi('/admin/reports', { on: ['sos:alert', 'ride:update', 'drivers:changed'] });
  return { pending: r.data?.pendingDrivers || 0, sos: r.data?.sosActive || 0 };
}

export const admin = {
  useCounts: useAdminCounts,
  menu: [
    { to: '', label: 'Dashboard', icon: 'chart', Page: Dashboard },
    { to: 'drivers', label: 'Driver approvals', icon: 'users', count: 'pending', Page: Drivers },
    { to: 'users', label: 'Users', icon: 'user', Page: Users },
    { to: 'rides', label: 'Live rides', icon: 'pin', Page: Rides },
    { to: 'complaints', label: 'Complaints', icon: 'ticket', Page: Complaints },
    { to: 'sos', label: 'SOS alerts', icon: 'alert', count: 'sos', Page: Sos },
    { to: 'zones', label: 'Safety zones', icon: 'shield', Page: Zones },
    { to: 'reports', label: 'Reports', icon: 'chart', Page: Reports },
    { to: 'faq', label: 'FAQ', icon: 'help', Page: FaqPage },
  ],
};
