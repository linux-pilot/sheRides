import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Icon, Logo } from '../components/ui.jsx';
import { FaqList } from '../components/Faq.jsx';
import { login, register, ROLE_HOME, signOut, uploadDocument, useApi, useSession } from '../api.js';
import { LICENCE, NAME_INPUT, PHONE_INPUT, UPLOAD_ACCEPT, UPLOAD_HINT, uploadError } from '../constants.js';

const HERO_CTA = {
  passenger: { primary: 'Book a ride', secondary: { label: 'Safety centre', to: '/app/safety' } },
  driver: { primary: 'Go to dashboard', secondary: { label: 'Current trip', to: '/driver/trip' } },
  admin: { primary: 'Admin dashboard', secondary: { label: 'Live rides', to: '/admin/rides' } },
  support: { primary: 'Support desk', secondary: { label: 'Ticket queue', to: '/support/queue' } },
};

function PublicNav() {
  const session = useSession();
  const home = ROLE_HOME[session?.role];
  return (
    <header className="public-nav">
      <Logo />
      <nav className="row wrap" style={{ gap: '.5rem' }}>
        <Link to="/faq" className="btn btn-ghost btn-sm">FAQ</Link>
        {home ? (
          <>
            <Link to={home} className="btn btn-primary btn-sm">Dashboard</Link>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => { if (window.confirm('Sign out of SheRides?')) signOut(); }}>Sign out</button>
          </>
        ) : (
          <>
            <Link to="/signin" className="btn btn-ghost btn-sm">Sign in</Link>
            <Link to="/signup" className="btn btn-primary btn-sm">Get started</Link>
          </>
        )}
      </nav>
    </header>
  );
}

function PublicFooter() {
  return (
    <footer className="footer muted small">
      <span>© 2026 SheRides</span>
      <span className="row" style={{ gap: '1rem' }}>
        <Link to="/faq">FAQ</Link>
        <span>Emergency? Call 112</span>
      </span>
    </footer>
  );
}

const FEATURES = [
  { icon: 'users', title: 'Women-only', text: 'Only women can register. Every driver passes KYC and admin approval before her first trip.' },
  { icon: 'shield', title: 'Safety OTP', text: 'Your ride only starts when the driver enters the 6-digit OTP you share inside the car.' },
  { icon: 'route', title: 'Route deviation radar', text: 'If the car drifts off the planned route, you and our control room are alerted instantly.' },
  { icon: 'alert', title: 'One-tap SOS', text: 'One tap emails your location, driver and vehicle details to your trusted contacts and alerts our control room, which sees you live.' },
  { icon: 'pin', title: 'Geo-fenced, all day', text: 'Every ride, at any hour, starts and ends inside our service area, and our control room can see it live.' },
  { icon: 'chat', title: 'Private chat', text: 'Message your driver without ever sharing your phone number.' },
];

export function Home() {
  const tiers = useApi('/tiers').data || [];
  const session = useSession();
  const home = ROLE_HOME[session?.role];
  const cta = HERO_CTA[session?.role];
  return (
    <>
      <PublicNav />
      <section className="hero">
        <div className="hero-main">
          <span className="badge pink" style={{ alignSelf: 'flex-start' }}>For women, by women</span>
          <h1>Rides where safety is the <span className="grad-text">default</span> setting.</h1>
          <p>SheRides connects women passengers with verified women drivers, with SOS, live trip sharing and route monitoring built into every trip.</p>
          <div className="row wrap hero-cta">
            {home ? (
              <>
                <Link to={home} className="btn btn-primary">{cta.primary}</Link>
                <Link to={cta.secondary.to} className="btn btn-ghost">{cta.secondary.label}</Link>
              </>
            ) : (
              <>
                <Link to="/signup" className="btn btn-primary">Book your first ride</Link>
                <Link to="/signup?role=driver" className="btn btn-ghost">Drive with SheRides</Link>
              </>
            )}
          </div>
        </div>
        <div className="hero-art" aria-hidden="true">
          <svg className="blob" viewBox="0 0 400 400"><path d="M200 20c30 0 40 30 66 42s58 2 74 28-10 52-6 82 36 50 26 78-46 30-66 52-26 58-58 62-48-26-76-34-62 6-82-18 2-56-6-84-44-50-30-78 50-24 72-44 56-86 86-86z" /></svg>
          <div className="sticker">100%<br />her</div>
          <div className="ride-peek">
            <div className="row">
              <div className="avatar" style={{ width: 52, height: 52, borderRadius: 18, background: 'var(--purple)', color: 'var(--on-purple)' }}>A</div>
              <div><strong>Your driver is 3 min away</strong><div className="muted small">Verified · KYC approved</div></div>
            </div>
            <div className="otp-row"><span className="muted small">Safety OTP</span><span className="otp">••••••</span></div>
          </div>
          <div className="hero-pills">
            <span style={{ background: 'var(--sos)', color: '#fff' }}>SOS</span>
            <span style={{ flex: 2, background: 'var(--navy)', color: '#ffd9e3' }}>Trip shared live</span>
          </div>
        </div>
      </section>

      <section className="section cream">
        <h2>Safety, built into every kilometre</h2>
        <p className="muted">Not an add-on. Every SheRides trip ships with these safeguards switched on.</p>
        <div className="grid g3 bento" style={{ marginTop: '1.5rem' }}>
          {FEATURES.map((f) => (
            <div className="card lift" key={f.title}>
              <div className="feature-icon"><Icon name={f.icon} /></div>
              <h3>{f.title}</h3>
              <p className="muted" style={{ margin: 0 }}>{f.text}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="section">
        <h2>Pick your ride</h2>
        <p className="muted">Simple fares in ₹: base fare + per km. No surge pricing.</p>
        <div className="grid g2" style={{ marginTop: '1.5rem' }}>
          {tiers.map((t) => (
            <div className="card lift" key={t.id}>
              <div className="feature-icon" style={{ background: 'var(--pink-soft)', color: 'var(--pink)' }}><Icon name="car" /></div>
              <h3>{t.name}</h3>
              <p className="muted">{t.desc}</p>
              <div className="stat-value">₹{t.base} <span className="muted small">+ ₹{t.perKm}/km</span></div>
            </div>
          ))}
        </div>
      </section>

      <section id="faq" className="section cream">
        <h2>Frequently asked questions</h2>
        <p className="muted">Everything you need to know about SheRides, verification, safety and support.</p>
        <div style={{ marginTop: '1.5rem' }}>
          <FaqList />
        </div>
      </section>

      {!home && (
        <section className="cta-band">
          <h2>ready when<br />you are.</h2>
          <div className="row wrap">
            <Link to="/signup" className="btn">Create account</Link>
            <Link to="/signin" className="btn btn-ghost">Sign in</Link>
          </div>
        </section>
      )}

      <PublicFooter />
    </>
  );
}

export function FaqPublic() {
  return (
    <>
      <PublicNav />
      <section className="section">
        <h1 style={{ fontSize: 'clamp(1.7rem, 4vw, 2.4rem)' }}>Frequently asked questions</h1>
        <p className="muted">Everything you need to know about SheRides, verification, safety and support.</p>
        <div style={{ marginTop: '1.5rem' }}>
          <FaqList />
        </div>
      </section>
      <PublicFooter />
    </>
  );
}

function AuthLayout({ children, title, sub }) {
  return (
    <div className="auth-wrap">
      <div className="auth-side">
        <Logo />
        <div>
          <h1 style={{ fontSize: 'clamp(2.8rem, 5vw, 4.6rem)' }}>{title}</h1>
          <p style={{ fontSize: '1.15rem', fontWeight: 500, maxWidth: '26rem' }}>{sub}</p>
        </div>
        <p className="small" style={{ opacity: .7 }}>SheRides is open to women only. Every driver is checked by our team.</p>
      </div>
      <div className="auth-form">{children}</div>
    </div>
  );
}

function RoleTabs({ roles, value, onChange }) {
  return (
    <div className="tabs" role="tablist">
      {roles.map((r) => (
        <button type="button" role="tab" aria-selected={value === r} key={r} className={value === r ? 'active' : ''} onClick={() => onChange(r)}>{r}</button>
      ))}
    </div>
  );
}

export function SignIn() {
  const nav = useNavigate();
  const [role, setRole] = useState('passenger');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    const form = new FormData(e.target);
    setBusy(true);
    setError('');
    try {
      nav(ROLE_HOME[await login(role, form.get('email'), form.get('password'))]);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };
  return (
    <AuthLayout title="Welcome back." sub="Sign in to book, drive or keep SheRides safe.">
      <form onSubmit={submit}>
        <h2>Sign in</h2>
        <p className="muted">Choose your account type.</p>
        <RoleTabs roles={Object.keys(ROLE_HOME)} value={role} onChange={(r) => { setRole(r); setError(''); }} />
        {error && <div className="error" role="alert">{error}</div>}
        <div className="field"><label htmlFor="email">Email</label><input id="email" name="email" type="email" required autoComplete="email" placeholder="you@example.com" /></div>
        <div className="field"><label htmlFor="pw">Password</label><input id="pw" name="password" type="password" required autoComplete="current-password" /></div>
        <button className="btn btn-primary btn-block" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
        <p className="muted small" style={{ marginTop: '1rem', textAlign: 'center' }}>New here? <Link to="/signup">Get started</Link> · <Link to="/faq">FAQ</Link></p>
      </form>
    </AuthLayout>
  );
}

export function GetStarted() {
  const nav = useNavigate();
  const [role, setRole] = useState(new URLSearchParams(location.search).get('role') === 'driver' ? 'driver' : 'passenger');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const checkFile = (e) => {
    const problem = uploadError(e.target.files[0]);
    setError(problem);
    if (problem) e.target.value = '';
  };

  const submit = async (e) => {
    e.preventDefault();
    const form = Object.fromEntries(new FormData(e.target));
    if (form.gender !== 'female') {
      setError('SheRides is a women-only platform. We are unable to create this account.');
      return;
    }
    const { licensePhoto, ...fields } = form;
    setBusy(true);
    setError('');
    try {
      await register(role, fields);
    } catch (err) {
      setError(err.message);
      setBusy(false);
      return;
    }
    if (role === 'driver') {
      // Account exists now; if the licence upload fails, the KYC page lets her retry.
      if (licensePhoto?.size) await uploadDocument(LICENCE, licensePhoto).catch(() => {});
      nav(`${ROLE_HOME.driver}/profile`);
    } else nav(ROLE_HOME[role]);
  };

  return (
    <AuthLayout title="Join SheRides." sub={role === 'driver' ? 'Drive with flexible hours and passengers you can trust.' : 'Safe rides, verified drivers, trusted contacts in the loop.'}>
      <form onSubmit={submit}>
        <h2>Create account</h2>
        <RoleTabs roles={['passenger', 'driver']} value={role} onChange={(r) => { setRole(r); setError(''); }} />
        {error && <div className="error" role="alert">{error}</div>}
        <div className="field"><label htmlFor="name">Full name</label><input id="name" name="name" required {...NAME_INPUT} autoComplete="name" /></div>
        <div className="grid g2" style={{ gap: '.75rem' }}>
          <div className="field"><label htmlFor="email">Email</label><input id="email" name="email" type="email" required /></div>
          <div className="field"><label htmlFor="phone">Phone</label><input id="phone" name="phone" required {...PHONE_INPUT} autoComplete="tel" /></div>
        </div>
        <div className="field">
          <label htmlFor="gender">Gender</label>
          <select id="gender" name="gender" required defaultValue="">
            <option value="" disabled>Select</option>
            <option value="female">Female</option>
            <option value="male">Male</option>
            <option value="other">Other</option>
          </select>
        </div>
        {role === 'driver' && (
          <>
            <div className="grid g2" style={{ gap: '.75rem' }}>
              <div className="field"><label htmlFor="lic">Licence number</label><input id="lic" name="licenseNumber" required placeholder="GJ01 20190012345" /></div>
              <div className="field"><label htmlFor="plate">Vehicle plate</label><input id="plate" name="vehiclePlate" required placeholder="GJ 01 AB 1234" /></div>
            </div>
            <div className="field"><label htmlFor="model">Vehicle model</label><input id="model" name="vehicleModel" required /></div>
            <div className="field"><label htmlFor="licPhoto">Licence photo ({UPLOAD_HINT})</label><input id="licPhoto" name="licensePhoto" type="file" accept={UPLOAD_ACCEPT} required onChange={checkFile} /></div>
            <p className="muted small">Your documents are reviewed by our admin team before you can go online.</p>
          </>
        )}
        <div className="field"><label htmlFor="pw">Password</label><input id="pw" name="password" type="password" required minLength={8} maxLength={72} autoComplete="new-password" /></div>
        <button className="btn btn-primary btn-block" disabled={busy}>{busy ? 'Creating account…' : 'Create account'}</button>
        <p className="muted small" style={{ marginTop: '1rem', textAlign: 'center' }}>Already have an account? <Link to="/signin">Sign in</Link> · <Link to="/faq">FAQ</Link></p>
      </form>
    </AuthLayout>
  );
}
