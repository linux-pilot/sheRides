import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Avatar, Bars, Code, Empty, firstName, fmtDate, Icon, inr, Message, minutes, Plate, Screen, Section, Stars, StarInput, State, Two,
} from '../components/ui.jsx';
import { liveCar, metres, progress, tripMarkers } from '../components/MapView.jsx';
import { useShowMap, useSignOut } from '../components/Shell.jsx';
import { CallButton, Messages } from '../components/Chat.jsx';
import { Help } from '../components/Tickets.jsx';
import { DeleteAccount } from '../components/DeleteAccount.jsx';
import { liveSend, openFile, request, uploadDocument, useAction, useApi, useLive } from '../api.js';
import { KYC_TYPES, MONITORED, NEXT_STATUS, PHONE_INPUT, UPLOAD_ACCEPT, UPLOAD_HINT, uploadError } from '../constants.js';

const RIDE_EVENTS = ['ride:update'];

// True while the demo simulator drives the car, so the phone's real GPS does not fight it.
let simulating = false;

// While signed in, drivers share their real GPS position every 5 s (paused while the demo simulator drives).
// watchPosition stays silent while the car stands still, so a fix is also sent every 30 s: the server treats two
// silent minutes as lost GPS and alerts the passenger and the control room.
function useDriverGps() {
  useEffect(() => {
    if (!navigator.geolocation) return undefined;
    let last = 0;
    const send = (p) => {
      if (simulating || Date.now() - last < 5000) return;
      last = Date.now();
      liveSend('driver:location', { lat: p.coords.latitude, lng: p.coords.longitude });
    };
    const options = { enableHighAccuracy: true, maximumAge: 5000 };
    const watch = navigator.geolocation.watchPosition(send, () => {}, options);
    const beat = setInterval(() => navigator.geolocation.getCurrentPosition(send, () => {}, { ...options, timeout: 20000 }), 30000);
    return () => { navigator.geolocation.clearWatch(watch); clearInterval(beat); };
  }, []);
}

// Point at fraction t (0–1) along a path, measured by distance.
function along(path, t) {
  const seg = path.slice(1).map((p, i) => Math.hypot(p[0] - path[i][0], p[1] - path[i][1]));
  let left = seg.reduce((a, b) => a + b, 0) * t;
  for (let i = 0; i < seg.length; i++) {
    if (left <= seg[i] || i === seg.length - 1) {
      const f = seg[i] ? Math.min(1, left / seg[i]) : 0;
      return [path[i][0] + (path[i + 1][0] - path[i][0]) * f, path[i][1] + (path[i + 1][1] - path[i][1]) * f];
    }
    left -= seg[i];
  }
  return path[path.length - 1];
}

// Demo GPS: drives the car along the planned route (optionally with a detour) and streams it over the
// WebSocket exactly like real GPS, so route-deviation alerts can be shown without leaving the room.
// ponytail: demo control for the viva; real trips use the phone's GPS (useDriverGps).
function useSimulator(ride, setCar) {
  const [mode, setMode] = useState(null); // null | 'route' | 'detour'
  const step = useRef(0);
  useEffect(() => {
    if (!mode || !ride) return undefined;
    simulating = true;
    const path = ride.route;
    // Unit vector (in metres east/north) at right angles to the trip, so a detour leaves the route
    // whichever way the trip runs (a fixed "north" push would slide along a north-bound route).
    const [a, b] = [path[0], path[path.length - 1]];
    const kx = 111320 * Math.cos((a[0] * Math.PI) / 180);
    const ky = 110540;
    const dx = (b[1] - a[1]) * kx;
    const dy = (b[0] - a[0]) * ky;
    const len = Math.hypot(dx, dy) || 1;
    const tick = () => {
      step.current = Math.min(step.current + 1, 20);
      const t = step.current / 20;
      const [lat, lng] = along(path, t);
      // Detour pushes the car ~900 m sideways through the middle of the trip.
      const side = mode === 'detour' ? Math.sin(Math.PI * t) * 900 : 0;
      const point = { lat: lat + (side * dx) / len / ky, lng: lng - (side * dy) / len / kx };
      liveSend('driver:location', point);
      setCar((c) => ({ ...c, ...point, rideId: ride._id }));
    };
    tick();
    const timer = setInterval(tick, 1500);
    return () => { clearInterval(timer); simulating = false; };
  }, [mode, ride?._id]);
  const start = (m) => { step.current = 0; setMode(m); };
  return { mode, start, stop: () => setMode(null) };
}

// Shared by the Drive tab, the map and the other pages: her account, today's numbers and the trip under way.
// It lives above the tabs, so the GPS sender and the demo drive keep running whichever tab is open.
const DriveContext = createContext(null);
const useDrive = () => useContext(DriveContext);

function DriveProvider({ children }) {
  const me = useApi('/me', { on: ['driver:update'] }); // admin approvals arrive live
  const active = useApi('/rides/active', { on: RIDE_EVENTS });
  const earnings = useApi('/driver/earnings', { on: RIDE_EVENTS });
  const user = me.data?.user;
  const approved = user?.verificationStatus === 'approved';
  const online = approved && user.availability === 'online';
  const ride = active.data;
  const requests = useApi(online && !ride ? '/driver/requests' : null, { on: ['ride:request'] });
  const [carAt, setCarAt] = useState(null);
  const [finished, setFinished] = useState(null); // the trip she has just completed, until she moves on
  const sim = useSimulator(ride, setCarAt);
  useDriverGps();
  useLive(({ type, data }) => {
    if (type === 'deviation:alert' && ride && data.rideId === ride._id) setCarAt((c) => ({ ...c, ...data }));
    if (type === 'ride:alert') active.reload(); // her location was lost, or is back
  });
  useEffect(() => { if (!ride) sim.stop(); }, [ride?._id]);
  const value = {
    me, user, approved, online, active, ride, earnings, requests, request: requests.data?.[0], car: ride && liveCar(ride, carAt), finished, setFinished, sim,
  };
  return <DriveContext.Provider value={value}>{children}</DriveContext.Provider>;
}

function useMapView() {
  const { ride, car, request: next, finished } = useDrive();
  const shown = ride || next || finished;
  if (!shown) return {};
  const from = ride && MONITORED.includes(ride.status) && !car?.deviated ? progress(ride.route, car)?.from : 0;
  return { markers: tripMarkers(shown, car, 'You'), route: shown.route, from };
}

/* ---------- Drive tab: one screen per step ---------- */

function Drive() {
  const { user, me, active, ride, request: next, online, finished } = useDrive();
  const [asking, setAsking] = useState(null); // id of the ride whose passenger is in the car: show the keypad
  const keypad = ride?.status === 'driver_assigned' && asking === ride._id;
  useShowMap(!keypad);
  if (!user || (active.loading && !active.data)) return <Screen><Empty loading={me.loading || active.loading} error={me.error || active.error} /></Screen>;
  if (keypad) return <EnterCode onBack={() => setAsking(null)} />;
  if (ride?.status === 'driver_assigned') return <PickUp onAboard={() => setAsking(ride._id)} />;
  if (ride) return <Driving />;
  if (finished) return <Done key={finished._id} />;
  if (online && next) return <Request key={next._id} />;
  return <Waiting />;
}

const Fact = ({ value, children }) => <div><b>{value}</b>{children}</div>;

function Waiting() {
  const { me, user, approved, online, earnings, requests } = useDrive();
  const { run, busy, msg } = useAction();
  const go = (availability) => run(async () => {
    const r = await request('/driver/availability', { method: 'PUT', body: { availability } });
    me.setData((d) => ({ ...d, user: { ...d.user, availability: r.availability } }));
  });
  const e = earnings.data;
  const today = (
    <div className="facts rule">
      <Fact value={e ? inr(e.today) : '…'}>earned today</Fact><Fact value={e ? e.todayTrips : '…'}>{e?.todayTrips === 1 ? 'trip' : 'trips'} today</Fact><Fact value={user.rating || 'New'}>your rating</Fact>
    </div>
  );
  if (!approved) {
    const rejected = user.verificationStatus === 'rejected';
    return (
      <Screen title={rejected ? 'We could not approve you yet' : 'We are checking your documents'}
        sub={rejected ? 'Please upload clear documents, and we will check them again.' : 'You can go online as soon as our team approves you. This page changes by itself.'}>
        <Link className="btn btn-go big" to="/driver/documents">Your documents</Link>
      </Screen>
    );
  }
  return online ? (
    <Screen title="You’re online" sub="The next request near you will open here by itself.">
      <Message msg={{ ...msg, error: msg.error || requests.error }} />
      <button className="btn btn-plain" disabled={busy} onClick={() => go('offline')}>Go offline</button>
      {today}
    </Screen>
  ) : (
    <Screen title="You’re offline" sub="Passengers can’t reach you. Go online when you’re ready to drive.">
      <Message msg={msg} />
      <button className="btn btn-go big" disabled={busy} onClick={() => go('online')}>Go online</button>
      {today}
    </Screen>
  );
}

function Request() {
  const { request: r, requests, active } = useDrive();
  const { run, busy, msg } = useAction();
  const answer = (action) => run(async () => {
    try {
      const taken = await request(`/driver/rides/${r._id}/${action}`, { method: 'POST' });
      if (action === 'accept') active.setData(taken); else requests.setData((list) => list.filter((x) => x._id !== r._id));
    } catch (err) {
      requests.reload();
      throw err;
    }
  });
  const more = requests.data.length - 1;
  return (
    <Screen>
      <div className="row spread"><h1 style={{ fontSize: '3.4rem' }}>{inr(r.fare)}</h1>
        <p className="muted" style={{ textAlign: 'right' }}>{r.km} km{r.durationMin ? <><br />about {minutes(r.durationMin)}</> : null}</p></div>
      <ul className="stops">
        <li><div><span>Pick up {firstName(r.user)} at</span><b>{r.pickup.address}</b></div></li>
        <li><div><span>Drop at</span><b>{r.drop.address}</b></div></li>
      </ul>
      <Message msg={msg} />
      <button className="btn btn-go big" disabled={busy} onClick={() => answer('accept')}>Accept</button>
      <button className="btn btn-quiet" disabled={busy} onClick={() => answer('reject')}>Skip this one{more > 0 ? `, ${more} more waiting` : ''}</button>
    </Screen>
  );
}

const Passenger = ({ person, children }) => (
  <div className="row"><Avatar name={person?.name} /><Two title={person?.name}>{children}</Two>
    <Link className="icon-btn" to="/driver/messages" aria-label={`Message ${firstName(person)}`}><Icon name="chat" /></Link><CallButton name={firstName(person)} /></div>
);
// Opens the phone's maps app. Only the place itself is passed on.
const Directions = ({ to }) => (
  <a className="btn btn-plain grow" target="_blank" rel="noreferrer" href={`https://www.google.com/maps/dir/?api=1&destination=${to.lat},${to.lng}`}><Icon name="nav" />Directions</a>
);

function DemoGps() {
  const { sim, ride } = useDrive();
  return (
    <details className="faq rule">
      <summary>Demo: move the car by itself</summary>
      <div className="stack answer" style={{ paddingRight: 0 }}>
        <p>Drives the car along the route, so the passenger and the control room see it move. A detour goes about 900 m off the route and raises the alert{MONITORED.includes(ride.status) ? '' : ' (once she has given her code)'}.</p>
        <div className="row wrap">
          <button className="btn btn-plain sm" onClick={() => sim.start('route')}>Drive the route</button>
          <button className="btn btn-plain sm" onClick={() => sim.start('detour')}>Take a detour</button>
          {sim.mode && <button className="btn btn-plain sm" onClick={sim.stop}>Stop</button>}
        </div>
      </div>
    </details>
  );
}

function PickUp({ onAboard }) {
  const { ride, active, user } = useDrive();
  const { run, busy, msg } = useAction();
  const cancel = () => window.confirm('Cancel this trip? Your passenger will have to find another driver.') && run(async () => {
    await request(`/rides/${ride._id}/cancel`, { method: 'POST', body: { reason: 'Cancelled by driver' } });
    active.setData(null);
  });
  return (
    <Screen>
      <div><p className="muted">Pick up at</p><h1>{ride.pickup.address}</h1></div>
      <Passenger person={ride.user}>She is checking your plate: {user.vehiclePlate}</Passenger>
      <Message msg={msg} />
      <button className="btn btn-go big" onClick={onAboard}>She’s in the car</button>
      <div className="row"><Directions to={ride.pickup} /><button className="btn btn-plain bad grow" disabled={busy} onClick={cancel}>Cancel trip</button></div>
      <DemoGps />
    </Screen>
  );
}

function EnterCode({ onBack }) {
  const { ride, active } = useDrive();
  const [digits, setDigits] = useState('');
  const { run, busy, msg, setMsg } = useAction();
  // The right code starts the trip and sets it on its way: one step for her, two states for the ride.
  const start = (otp) => run(async () => {
    try {
      active.setData(await request(`/rides/${ride._id}/start`, { method: 'POST', body: { otp } }));
    } catch (err) {
      setDigits('');
      if (err.status === 409) active.reload();
      throw err;
    }
    active.setData(await request(`/rides/${ride._id}/status`, { method: 'POST', body: { status: 'en_route' } }));
  });
  const enter = (value) => {
    if (busy) return;
    const next = value.replace(/\D/g, '').slice(0, 6);
    setDigits(next);
    if (next) setMsg({ error: '', ok: '' });
    if (next.length === 6) start(next);
  };
  return (
    <Screen fill>
      <button className="back text-btn" onClick={onBack}><Icon name="back" size={20} />Back</button>
      <div className="stack tight"><h1>Ask {firstName(ride.user)} for her code</h1>
        {msg.error ? <div className="error" role="alert" style={{ marginTop: '.4rem' }}>{msg.error}</div>
          : <p className="muted">{busy ? 'Checking…' : 'It is the 6 digits on her screen. The trip starts as soon as they match.'}</p>}</div>
      <Code digits={digits} size="lg">
        <input aria-label="Her 6-digit code" inputMode="none" autoComplete="off" autoFocus value={digits} onChange={(e) => enter(e.target.value)} />
      </Code>
      <div className="keypad" aria-label="Number pad" role="group">
        {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => <button key={n} type="button" onClick={() => enter(digits + n)}>{n}</button>)}
        <span /><button type="button" onClick={() => enter(`${digits}0`)}>0</button>
        <button type="button" aria-label="Delete the last digit" onClick={() => enter(digits.slice(0, -1))}><Icon name="erase" size={32} /></button>
      </div>
    </Screen>
  );
}

const FAR_M = 500; // finishing further than this from the drop asks first

function Driving() {
  const { ride, car, active, setFinished } = useDrive();
  const { run, busy, msg } = useAction();
  const way = progress(ride.route, car);
  const left = way ? way.left : 1;
  const off = car?.deviated ?? ride.deviated;
  const away = car ? metres(car, ride.drop) : 0;
  // One tap ends the trip. The ride still passes through every state, so the control room's "ended far from the drop"
  // check and the messages to her contacts work as before.
  const finish = () => {
    if (away > FAR_M && !window.confirm(`You are still ${(away / 1000).toFixed(1)} km from ${ride.drop.address}. Finish the trip here?`)) return;
    run(async () => {
      let now = ride;
      try {
        while (NEXT_STATUS[now.status]) now = await request(`/rides/${ride._id}/status`, { method: 'POST', body: { status: NEXT_STATUS[now.status] } });
      } catch (err) {
        active.reload();
        throw err;
      }
      setFinished(now);
      active.setData(null);
    });
  };
  return (
    <Screen>
      <div><p className="muted">Driving to</p><h1 style={{ fontSize: '2.4rem' }}>{ride.drop.address}</h1></div>
      <div className="facts">
        {ride.durationMin && <Fact value={`${Math.max(1, Math.round(ride.durationMin * left))} min`}>left</Fact>}
        <Fact value={`${(ride.km * left).toFixed(1)} km`}>to go</Fact><Fact value={inr(ride.fare)}>fare</Fact>
      </div>
      {off ? <div className="notice sos" role="alert"><Icon name="alert" />You’re off the planned route. {firstName(ride.user)} and our control room have been told.</div>
        : ride.gpsLost ? <div className="notice sos" role="alert"><Icon name="alert" />We can’t see your location. Keep this page open and turn location on.</div>
          : ride.route?.length > 2 && <div className="notice ok"><Icon name="check" size={24} width={2.6} />You’re on the planned route</div>}
      <Message msg={msg} />
      <button className="btn btn-go big" style={{ fontSize: '1.3rem' }} disabled={busy} onClick={finish}>{busy ? 'Finishing…' : `Finish trip at ${ride.drop.address}`}</button>
      <div className="row"><Directions to={ride.drop} /><Link className="btn btn-plain grow" to="/driver/messages"><Icon name="chat" />Message</Link></div>
      <DemoGps />
    </Screen>
  );
}

function RatePassenger({ ride, onDone }) {
  const [stars, setStars] = useState(0);
  const { run, busy, msg } = useAction();
  const send = async (n) => {
    if (busy) return;
    setStars(n);
    if (await run(() => request(`/rides/${ride._id}/rate`, { method: 'POST', body: { stars: n } }), 'Thank you, saved.')) onDone?.();
  };
  return (
    <div className="stack tight"><h2>How was {firstName(ride.user)} as a passenger?</h2>
      {msg.ok ? <p><Stars n={stars} /> <span className="muted">Saved</span></p> : <StarInput value={stars} onChange={send} />}
      {msg.error && <Message msg={msg} />}</div>
  );
}

function Done() {
  const { finished, setFinished, earnings } = useDrive();
  const e = earnings.data;
  return (
    <Screen title={`${inr(finished.fare)} earned`} sub={e && !earnings.loading ? `That makes ${inr(e.today)} from ${e.todayTrips} trip${e.todayTrips === 1 ? '' : 's'} today.` : ' '}>
      <div className="rule"><RatePassenger ride={finished} /></div>
      <button className="btn btn-go big" onClick={() => setFinished(null)}>Ready for the next trip</button>
    </Screen>
  );
}

/* ---------- Earnings ---------- */

function Earnings() {
  const { earnings: { data, loading, error }, user } = useDrive();
  const trips = useApi('/rides', { on: RIDE_EVENTS });
  const [rating, setRating] = useState(null);
  if (!data) return <Screen title="Earnings"><Empty loading={loading} error={error} /></Screen>;
  return (
    <Screen title={`${inr(data.week)} this week`} sub={`From ${data.weekTrips} trip${data.weekTrips === 1 ? '' : 's'} in the last 7 days`}>
      <Bars data={data.daily} label={(d) => d.day} value={(d) => d.amount} />
      <p className="row"><Icon name="wallet" size={24} />{inr(data.walletBalance)} in your SheRides wallet</p>
      <Section title="Trips">
        {!trips.data?.length ? <Empty loading={trips.loading} error={trips.error}>Your finished trips will appear here.</Empty> : (
          <ul className="lines">
            {trips.data.map((r) => (
              <li key={r._id} className="block">
                <div className="row"><Two title={`${r.pickup.address} to ${r.drop.address}`}>{r.user?.name}, {fmtDate(r.createdAt)}</Two>
                  {r.status === 'completed' ? <strong style={{ fontSize: '1.2rem' }}>{inr(r.fare)}</strong> : <State value="cancelled" />}</div>
                {r.status === 'completed' && (r.myRating ? <p className="small muted">You gave {firstName(r.user)} <Stars n={r.myRating} /></p>
                  : rating === r._id ? <RatePassenger ride={r} onDone={trips.reload} />
                    : <button className="text-btn" onClick={() => setRating(r._id)}>Rate {firstName(r.user)}</button>)}
              </li>
            ))}
          </ul>
        )}
        {data.totalTrips > 0 && <p className="muted">{data.totalTrips} trips in all{user?.rating ? `, rated ${user.rating}` : ''}</p>}
      </Section>
    </Screen>
  );
}

/* ---------- You ---------- */

const STATUS_NOTE = {
  approved: ['ok', 'You’re approved to drive. Passengers see your name, rating and plate.'],
  pending: ['', 'Our team is checking your documents. You can go online once they approve you.'],
  rejected: ['sos', 'We could not approve your documents. Please upload clear ones and we will check again.'],
};

function DocumentList({ user, view }) {
  return (
    <ul className="lines">
      {KYC_TYPES.map((t) => {
        const d = user.documents.find((x) => x.type === t);
        return (
          <li key={t}><Two title={t}>{d ? <State value={d.status} label={d.status === 'pending' ? 'Being checked' : undefined} /> : 'Not uploaded'}</Two>
            {view && d && <button className="text-btn" aria-label={`View ${t}`} onClick={() => openFile(d.path)}>View</button>}</li>
        );
      })}
    </ul>
  );
}

function You() {
  const { me, user } = useDrive();
  const leave = useSignOut();
  if (!user) return <Screen title="You"><Empty loading={me.loading} error={me.error} /></Screen>;
  const [tone, note] = STATUS_NOTE[user.verificationStatus];
  const more = [['ratings', 'Ratings from passengers'], ['support', 'Help and support'], ['details', 'Your details']];
  return (
    <Screen title={user.name}>
      <div className={`notice ${tone}`}>{note}</div>
      <div className="stack tight"><Plate>{user.vehiclePlate}</Plate><p className="muted">{user.vehicleModel}</p></div>
      <Section title="Your documents" action={<Link className="text-btn" to="/driver/documents">View or upload</Link>}><DocumentList user={user} /></Section>
      <Section title="More">
        <ul className="lines">
          {more.map(([to, title]) => <li key={to}><Link className="line-btn" to={`/driver/${to}`}><Two title={title} /><span className="chev"><Icon name="next" size={20} /></span></Link></li>)}
          <li><button className="line-btn" onClick={leave}><Two title="Sign out" /></button></li>
        </ul>
      </Section>
    </Screen>
  );
}

function Documents() {
  const { me, user } = useDrive();
  const [type, setType] = useState(KYC_TYPES[0]);
  const [file, setFile] = useState(null);
  const { run, busy, msg, setMsg } = useAction();
  const pick = (e) => {
    const f = e.target.files[0];
    const problem = uploadError(f);
    setMsg({ error: problem, ok: '' });
    setFile(problem ? null : f);
    if (problem) e.target.value = '';
  };
  const upload = async (e) => {
    e.preventDefault();
    const form = e.target;
    const saved = await run(() => uploadDocument(type, file), `${type} uploaded. We will check it soon.`);
    if (!saved) return;
    me.setData((d) => ({ ...d, user: saved }));
    setFile(null);
    form.reset();
  };
  if (!user) return <Screen back="/driver/you" title="Your documents"><Empty loading={me.loading} error={me.error} /></Screen>;
  return (
    <Screen back="/driver/you" title="Your documents" sub="Our team checks these by hand before you can go online.">
      <DocumentList user={user} view />
      <Section title="Upload a document">
        <form onSubmit={upload} className="stack">
          <div><label htmlFor="dt">Which one?</label><select id="dt" value={type} onChange={(e) => setType(e.target.value)}>{KYC_TYPES.map((t) => <option key={t}>{t}</option>)}</select></div>
          <div><label htmlFor="up">File ({UPLOAD_HINT})</label><input id="up" type="file" accept={UPLOAD_ACCEPT} onChange={pick} /></div>
          {user.verificationStatus === 'approved' && type === KYC_TYPES[0] && <p className="muted">A new licence has to be checked again, so you will go offline until we approve it.</p>}
          <Message msg={msg} />
          <button className="btn btn-go" disabled={busy || !file}>{busy ? 'Uploading…' : 'Upload'}</button>
        </form>
      </Section>
    </Screen>
  );
}

function Ratings() {
  const { user } = useDrive();
  const { data, loading, error } = useApi('/driver/ratings');
  return (
    <Screen back="/driver/you" title={user?.rating ? `Rated ${user.rating}` : 'Ratings from passengers'}>
      {!data?.length ? <Empty loading={loading} error={error}>No ratings yet. They appear after your trips.</Empty> : (
        <ul className="lines">
          {data.map((r) => <li key={r._id}><Avatar name={r.ride?.user?.name} /><Two title={<>{r.ride?.user?.name || 'Passenger'} <Stars n={r.stars} /></>}>{r.feedback || 'No comment'}, {fmtDate(r.createdAt)}</Two></li>)}
        </ul>
      )}
    </Screen>
  );
}

function Details() {
  const { me, user } = useDrive();
  const { run, busy, msg } = useAction();
  if (!user) return <Screen back="/driver/you" title="Your details"><Empty loading={me.loading} error={me.error} /></Screen>;
  const save = (e) => {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(e.target));
    run(async () => me.setData(await request('/me', { method: 'PUT', body })), 'Saved.');
  };
  return (
    <Screen back="/driver/you" title="Your details">
      <dl className="kv">
        <dt>Name</dt><dd>{user.name}</dd><dt>Email</dt><dd>{user.email}</dd><dt>Car</dt><dd>{user.vehicleModel}, {user.vehiclePlate}</dd><dt>Licence</dt><dd>{user.licenseNumber}</dd>
      </dl>
      <p className="muted">These were checked against your documents. To change one, write to support.</p>
      <form onSubmit={save} className="stack">
        <div><label htmlFor="dp">Phone</label><input id="dp" name="phone" defaultValue={user.phone} required {...PHONE_INPUT} /></div>
        <Message msg={msg} />
        <button className="btn btn-go" disabled={busy}>Save</button>
      </form>
      <DeleteAccount balance={user.walletBalance} removes="name, phone, email, licence, car details and uploaded documents" />
    </Screen>
  );
}

export const driver = {
  Provider: DriveProvider,
  useMapView,
  tabs: [{ to: '', label: 'Drive', icon: 'car' }, { to: 'earnings', label: 'Earnings', icon: 'chart' }, { to: 'you', label: 'You', icon: 'user' }],
  pages: {
    '': Drive, earnings: Earnings, you: You, documents: Documents, ratings: Ratings, details: Details,
    messages: () => <Messages role="driver" />, support: () => <Help back="/driver/you" />,
  },
  moved: { trip: '', profile: 'documents', tickets: 'support', faq: 'support' },
};
