import { useState } from 'react';
import { Empty, fmtDate, Message, Screen, Section, State } from './ui.jsx';
import { FaqList } from './Faq.jsx';
import { request, useAction, useApi } from '../api.js';
import { MAX_TEXT, TICKET_CATEGORIES } from '../../../shared/rules.mjs';

const BLANK = { subject: '', category: 'Ride', message: '' };

export function Help({ back }) {
  const { data, loading, error, setData } = useApi('/tickets');
  const [form, setForm] = useState(BLANK);
  const { run, busy, msg } = useAction();
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const submit = async (e) => {
    e.preventDefault();
    const ok = await run(async () => {
      const t = await request('/tickets', { method: 'POST', body: form });
      setData((list) => (list?.some((x) => x._id === t._id) ? list : [t, ...(list || [])]));
    }, 'Sent. The reply will appear on this page.');
    if (ok) setForm(BLANK);
  };
  return (
    <Screen back={back} title="Help and support">
      {!!data?.length && (
        <Section title="Your questions">
          <ul className="lines">
            {data.map((t) => (
              <li key={t._id} className="block">
                <div className="row spread"><b className="strong">{t.subject}</b><State value={t.status} label={{ open: 'Waiting for a reply', in_progress: 'In progress', resolved: 'Solved' }[t.status]} /></div>
                <p className="muted small">{t.category}, {fmtDate(t.createdAt)}</p>
                {t.response && <p style={{ marginTop: '.4rem' }}>{t.response}</p>}
              </li>
            ))}
          </ul>
        </Section>
      )}
      {!data?.length && (loading || error) && <Empty loading={loading} error={error} />}
      <Section title="Write to our support team">
        <p className="muted">For a trip you took, say which one. We usually reply within a few hours.</p>
        <form onSubmit={submit} className="stack">
          <div><label htmlFor="tc">What is it about?</label><select id="tc" value={form.category} onChange={set('category')}>{TICKET_CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select></div>
          <div><label htmlFor="ts">Subject</label><input id="ts" required maxLength={MAX_TEXT.ticketSubject} value={form.subject} onChange={set('subject')} /></div>
          <div><label htmlFor="tm">What happened?</label><textarea id="tm" rows={4} required maxLength={MAX_TEXT.ticketMessage} value={form.message} onChange={set('message')} /></div>
          <Message msg={msg} />
          <button className="btn btn-go" disabled={busy}>{busy ? 'Sending…' : 'Send'}</button>
        </form>
      </Section>
      <Section title="Common questions"><FaqList /></Section>
    </Screen>
  );
}
