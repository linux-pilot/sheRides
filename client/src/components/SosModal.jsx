import { useEffect, useRef, useState } from 'react';
import { Avatar, firstName, Icon } from './ui.jsx';
import { liveSend, request, useApi, useLive } from '../api.js';

// Browser location once, or null after `ms`. The hard timer matters: the geolocation `timeout` does not
// count time spent on an unanswered permission prompt, and SOS must never wait on that.
const currentPosition = (ms = 3000) => new Promise((resolve) => {
  if (!navigator.geolocation) return resolve(null);
  setTimeout(() => resolve(null), ms);
  navigator.geolocation.getCurrentPosition(
    (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
    () => resolve(null),
    { enableHighAccuracy: true, timeout: ms, maximumAge: 30000 },
  );
});

// One tap raises SOS on the server, which emails emergency contacts (location, driver, vehicle) and alerts
// the admin control room. While open, the browser streams its location every 15 s.
// ponytail: the police are not called for her: "Call 112" dials from her own phone. Upgrade path is Twilio.
export function SosModal({ role, onClose }) {
  const me = useApi(role === 'passenger' ? '/me' : null, { keepScreen: true });
  // The alert as the server has it now: were her contacts really emailed, and is it still open?
  const [sent, setSent] = useState(false);
  const live = useApi(sent ? '/sos/active' : null, { keepScreen: true });
  useLive(({ type }) => { if (type === 'sos:mail' || type === 'sos:alert') live.reload(); });
  const sos = live.data;
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const title = useRef(null);

  useEffect(() => {
    let alive = true;
    title.current.focus();
    (async () => {
      const loc = await currentPosition();
      try {
        const alert = await request('/sos', { method: 'POST', body: loc || {}, keepScreen: true });
        if (alive) { live.setData(alert); setSent(true); }
      } catch (err) {
        if (alive) setError(`${err.message}${/[.?!]$/.test(err.message) ? '' : '.'} Call 112 now.`);
      }
    })();
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    if (!sos?._id || !navigator.geolocation) return undefined;
    let last = 0;
    const watch = navigator.geolocation.watchPosition((p) => {
      if (Date.now() - last < 15000) return;
      last = Date.now();
      liveSend('sos:location', { lat: p.coords.latitude, lng: p.coords.longitude });
    }, () => {}, { enableHighAccuracy: true });
    return () => navigator.geolocation.clearWatch(watch);
  }, [sos?._id]);

  const standDown = async () => {
    if (!sos) return onClose();
    setBusy(true);
    try {
      await request(`/sos/${sos._id}/resolve`, { method: 'POST', keepScreen: true });
      onClose();
    } catch (err) {
      if (err.status === 404) return onClose(); // already closed by the control room or in another tab
      setError(err.message);
      setBusy(false);
    }
  };

  const contacts = me.data?.user?.emergencyContacts || [];
  const closed = sent && !sos && !busy; // `busy`: she is standing it down herself, and this screen is about to go
  const failed = !sent && !!error;
  const emailed = failed ? false : sos?.contactsEmailed; // undefined while still sending
  return (
    <div className="sos-view" role="alertdialog" aria-modal="true" aria-labelledby="sos-title" aria-describedby="sos-desc">
      <h1 id="sos-title" ref={title} tabIndex={-1} aria-live="assertive" style={{ outline: 0 }}>{closed ? 'SOS closed' : sent ? 'SOS sent' : failed ? 'SOS not sent' : 'Sending SOS…'}</h1>
      <p id="sos-desc">
        {closed ? 'Our control room closed this SOS, or it was closed from another of your screens. If you still need help, call 112, or close this and press SOS again.'
          : failed ? 'We could not confirm that anyone has been told.'
            : role === 'passenger' ? 'Your location, driver and car go to the people below. Keep this screen open if you can.'
              : 'Your location and trip go to our control room. Keep this screen open if you can.'}
      </p>
      {error && <div className="warn" role="alert">{error}</div>}
      {!failed && emailed === false && contacts.length > 0 && <div className="warn" role="alert">We could not email everyone. Call them, or call 112.</div>}
      {!closed && <ul>
        {contacts.map((c) => (
          <li key={c._id}>
            <Avatar name={c.name} />
            <div className="grow">
              <b>{c.name}</b>
              {emailed === true ? 'Emailed' : emailed === false ? <>Email not confirmed. <a href={`tel:${c.phone}`}>Call {firstName(c)}</a></> : 'Sending an email…'}
            </div>
            {emailed === true && <Icon name="check" size={26} width={2.6} />}
          </li>
        ))}
        {role === 'passenger' && me.data && !contacts.length && <li>You have not saved anyone to tell, so nobody was emailed. Call 112 if you are in danger.</li>}
        <li>
          <Avatar name="C" />
          <div className="grow"><b>SheRides control room</b>{failed ? 'Not confirmed' : !sos ? 'Sending…' : sos.ride ? 'Alerted, and following your trip' : 'Alerted'}</div>
          {sos && <Icon name="check" size={26} width={2.6} />}
        </li>
      </ul>}
      <div className="actions">
        <a className="btn btn-white big" href="tel:112"><Icon name="phone" size={26} />Call 112</a>
        {/* Locked while sending: closing before the alert exists would let it go out with no stand-down. */}
        <button className="btn btn-plain" onClick={standDown} disabled={busy || (!sent && !error)}>{closed || failed ? 'Close' : "I'm safe, stand down"}</button>
      </div>
    </div>
  );
}
