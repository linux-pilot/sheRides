// Small presentational building blocks shared by every page.
import { Component } from 'react';
import { Link } from 'react-router-dom';

export const inr = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;
export const fmtDate = (d) => new Date(d).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
export const firstName = (person) => (person?.name || '').split(' ')[0];
export const minutes = (n) => `${n} minute${n === 1 ? '' : 's'}`;
// "just now", "4 min ago", "3 h ago", then the date.
export function ago(d) {
  const min = Math.floor((Date.now() - new Date(d)) / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  return min < 24 * 60 ? `${Math.floor(min / 60)} h ago` : fmtDate(d);
}

const PATHS = {
  home: 'M4 11l8-7 8 7v9h-5v-6H9v6H4z',
  work: 'M4 8h16v11H4zM9 8V5h6v3',
  pin: 'M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11zM12 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z',
  clock: 'M12 20a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM12 7.5V12l3 2',
  chat: 'M4 5h16v11H10l-4 4v-4H4z',
  wallet: 'M4 7h15v12H4zM4 7l11-3v3M15 13h1',
  bell: 'M6 16v-5a6 6 0 0 1 12 0v5l2 2H4zM10 21h4',
  user: 'M12 11.8a3.8 3.8 0 1 0 0-7.6 3.8 3.8 0 0 0 0 7.6zM4.5 20c1-4.5 4-6 7.5-6s6.5 1.5 7.5 6',
  car: 'M4 16v-4l2-5h12l2 5v4zM4 12h16M7.5 18.8a1.8 1.8 0 1 0 0-3.6 1.8 1.8 0 0 0 0 3.6zM16.5 18.8a1.8 1.8 0 1 0 0-3.6 1.8 1.8 0 0 0 0 3.6z',
  list: 'M5 7h14M5 12h14M5 17h9',
  chart: 'M5 19v-6M12 19V6M19 19v-9',
  alert: 'M12 4l9 16H3zM12 10v4.5M12 17.2v.1',
  star: 'M12 4l2.5 5.2 5.7.7-4.2 3.9 1.1 5.7L12 16.7l-5.1 2.8L8 13.8 3.8 9.9l5.7-.7z',
  check: 'M5 12.5l4.5 4.5L19 7',
  x: 'M6 6l12 12M18 6L6 18',
  back: 'M15 5l-7 7 7 7',
  next: 'M9 5l7 7-7 7',
  search: 'M11 17.5a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13zM16 16l4 4',
  eye: 'M3 12c2.5-4.5 5.5-6.5 9-6.5s6.5 2 9 6.5c-2.5 4.5-5.5 6.5-9 6.5S5.5 16.5 3 12zM12 14.8a2.8 2.8 0 1 0 0-5.6 2.8 2.8 0 0 0 0 5.6z',
  nav: 'M12 3l7 17-7-4-7 4z',
  send: 'M4 12l16-8-6 16-3-6z',
  erase: 'M9 6h11v12H9l-6-6zM12.5 9.5l5 5M17.5 9.5l-5 5',
  phone: 'M6 4h3l1.5 4.5L8.5 10a11 11 0 0 0 5.5 5.5l1.5-2L20 15v3a2 2 0 0 1-2 2A14 14 0 0 1 4 6a2 2 0 0 1 2-2z',
  download: 'M12 3v12m0 0l-4-4m4 4l4-4M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2',
};

export function Icon({ name, size = 22, width = 1.9 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  );
}

export function Logo({ to = '/' }) {
  return (
    <Link to={to} className="logo">
      <span className="logo-mark" aria-hidden="true" />
      SheRides
    </Link>
  );
}

// Things to match by eye: the car's number plate, and the ride code as one tile per digit.
export const Plate = ({ children, size = '' }) => <div className={`plate ${size}`}><span>{children}</span></div>;
export const Code = ({ digits, size = '', children }) => (
  <div className={`code ${size}`}>
    {!children && <span className="vh" style={{ display: 'block' }}>{`Code ${[...digits].join(' ')}`}</span>}
    {Array.from({ length: 6 }, (_, i) => <span key={i} aria-hidden="true">{digits[i] || ''}</span>)}
    {children}
  </div>
);
export const Avatar = ({ name }) => <span className="avatar" aria-hidden="true">{(name || '?')[0]}</span>;
export const Two = ({ title, children }) => <div className="two"><b>{title}</b>{children && <span>{children}</span>}</div>;

// One screen in the passenger/driver panel.
export function Screen({ title, sub, back, fill, children }) {
  return (
    <div className={`screen ${fill ? 'fill' : ''}`}>
      {back && <Link className="back" to={back}><Icon name="back" size={20} />Back</Link>}
      {title && <div className="stack tight"><h1>{title}</h1>{sub && <p className="muted">{sub}</p>}</div>}
      {children}
    </div>
  );
}
export function Section({ title, action, children }) {
  return (
    <section className="stack" style={{ gap: '.6rem' }}>
      {title && <div className="row spread"><h2>{title}</h2>{action}</div>}
      {children}
    </section>
  );
}

export function Card({ title, action, children }) {
  return (
    <section className="card">
      {title && <div className="card-title"><h2>{title}</h2>{action}</div>}
      {children}
    </section>
  );
}
export const Stat = ({ label, value }) => <div className="stat"><b>{value}</b><span>{label}</span></div>;

const TONE = {
  completed: 'ok', approved: 'ok', active: 'ok', resolved: 'ok', success: 'ok',
  pending: 'warn', open: 'warn', in_progress: 'warn', investigating: 'warn',
  cancelled: 'bad', rejected: 'bad', blocked: 'bad', failed: 'bad', off_route: 'sos', sos: 'sos',
};
// "in_progress" → "In progress" (explicit labels shown as given).
export const sentence = (v) => { const s = String(v).replace(/_/g, ' '); return s[0].toUpperCase() + s.slice(1); };
export const State = ({ value, label }) => <span className={`state ${TONE[value] || ''}`}>{label || sentence(value)}</span>;

export function Toggle({ on, onChange, label }) {
  return <button type="button" className={`toggle ${on ? 'on' : ''}`} role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)}><span /></button>;
}

export function Stars({ n }) {
  return <span className="rated" role="img" aria-label={`${n} of 5 stars`}>{'★'.repeat(n)}<i>{'★'.repeat(5 - n)}</i></span>;
}

export function StarInput({ value, onChange }) {
  return (
    <div className="stars" role="radiogroup" aria-label="Rating">
      {[1, 2, 3, 4, 5].map((n) => (
        <button key={n} type="button" role="radio" aria-checked={value === n} aria-label={`${n} star${n > 1 ? 's' : ''}`}
          className={n <= value ? 'on' : ''} onClick={() => onChange(n)}><Icon name="star" size={42} width={1.5} /></button>
      ))}
    </div>
  );
}

export function Message({ msg }) {
  if (msg.error) return <div className="error" role="alert">{msg.error}</div>;
  return msg.ok ? <div className="ok-msg" role="status">{msg.ok}</div> : null;
}

export function Empty({ loading, error, children }) {
  if (error) return <div className="error" role="alert">{error}</div>;
  return <p className="muted">{loading ? 'Loading…' : children}</p>;
}

// The tallest bar is drawn darker, so the best day reads at a glance.
export function Bars({ data, label, value }) {
  const max = Math.max(1, ...data.map(value));
  return (
    <div className="bars" role="img" aria-label={data.map((d) => `${label(d)}: ${value(d)}`).join(', ')}>
      {data.map((d) => (
        <div key={label(d)} className={!value(d) ? 'none' : value(d) === max ? 'top' : ''}>
          <small>{value(d) || ''}</small>
          <span style={{ height: `${(value(d) / max) * 100}%` }} />
          {label(d)}
        </div>
      ))}
    </div>
  );
}

// Catches a crash in part of the UI so the rest (tabs, SOS) keeps working.
export class ErrorBoundary extends Component {
  constructor(props) { super(props); this.state = { error: null }; }
  static getDerivedStateFromError(error) { return { error }; }
  componentDidCatch(error, info) { console.error('[SheRides] page crashed:', error, info.componentStack); }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="screen" role="alert" style={{ maxWidth: 520 }}>
        <h2>Something went wrong on this page</h2>
        <p>{this.props.full ? 'The app hit an unexpected error.' : 'The rest of SheRides still works, and so does SOS.'} Reloading usually fixes it.</p>
        <button className="btn btn-go" onClick={() => window.location.reload()}>Reload</button>
      </div>
    );
  }
}
