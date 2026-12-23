// Talking to the SheRides API (HTTP + live WebSocket) and remembering who is signed in.
import { useCallback, useEffect, useRef, useState } from 'react';

// Default (VITE_API_URL empty): this site's own /api path, forwarded by Vite with the WebSocket, so localhost, a phone
// on the Wi-Fi and HTTPS addresses all work the same, with no CORS and no https page calling an http API.
const API = import.meta.env.VITE_API_URL || `${location.origin}/api`;
const KEY = 'sherides.session';

export const ROLE_HOME = { passenger: '/app', driver: '/driver', admin: '/admin', support: '/support' };

// ponytail: JWT kept in localStorage for the demo. Upgrade: httpOnly cookie set by the server.
export function getSession() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY));
    return s?.token && ROLE_HOME[s.role] ? s : null;
  } catch {
    return null;
  }
}
const saveSession = (s) => localStorage.setItem(KEY, JSON.stringify(s));
export const signOut = () => {
  localStorage.removeItem(KEY);
  disconnect();
  dispatch({ type: 'session:changed' });
};

const inAppArea = () => Object.values(ROLE_HOME).some((b) => location.pathname === b || location.pathname.startsWith(`${b}/`));

// The session is shared by every tab. If another tab signs in as someone else (or signs out), an open app
// page here must not keep showing one account while acting as another (e.g. SOS sent as the wrong person).
window.addEventListener('storage', (e) => {
  if (e.key !== KEY && e.key !== null) return;
  const token = (v) => { try { return JSON.parse(v)?.token; } catch { return undefined; } };
  if (e.key === KEY && token(e.oldValue) === token(e.newValue)) return; // same account (e.g. name edit)
  disconnect();
  dispatch({ type: 'session:changed' });
  if (!inAppArea()) return;
  const s = getSession();
  location.assign(s ? ROLE_HOME[s.role] : '/signin');
});

// Every call to the API. `anonymous`: signing in or up, where a 401 is about the password and not the session.
// `keepScreen`: do not leave for the sign-in page when the session has ended. SOS uses it: its screen must stay up and
// tell her to call 112.
async function call(path, { method = 'GET', body, anonymous = false, keepScreen = false } = {}) {
  const session = anonymous ? null : getSession();
  const json = body && !(body instanceof FormData); // FormData sets its own multipart Content-Type
  let res;
  try {
    res = await fetch(API + path, {
      method,
      headers: { ...(json && { 'Content-Type': 'application/json' }), ...(session && { Authorization: `Bearer ${session.token}` }) },
      body: json ? JSON.stringify(body) : body,
    });
  } catch {
    throw new Error('Cannot reach the SheRides server. Is it running?');
  }
  if (res.status === 401 && session) {
    signOut();
    if (inAppArea() && !keepScreen) location.assign('/signin');
  }
  if (!res.ok) {
    const { error } = await res.json().catch(() => ({}));
    throw Object.assign(new Error(error || `Request failed (${res.status})`), { status: res.status });
  }
  return res;
}
export const request = async (path, options) => (await call(path, options)).json();

const startSession = ({ token, role, user }) => {
  disconnect();
  saveSession({ token, role, id: user._id, name: user.name });
  dispatch({ type: 'session:changed' });
  return role;
};

export const login = (role, email, password) =>
  request(`/auth/login/${role}`, { method: 'POST', body: { email, password }, anonymous: true }).then(startSession);

export const register = (role, fields) =>
  request(`/auth/register/${role}`, { method: 'POST', body: fields, anonymous: true }).then(startSession);

// ---- Live updates over WebSocket (one shared connection per signed-in tab) ----
let socket = null;
let retry = 0;
let retryTimer = null;
const listeners = new Set();
const dispatch = (msg) => listeners.forEach((fn) => fn(msg));

function connect() {
  const session = getSession();
  if (socket && socket.token !== session?.token) disconnect(); // never reuse another account's socket
  if (!session || socket) return;
  clearTimeout(retryTimer);
  const ws = new WebSocket(`${API.replace(/^http/, 'ws')}/ws?token=${encodeURIComponent(session.token)}`);
  ws.token = session.token;
  socket = ws;
  ws.onopen = () => { retry = 0; dispatch({ type: 'ws:open' }); };
  ws.onmessage = (e) => { dispatch(JSON.parse(e.data)); };
  ws.onclose = (e) => {
    if (socket === ws) socket = null;
    if (e.code === 4401 || !getSession() || !listeners.size) return;
    retryTimer = setTimeout(connect, Math.min(30000, 1000 * 2 ** retry++)); // back off: 1s, 2s, 4s … 30s
  };
}
function disconnect() {
  clearTimeout(retryTimer);
  const ws = socket;
  socket = null;
  ws?.close();
}

export function setSessionName(name) {
  const s = getSession();
  if (!s || !name || s.name === name) return;
  saveSession({ ...s, name });
  dispatch({ type: 'session:changed' });
}

export function liveSend(type, data) {
  if (socket?.readyState === 1) socket.send(JSON.stringify({ type, data }));
}

export function useLive(handler) {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => {
    const fn = (msg) => ref.current(msg);
    listeners.add(fn);
    connect();
    return () => { listeners.delete(fn); };
  }, []);
}

export function useSession() {
  const [, rerender] = useState(0);
  useLive(({ type }) => { if (type === 'session:changed') rerender((n) => n + 1); });
  return getSession();
}

// Live events after which what we loaded from a path is out of date.
const TRIP_ALERTS = ['ride:update', 'deviation:alert', 'ride:alert'];
const STALE_AFTER = {
  '/me': ['ride:update', 'driver:update'], // the fare left her wallet; an admin reviewed the driver
  '/rides': ['ride:update'],
  '/rides/active': TRIP_ALERTS,
  '/wallet': ['ride:update'],
  '/notifications': ['notification'],
  '/tickets': ['ticket:update'],
  '/driver/requests': ['ride:request'],
  '/driver/earnings': ['ride:update'],
  '/admin/counts': ['sos:alert', 'drivers:changed'],
  '/admin/rides': TRIP_ALERTS,
  '/admin/sos': ['sos:alert', 'sos:location', 'sos:mail'],
  '/admin/drivers': ['drivers:changed'],
  '/admin/complaints': ['complaint:new'],
  '/admin/reports/data': ['ride:update', 'sos:alert'],
};

// Load one API resource in a component: { data, error, loading, reload, setData }. It is quietly fetched again after the
// live events above and after every reconnect. `path` null = idle.
export function useApi(path, { keepScreen } = {}) {
  const [state, setState] = useState({ data: null, error: '', loading: !!path });
  const [nonce, setNonce] = useState(0);
  const reload = useCallback(() => setNonce((n) => n + 1), []);
  useLive(({ type }) => { if (path && (type === 'ws:open' || STALE_AFTER[path.split('?')[0]]?.includes(type))) reload(); });
  useEffect(() => {
    if (!path) { setState({ data: null, error: '', loading: false }); return undefined; }
    let live = true;
    setState((s) => ({ ...s, loading: true }));
    request(path, { keepScreen })
      .then((data) => live && setState({ data, error: '', loading: false }))
      .catch((err) => live && setState((s) => ({ ...s, error: err.message, loading: false })));
    return () => { live = false; };
  }, [path, nonce]);
  const setData = useCallback((data) => setState((s) => ({ ...s, data: typeof data === 'function' ? data(s.data) : data })), []);
  return { ...state, reload, setData };
}

// One async action at a time, with a busy flag and an { error, ok } message. A double click or double Enter is
// ignored instead of submitting twice (a `disabled` flag alone is too late: both clicks can land before React
// re-renders). run(fn, okText) resolves to fn's result (true if it returned nothing), or false if it threw or
// another run was still going. fail(text) and clear() set the message without running anything.
const QUIET = { error: '', ok: '' };
export function useAction() {
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(QUIET);
  const fail = useCallback((error) => setMsg({ error, ok: '' }), []);
  const clear = useCallback(() => setMsg(QUIET), []);
  const run = useCallback(async (fn, ok = '') => {
    if (lock.current) return false;
    lock.current = true;
    setBusy(true);
    clear();
    try {
      const result = await fn();
      setMsg({ error: '', ok });
      return result ?? true;
    } catch (err) {
      fail(err.message);
      return false;
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }, []);
  return { run, busy, msg, fail, clear };
}

export function uploadDocument(type, file) {
  const form = new FormData();
  form.append('type', type);
  form.append('file', file);
  return request('/driver/documents', { method: 'POST', body: form });
}

/* ---------- Files ---------- */

// Private files need the auth header, so they are fetched and handed over as a temporary blob: address.
async function fileUrl(res) {
  const url = URL.createObjectURL(await res.blob());
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return url;
}

export async function openFile(name) {
  const tab = window.open('', '_blank'); // open synchronously so popup blockers allow it
  try {
    const url = await fileUrl(await call(`/files/${encodeURIComponent(name)}`));
    if (tab) tab.location = url; else window.location = url;
  } catch (err) {
    tab?.close();
    alert(err.message);
  }
}

// Saves a file under the name the server gives it.
export async function downloadFile(path) {
  const res = await call(path);
  const name = res.headers.get('Content-Disposition').match(/filename="?([^";]+)/)[1];
  Object.assign(document.createElement('a'), { href: await fileUrl(res), download: name }).click();
}
