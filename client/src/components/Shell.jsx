import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { ErrorBoundary, Icon, Logo } from './ui.jsx';
import { MapView } from './MapView.jsx';
import { SosModal } from './SosModal.jsx';
import { getSession, signOut, useApi, useLive, useSession } from '../api.js';

const noCounts = () => ({});

export function useSignOut() {
  const nav = useNavigate();
  return () => { if (window.confirm('Sign out of SheRides?')) { signOut(); nav('/', { replace: true }); } };
}

// Live toasts. The server sends `notification` only to passengers, `sos:alert` only to admins, and
// `deviation:alert` and `ride:alert` to the ride's passenger and driver and to admins.
// Trip steps are only read out (not drawn) on the Ride screen, which is showing the same thing.
function Toasts({ role }) {
  const { pathname } = useLocation();
  const [items, setItems] = useState([]);
  const push = (t) => {
    const id = Math.random().toString(36).slice(2);
    setItems((list) => [...list.slice(-2), { ...t, id }]);
    setTimeout(() => setItems((list) => list.filter((x) => x.id !== id)), t.alert ? 12000 : 6000);
  };
  useLive(({ type, data }) => {
    if (type === 'notification') push({ text: data.message, alert: data.alert, quiet: pathname === '/app' && data.trip && data.trip !== 'cancelled' });
    // Passengers already get these ride warnings as a notification.
    if (type === 'ride:alert' && role !== 'passenger') push({ text: data.text, alert: data.alert });
    if (type === 'sos:mail' && role === 'admin' && !data.ok) push({ alert: true, text: `${data.name}'s emergency contacts were not all emailed about the SOS. Call her.` });
    if (type === 'deviation:alert' && role !== 'passenger') {
      push(data.deviated
        ? { alert: true, text: `Off route: the car is ${data.offM} m from the planned way.` }
        : { text: 'Back on the planned route.' });
    }
    if (type === 'sos:alert' && data.status === 'active') push({ alert: true, text: `SOS from ${data.name} (${data.raisedBy}). It is first in the queue.` });
  });
  return (
    <div className="toasts" aria-live="assertive">
      {items.map((t) => (
        <div key={t.id} className={t.quiet ? 'vh' : `toast ${t.alert ? 'alert' : ''}`} role={t.alert ? 'alert' : 'status'}>
          <span className="grow">{t.text}</span>
          {!t.quiet && <button className="icon-btn" aria-label="Dismiss" onClick={() => setItems((l) => l.filter((x) => x.id !== t.id))}><Icon name="x" size={18} /></button>}
        </div>
      ))}
    </div>
  );
}

// What a screen may ask of the shell around it: { showMap, openSos }.
const ShellContext = createContext(null);
export const useOpenSos = () => useContext(ShellContext).openSos;
// On a phone the map is shown only by screens that ask for it; on a laptop it always sits beside the panel.
export function useShowMap(on = true) {
  const { showMap: show } = useContext(ShellContext);
  useLayoutEffect(() => {
    if (!on) return undefined;
    show(true);
    return () => show(false);
  }, [on, show]);
}

// Passenger and driver: a map, one panel with the next step, three tabs and SOS in a fixed place.
// `Provider` holds the area's live trip (and always-on work such as the driver's GPS); `useMapView` turns it into the map.
export function AppShell({ Provider, ...props }) {
  return <Provider><AppLayout {...props} /></Provider>;
}

function AppLayout({ role, base, tabs, useCounts = noCounts, useMapView }) {
  const counts = useCounts();
  const view = useMapView();
  const [withMap, setWithMap] = useState(false);
  const [sosOpen, setSosOpen] = useState(false);
  const panel = useRef(null);
  const { pathname } = useLocation();
  // An SOS still active after a reload or closed tab reopens the screen (it re-attaches, no new alert) so she can stand it down.
  const activeSos = useApi('/sos/active');
  useEffect(() => { if (activeSos.data) setSosOpen(true); }, [activeSos.data]);
  useEffect(() => { panel.current.scrollTop = 0; }, [pathname]);

  const links = (cls, icons) => tabs.map((t) => (
    <NavLink key={t.to} className={cls} to={t.to ? `${base}/${t.to}` : base} end={!t.to}>
      {icons && <Icon name={t.icon} size={24} />}{t.label}
      {counts[t.to] ? <span className="count">{counts[t.to]}<span className="vh"> new</span></span> : null}
    </NavLink>
  ));
  const openSos = () => setSosOpen(true);
  // The SOS screen stays up when the session has ended; the sign-in page waits until she closes it.
  const closeSos = () => (getSession() ? setSosOpen(false) : location.assign('/signin'));
  const sos = <button className="sos-btn" onClick={openSos} aria-label="Send SOS">SOS</button>;

  return (
    <ShellContext.Provider value={{ showMap: setWithMap, openSos }}>
      <div className={`app ${withMap ? 'with-map' : ''}`} {...(sosOpen ? { inert: '' } : {})}>
        <div className="app-map">
          <MapView wheel label="Map of the trip" {...view} />
          <div className="map-brand"><Logo to={base} /></div>
        </div>
        <main className="panel" ref={panel}>
          <div className="panel-head"><Logo to={base} /><nav aria-label="Main">{links('nav-link')}</nav></div>
          <ErrorBoundary key={pathname}><Outlet /></ErrorBoundary>
          <div className="panel-foot">{sos}</div>
        </main>
        <nav className="tabbar" aria-label="Main">{links('tab', true)}{sos}</nav>
      </div>
      {sosOpen && <SosModal role={role} onClose={closeSos} />}
      <Toasts role={role} />
    </ShellContext.Provider>
  );
}

// Control room and support desk: a header with the team's few sections, and the page below.
export function DeskShell({ role, base, tabs, useCounts }) {
  const counts = useCounts();
  const session = useSession();
  const leave = useSignOut();
  const { pathname } = useLocation();
  return (
    <>
      <div className="desk">
        <header className="desk-top">
          <Logo to={base} />
          <nav aria-label="Main">
            {tabs.map((t) => (
              <NavLink key={t.to} className="nav-link" to={t.to ? `${base}/${t.to}` : base} end={!t.to}>
                {t.label}{counts[t.to] ? <span className="count">{counts[t.to]}</span> : null}
              </NavLink>
            ))}
          </nav>
          <a className="nav-link" href="/faq" target="_blank" rel="noreferrer">Questions</a>
          <span className="muted">{session?.name}</span>
          <button className="text-btn" onClick={leave}>Sign out</button>
        </header>
        <ErrorBoundary key={pathname}><Outlet /></ErrorBoundary>
      </div>
      <Toasts role={role} />
    </>
  );
}
