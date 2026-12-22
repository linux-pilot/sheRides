import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Card, inr } from './ui.jsx';
import { request, signOut, useAction } from '../api.js';

// `removes`: what is wiped for this role (server/routes/account.js WIPE).
export function DeleteAccount({ balance, removes }) {
  const nav = useNavigate();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const { run, busy, msg } = useAction();
  const submit = async (e) => {
    e.preventDefault();
    if (!(await run(() => request('/me', { method: 'DELETE', body: { password } })))) return;
    alert('Your account has been deleted.');
    signOut();
    nav('/', { replace: true });
  };
  return (
    <Card title="Delete account" style={{ marginTop: '1.1rem' }}>
      <p className="muted">This removes your {removes}. Past trips, chats and support tickets stay on record without your name. You cannot undo this.</p>
      {balance > 0 && <p><strong>You will lose the {inr(balance)} in your wallet.</strong></p>}
      {!open ? <button type="button" className="btn btn-ghost" onClick={() => setOpen(true)}>Delete my account</button> : (
        <form onSubmit={submit}>
          {msg.error && <div className="error" role="alert">{msg.error}</div>}
          <div className="field"><label htmlFor="del">Enter your password to confirm</label>
            <input id="del" type="password" required maxLength={72} autoComplete="current-password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} /></div>
          <div className="row wrap">
            <button className="btn btn-sos" disabled={busy || !password}>{busy ? 'Deleting…' : 'Delete permanently'}</button>
            <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => { setOpen(false); setPassword(''); }}>Keep my account</button>
          </div>
        </form>
      )}
    </Card>
  );
}
