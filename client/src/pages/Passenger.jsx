import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  Avatar, Code, Empty, firstName, fmtDate, Icon, inr, Message, minutes, Plate, Screen, Section, Stars, StarInput, State, Toggle, Two,
} from '../components/ui.jsx';
import { liveCar, metres, progress, tripMarkers } from '../components/MapView.jsx';
import { useShowMap, useSignOut } from '../components/Shell.jsx';
import { CallButton, Messages } from '../components/Chat.jsx';
import { Help } from '../components/Tickets.jsx';
import { DeleteAccount } from '../components/DeleteAccount.jsx';
import { geocode, localEmit, request, setSessionName, useAction, useApi, useLive } from '../api.js';
import { MAX_CONTACTS, MAX_PLACES, MONITORED, NAME_INPUT, PHONE_INPUT, TIER_NAME } from '../constants.js';

const RIDE_EVENTS = ['ride:update'];
const SAFETY_TIPS = [
  'Match the number plate and the driver’s name before you get in.',
  'Tell her your code only once you are inside the car.',
  'Keep trip sharing on, above all late at night.',
  'Sit in the back seat and keep your phone charged.',
];
const tierName = (id) => TIER_NAME[id].replace('SheRides ', '');

// Everything the Ride tab, the map and the You page share: her account, the ride under way and the one being booked.
const TripContext = createContext(null);
const useTrip = () => useContext(TripContext);

function TripProvider({ children }) {
  const me = useApi('/me', { on: RIDE_EVENTS });
  const active = useApi('/rides/active', { on: RIDE_EVENTS });
  const history = useApi('/rides', { on: RIDE_EVENTS });
  const [liveAt, setLiveAt] = useState(null);
  const [pickup, setPickup] = useState(null); // chosen by her; otherwise the first saved place
  const [draft, setDraft] = useState(null); // { pickup, drop, km, durationMin, route, fares } while choosing a car
  const [endedId, setEndedId] = useState(null); // the ride that has just finished, until she rates or skips it
  const ride = active.data;
  const last = useRef(null);
  const cancelled = useRef(null); // cancelled by her: nothing to report

  useLive(({ type, data }) => {
    if (!ride || data?.rideId !== ride._id) return;
    if (type === 'driver:location') setLiveAt(data);
    if (type === 'deviation:alert' || type === 'ride:alert') active.reload();
  });
  // The active ride going away means it was completed, or cancelled by the driver or the control room.
  useEffect(() => {
    if (last.current && last.current !== cancelled.current && !ride && !active.loading) setEndedId(last.current);
    last.current = ride?._id || null;
    if (ride) { setEndedId(null); setDraft(null); }
  }, [ride?._id, active.loading]);

  const cancel = async () => {
    if (!window.confirm('Cancel this ride? It is free.')) return;
    cancelled.current = ride._id;
    try {
      await request(`/rides/${ride._id}/cancel`, { method: 'POST', body: { reason: 'Cancelled by passenger' } });
      active.setData(null);
    } catch (err) {
      cancelled.current = null;
      alert(err.message);
      active.reload();
    }
  };
  const user = me.data?.user;
  const setPreference = async (key, value) => {
    try {
      me.setData(await request('/me', { method: 'PUT', body: { preferences: { [key]: value } } }));
    } catch (err) {
      alert(err.message);
    }
  };
  const value = {
    me, user, setPreference, active, ride, cancel, history, pickup, setPickup, draft, setDraft, endedId, setEndedId,
    car: ride && liveCar(ride, liveAt),
  };
  return <TripContext.Provider value={value}>{children}</TripContext.Provider>;
}

function useMapView() {
  const { ride, car, draft, history, endedId, user, pickup } = useTrip();
  if (ride) {
    const at = MONITORED.includes(ride.status) && !car?.deviated ? progress(ride.route, car)?.from : 0;
    return { markers: tripMarkers(ride, car, car?.deviated ? 'Your car, off the planned route' : 'Your car'), route: ride.route, from: at };
  }
  const shown = draft || history.data?.find((r) => r._id === endedId);
  if (shown) return { markers: tripMarkers(shown), route: shown.route };
  const at = pickup || user?.savedAddresses[0];
  return { markers: at ? [{ pos: [at.lat, at.lng], kind: 'pickup', label: at.address }] : [] };
}

/* ---------- Ride tab: one screen per step of the trip ---------- */

function Ride() {
  const { ride, active, draft, endedId, car } = useTrip();
  useShowMap();
  if (active.loading && !active.data) return <Screen><Empty loading /></Screen>;
  if (active.error && !ride) return <Screen><Empty error={active.error} /></Screen>;
  if (!ride) return endedId ? <Ended key={endedId} /> : draft ? <Choose /> : <WhereTo />;
  if (ride.status === 'requested') return <Finding />;
  if (ride.status === 'driver_assigned') return <PickUp />;
  return (car?.deviated ?? ride.deviated) ? <OffRoute key={ride._id} /> : <Riding />;
}

const samePlace = (a, b) => metres(a, b) < 50;
const PLACE_ICON = { home: 'home', work: 'work' };

function WhereTo() {
  const { user, me, history, pickup, setPickup, setDraft } = useTrip();
  const [text, setText] = useState('');
  const [changing, setChanging] = useState(false); // choosing the pick-up place instead of the destination
  const { run, busy, msg, setMsg } = useAction();
  if (!user) return <Screen><Empty loading={me.loading} error={me.error} /></Screen>;

  const saved = user.savedAddresses.map((a) => ({ ...a, title: a.label, sub: a.address, icon: PLACE_ICON[a.label.toLowerCase()] || 'pin' }));
  const recent = (history.data || []).flatMap((r) => [r.drop, r.pickup])
    .filter((p, i, all) => all.findIndex((q) => samePlace(p, q)) === i && !saved.some((s) => samePlace(p, s)))
    .map((p) => ({ ...p, _id: p.address, title: p.address, sub: 'You have been here before', icon: 'clock' }));
  const from = pickup || saved[0] || null;
  const askPickup = changing || !from;
  const q = text.trim().toLowerCase();
  const places = [...saved, ...recent]
    .filter((p) => (askPickup || !samePlace(p, from)) && (!q || `${p.title} ${p.address}`.toLowerCase().includes(q)))
    .slice(0, askPickup ? 5 : 3);

  const choose = ({ address, lat, lng }) => run(async () => {
    const place = { address, lat, lng };
    if (askPickup) {
      setPickup(place);
      setChanging(false);
    } else {
      const start = { address: from.address, lat: from.lat, lng: from.lng };
      if (samePlace(start, place)) throw new Error('That is your pick-up place too. Tap Change to be picked up somewhere else.');
      setDraft({ ...await request('/rides/estimate', { method: 'POST', body: { pickup: start, drop: place } }), pickup: start, drop: place });
    }
    setText('');
  });
  const submit = (e) => {
    e.preventDefault();
    const exact = places.find((p) => [p.title, p.address].some((t) => t.toLowerCase() === q));
    if (exact) choose(exact);
    else run(async () => geocode(text.trim())).then((hit) => hit && choose(hit));
  };

  return (
    <Screen title={askPickup ? 'Where should she pick you up?' : `Where to, ${firstName(user)}?`}>
      <form className="search" onSubmit={submit}>
        <input aria-label={askPickup ? 'Pick-up place' : 'Destination'} placeholder="Place or address" autoComplete="off" required maxLength={200} value={text}
          onChange={(e) => { setText(e.target.value); setMsg({ error: '', ok: '' }); }} />
        <button className="btn btn-go" disabled={busy} aria-label={askPickup ? 'Use this place' : 'See fares'}><Icon name="search" size={26} /></button>
      </form>
      <Message msg={msg} />
      {busy && <p className="muted" role="status">{askPickup ? 'Finding that place…' : 'Finding the way and the fare…'}</p>}
      {!askPickup && (
        <div className="row"><span className="pin pickup" style={{ flex: 'none', boxShadow: 'none', border: 0, width: 15, height: 15, margin: '0 3px' }} aria-hidden="true" />
          <div className="grow">Pick up at <b className="strong">{from.address}</b></div>
          <button className="text-btn" onClick={() => { setChanging(true); setText(''); }}>Change</button></div>
      )}
      {changing && from && <button className="text-btn" style={{ alignSelf: 'flex-start' }} onClick={() => { setChanging(false); setText(''); }}>Keep {from.address}</button>}
      {places.length > 0 && (
        <ul className="lines" aria-label="Your places">
          {places.map((p) => (
            <li key={p._id}><button className="line-btn" disabled={busy} onClick={() => choose(p)}>
              <Icon name={p.icon} size={24} /><Two title={p.title}>{p.sub}</Two></button></li>
          ))}
        </ul>
      )}
    </Screen>
  );
}

function Choose() {
  const { draft, setDraft, user, me, active } = useTrip();
  const [tier, setTier] = useState(draft.fares[0].id);
  const { run, busy, msg } = useAction();
  const { fare } = draft.fares.find((f) => f.id === tier);
  const left = (user?.walletBalance ?? 0) - fare;
  const { pickup, drop } = draft;
  const book = () => run(async () => {
    try {
      active.setData(await request('/rides', { method: 'POST', body: { pickup, drop, tier, fare } }));
    } catch (err) {
      if (err.status === 402) me.reload();
      if (err.status === 409) setDraft({ ...await request('/rides/estimate', { method: 'POST', body: { pickup, drop } }), pickup, drop }); // the price changed
      throw err;
    }
  });
  return (
    <Screen>
      <button className="back text-btn" onClick={() => setDraft(null)}><Icon name="back" size={20} />Back</button>
      <div className="stack tight"><h1>{draft.drop.address}</h1>
        <p className="muted">{draft.km} km from {draft.pickup.address}, about {minutes(draft.durationMin)}</p></div>
      <div className="stack" role="radiogroup" aria-label="Car type" style={{ gap: '.6rem' }}>
        {draft.fares.map((f) => (
          <button key={f.id} type="button" role="radio" aria-checked={tier === f.id} className={`tier ${tier === f.id ? 'active' : ''}`} onClick={() => setTier(f.id)}>
            <Icon name="car" size={30} /><Two title={tierName(f.id)}>{f.desc}</Two><strong>{inr(f.fare)}</strong>
          </button>
        ))}
      </div>
      <Message msg={msg} />
      {left >= 0 ? (
        <>
          <p className="muted row"><Icon name="wallet" />From your wallet. {inr(left)} left after this trip.</p>
          <button className="btn btn-go" onClick={book} disabled={busy || !user}>{busy ? 'Booking…' : `Book ${tierName(tier)} for ${inr(fare)}`}</button>
        </>
      ) : (
        <>
          <p className="muted row"><Icon name="wallet" />Your wallet has {inr(user?.walletBalance)}. You need {inr(-left)} more.</p>
          <Link className="btn btn-go" to="/app/wallet">Add money</Link>
        </>
      )}
    </Screen>
  );
}

function Finding() {
  const { ride, cancel } = useTrip();
  return (
    <Screen title="Finding your driver" sub={`Asking verified women drivers near ${ride.pickup.address}. You can leave this screen: we’ll tell you.`}>
      <div className="waiting" role="progressbar" aria-label="Looking for a driver" />
      <div className="row"><Two title={ride.drop.address}>{tierName(ride.tier)}, {inr(ride.fare)}</Two><button className="btn btn-plain" onClick={cancel}>Cancel</button></div>
    </Screen>
  );
}

const DriverRow = ({ driver }) => (
  <div className="row">
    <Avatar name={driver.name} />
    <Two title={driver.name}><span className="verified"><Icon name="check" size={17} width={2.6} />{driver.rating ? `Verified, rated ${driver.rating}` : 'Verified, new driver'}</span></Two>
    <Link className="icon-btn" to="/app/messages" aria-label={`Message ${firstName(driver)}`}><Icon name="chat" /></Link>
    <CallButton name={firstName(driver)} />
  </div>
);

// Rough city estimate: roads are about 1.3 × the straight line, at 22 km/h.
const minutesAway = (a, b) => Math.max(1, Math.round((metres(a, b) * 1.3) / 1000 / 22 * 60));

function PickUp() {
  const { ride, car, cancel } = useTrip();
  const { driver } = ride;
  const name = firstName(driver);
  const near = car && metres(car, ride.pickup);
  return (
    <Screen title={near == null || near > 40000 ? `${name} is on her way` : near < 120 ? `${name} is here` : `${name} is about ${minutes(minutesAway(car, ride.pickup))} away`}>
      <DriverRow driver={driver} />
      <ol className="steps rule">
        <li>1. Match the plate on the {driver.vehicleModel}<Plate>{driver.vehiclePlate}</Plate></li>
        <li>2. Get in and tell {name} this code<Code digits={ride.otp} /></li>
      </ol>
      <div className="row spread" style={{ marginBottom: '-.6rem' }}><span className="muted">Waiting for {name} to enter it</span><button className="text-btn bad" onClick={cancel}>Cancel ride</button></div>
    </Screen>
  );
}

function ShareTrip() {
  const { user, setPreference } = useTrip();
  if (!user) return null;
  const people = user.emergencyContacts;
  const names = people.map(firstName);
  const list = names.length > 2 ? `${names[0]} and ${names.length - 1} others` : names.join(' and ');
  return (
    <div className="row">
      <Icon name="eye" size={26} />
      <Two title="Share this trip">
        {!people.length ? <Link to="/app/contacts">Add someone to tell</Link>
          : user.preferences.shareTrips ? `${list} will get an email when it ends` : 'Nobody is being told about this trip'}
      </Two>
      {people.length > 0 && <Toggle on={user.preferences.shareTrips} onChange={(on) => setPreference('shareTrips', on)} label="Share this trip" />}
    </div>
  );
}

function Riding() {
  const { ride, car } = useTrip();
  const way = progress(ride.route, car);
  const min = ride.durationMin && way ? Math.max(1, Math.round(ride.durationMin * way.left)) : ride.durationMin;
  // Route checks need the car's GPS and a road route (a 2-point route means the road router was down at booking).
  const watched = ride.route?.length > 2;
  return (
    <Screen {...(ride.status === 'arrived' ? { title: `You’re at ${ride.drop.address}`, sub: `${firstName(ride.driver)} is closing the trip.` }
      : { title: min ? `About ${minutes(min)}` : 'On the way', sub: `to ${ride.drop.address}` })}>
      {ride.status !== 'arrived' && (ride.gpsLost
        ? <div className="notice sos" role="alert"><Icon name="alert" />We have lost the car’s location, so we cannot check the route. Our control room knows.</div>
        : watched ? <div className="notice ok"><Icon name="check" size={24} width={2.6} />On the planned route. We’ll tell you if that changes.</div>
          : <div className="notice"><Icon name="alert" />We could not plan a road route for this trip, so we cannot warn you if the car leaves it.</div>)}
      <ShareTrip />
      <div className="rule stack"><DriverRow driver={ride.driver} /><Plate size="sm">{ride.driver.vehiclePlate}</Plate></div>
    </Screen>
  );
}

// "I'm okay" only quiets this screen: the control room keeps its alert until the car is back on the route.
function OffRoute() {
  const { ride, car } = useTrip();
  const [okay, setOkay] = useState(false);
  if (okay) {
    return (
      <Screen title={`On the way to ${ride.drop.address}`}>
        <div className="notice sos"><Icon name="alert" />Off the planned route. Our control room is still watching.</div>
        <ShareTrip />
        <div className="rule stack"><DriverRow driver={ride.driver} /><Plate size="sm">{ride.driver.vehiclePlate}</Plate></div>
      </Screen>
    );
  }
  return (
    <Screen>
      <h1 className="row" role="alert" style={{ alignItems: 'flex-start' }}><span style={{ color: 'var(--sos)' }}><Icon name="alert" size={34} /></span>Your car has left the route</h1>
      <p>It is {car?.offM ? `${car.offM} m` : 'more than 500 m'} off the way to {ride.drop.address}. Our control room can see it and has your driver’s details.</p>
      <button className="btn btn-plain" onClick={() => setOkay(true)}>I’m okay, it’s a detour</button>
      <button className="btn btn-sos big" onClick={() => localEmit('sos:open')}>Send SOS</button>
      <DriverRow driver={ride.driver} />
    </Screen>
  );
}

function RateForm({ ride, onDone, children }) {
  const [stars, setStars] = useState(0);
  const [feedback, setFeedback] = useState('');
  const { run, busy, msg } = useAction();
  const send = async (e) => {
    e.preventDefault();
    if (await run(() => request(`/rides/${ride._id}/rate`, { method: 'POST', body: { stars, feedback } }))) onDone();
  };
  return (
    <form onSubmit={send} className="stack">
      <h2>How was your ride with {firstName(ride.driver)}?</h2>
      <StarInput value={stars} onChange={setStars} />
      <div><label htmlFor="fb">Anything to add? <span className="muted" style={{ fontWeight: 400 }}>Optional</span></label>
        <textarea id="fb" rows={2} maxLength={300} value={feedback} onChange={(e) => setFeedback(e.target.value)} /></div>
      <Message msg={msg} />
      <div className="row">{children}<button className="btn btn-go grow" disabled={!stars || busy}>Send rating</button></div>
    </form>
  );
}

function Ended() {
  const { history, endedId, setEndedId, user } = useTrip();
  const ride = history.data?.find((r) => r._id === endedId);
  const wallet = useApi('/wallet');
  const close = () => { setEndedId(null); history.reload(); };
  if (!ride) return <Screen title="Your trip has ended"><Empty loading={history.loading} error={history.error} /><button className="btn btn-plain" onClick={close}>Done</button></Screen>;
  if (ride.status === 'cancelled') {
    return (
      <Screen title="Your ride was cancelled" sub={`${ride.cancel?.by === 'driver' ? 'Your driver cancelled it.' : 'Our control room cancelled it.'} You have not been charged.`}>
        <button className="btn btn-go" onClick={close}>Book another ride</button>
      </Screen>
    );
  }
  const payment = wallet.data?.payments.find((p) => p.ride === ride._id);
  return (
    <Screen title={`You’re at ${ride.drop.address}`}
      sub={payment?.status === 'failed' ? `${inr(ride.fare)} could not be taken from your wallet. Please add money.` : `${inr(ride.fare)} paid from your wallet. ${user ? `${inr(user.walletBalance)} left.` : ''}`}>
      <div className="rule"><RateForm ride={ride} onDone={close}><button type="button" className="btn btn-plain" onClick={close}>Skip</button></RateForm></div>
    </Screen>
  );
}

/* ---------- Trips ---------- */

const WHO = { passenger: 'You', driver: 'Your driver', admin: 'Our control room' };

function Trips() {
  const { history: { data, loading, error }, setDraft, ride, setEndedId } = useTrip();
  const nav = useNavigate();
  const { run, busy, msg } = useAction();
  const again = ({ pickup, drop }) => run(async () => {
    setDraft({ ...await request('/rides/estimate', { method: 'POST', body: { pickup, drop } }), pickup, drop });
    setEndedId(null);
    nav('/app');
  });
  return (
    <Screen title="Your trips">
      <Message msg={msg} />
      {!data?.length ? <Empty loading={loading} error={error}>No trips yet. Your first one will appear here.</Empty> : (
        <ul className="lines plain">
          {data.map((r) => (
            <li key={r._id} className="block stack" style={{ display: 'flex', alignItems: 'stretch', flexDirection: 'column', gap: '.6rem' }}>
              <div className="row"><Two title={r.drop.address}>From {r.pickup.address}, {fmtDate(r.createdAt)}</Two>
                {r.status === 'completed' ? <strong style={{ fontSize: '1.2rem' }}>{inr(r.fare)}</strong> : <State value="cancelled" />}</div>
              {r.status === 'cancelled' && <p className="muted small">{WHO[r.cancel?.by] || 'You'} cancelled. No charge.</p>}
              {r.status === 'completed' && !r.myRating && r.driver && (
                <div className="notice" style={{ padding: '.45rem .5rem .45rem 1rem', fontWeight: 400 }}><span className="grow">You haven’t rated {firstName(r.driver)}</span>
                  <Link className="btn btn-plain sm" to={`/app/trips/${r._id}`}>Rate</Link></div>
              )}
              <div className="row" style={{ gap: '.5rem' }}>
                {!ride && <button className="btn btn-plain sm" disabled={busy} onClick={() => again(r)}>Go again</button>}
                <Link className="btn btn-plain sm" to={`/app/trips/${r._id}`} aria-label={`Get help with the trip to ${r.drop.address}`}>Get help</Link>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Screen>
  );
}

function TripPage() {
  const { id } = useParams();
  const { history } = useTrip();
  const ride = history.data?.find((r) => r._id === id);
  const [text, setText] = useState('');
  const { run, busy, msg } = useAction();
  if (!ride) return <Screen back="/app/trips" title="Trip"><Empty loading={history.loading} error={history.error}>We could not find that trip.</Empty></Screen>;
  const report = async (e) => {
    e.preventDefault();
    if (await run(() => request('/complaints', { method: 'POST', body: { ride: id, description: text } }), 'Sent to our control room. We’ll tell you what we decide.')) setText('');
  };
  return (
    <Screen back="/app/trips" title={ride.drop.address} sub={`From ${ride.pickup.address}, ${fmtDate(ride.createdAt)}`}>
      <dl className="kv">
        <dt>{ride.status === 'completed' ? 'Paid' : 'Status'}</dt><dd>{ride.status === 'completed' ? inr(ride.fare) : 'Cancelled, no charge'}</dd>
        <dt>Car type</dt><dd>{TIER_NAME[ride.tier]}, {ride.km} km</dd>
        {ride.driver && <><dt>Driver</dt><dd>{ride.driver.name}, {ride.driver.vehicleModel}, {ride.driver.vehiclePlate}</dd></>}
        {ride.cancel?.reason && <><dt>Reason</dt><dd>{ride.cancel.reason}</dd></>}
        {ride.myRating && <><dt>Your rating</dt><dd><Stars n={ride.myRating} /></dd></>}
      </dl>
      {ride.status === 'completed' && !ride.myRating && <div className="rule"><RateForm ride={ride} onDone={history.reload} /></div>}
      <form className="stack rule" onSubmit={report}>
        <h2>Something went wrong?</h2>
        <div><label htmlFor="cmp">Tell our control room what happened</label>
          <textarea id="cmp" rows={4} required maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} /></div>
        <Message msg={msg} />
        <button className="btn btn-plain" disabled={busy || !text.trim()}>{busy ? 'Sending…' : 'Send complaint'}</button>
        <p className="muted">Lost something, or a question about money? <Link to="/app/support">Write to support</Link></p>
      </form>
    </Screen>
  );
}

/* ---------- You ---------- */

const PREFERENCES = [
  ['shareTrips', 'Share my trip', 'Your people get an email when a driver accepts, and when the ride starts and ends'],
  ['emailUpdates', 'Email me about my rides', 'When a driver accepts, a receipt after each trip, and if a ride is cancelled'],
];

const ContactRow = ({ c, children }) => <li><Avatar name={c.name} /><Two title={c.name}>{c.relation}, {c.email}</Two>{children}</li>;

function You() {
  const { me, user, setPreference } = useTrip();
  const { notifications } = usePassengerCounts();
  const leave = useSignOut();
  if (!user) return <Screen title="You"><Empty loading={me.loading} error={me.error} /></Screen>;
  const people = user.emergencyContacts;
  const more = [
    ['notifications', 'Notifications', notifications],
    ['places', 'Saved places'],
    ['safety', 'How we keep you safe'],
    ['support', 'Help and support'],
    ['profile', 'Your details'],
  ];
  return (
    <Screen title={user.name}>
      <div className="wallet"><div>Wallet<strong>{inr(user.walletBalance)}</strong></div><Link className="btn btn-ink" to="/app/wallet">Add money</Link></div>
      <Section title="Who we tell in an emergency">
        {!people.length && <p className="muted">Nobody yet. Add someone who should hear if you press SOS.</p>}
        <ul className="lines">
          {people.map((c) => <ContactRow key={c._id} c={c} />)}
          <li><Link className="line-btn" to="/app/contacts" style={{ color: 'var(--cider-text)', fontWeight: 600 }}>{people.length ? 'Add or remove people' : 'Add someone'}</Link></li>
        </ul>
      </Section>
      <Section title="On every trip">
        <ul className="lines">
          {PREFERENCES.map(([k, title, sub]) => <li key={k}><Two title={title}>{sub}</Two><Toggle on={user.preferences[k]} onChange={(v) => setPreference(k, v)} label={title} /></li>)}
        </ul>
      </Section>
      <Section title="More">
        <ul className="lines">
          {more.map(([to, title, n]) => (
            <li key={to}><Link className="line-btn" to={`/app/${to}`}><Two title={title} />{n ? <span className="count">{n}</span> : null}<span className="chev"><Icon name="next" size={20} /></span></Link></li>
          ))}
          <li><button className="line-btn" onClick={leave}><Two title="Sign out" /></button></li>
        </ul>
      </Section>
    </Screen>
  );
}

function Wallet() {
  const { me, draft } = useTrip();
  const { data, loading, error, setData } = useApi('/wallet', { on: RIDE_EVENTS });
  const [amount, setAmount] = useState(500);
  const { run, busy, msg } = useAction();
  const topUp = (e) => {
    e.preventDefault();
    run(async () => {
      const { balance, payment } = await request('/wallet', { method: 'POST', body: { amount: Number(amount) } });
      setData((d) => ({ balance, payments: [payment, ...(d?.payments || [])] }));
      me.reload();
    }, `${inr(amount)} added.`);
  };
  return (
    <Screen back="/app/you" title="Wallet" sub="Each fare is taken from here when the trip ends.">
      <div className="wallet"><div>You have<strong>{data ? inr(data.balance) : '…'}</strong></div></div>
      {/* ponytail: mock top-up: money appears instantly. Upgrade: Razorpay checkout. */}
      <form onSubmit={topUp} className="stack">
        <div><label htmlFor="amt">Amount to add, ₹50 to ₹10,000</label>
          <input id="amt" type="number" inputMode="numeric" min="50" max="10000" step="1" required value={amount} onChange={(e) => setAmount(e.target.value)} /></div>
        <div className="chips">{[200, 500, 1000].map((v) => <button type="button" key={v} className={`chip ${Number(amount) === v ? 'active' : ''}`} onClick={() => setAmount(v)}>{inr(v)}</button>)}</div>
        <Message msg={msg} />
        <button className="btn btn-go" disabled={busy}>{busy ? 'Adding…' : `Add ${inr(amount)}`}</button>
        {draft && msg.ok && <Link className="btn btn-plain" to="/app">Back to your booking</Link>}
        <p className="muted small">This is a demo: no real money moves.</p>
      </form>
      <Section title="Money in and out">
        {!data?.payments.length ? <Empty loading={loading} error={error}>Nothing yet.</Empty> : (
          <ul className="lines">
            {data.payments.map((p) => {
              const credit = p.method === 'topup';
              return (
                <li key={p._id}><Two title={credit ? 'Money added' : 'Ride'}>{fmtDate(p.createdAt)}</Two>
                  {p.status === 'failed' ? <State value="failed" label={`${inr(p.amount)} not paid`} />
                    : <strong style={credit ? { color: 'var(--leaf-text)' } : undefined}>{credit ? '+' : '−'}{inr(p.amount)}</strong>}</li>
              );
            })}
          </ul>
        )}
      </Section>
    </Screen>
  );
}

function Contacts() {
  const { me, user } = useTrip();
  const { run, busy, msg } = useAction();
  const list = user?.emergencyContacts || [];
  const add = async (e) => {
    e.preventDefault();
    const form = e.target;
    const body = Object.fromEntries(new FormData(form));
    if (await run(async () => me.setData(await request('/me/contacts', { method: 'POST', body })), `${body.name} added.`)) form.reset();
  };
  const remove = (c) => window.confirm(`Remove ${c.name}?`)
    && run(async () => me.setData(await request(`/me/contacts/${c._id}`, { method: 'DELETE' })), `${c.name} removed.`);
  return (
    <Screen back="/app/you" title="Who we tell in an emergency" sub="If you press SOS we email them your location, driver and car. They also hear about each trip while Share my trip is on.">
      {!user ? <Empty loading={me.loading} error={me.error} /> : list.length > 0 && (
        <ul className="lines">{list.map((c) => <ContactRow key={c._id} c={c}><button className="text-btn bad" disabled={busy} aria-label={`Remove ${c.name}`} onClick={() => remove(c)}>Remove</button></ContactRow>)}</ul>
      )}
      <Message msg={msg} />
      {list.length >= MAX_CONTACTS ? <p className="muted">You have added {MAX_CONTACTS} people, which is the most you can.</p> : (
        <Section title="Add someone">
          <form onSubmit={add} className="stack">
            <div><label htmlFor="cn">Name</label><input id="cn" name="name" required {...NAME_INPUT} maxLength={60} /></div>
            <div><label htmlFor="cr">Who is she or he to you?</label><input id="cr" name="relation" required maxLength={30} placeholder="Sister" /></div>
            <div><label htmlFor="ce">Email</label><input id="ce" name="email" type="email" required maxLength={120} /></div>
            <div><label htmlFor="cp">Phone</label><input id="cp" name="phone" required {...PHONE_INPUT} /></div>
            <button className="btn btn-go" disabled={busy}>Add</button>
          </form>
        </Section>
      )}
    </Screen>
  );
}

function Places() {
  const { me, user } = useTrip();
  const { run, busy, msg } = useAction();
  const list = user?.savedAddresses || [];
  const add = async (e) => {
    e.preventDefault();
    const form = e.target;
    const f = Object.fromEntries(new FormData(form));
    const ok = await run(async () => {
      const at = await geocode(f.address.trim());
      me.setData(await request('/me/addresses', { method: 'POST', body: { label: f.label.trim(), ...at } }));
    }, `${f.label} saved.`);
    if (ok) form.reset();
  };
  return (
    <Screen back="/app/you" title="Saved places" sub="They appear on the Ride tab, so you can book in two taps.">
      {!user ? <Empty loading={me.loading} error={me.error} /> : list.length > 0 && (
        <ul className="lines">
          {list.map((a) => (
            <li key={a._id}><Icon name={PLACE_ICON[a.label.toLowerCase()] || 'pin'} size={24} /><Two title={a.label}>{a.address}</Two>
              <button className="text-btn bad" aria-label={`Remove ${a.label}`} disabled={busy}
                onClick={() => run(async () => me.setData(await request(`/me/addresses/${a._id}`, { method: 'DELETE' })), `${a.label} removed.`)}>Remove</button></li>
          ))}
        </ul>
      )}
      <Message msg={msg} />
      {list.length < MAX_PLACES && (
        <Section title="Save a place">
          <form onSubmit={add} className="stack">
            <div><label htmlFor="pl">Name</label><input id="pl" name="label" required maxLength={30} placeholder="Home, Work, Gym" /></div>
            <div><label htmlFor="pa">Address</label><input id="pa" name="address" required maxLength={200} placeholder="CG Road, Navrangpura" /></div>
            <button className="btn btn-go" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
          </form>
        </Section>
      )}
    </Screen>
  );
}

function Safety() {
  const { user } = useTrip();
  const { data: cfg } = useApi('/safety/config');
  const { data: s } = useApi('/me/stats');
  const safeguards = [
    ['Verified women drivers only', 'Our team checks every driver’s documents before her first trip'],
    ['Your ride code', 'The car starts only after the driver enters your 6 digits'],
    ['Route watch', `You and our control room are told if the car goes more than ${cfg?.deviationM ?? 500} m off the planned way, or its location is lost`],
    ['Service area', cfg ? `Pick-up and drop are always within ${cfg.serviceArea.radiusKm} km of ${cfg.serviceArea.name}, at any hour` : 'Pick-up and drop are always inside our area'],
    ['Your number stays private', 'You and your driver never see each other’s number'],
  ];
  return (
    <Screen back="/app/you" title="How we keep you safe">
      {s && (
        <div className="facts">
          <div><b>{s.ridesCompleted}</b>trips</div><div><b>{s.safetyScore}%</b>without SOS</div>
          <div><b>{s.avgWaitMin != null ? `${s.avgWaitMin} min` : 'None yet'}</b>average wait</div>
        </div>
      )}
      <Section title="On every ride">
        <ul className="lines">
          {safeguards.map(([t, d]) => <li key={t}><span style={{ color: 'var(--leaf-text)' }}><Icon name="check" size={24} width={2.6} /></span><Two title={t}>{d}</Two></li>)}
          <li><Icon name="eye" size={24} /><Two title="Trip sharing">{user?.preferences.shareTrips ? 'On. Your people get an email for each trip' : <>Off. <Link to="/app/you">Turn it on</Link></>}</Two></li>
        </ul>
      </Section>
      <Section title="What you can do"><ul style={{ paddingLeft: '1.2rem', display: 'grid', gap: '.5rem' }}>{SAFETY_TIPS.map((t) => <li key={t}>{t}</li>)}</ul></Section>
    </Screen>
  );
}

// Opening the page is reading it. The items that were new stay marked until she leaves.
function Notifications() {
  const { data, loading, error } = useApi('/notifications', { on: ['notification'] });
  const [fresh, setFresh] = useState(() => new Set());
  useEffect(() => {
    const unread = data?.filter((n) => !n.isRead).map((n) => n._id) || [];
    if (!unread.length) return;
    setFresh((old) => new Set([...old, ...unread]));
    request('/notifications/read', { method: 'PUT' }).then(() => localEmit('notifications:read')).catch(() => {});
  }, [data]);
  return (
    <Screen back="/app/you" title="Notifications">
      {!data?.length ? <Empty loading={loading} error={error}>Nothing yet. Trip updates will appear here.</Empty> : (
        <ul className="lines">
          {data.map((n) => <li key={n._id}><div className="grow"><span className={fresh.has(n._id) ? 'strong' : ''}>{n.message}</span><div className="muted small">{fmtDate(n.createdAt)}</div></div>{fresh.has(n._id) && <span className="count">New</span>}</li>)}
        </ul>
      )}
    </Screen>
  );
}

function Profile() {
  const { me, user } = useTrip();
  const { run, busy, msg } = useAction();
  if (!user) return <Screen back="/app/you" title="Your details"><Empty loading={me.loading} error={me.error} /></Screen>;
  const save = (e) => {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(e.target));
    run(async () => {
      const data = await request('/me', { method: 'PUT', body });
      me.setData(data);
      setSessionName(data.user.name);
    }, 'Saved.');
  };
  return (
    <Screen back="/app/you" title="Your details">
      <form onSubmit={save} className="stack">
        <div><label htmlFor="pn">Name</label><input id="pn" name="name" defaultValue={user.name} required {...NAME_INPUT} /></div>
        <div><label htmlFor="pp">Phone</label><input id="pp" name="phone" defaultValue={user.phone} required {...PHONE_INPUT} /></div>
        <div><label htmlFor="pe">Email</label><input id="pe" type="email" value={user.email} readOnly disabled /></div>
        <Message msg={msg} />
        <button className="btn btn-go" disabled={busy}>Save</button>
      </form>
      <DeleteAccount balance={user.walletBalance} removes="name, phone, email, emergency contacts, saved places and notifications" />
    </Screen>
  );
}

function usePassengerCounts() {
  const n = useApi('/notifications', { on: ['notification', 'notifications:read'] });
  const unread = n.data?.filter((x) => !x.isRead).length || 0;
  return { you: unread, notifications: unread };
}

export const passenger = {
  Provider: TripProvider,
  useMapView,
  useCounts: usePassengerCounts,
  tabs: [{ to: '', label: 'Ride', icon: 'nav' }, { to: 'trips', label: 'Trips', icon: 'list' }, { to: 'you', label: 'You', icon: 'user' }],
  pages: {
    '': Ride, trips: Trips, 'trips/:id': TripPage, you: You, messages: () => <Messages role="passenger" />, wallet: Wallet, contacts: Contacts,
    places: Places, safety: Safety, notifications: Notifications, support: () => <Help back="/app/you" />, profile: Profile,
  },
  // Addresses from before the redesign (bookmarks, old emails).
  moved: { tracking: '', history: 'trips', faq: 'support', settings: 'you' },
};
