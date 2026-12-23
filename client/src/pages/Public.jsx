import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Code, inr, Logo, Message, Plate } from '../components/ui.jsx';
import { FaqItem, FaqList } from '../components/Faq.jsx';
import { geocode, getSession, login, register, request, ROLE_HOME, uploadDocument, useAction, useApi } from '../api.js';
import { LICENCE, NAME_INPUT, PHONE_INPUT, UPLOAD_ACCEPT, UPLOAD_HINT, uploadError } from '../constants.js';

function SiteNav() {
  const home = ROLE_HOME[getSession()?.role];
  return (
    <header className="wide site-nav">
      <Logo />
      <nav aria-label="Main">
        {!home && <Link className="nav-link" to="/signup?role=driver">Drive with us</Link>}
        <Link className="nav-link minor" to="/faq">Questions</Link>
        <Link className="btn btn-plain sm" to={home || '/signin'}>{home ? 'Open SheRides' : 'Sign in'}</Link>
      </nav>
    </header>
  );
}
const SiteFoot = () => <footer className="wide site-foot"><span className="strong">In an emergency, call 112.</span><Link className="text-btn" to="/faq">Questions</Link><span className="muted">SheRides, Ahmedabad</span></footer>;

const Meet = () => (
  <div className="meet">
    <p>Match the plate.</p><Plate size="lg">GJ 01 AB 1234</Plate>
    <p>Say the code.</p><Code digits="261441" size="lg" />
    <p>Only then does the car move.</p>
  </div>
);

function FareCheck() {
  const home = ROLE_HOME[getSession()?.role];
  const [places, setPlaces] = useState({ from: '', to: '' });
  const [trip, setTrip] = useState(null);
  const { run, busy, msg } = useAction();
  const set = (k) => (e) => { setPlaces({ ...places, [k]: e.target.value }); setTrip(null); };
  const submit = (e) => {
    e.preventDefault();
    run(async () => {
      const pickup = await geocode(places.from.trim());
      const drop = await geocode(places.to.trim());
      setTrip(await request('/fares', { method: 'POST', body: { pickup, drop } }));
    });
  };
  return (
    <>
      <form className="fare-form" onSubmit={submit}>
        <div><label htmlFor="from">From</label><input id="from" required maxLength={200} placeholder="CG Road, Navrangpura" value={places.from} onChange={set('from')} /></div>
        <div><label htmlFor="to">To</label><input id="to" required maxLength={200} placeholder="Vastrapur Lake" value={places.to} onChange={set('to')} /></div>
        <button className="btn btn-go" disabled={busy}>{busy ? 'Checking…' : 'See the fare'}</button>
      </form>
      <Message msg={msg} />
      {trip && (
        <div className="fares" role="status">
          {trip.fares.map((f) => <span key={f.id}><b>{inr(f.fare)}</b> {f.name.replace('SheRides ', '')}</span>)}
          <span className="muted">{trip.km} km, about {trip.durationMin} min</span>
          <Link className="btn btn-ink sm" to={home || '/signup'}>{home ? 'Open SheRides' : 'Sign up to book'}</Link>
        </div>
      )}
    </>
  );
}

const STEPS = [
  ['Say where', 'Tap a saved place or type an address. You see the fare before you book.'],
  ['Meet her', 'Match the plate, get in, then tell your driver the code on your screen.'],
  ['Ride', 'People you trust get updates. We watch the route the whole way.'],
  ['Arrive', 'The fare leaves your wallet by itself. No cash, no surge pricing.'],
];
const TROUBLE = [
  ['One tap sends SOS', 'Your trusted contacts get an email with your location, your driver and her plate. Our control room sees your car live.'],
  ['Off the route? We both know', 'If the car goes more than 500 m off the planned route, you and our control room are told at once.'],
  ['Your number stays yours', 'You and your driver message and call inside SheRides. Neither of you sees the other’s number.'],
];

export function Home() {
  const { data: tiers } = useApi('/tiers');
  const questions = [
    { q: 'What does a ride cost?', a: tiers ? `${tiers.map((t) => `${t.name.replace('SheRides ', '')} is ₹${t.base} plus ₹${t.perKm} per km`).join('. ')}. The price never goes up with demand or time of day.` : 'A base fare plus a rate per km. The price never goes up with demand or time of day.' },
    { q: 'What does it cost to cancel?', a: 'Nothing. Cancel any time before your driver enters your code.' },
    { q: 'Can I pay with cash, UPI or card?', a: 'No. Fares are paid from your SheRides wallet only.' },
    { q: 'Where can I ride?', a: 'Anywhere within 35 km of the centre of Ahmedabad, at any hour.' },
    { q: 'Can a man book a ride for me?', a: 'No. Only women can have an account.' },
  ];
  return (
    <>
      <SiteNav />
      <main>
        <section className="wide hero">
          <div className="hero-main">
            <h1>Rides where safety is the default setting.</h1>
            <p className="lead">Women drive. Women ride. Our team checks every driver’s documents by hand before her first trip.</p>
            <FareCheck />
          </div>
          <Meet />
        </section>
        <section className="band sheet"><div className="wide">
          <h2>What a ride looks like</h2>
          <ol className="cols steps-4">{STEPS.map(([t, d], i) => <li key={t}><h3>{i + 1}. {t}</h3>{d}</li>)}</ol>
        </div></section>
        <section className="band"><div className="wide">
          <h2>If something goes wrong</h2>
          <ul className="cols fills">{TROUBLE.map(([t, d]) => <li key={t}><h3>{t}</h3>{d}</li>)}</ul>
        </div></section>
        <section className="wide split" style={{ paddingBottom: '4.5rem' }}>
          <h2 style={{ fontSize: 'clamp(2.1rem, 7vw, 2.75rem)' }}>Common questions</h2>
          <div className="faq">{questions.map((item) => <FaqItem key={item.q} item={item} />)}<p style={{ paddingTop: '1rem' }}><Link to="/faq">All questions</Link></p></div>
        </section>
        <section className="band ink"><div className="wide row wrap spread" style={{ gap: '1.5rem' }}>
          <div style={{ flex: '1 1 min(100%, 420px)' }}><h2>Drive with SheRides</h2>
            <p className="lead" style={{ marginTop: '.8rem' }}>Only carry women. Choose your own hours. Upload your licence, registration and insurance, and start once we approve them.</p></div>
          <Link className="btn btn-gold big" to="/signup?role=driver">Apply to drive</Link>
        </div></section>
      </main>
      <SiteFoot />
    </>
  );
}

export function FaqPublic() {
  return (
    <>
      <SiteNav />
      <main className="wide" style={{ maxWidth: 860, paddingTop: '1.5rem', paddingBottom: '3rem' }}>
        <h1 style={{ fontSize: 'clamp(2.4rem, 9vw, 3.4rem)', marginBottom: '1rem' }}>Common questions</h1>
        <FaqList />
      </main>
      <SiteFoot />
    </>
  );
}

const AuthPage = ({ children }) => <><SiteNav /><main className="wide auth">{children}<Meet /></main><SiteFoot /></>;

const Roles = ({ roles, value, onChange }) => (
  <div className="chips" role="radiogroup" aria-label="Account type">
    {roles.map(([id, name]) => <button key={id} type="button" role="radio" aria-checked={value === id} className={`chip ${value === id ? 'active' : ''}`} onClick={() => onChange(id)}>{name}</button>)}
  </div>
);

export function SignIn() {
  const nav = useNavigate();
  const [role, setRole] = useState('passenger');
  const { run, busy, msg, setMsg } = useAction();
  const submit = async (e) => {
    e.preventDefault();
    const form = new FormData(e.target);
    const as = await run(() => login(role, form.get('email'), form.get('password')));
    if (as) nav(ROLE_HOME[as]);
  };
  return (
    <AuthPage>
      <form onSubmit={submit}>
        <h1>Welcome back</h1>
        <Roles roles={[['passenger', 'I ride'], ['driver', 'I drive'], ['admin', 'Control room'], ['support', 'Support']]} value={role} onChange={(r) => { setRole(r); setMsg({ error: '', ok: '' }); }} />
        <div><label htmlFor="email">Email</label><input id="email" name="email" type="email" required autoComplete="email" /></div>
        <div><label htmlFor="pw">Password</label><input id="pw" name="password" type="password" required autoComplete="current-password" /></div>
        <Message msg={msg} />
        <button className="btn btn-go" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
        <p>New here? <Link to="/signup">Create an account</Link></p>
      </form>
    </AuthPage>
  );
}

export function GetStarted() {
  const nav = useNavigate();
  const [role, setRole] = useState(new URLSearchParams(location.search).get('role') === 'driver' ? 'driver' : 'passenger');
  const { run, busy, msg, setMsg } = useAction();
  const checkFile = (e) => {
    const problem = uploadError(e.target.files[0]);
    setMsg({ error: problem, ok: '' });
    if (problem) e.target.value = '';
  };
  const submit = async (e) => {
    e.preventDefault();
    const { licensePhoto, ...fields } = Object.fromEntries(new FormData(e.target));
    if (fields.gender !== 'female') { setMsg({ error: 'SheRides is for women only, so we cannot create this account.', ok: '' }); return; }
    const done = await run(async () => {
      await register(role, fields);
      // The account exists now; if the licence upload fails, the documents page lets her try again.
      if (role === 'driver' && licensePhoto?.size) await uploadDocument(LICENCE, licensePhoto).catch(() => {});
    });
    if (done) nav(role === 'driver' ? '/driver/documents' : ROLE_HOME[role]);
  };
  return (
    <AuthPage>
      <form onSubmit={submit}>
        <h1>{role === 'driver' ? 'Apply to drive' : 'Create your account'}</h1>
        <Roles roles={[['passenger', 'I want to ride'], ['driver', 'I want to drive']]} value={role} onChange={(r) => { setRole(r); setMsg({ error: '', ok: '' }); }} />
        <div><label htmlFor="name">Full name</label><input id="name" name="name" required {...NAME_INPUT} autoComplete="name" /></div>
        <div className="pair">
          <div><label htmlFor="email">Email</label><input id="email" name="email" type="email" required autoComplete="email" /></div>
          <div><label htmlFor="phone">Phone</label><input id="phone" name="phone" required {...PHONE_INPUT} autoComplete="tel" /></div>
        </div>
        <div><label htmlFor="gender">Gender</label>
          <select id="gender" name="gender" required defaultValue="">
            <option value="" disabled>Select</option><option value="female">Female</option><option value="male">Male</option><option value="other">Other</option>
          </select></div>
        {role === 'driver' && (
          <>
            <div className="pair">
              <div><label htmlFor="lic">Licence number</label><input id="lic" name="licenseNumber" required placeholder="GJ01 20190012345" /></div>
              <div><label htmlFor="plate">Number plate</label><input id="plate" name="vehiclePlate" required placeholder="GJ 01 AB 1234" /></div>
            </div>
            <div><label htmlFor="model">Car model</label><input id="model" name="vehicleModel" required placeholder="Maruti Swift" /></div>
            <div><label htmlFor="licPhoto">Photo of your licence ({UPLOAD_HINT})</label><input id="licPhoto" name="licensePhoto" type="file" accept={UPLOAD_ACCEPT} required onChange={checkFile} /></div>
            <p className="muted">Our team checks your documents before you can go online.</p>
          </>
        )}
        <div><label htmlFor="pw">Password, at least 8 characters</label><input id="pw" name="password" type="password" required minLength={8} maxLength={72} autoComplete="new-password" /></div>
        <Message msg={msg} />
        <button className="btn btn-go" disabled={busy}>{busy ? 'Creating your account…' : role === 'driver' ? 'Apply to drive' : 'Create account'}</button>
        <p>Already have an account? <Link to="/signin">Sign in</Link></p>
      </form>
    </AuthPage>
  );
}
