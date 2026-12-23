import { useEffect, useState } from 'react';
import { ago, Avatar, Empty, firstName, fmtDate, inr, Message, sentence, State, Two } from '../components/ui.jsx';
import { request, useAction, useApi } from '../api.js';

const LIVE = { on: ['ticket:update'] };
const personOf = (t) => t.user || t.driver || { name: 'Deleted account' };
const roleOf = (t) => (t.driver ? 'Driver' : 'Passenger');

// Starting points for a reply, with what the system already knows filled in. The agent edits before sending.
function quickReplies(t, info) {
  const hi = `Hi ${firstName(personOf(t))}, `;
  const last = info?.rides[0];
  const list = [];
  if (t.category === 'Payment' && last?.status === 'cancelled' && !last.charged && t.user) {
    list.push(['No charge was made', `${hi}I checked your trip to ${last.drop.address} on ${fmtDate(last.createdAt)}. It was cancelled before it started, so no fare was taken. Your wallet has ${inr(info.wallet)}.`]);
  }
  if (t.category === 'KYC') list.push(['How to upload', `${hi}open You, then Your documents. Choose the document, pick the new file and tap Upload. We will check it soon.`]);
  if (t.category === 'Safety') list.push(['Passed to the control room', `${hi}thank you for telling us. I have passed this to our control room, and they will look at the trip. If you are ever in danger, press SOS or call 112.`]);
  list.push(['Ask for the trip', `${hi}could you tell me the date of the trip, and where it started and ended? I will look into it right away.`]);
  return list;
}

function Desk({ solved = false }) {
  const tickets = useApi(`/tickets?status=${solved ? 'resolved' : 'all'}`, LIVE);
  const team = useApi('/support/team');
  const [sel, setSel] = useState(null);
  const [draft, setDraft] = useState('');
  const { run, busy, msg, setMsg } = useAction();
  // Longest wait first; tickets that already have an answer come after those that do not.
  const shown = (tickets.data || []).filter((t) => (t.status === 'resolved') === solved)
    .sort((a, b) => (solved ? new Date(b.updatedAt) - new Date(a.updatedAt) : !!a.response - !!b.response || new Date(a.createdAt) - new Date(b.createdAt)));
  const t = shown.find((x) => x._id === sel);
  const { data: info } = useApi(t ? `/tickets/${t._id}/person` : null);
  // Open the first ticket when nothing is open. Keep that choice: a newer ticket must not replace the one being answered.
  useEffect(() => { if (!t && shown.length) setSel(shown[0]._id); }, [t, shown]);
  useEffect(() => { setDraft(t?.response || ''); }, [t?._id]);

  const update = (patch, ok) => run(async () => {
    const updated = await request(`/tickets/${t._id}`, { method: 'PUT', body: patch });
    tickets.setData((list) => list.map((x) => (x._id === updated._id ? updated : x)));
  }, ok);
  const text = draft.trim();
  const who = t && personOf(t);
  return (
    <main className="board">
      <section>
        <h1 style={{ fontSize: '1.9rem' }}>{solved ? 'Solved' : 'Waiting for a reply'}</h1>
        <p className="muted">{!tickets.data ? '' : !shown.length ? (solved ? 'Nothing here yet' : 'Nobody waiting') : `${shown.length} ${shown.length === 1 ? 'question' : 'questions'}${solved ? '' : ', longest wait first'}`}</p>
        {!tickets.data && <Empty loading={tickets.loading} error={tickets.error} />}
        <ul className="queue">
          {shown.map((x) => (
            <li key={x._id}><button type="button" aria-pressed={x === t} onClick={() => { setSel(x._id); setMsg({ error: '', ok: '' }); }}>
              <span className="top"><span>{x.subject}</span><time>{ago(x.createdAt)}</time></span>
              <span className="sub">{personOf(x).name}, {roleOf(x).toLowerCase()}{x.response && !solved ? '. Answered, kept open' : ''}</span></button></li>
          ))}
        </ul>
      </section>
      <section className="on-sheet stack" style={{ gap: '1.2rem' }}>
        {/* Up here because sending moves the ticket away and opens the next one. */}
        <Message msg={msg} />
        {!t ? tickets.data && <><h2 style={{ fontSize: '2.1rem' }}>{solved ? 'No solved questions yet' : 'Everyone has an answer'}</h2>{!solved && <p>New questions will appear on the left by themselves.</p>}</> : (
          <>
            <div><h2 style={{ fontSize: '2.1rem' }}>{t.subject}</h2><p className="muted">{firstName(who)} wrote {ago(t.createdAt)}, about {t.category.toLowerCase()}</p></div>
            <blockquote className="quote">{t.message}</blockquote>
            {solved ? (
              <>
                <div><b className="label">Our reply</b><p>{t.response || 'Closed without a reply.'}</p></div>
                <p className="muted">Handled by {t.assignedTo?.name || 'nobody in particular'}</p>
                <button className="btn btn-plain" style={{ alignSelf: 'flex-start' }} disabled={busy} onClick={() => update({ status: 'in_progress' }, `"${t.subject}" is open again.`)}>Open it again</button>
              </>
            ) : (
              <>
                <div className="chips">{quickReplies(t, info).map(([name, reply]) => <button key={name} type="button" className="chip" onClick={() => setDraft(reply)}>{name}</button>)}</div>
                <div><label htmlFor="rep">Your reply</label>
                  <textarea id="rep" rows={6} maxLength={1000} value={draft} onChange={(e) => setDraft(e.target.value)} />
                  {t.response && <p className="muted small">{firstName(who)} sees only your latest reply.</p>}</div>
                <div className="row wrap">
                  <button className="btn btn-go" disabled={busy || !text} onClick={() => update({ response: text, status: 'resolved' }, `Sent to ${firstName(who)} and marked solved.`)}>Send and mark solved</button>
                  <button className="btn btn-plain" disabled={busy || !text || text === t.response} onClick={() => update({ response: text, status: 'in_progress' }, `Sent to ${firstName(who)}. The question stays open.`)}>Send and keep open</button>
                </div>
                <div style={{ maxWidth: 320 }}><label htmlFor="as">Who is handling it</label>
                  <select id="as" value={t.assignedTo?._id || ''} onChange={(e) => update({ assignedTo: e.target.value }, 'Saved.')}>
                    <option value="">Nobody yet</option>{(team.data || []).map((a) => <option key={a._id} value={a._id}>{a.name}</option>)}
                  </select></div>
              </>
            )}
          </>
        )}
      </section>
      <aside className="stack" aria-label="About this person">
        {t && (
          <>
            <div className="row"><Avatar name={who.name} /><Two title={who.name}>{roleOf(t)}{info?.verification ? `, ${info.verification}` : ''}</Two></div>
            <h2>What may help</h2>
            <dl className="kv">
              {who.email && <><dt>Email</dt><dd>{who.email}</dd></>}
              {info?.wallet != null && <><dt>Wallet</dt><dd>{inr(info.wallet)}</dd></>}
              {info?.plate && <><dt>Plate</dt><dd>{info.plate}</dd></>}
            </dl>
            <h3>Last trips</h3>
            {!info?.rides.length ? <p className="muted">{info ? 'No trips yet.' : 'Loading…'}</p> : (
              <ul className="lines">
                {info.rides.map((r) => (
                  <li key={r._id}><Two title={`${r.pickup.address} to ${r.drop.address}`}>{fmtDate(r.createdAt)}{t.user && r.driver ? `, with ${r.driver.name}, ${r.driver.vehiclePlate}` : ''}</Two>
                    <span style={{ textAlign: 'right' }}>{r.charged ? <strong>{inr(r.charged)}</strong> : <State value={r.status} label={r.status === 'cancelled' ? 'Cancelled, not charged' : sentence(r.status)} />}</span></li>
                ))}
              </ul>
            )}
          </>
        )}
      </aside>
    </main>
  );
}

function useSupportCounts() {
  const t = useApi('/tickets?status=open', LIVE);
  return { '': t.data?.length || 0 };
}

export const support = {
  useCounts: useSupportCounts,
  tabs: [{ to: '', label: 'Open' }, { to: 'solved', label: 'Solved' }],
  pages: { '': () => <Desk />, solved: () => <Desk solved /> },
  moved: { queue: '', history: 'solved', faq: '' },
};
