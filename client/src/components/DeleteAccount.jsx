import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Message, Section } from './ui.jsx';
import { request, signOut, useAction } from '../api.js';
import { inr, MAX_TEXT } from '../../../shared/rules.mjs';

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
    <Section title="Delete account">
      <p className="muted">This removes your {removes}. Past trips, chats and support questions stay on record without your name. You cannot undo this.</p>
      {balance > 0 && <p className="strong">You will lose the {inr(balance)} in your wallet.</p>}
      {!open ? <button type="button" className="btn btn-plain bad" onClick={() => setOpen(true)}>Delete my account</button> : (
        <form onSubmit={submit} className="stack">
          <div><label htmlFor="del">Enter your password to confirm</label>
            <input id="del" type="password" required maxLength={MAX_TEXT.password} autoComplete="current-password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} /></div>
          <Message msg={msg} />
          <button type="button" className="btn btn-plain" disabled={busy} onClick={() => { setOpen(false); setPassword(''); }}>Keep my account</button>
          <button className="btn btn-plain bad" disabled={busy || !password}>{busy ? 'Deleting…' : 'Delete it for good'}</button>
        </form>
      )}
    </Section>
  );
}
