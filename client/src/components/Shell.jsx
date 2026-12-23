import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { ErrorBoundary, Icon, Logo } from './ui.jsx';
import { MapView } from './MapView.jsx';
import { SosModal } from './SosModal.jsx';
import { PAST_STATUSES } from '../../../shared/rules.mjs';
import { getSession, ROLE_HOME, signOut, useApi, useLive, useSession } from '../api.js';

const noCounts = () => ({});

export function useSignOut() {
  const nav = useNavigate();
  return () => { if (window.confirm('Sign out of SheRides?')) { signOut(); nav('/', { replace: true }); } };
}

const chatPath = (role) => `${ROLE_HOME[role]}/messages`;

// Live toasts. The server sends `notification` only to passengers, `sos:alert` only to admins, and
// `deviation:alert`, `ride:alert` and (not to admins) `chat:message` to the ride's passenger and driver.
// Trip steps are only read out (not drawn) on the Ride screen, which is showing the same thing.
function Toasts({ role }) {
  const { pathname } = useLocation();
  const chat = chatPath(role);
  const [items, setItems] = useState([]);
  const drop = (id) => setItems((list) => list.filter((x) => x.id !== id));
  const push = (t) => {
    const id = Math.random().toString(36).slice(2);
    setItems((list) => [...list.slice(-2), { ...t, id }]);
    setTimeout(() => drop(id), t.alert ? 12000 : 6000);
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
    if (type === 'chat:message' && data.sender !== role && pathname !== chat) push({ to: chat, text: `Your ${data.sender}: ${data.message}` });
    if (type === 'sos:alert' && data.status === 'active') push({ alert: true, text: `SOS from ${data.name} (${data.raisedBy}). It is first in the queue.` });
  });
  return (
    <div className="toasts" aria-live="assertive">
      {items.map((t) => (
        <div key={t.id} className={t.quiet ? 'vh' : `toast ${t.alert ? 'alert' : ''}`} role={t.alert ? 'alert' : 'status'}>
          {t.to ? <Link className="grow" to={t.to} onClick={() => drop(t.id)}>{t.text}</Link> : <span className="grow">{t.text}</span>}
          {!t.quiet && <button className="icon-btn" aria-label="Dismiss" onClick={() => drop(t.id)}><Icon name="x" size={18} /></button>}
        </div>
      ))}
    </div>
  );
}

// What a screen may ask of the shell around it: { showMap, openSos, unread }.
const ShellContext = createContext(null);
export const useOpenSos = () => useContext(ShellContext).openSos;
export const useUnread = () => useContext(ShellContext).unread;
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

// Chat messages that came in while she was on another screen, until she opens the chat or the trip ends.
// ponytail: counted in the browser, so a reload starts at 0. Upgrade: a read time per side on the ride.
function useUnreadCount(role, pathname) {
  const [unread, setUnread] = useState(0);
  const reading = pathname === chatPath(role);
  useLive(({ type, data }) => {
    if (type === 'chat:message' && data.sender !== role && !reading) setUnread((n) => n + 1);
    if (type === 'ride:update' && PAST_STATUSES.includes(data.status)) setUnread(0);
  });
  useEffect(() => { if (reading) setUnread(0); }, [reading]);
  return unread;
}

function AppLayout({ role, base, tabs, useCounts = noCounts, useMapView }) {
  const { pathname } = useLocation();
  const unread = useUnreadCount(role, pathname);
  const counts = { '': unread, ...useCounts() }; // the chat belongs to the trip, on the first tab
  const view = useMapView();
  const [withMap, setWithMap] = useState(false);
  const [sosOpen, setSosOpen] = useState(false);
  const panel = useRef(null);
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
    <ShellContext.Provider value={{ showMap: setWithMap, openSos, unread }}>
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
