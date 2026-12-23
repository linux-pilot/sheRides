import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ago, Bars, Card, Empty, firstName, fmtDate, Icon, inr, Message, Plate, sentence, Stat, State, Two } from '../components/ui.jsx';
import { liveCar, MapView } from '../components/MapView.jsx';
import { downloadFile, localEmit, openFile, request, useAction, useApi, useLive } from '../api.js';
import { COMPLAINT_STATUS, REVIEW_FILTERS, RIDE_STATES, STATE_LABEL, TIER_NAME } from '../constants.js';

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
const rideMarkers = (list) => list.map((r) => (r.car
  ? { pos: [r.car.lat, r.car.lng], kind: r.deviated ? 'sos' : 'car', label: `${r.user?.name} with ${r.driver?.name}${r.deviated ? ', off route' : ''}` }
  : { pos: [r.pickup.lat, r.pickup.lng], kind: 'pickup', label: `${r.user?.name}: ${STATE_LABEL[r.status].toLowerCase()}` }));

const Head = ({ title, sub, children }) => (
  <div className="row spread wrap"><div><h1>{title}</h1>{sub && <p className="muted">{sub}</p>}</div>{children && <div className="row wrap">{children}</div>}</div>
);
// Views of one page, kept in the address (?show=…) so a view can be bookmarked and Back works.
function useShow(views) {
  const [params, setParams] = useSearchParams();
  const show = views.some(([id]) => id === params.get('show')) ? params.get('show') : views[0][0];
  return [show, <div className="chips">{views.map(([id, label]) => <button key={id} type="button" className={`chip ${show === id ? 'active' : ''}`} aria-pressed={show === id} onClick={() => setParams({ show: id })}>{label}</button>)}</div>];
}
const Call = ({ who, kind = 'plain', label }) => (who?.phone ? <a className={`btn btn-${kind}`} href={`tel:${who.phone.replace(/\s/g, '')}`}><Icon name="phone" />{label || `Call ${firstName(who)}`}</a> : null);
const osm = ({ lat, lng }) => `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=17/${lat}/${lng}`;

async function cancelTrip(r) {
  const reason = window.prompt(`Cancel ${r.user?.name}'s ride? No fare is charged. Reason (optional):`, '');
  if (reason === null) return false;
  await request(`/admin/rides/${r._id}/cancel`, { method: 'POST', body: reason.trim() ? { reason: reason.trim() } : {} });
  return true;
}

/* ---------- Now: one queue, most urgent first ---------- */

function Now() {
  const sos = useApi('/admin/sos?status=active', { on: ['sos:alert', 'sos:location', 'sos:mail'] });
  const rides = useLiveRides();
  const pending = useApi('/admin/drivers?status=pending', { on: ['drivers:changed'] });
  const complaints = useApi('/admin/complaints', { on: ['complaint:new', 'complaints:changed'] });
  const config = useApi('/safety/config');
  const [picked, setPicked] = useState(null);
  const { run, busy, msg, setMsg } = useAction();
  const [, tick] = useState(0);
  useEffect(() => { const timer = setInterval(() => tick((n) => n + 1), 30000); return () => clearInterval(timer); }, []); // keeps "4 min ago" true

  const alerts = sos.data || [];
  const inSos = new Set(alerts.map((s) => s.ride?._id));
  const queue = [
    ...alerts.map((s) => {
      const who = s.raisedBy === 'driver' ? s.driver : s.user;
      return { id: s._id, kind: 'sos', data: s, title: `SOS: ${who?.name || 'unknown'}`, at: s.triggeredAt, sub: s.raisedBy === 'driver' ? 'Pressed by the driver' : s.driver ? `In a car with ${s.driver.name}` : 'Not on a ride' };
    }),
    ...rides.list.filter((r) => (r.deviated || r.gpsLost) && !inSos.has(r._id)).map((r) => ({
      id: r._id, kind: 'route', data: r, title: `${r.deviated ? 'Off route' : 'No location'}: ${r.user?.name}`, sub: `With ${r.driver?.name}, going to ${r.drop.address}`,
    })),
    ...(pending.data || []).filter((d) => d.documents.length && d.status !== 'blocked').map((d) => ({
      id: d._id, kind: 'driver', data: d, title: `New driver: ${d.name}`, at: d.updatedAt, sub: `${d.documents.length} document${d.documents.length === 1 ? '' : 's'} to check`,
    })),
    ...(complaints.data || []).filter((c) => c.status !== 'resolved').map((c) => ({
      id: c._id, kind: 'complaint', data: c, title: `Complaint: ${c.raisedBy === 'driver' ? c.ride?.driver?.name : c.ride?.user?.name}`, at: c.createdAt, sub: c.description,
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
            <li key={q.id}><button type="button" className={q.kind === 'sos' ? 'urgent' : q.kind === 'route' ? 'warned' : ''} aria-pressed={q === item} onClick={() => { setPicked(q.id); setMsg({ error: '', ok: '' }); }}>
              <span className="top"><span>{q.title}</span>{q.at && <time>{ago(q.at)}</time>}</span><span className="sub">{q.sub.length > 90 ? `${q.sub.slice(0, 90)}…` : q.sub}</span></button></li>
          ))}
        </ul>
      </section>
      <div className="board-map">
        <MapView label="Live map of trips" markers={[...rideMarkers(cars), ...sosPins]} circle={config.data?.serviceArea} focus={spot && { ...spot, id: item.id }} />
        <p className="map-note">{!rides.list.length ? 'No trips under way' : `${rides.list.length} trip${rides.list.length === 1 ? '' : 's'} under way${off ? `, ${off} off route` : ''}`}</p>
      </div>
      {/* Working on something keeps it open: a new SOS joins the top of the list, it does not wipe half-written notes. */}
      <section className="on-sheet stack" style={{ gap: '1.1rem' }} onFocusCapture={() => item && setPicked(item.id)}>
        <Message msg={msg} />
        {Detail ? <Detail key={item.id} item={item.data} run={run} busy={busy} rides={rides} done={() => { setPicked(null); [sos, rides, pending, complaints].forEach((x) => x.reload()); localEmit('drivers:changed'); }} />
          : !loading && <><h2 style={{ fontSize: '1.9rem' }}>All clear</h2><p>Nothing needs you right now. New alerts open here by themselves.</p></>}
      </section>
    </main>
  );
}

const Car = ({ driver }) => driver && <Plate size="sm">{driver.vehiclePlate}</Plate>;

function SosDetail({ item: s, run, busy, rides, done }) {
  const byDriver = s.raisedBy === 'driver';
  const [who, other] = byDriver ? [s.driver, s.user] : [s.user, s.driver];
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
        <dt>Location</dt><dd>{at ? <a href={osm(at)} target="_blank" rel="noreferrer">Open on a map</a> : 'Not received yet'}</dd>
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
  const name = firstName(c.raisedBy === 'driver' ? c.ride?.driver : c.ride?.user) || 'Someone';
  const save = async (status, ok) => { if (await run(() => request(`/admin/complaints/${c._id}`, { method: 'PUT', body: { status, resolutionNotes: notes.trim() } }), ok)) done(); };
  return (
    <>
      <div><h2 style={{ fontSize: '1.9rem' }}>{name} complained about a trip</h2>
        <p className="muted">{c.ride ? `${fmtDate(c.ride.createdAt)}, ${c.ride.pickup.address} to ${c.ride.drop.address}` : 'Trip not found'}</p></div>
      <blockquote className="quote">{c.description}</blockquote>
      <dl className="kv"><dt>Passenger</dt><dd>{c.ride?.user?.name || 'Unknown'}</dd><dt>Driver</dt><dd>{c.ride?.driver?.name || 'None'}</dd><dt>Status</dt><dd><State value={c.status} /></dd></dl>
      <div><label htmlFor="res">What you decided</label><textarea id="res" rows={4} maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} />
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
  const { data: list, error, loading, reload } = useApi(`/admin/drivers?status=${filter}`, { on: ['drivers:changed'] });
  const { run, busy, msg } = useAction();
  const act = async (fn, ok) => { await run(fn, ok); reload(); localEmit('drivers:changed'); };
  const block = (d) => {
    const status = d.status === 'blocked' ? 'active' : 'blocked';
    if (status === 'blocked' && !window.confirm(`Block ${d.name}? She goes offline and cannot sign in or take new rides. A ride she accepted but has not started is cancelled; one already under way continues (end it from Trips if needed).`)) return;
    act(() => request(`/admin/drivers/${d._id}/status`, { method: 'PUT', body: { status } }), `${d.name} is ${status === 'blocked' ? 'blocked' : 'active again'}.`);
  };
  return (
    <>
      <div style={{ maxWidth: 260 }}><label htmlFor="df">Show</label><select id="df" value={filter} onChange={(e) => setFilter(e.target.value)}>{[...REVIEW_FILTERS].reverse().map((f) => <option key={f} value={f}>{f === 'all' ? 'All drivers' : sentence(f)}</option>)}</select></div>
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
                  <td>{r.pickup.address} to {r.drop.address}<div className="muted small">{TIER_NAME[r.tier]}, {inr(r.fare)}</div></td><td>{STATE_LABEL[r.status]}</td>
                  <td>{r.deviated ? <State value="off_route" label="Off route" /> : r.gpsLost ? <State value="off_route" label="No location" /> : ['otp_verified', 'en_route'].includes(r.status) ? <State value="active" label="On route" /> : <span className="muted">Not moving yet</span>}</td>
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
  const { data, loading, error, reload } = useApi('/admin/complaints', { on: ['complaint:new'] });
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
                <input style={{ marginTop: '.6rem' }} aria-label="What you decided" placeholder="What you decided" maxLength={1000} defaultValue={c.resolutionNotes || ''}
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
  const { data, loading, error } = useApi('/admin/sos', { on: ['sos:alert', 'sos:location', 'sos:mail'] });
  return (
    <Card>
      {!data?.length ? <Empty loading={loading} error={error}>No SOS alerts.</Empty> : (
        <ul className="lines plain">
          {data.map((s) => (
            <li key={s._id}>
              <Two title={`${(s.raisedBy === 'driver' ? s.driver : s.user)?.name || 'Unknown'}, ${s.raisedBy}`}>
                {fmtDate(s.triggeredAt)}{s.driver ? `, ${s.driver.name}, ${s.driver.vehicleModel}, ${s.driver.vehiclePlate}` : ''}{s.ride ? `, ${s.ride.pickup.address} to ${s.ride.drop.address}` : ''}
                {s.contactsEmailed === false && '. Her contacts were not all emailed.'}</Two>
              {s.location?.lat != null && <a className="text-btn" href={osm(s.location)} target="_blank" rel="noreferrer">Location</a>}
              <State value={s.status === 'active' ? 'sos' : 'resolved'} label={s.status === 'active' ? 'Active' : `Closed${s.resolvedAt ? ` ${fmtDate(s.resolvedAt)}` : ''}`} />
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function ServiceArea() {
  const { data, loading, error } = useApi('/safety/config');
  if (!data) return <Card><Empty loading={loading} error={error} /></Card>;
  return (
    <div className="grid g2">
      <div className="map-card"><MapView circle={data.serviceArea} label="Service area" /></div>
      <Card title="Rules on every trip">
        {/* ponytail: one fixed service area from server config. Upgrade: admin-editable polygons stored in Mongo. */}
        <ul className="lines">
          <li><Two title="Service area (geo-fence)">Pick-up and drop must be within {data.serviceArea.radiusKm} km of {data.serviceArea.name} centre, at any hour</Two><State value="active" label="On" /></li>
          <li><Two title="Route watch">The passenger and you are told when a car is more than {data.deviationM} m off the planned route</Two><State value="active" label="On" /></li>
        </ul>
      </Card>
    </div>
  );
}

/* ---------- Reports ---------- */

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
    <main className="content">
      <Head title="Reports" sub={r ? `${r.meta.timelineLabel}, ${r.counts.rides} rides matched` : 'Choose what to include, then download it as Excel'}>
        <button type="button" className="btn btn-plain sm" onClick={reset} disabled={!chips.length && filters.type === 'all'}>Reset filters</button>
        <button type="button" className="btn btn-go sm" onClick={() => onExport()} disabled={exporting || loading}>
          <Icon name="download" size={16} />{exporting ? 'Preparing Excel…' : 'Download Excel (.xlsx)'}
        </button>
      </Head>

      {(error || exportMsg.error) && <div className="error" role="alert">{exportMsg.error || error}</div>}
      {exportMsg.ok && <div className="ok-msg" role="status">{exportMsg.ok}</div>}

      <Card title="Report filters"
        action={(
          <div className="row wrap">
            <button type="button" className="btn btn-plain sm" onClick={() => setMoreOpen((v) => !v)}>
              {moreOpen ? 'Fewer filters' : 'More filters'}
            </button>
            <button type="button" className="btn btn-plain sm" onClick={reload} disabled={loading}>Refresh</button>
          </div>
        )}>
        <div className="row wrap" style={{ marginBottom: '.9rem', gap: '.4rem' }}>
          {QUICK_TIMELINES.map(([val, lbl]) => (
            <button key={val} type="button"
              className={`chip ${filters.timeline === val ? 'active' : ''}`}
              onClick={() => set({ timeline: val })}>{lbl}</button>
          ))}
        </div>

        <div className="grid g4">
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

        <div className="grid g4">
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
                <option key={d._id} value={d._id}>{d.name}, {d.vehiclePlate}</option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="rep-passenger">Passenger</label>
            <select id="rep-passenger" value={filters.passengerId} onChange={(e) => set({ passengerId: e.target.value })}>
              <option value="all">All passengers</option>
              {(r?.options?.passengers || []).map((u) => (
                <option key={u._id} value={u._id}>{u.name}, {u.email}</option>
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
            <div className="grid g4">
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
            <div className="grid g4">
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
          <div className="row wrap" style={{ marginTop: '.9rem' }}>
            {chips.map(([lbl, patch]) => (
              <span key={lbl} className="filter-chip">{lbl} <button type="button" aria-label={`Remove ${lbl}`} onClick={() => set(patch)}>×</button></span>
            ))}
          </div>
        )}
      </Card>

      {!s ? <Card><Empty loading={loading} error={error}>No report data.</Empty></Card> : (
        <>
          <div className="grid g4">
            <Stat label={`Completed / Total (${s.completionRate}%)`} value={`${s.completed} / ${s.totalRides}`} />
            <Stat label={`Gross fares (avg ${inr(s.avgFare)})`} value={inr(s.grossFares)} />
            <Stat label={`Distance (avg ${s.avgKm} km)`} value={`${s.totalKm} km`} />
            <Stat label={`Avg rating (${s.sosResolvedPct}% SOS resolved)`} value={s.avgRating ?? '—'} />
          </div>
          <div className="grid g4">
            <Stat label="Cancelled / Active" value={`${s.cancelled} / ${s.active}`} />
            <Stat label={`SOS alerts (${s.sosActive} active)`} value={s.sosTotal} />
            <Stat label={`Complaints (${s.openComplaints} open)`} value={s.complaintsTotal} />
            <Stat label="Avg wait / trip (min)" value={`${s.avgWaitMin ?? '—'} / ${s.avgDurationMin ?? '—'}`} />
          </div>

          <div className="grid g2">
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
                  <button type="button" className="btn btn-plain sm" onClick={() => onExport('all')} disabled={exporting}>
                    <Icon name="download" size={15} />Export all sheets (.xlsx)
                  </button>
                )}
                <button type="button" className="btn btn-go sm" onClick={() => onExport()} disabled={exporting}>
                  <Icon name="download" size={15} />Download Excel
                </button>
              </div>
            )}>
            {visibleTabs.length > 1 && (
              <div className="chips" role="tablist" style={{ marginBottom: '1rem' }}>
                {visibleTabs.map((t) => (
                  <button key={t} type="button" role="tab" aria-selected={activeSheet === t}
                    className={`chip ${activeSheet === t ? 'active' : ''}`}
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
                          <td>{x.driver ? `${x.driver.name}, ${x.driver.vehiclePlate}` : '—'}</td>
                          <td className="small">{x.pickup?.address} to {x.drop?.address}</td>
                          <td>{TIER_NAME[x.tier] || x.tier}</td>
                          <td>{x.km ?? '—'}</td>
                          <td>{inr(x.fare)}</td>
                          <td><State value={x.status} /></td>
                          <td>
                            {x.hasSos && <><State value="sos" label="SOS" /> </>}
                            {x.deviated && <><State value="off_route" label="Off route" /> </>}
                            {x.complaintStatus && <State value="open" label={`Complaint: ${x.complaintStatus}`} />}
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
                          <td><State value={d.verificationStatus} /></td>
                          <td><State value={d.status} /></td>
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
                          <td><State value={u.status} /></td>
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
                          <td>{a.driver ? `${a.driver.name}, ${a.driver.vehiclePlate}` : '—'}</td>
                          <td className="small">{a.ride ? `${a.ride.pickup?.address} to ${a.ride.drop?.address}` : 'Outside ride'}</td>
                          <td><State value={a.status === 'active' ? 'sos' : 'resolved'} label={a.status} /></td>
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
                          <td><State value={c.status} /></td>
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
                          <td><State value={p.status === 'success' ? 'completed' : 'cancelled'} label={p.status} /></td>
                          <td className="small">{p.ride ? `${p.ride.pickup?.address} to ${p.ride.drop?.address}` : 'Wallet top-up'}</td>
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
                  <button type="button" className="btn btn-plain sm" disabled={safePage === 0} onClick={() => setPage((p) => Math.max(0, p - 1))}>Prev</button>
                  <span className="small muted">{safePage + 1} / {totalPages}</span>
                  <button type="button" className="btn btn-plain sm" disabled={safePage >= totalPages - 1} onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}>Next</button>
                </div>
              </div>
            )}
          </Card>
        </>
      )}
    </main>
  );
}

function useAdminCounts() {
  const r = useApi('/admin/reports', { on: [...LIVE, 'sos:alert', 'drivers:changed', 'complaint:new'] });
  return { '': r.data?.sosActive || 0, people: r.data?.pendingDrivers || 0 };
}

export const admin = {
  useCounts: useAdminCounts,
  tabs: [{ to: '', label: 'Now' }, { to: 'people', label: 'People' }, { to: 'trips', label: 'Trips' }, { to: 'reports', label: 'Reports' }],
  pages: { '': Now, people: People, trips: Trips, reports: Reports },
  moved: { drivers: 'people?show=drivers', users: 'people?show=passengers', rides: 'trips', complaints: 'trips?show=complaints', sos: 'trips?show=sos', zones: 'trips?show=area', faq: '' },
};
