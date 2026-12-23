import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ago, Card, Empty, firstName, fmtDate, Head, Icon, Message, Plate, sentence, State, Two } from '../components/ui.jsx';
import { liveCar, MapView } from '../components/MapView.jsx';
import { openFile, request, useAction, useApi, useLive } from '../api.js';
import { Reports } from './Reports.jsx';
import {
  COMPLAINT_STATUS, DEVIATION_M, inr, mapUrl, MAX_TEXT, MONITORED_STATUSES, REVIEW_STATUS, SERVICE_AREA, STATUS_LABEL, TIER_NAME,
} from '../../../shared/rules.mjs';

// Active rides with live driver positions (WebSocket `driver:location` moves the pins without refetching).
function useLiveRides() {
  const rides = useApi('/admin/rides');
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
const rideMarkers = (list) => list.map((r) => (r.car
  ? { pos: [r.car.lat, r.car.lng], kind: r.deviated ? 'sos' : 'car', label: `${r.user?.name} with ${r.driver?.name}${r.deviated ? ', off route' : ''}` }
  : { pos: [r.pickup.lat, r.pickup.lng], kind: 'pickup', label: `${r.user?.name}: ${STATUS_LABEL[r.status].toLowerCase()}` }));

// Views of one page, kept in the address (?show=…) so a view can be bookmarked and Back works.
function useShow(views) {
  const [params, setParams] = useSearchParams();
  const show = views.some(([id]) => id === params.get('show')) ? params.get('show') : views[0][0];
  return [show, <div className="chips">{views.map(([id, label]) => <button key={id} type="button" className={`chip ${show === id ? 'active' : ''}`} aria-pressed={show === id} onClick={() => setParams({ show: id })}>{label}</button>)}</div>];
}
const Call = ({ who, kind = 'plain', label }) => (who?.phone ? <a className={`btn btn-${kind}`} href={`tel:${who.phone.replace(/\s/g, '')}`}><Icon name="phone" />{label || `Call ${firstName(who)}`}</a> : null);
// Whoever raised an SOS alert or a complaint; `people` is the record that names both sides.
const raiserOf = ({ raisedBy }, people) => (raisedBy === 'driver' ? people?.driver : people?.user);

async function cancelTrip(r) {
  const reason = window.prompt(`Cancel ${r.user?.name}'s ride? No fare is charged. Reason (optional):`, '');
  if (reason === null) return false;
  await request(`/admin/rides/${r._id}/cancel`, { method: 'POST', body: reason.trim() ? { reason: reason.trim() } : {} });
  return true;
}

/* ---------- Now: one queue, most urgent first ---------- */

function Now() {
  const sos = useApi('/admin/sos?status=active');
  const rides = useLiveRides();
  const pending = useApi('/admin/drivers?status=pending');
  const complaints = useApi('/admin/complaints');
  const [picked, setPicked] = useState(null);
  const { run, busy, msg, clear } = useAction();
  const [, tick] = useState(0);
  useEffect(() => { const timer = setInterval(() => tick((n) => n + 1), 30000); return () => clearInterval(timer); }, []); // keeps "4 min ago" true

  const alerts = sos.data || [];
  const inSos = new Set(alerts.map((s) => s.ride?._id));
  const queue = [
    ...alerts.map((s) => ({
      id: s._id, kind: 'sos', data: s, title: `SOS: ${raiserOf(s, s)?.name || 'unknown'}`, at: s.triggeredAt,
      sub: s.raisedBy === 'driver' ? 'Pressed by the driver' : s.driver ? `In a car with ${s.driver.name}` : 'Not on a ride',
    })),
    ...rides.list.filter((r) => (r.deviated || r.gpsLost) && !inSos.has(r._id)).map((r) => ({
      id: r._id, kind: 'route', data: r, title: `${r.deviated ? 'Off route' : 'No location'}: ${r.user?.name}`, sub: `With ${r.driver?.name}, going to ${r.drop.address}`,
    })),
    ...(pending.data || []).filter((d) => d.documents.length && d.status !== 'blocked').map((d) => ({
      id: d._id, kind: 'driver', data: d, title: `New driver: ${d.name}`, at: d.updatedAt, sub: `${d.documents.length} document${d.documents.length === 1 ? '' : 's'} to check`,
    })),
    ...(complaints.data || []).filter((c) => c.status !== 'resolved').map((c) => ({
      id: c._id, kind: 'complaint', data: c, title: `Complaint: ${raiserOf(c, c.ride)?.name}`, at: c.createdAt, sub: c.description,
    })),
  ];
  const item = queue.find((q) => q.id === picked) || queue[0];
  const Detail = item && { sos: SosDetail, route: RouteDetail, driver: DriverDetail, complaint: ComplaintDetail }[item.kind];
  const failed = [sos, rides, pending, complaints].find((x) => x.error);
  const loading = !sos.data || !rides.data || !pending.data || !complaints.data;

  const sosPins = alerts.filter((s) => s.location?.lat != null && !rides.list.some((r) => r._id === s.ride?._id && r.car))
    .map((s) => ({ pos: [s.location.lat, s.location.lng], kind: 'sos', label: `SOS: ${s.user?.name || s.driver?.name}` }));
  const cars = rides.list.map((r) => (inSos.has(r._id) ? { ...r, deviated: true } : r));
  const spot = item?.kind === 'sos' ? rides.list.find((r) => r._id === item.data.ride?._id)?.car || item.data.location : item?.kind === 'route' ? item.data.car : null;
  const off = rides.list.filter((r) => r.deviated).length;
  return (
    <main className="board">
      <section>
        <h1 style={{ fontSize: '1.9rem' }}>Needs you now</h1>
        <p className="muted">{loading ? 'Loading…' : !queue.length ? 'Nothing waiting' : queue.length === 1 ? '1 thing' : `${queue.length} things, most urgent first`}</p>
        {failed && <Empty error={failed.error} />}
        <ul className="queue">
          {queue.map((q) => (
            <li key={q.id}><button type="button" className={q.kind === 'sos' ? 'urgent' : q.kind === 'route' ? 'warned' : ''} aria-pressed={q === item} onClick={() => { setPicked(q.id); clear(); }}>
              <span className="top"><span>{q.title}</span>{q.at && <time>{ago(q.at)}</time>}</span><span className="sub">{q.sub.length > 90 ? `${q.sub.slice(0, 90)}…` : q.sub}</span></button></li>
          ))}
        </ul>
      </section>
      <div className="board-map">
        <MapView label="Live map of trips" markers={[...rideMarkers(cars), ...sosPins]} circle={SERVICE_AREA} focus={spot && { ...spot, id: item.id }} />
        <p className="map-note">{!rides.list.length ? 'No trips under way' : `${rides.list.length} trip${rides.list.length === 1 ? '' : 's'} under way${off ? `, ${off} off route` : ''}`}</p>
      </div>
      {/* Working on something keeps it open: a new SOS joins the top of the list, it does not wipe half-written notes. */}
      <section className="on-sheet stack" style={{ gap: '1.1rem' }} onFocusCapture={() => item && setPicked(item.id)}>
        <Message msg={msg} />
        {Detail ? <Detail key={item.id} item={item.data} run={run} busy={busy} rides={rides} done={() => { setPicked(null); [sos, rides, pending, complaints].forEach((x) => x.reload()); }} />
          : !loading && <><h2 style={{ fontSize: '1.9rem' }}>All clear</h2><p>Nothing needs you right now. New alerts open here by themselves.</p></>}
      </section>
    </main>
  );
}

const Car = ({ driver }) => driver && <Plate size="sm">{driver.vehiclePlate}</Plate>;

function SosDetail({ item: s, run, busy, rides, done }) {
  const byDriver = s.raisedBy === 'driver';
  const who = raiserOf(s, s);
  const other = byDriver ? s.user : s.driver;
  const ride = rides.list.find((r) => r._id === s.ride?._id);
  const at = ride?.car || (s.location?.lat != null ? s.location : null);
  return (
    <>
      <div><h2 style={{ fontSize: '1.9rem' }}>{firstName(who)} pressed SOS</h2>
        <p style={{ color: 'var(--sos-text)', fontWeight: 600 }}>{ago(s.triggeredAt)}{ride?.deviated ? ', and the car is off the route' : ''}</p></div>
      <Call who={who} kind="sos" />
      <div className="halves"><Call who={other} label={byDriver ? 'Call passenger' : 'Call driver'} /><a className="btn btn-plain" href="tel:112">Call 112</a></div>
      <Car driver={s.driver} />
      <dl className="kv">
        {s.driver && <><dt>Driver</dt><dd>{s.driver.name}</dd><dt>Car</dt><dd>{s.driver.vehicleModel}</dd></>}
        {s.user && <><dt>Passenger</dt><dd>{s.user.name}</dd></>}
        {s.ride && <><dt>From</dt><dd>{s.ride.pickup.address}</dd><dt>Going to</dt><dd>{s.ride.drop.address}</dd></>}
        <dt>Location</dt><dd>{at ? <a href={mapUrl(at)} target="_blank" rel="noreferrer">Open on a map</a> : 'Not received yet'}</dd>
        {!byDriver && <><dt>Her contacts</dt><dd>{s.contactsEmailed === false ? <span className="state sos" style={{ whiteSpace: 'normal' }}>Not all emailed. Call them or her.</span> : s.contactsEmailed ? 'All emailed' : 'Being emailed…'}</dd></>}
      </dl>
      <button className="btn btn-leaf" disabled={busy} onClick={async () => { if (await run(() => request(`/sos/${s._id}/resolve`, { method: 'POST' }), `Closed. ${firstName(who)} is marked safe.`)) done(); }}>{firstName(who)} is safe, close this</button>
    </>
  );
}

function RouteDetail({ item: r, run, busy, done }) {
  return (
    <>
      <div><h2 style={{ fontSize: '1.9rem' }}>{r.deviated ? `${firstName(r.user)}’s car has left the route` : `We have lost ${firstName(r.user)}’s car`}</h2>
        <p style={{ color: 'var(--sos-text)', fontWeight: 600 }}>{r.deviated ? (r.car?.offM ? `${r.car.offM} m off the planned way` : 'Off the planned way') : 'The driver’s phone has stopped sending its location'}</p></div>
      <Call who={r.user} kind="go" />
      <Call who={r.driver} label="Call driver" />
      <Car driver={r.driver} />
      <dl className="kv">
        <dt>Driver</dt><dd>{r.driver?.name}{r.driver?.rating ? `, rated ${r.driver.rating}` : ''}</dd><dt>Car</dt><dd>{r.driver?.vehicleModel}</dd>
        <dt>From</dt><dd>{r.pickup.address}</dd><dt>Going to</dt><dd>{r.drop.address}</dd>
      </dl>
      <p className="muted">This leaves the list when the car is back on the route.</p>
      <button className="btn btn-plain bad" disabled={busy} onClick={async () => { if (await run(() => cancelTrip(r)) === true) done(); }}>End this trip</button>
    </>
  );
}

// Approving names the exact files that were reviewed, so a document replaced in the meantime is refused (409).
const decide = (d, verificationStatus) => request(`/admin/drivers/${d._id}`, { method: 'PUT', body: { verificationStatus, documents: d.documents.map((x) => x.path) } });
const reviewDoc = (d, doc, status) => request(`/admin/drivers/${d._id}/documents/${doc._id}`, { method: 'PUT', body: { status } });

const DocumentReview = ({ d, busy, onReview }) => (
  <ul className="docs">
    {d.documents.map((doc) => (
      <li key={doc._id}>
        <button className="text-btn" onClick={() => openFile(doc.path)} aria-label={`Open ${doc.type}`}>{doc.type}</button><State value={doc.status} />
        <span className="row">{doc.status !== 'approved' && <button className="text-btn" disabled={busy} aria-label={`Approve ${doc.type}`} onClick={() => onReview(doc, 'approved')}>Approve</button>}
        {doc.status !== 'rejected' && <button className="text-btn bad" disabled={busy} aria-label={`Reject ${doc.type}`} onClick={() => onReview(doc, 'rejected')}>Reject</button>}</span>
      </li>
    ))}
  </ul>
);

function DriverDetail({ item: d, run, busy, done }) {
  const act = async (fn, ok) => { await run(fn, ok); done(); }; // also after a refusal: show the documents as they are now
  return (
    <>
      <div><h2 style={{ fontSize: '1.9rem' }}>{d.name} wants to drive</h2><p className="muted">Open each document. Check that it matches her name and plate.</p></div>
      <Plate>{d.vehiclePlate}</Plate>
      <DocumentReview d={d} busy={busy} onReview={(doc, status) => act(() => reviewDoc(d, doc, status), `${doc.type}: ${status}.`)} />
      <dl className="kv"><dt>Licence</dt><dd>{d.licenseNumber}</dd><dt>Car</dt><dd>{d.vehicleModel}</dd><dt>Phone</dt><dd>{d.phone}</dd><dt>Applied</dt><dd>{fmtDate(d.createdAt)}</dd></dl>
      <button className="btn btn-go" disabled={busy} onClick={() => act(() => decide(d, 'approved'), `${d.name} can drive now.`)}>Approve {firstName(d)}</button>
      <button className="btn btn-plain bad" disabled={busy} onClick={() => act(() => decide(d, 'rejected'), `${d.name} was rejected. She can upload new documents.`)}>Reject</button>
    </>
  );
}

function ComplaintDetail({ item: c, run, busy, done }) {
  const [notes, setNotes] = useState(c.resolutionNotes || '');
  const name = firstName(raiserOf(c, c.ride)) || 'Someone';
  const save = async (status, ok) => { if (await run(() => request(`/admin/complaints/${c._id}`, { method: 'PUT', body: { status, resolutionNotes: notes.trim() } }), ok)) done(); };
  return (
    <>
      <div><h2 style={{ fontSize: '1.9rem' }}>{name} complained about a trip</h2>
        <p className="muted">{c.ride ? `${fmtDate(c.ride.createdAt)}, ${c.ride.pickup.address} to ${c.ride.drop.address}` : 'Trip not found'}</p></div>
      <blockquote className="quote">{c.description}</blockquote>
      <dl className="kv"><dt>Passenger</dt><dd>{c.ride?.user?.name || 'Unknown'}</dd><dt>Driver</dt><dd>{c.ride?.driver?.name || 'None'}</dd><dt>Status</dt><dd><State value={c.status} /></dd></dl>
      <div><label htmlFor="res">What you decided</label><textarea id="res" rows={4} maxLength={MAX_TEXT.resolution} value={notes} onChange={(e) => setNotes(e.target.value)} />
        {c.raisedBy === 'passenger' && <p className="muted small">{name} sees this when you resolve it.</p>}</div>
      <button className="btn btn-go" disabled={busy || !notes.trim()} onClick={() => save('resolved', 'Resolved.')}>{c.raisedBy === 'passenger' ? `Resolve and tell ${name}` : 'Resolve'}</button>
      <button className="btn btn-plain" disabled={busy} onClick={() => save('investigating', 'Saved. It stays in the list.')}>{c.status === 'investigating' ? 'Save notes' : 'Still looking into it'}</button>
    </>
  );
}

/* ---------- People ---------- */

function People() {
  const [show, chips] = useShow([['drivers', 'Drivers'], ['passengers', 'Passengers']]);
  return <main className="content"><Head title="People">{chips}</Head>{show === 'drivers' ? <Drivers /> : <Passengers />}</main>;
}

function Drivers() {
  const [filter, setFilter] = useState('all');
  const { data: list, error, loading, reload } = useApi(`/admin/drivers?status=${filter}`);
  const { run, busy, msg } = useAction();
  const act = async (fn, ok) => { await run(fn, ok); reload(); };
  const block = (d) => {
    const status = d.status === 'blocked' ? 'active' : 'blocked';
    if (status === 'blocked' && !window.confirm(`Block ${d.name}? She goes offline and cannot sign in or take new rides. A ride she accepted but has not started is cancelled; one already under way continues (end it from Trips if needed).`)) return;
    act(() => request(`/admin/drivers/${d._id}/status`, { method: 'PUT', body: { status } }), `${d.name} is ${status === 'blocked' ? 'blocked' : 'active again'}.`);
  };
  return (
    <>
      <div style={{ maxWidth: 260 }}><label htmlFor="df">Show</label><select id="df" value={filter} onChange={(e) => setFilter(e.target.value)}><option value="all">All drivers</option>{REVIEW_STATUS.map((f) => <option key={f} value={f}>{sentence(f)}</option>)}</select></div>
      <Message msg={msg} />
      <Card>
        {!list?.length ? <Empty loading={loading} error={error}>No {filter === 'all' ? '' : filter} drivers.</Empty> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Driver</th><th>Car</th><th>Documents</th><th>Applied</th><th>Status</th><th><span className="vh">Actions</span></th></tr></thead>
            <tbody>
              {list.map((d) => (
                <tr key={d._id}>
                  <td><b className="strong">{d.name}</b><div className="muted small">{d.email}</div><div className="muted small">{d.phone}</div></td>
                  <td>{d.vehiclePlate}<div className="muted small">{d.vehicleModel}</div></td>
                  <td>{d.documents.length ? <DocumentReview d={d} busy={busy} onReview={(doc, status) => act(() => reviewDoc(d, doc, status), `${d.name}, ${doc.type}: ${status}.`)} /> : <span className="muted">None uploaded</span>}</td>
                  <td>{new Date(d.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</td>
                  <td><State value={d.verificationStatus} />{d.status === 'blocked' && <div><State value="blocked" /></div>}{d.rating > 0 && <div className="muted small">Rated {d.rating}</div>}</td>
                  <td><div className="row wrap" style={{ gap: '.4rem' }}>
                    {(d.verificationStatus !== 'approved' || d.documents.some((x) => x.status !== 'approved')) && d.documents.length > 0 && <button className="btn btn-go sm" disabled={busy} onClick={() => act(() => decide(d, 'approved'), `${d.name} is approved.`)}>{d.verificationStatus === 'approved' ? 'Approve all' : 'Approve'}</button>}
                    {d.verificationStatus !== 'rejected' && <button className="btn btn-plain sm" disabled={busy} onClick={() => act(() => decide(d, 'rejected'), `${d.name} was rejected.`)}>Reject</button>}
                    <button className="btn btn-plain sm" disabled={busy} onClick={() => block(d)}>{d.status === 'blocked' ? 'Unblock' : 'Block'}</button></div></td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </Card>
    </>
  );
}

function Passengers() {
  const { data, loading, error, setData } = useApi('/admin/users');
  const { run, busy, msg } = useAction();
  const flip = (u) => {
    const status = u.status === 'blocked' ? 'active' : 'blocked';
    if (status === 'blocked' && !window.confirm(`Block ${u.name}? She will not be able to sign in or book.`)) return;
    run(async () => {
      const updated = await request(`/admin/users/${u._id}`, { method: 'PUT', body: { status } });
      setData((list) => list.map((x) => (x._id === u._id ? { ...x, status: updated.status } : x)));
    }, `${u.name} is ${status === 'blocked' ? 'blocked' : 'active again'}.`);
  };
  return (
    <>
      <Message msg={msg} />
      <Card>
        {!data?.length ? <Empty loading={loading} error={error}>No passengers yet.</Empty> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Passenger</th><th>Phone</th><th>Trips</th><th>Wallet</th><th>Status</th><th><span className="vh">Actions</span></th></tr></thead>
            <tbody>
              {data.map((u) => (
                <tr key={u._id}>
                  <td><b className="strong">{u.name}</b><div className="muted small">{u.email}</div></td><td>{u.phone}</td><td>{u.rides}</td><td>{inr(u.walletBalance)}</td><td><State value={u.status} /></td>
                  <td><button className="btn btn-plain sm" disabled={busy} onClick={() => flip(u)}>{u.status === 'blocked' ? 'Unblock' : 'Block'}</button></td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </Card>
    </>
  );
}

/* ---------- Trips ---------- */

const TRIP_VIEWS = { live: LiveTrips, complaints: Complaints, sos: SosHistory, area: ServiceArea };
function Trips() {
  const [show, chips] = useShow([['live', 'Under way'], ['complaints', 'Complaints'], ['sos', 'SOS alerts'], ['area', 'Service area']]);
  const View = TRIP_VIEWS[show];
  return <main className="content"><Head title="Trips">{chips}</Head><View /></main>;
}

function LiveTrips() {
  const rides = useLiveRides();
  const { run, busy, msg } = useAction();
  return (
    <>
      <div className="map-card"><MapView markers={rideMarkers(rides.list)} label="Trips under way" /></div>
      <Message msg={msg} />
      <Card>
        {!rides.list.length ? <Empty loading={rides.loading} error={rides.error}>No trips under way.</Empty> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Passenger</th><th>Driver</th><th>Trip</th><th>Status</th><th>Route</th><th><span className="vh">Actions</span></th></tr></thead>
            <tbody>
              {rides.list.map((r) => (
                <tr key={r._id}>
                  <td>{r.user?.name}</td><td>{r.driver ? <>{r.driver.name}<div className="muted small">{r.driver.vehiclePlate}</div></> : 'Not yet'}</td>
                  <td>{r.pickup.address} to {r.drop.address}<div className="muted small">{TIER_NAME[r.tier]}, {inr(r.fare)}</div></td><td>{STATUS_LABEL[r.status]}</td>
                  <td>{r.deviated ? <State value="off_route" label="Off route" /> : r.gpsLost ? <State value="off_route" label="No location" /> : MONITORED_STATUSES.includes(r.status) ? <State value="active" label="On route" /> : <span className="muted">Not moving yet</span>}</td>
                  <td><button className="btn btn-plain sm" disabled={busy} onClick={async () => { if (await run(() => cancelTrip(r)) === true) rides.reload(); }}>Cancel</button></td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </Card>
    </>
  );
}

function Complaints() {
  const { data, loading, error, reload } = useApi('/admin/complaints');
  const { run, msg } = useAction();
  const save = async (c, patch) => { await run(() => request(`/admin/complaints/${c._id}`, { method: 'PUT', body: patch }), 'Saved.'); reload(); };
  return (
    <>
      <Message msg={msg} />
      <Card>
        {!data?.length ? <Empty loading={loading} error={error}>No complaints.</Empty> : (
          <ul className="lines plain">
            {data.map((c) => (
              <li key={c._id} className="block">
                <div className="row spread wrap" style={{ alignItems: 'flex-start' }}>
                  <Two title={c.description}>{c.ride ? `${c.ride.pickup.address} to ${c.ride.drop.address}` : 'Trip not found'}. From {c.raisedBy === 'driver' ? 'the driver' : 'the passenger'}, {fmtDate(c.createdAt)}. Passenger {c.ride?.user?.name || 'unknown'}, driver {c.ride?.driver?.name || 'none'}.</Two>
                  <select aria-label="Complaint status" value={c.status} className="select-sm" onChange={(e) => save(c, { status: e.target.value })}>{COMPLAINT_STATUS.map((s) => <option key={s} value={s}>{sentence(s)}</option>)}</select>
                </div>
                <input style={{ marginTop: '.6rem' }} aria-label="What you decided" placeholder="What you decided" maxLength={MAX_TEXT.resolution} defaultValue={c.resolutionNotes || ''}
                  onBlur={(e) => e.target.value !== (c.resolutionNotes || '') && save(c, { resolutionNotes: e.target.value })} />
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}

function SosHistory() {
  const { data, loading, error } = useApi('/admin/sos');
  return (
    <Card>
      {!data?.length ? <Empty loading={loading} error={error}>No SOS alerts.</Empty> : (
        <ul className="lines plain">
          {data.map((s) => (
            <li key={s._id}>
              <Two title={`${raiserOf(s, s)?.name || 'Unknown'}, ${s.raisedBy}`}>
                {fmtDate(s.triggeredAt)}{s.driver ? `, ${s.driver.name}, ${s.driver.vehicleModel}, ${s.driver.vehiclePlate}` : ''}{s.ride ? `, ${s.ride.pickup.address} to ${s.ride.drop.address}` : ''}
                {s.contactsEmailed === false && '. Her contacts were not all emailed.'}</Two>
              {s.location?.lat != null && <a className="text-btn" href={mapUrl(s.location)} target="_blank" rel="noreferrer">Location</a>}
              <State value={s.status === 'active' ? 'sos' : 'resolved'} label={s.status === 'active' ? 'Active' : `Closed${s.resolvedAt ? ` ${fmtDate(s.resolvedAt)}` : ''}`} />
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function ServiceArea() {
  return (
    <div className="grid g2">
      <div className="map-card"><MapView circle={SERVICE_AREA} label="Service area" /></div>
      <Card title="Rules on every trip">
        <ul className="lines">
          <li><Two title="Service area (geo-fence)">Pick-up and drop must be within {SERVICE_AREA.radiusKm} km of {SERVICE_AREA.name} centre, at any hour</Two><State value="active" label="On" /></li>
          <li><Two title="Route watch">The passenger and you are told when a car is more than {DEVIATION_M} m off the planned route</Two><State value="active" label="On" /></li>
        </ul>
      </Card>
    </div>
  );
}

function useAdminCounts() {
  const r = useApi('/admin/counts');
  return { '': r.data?.sosActive || 0, people: r.data?.pendingDrivers || 0 };
}

export const admin = {
  useCounts: useAdminCounts,
  tabs: [{ to: '', label: 'Now' }, { to: 'people', label: 'People' }, { to: 'trips', label: 'Trips' }, { to: 'reports', label: 'Reports' }],
  pages: { '': Now, people: People, trips: Trips, reports: Reports },
  moved: { drivers: 'people?show=drivers', users: 'people?show=passengers', rides: 'trips', complaints: 'trips?show=complaints', sos: 'trips?show=sos', zones: 'trips?show=area', faq: '' },
};
