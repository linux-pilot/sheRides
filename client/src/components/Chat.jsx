import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Avatar, Empty, firstName, Icon, Message, Screen, Two } from './ui.jsx';
import { useUnread } from './Shell.jsx';
import { request, ROLE_HOME, useAction, useApi, useLive } from '../api.js';
import { MAX_TEXT } from '../../../shared/rules.mjs';

const QUICK = {
  passenger: ["I'm at the main gate", 'Coming in 2 minutes', 'Please call me'],
  driver: ["I'm outside", 'Reaching in 5 minutes', 'Please call me'],
};

// ponytail: demo only. Upgrade path is Twilio number proxying.
export const CallButton = ({ name }) => (
  <button type="button" className="icon-btn" aria-label={`Call ${name}, numbers hidden`}
    onClick={() => alert('This would call through a SheRides number, so neither of you sees the other\'s. (Demo: no phone provider is connected.)')}><Icon name="phone" /></button>
);

// Opens the chat and shows how many messages wait there: a round button, or a wide one with the word on it.
export function MessageButton({ role, name, wide }) {
  const unread = useUnread();
  return (
    <Link className={wide ? 'btn btn-plain grow' : 'icon-btn'} to={`${ROLE_HOME[role]}/messages`} aria-label={`Message ${name}${unread ? `, ${unread} new` : ''}`}>
      <Icon name="chat" />{wide && 'Message'}{unread > 0 && <span className="count">{unread}</span>}
    </Link>
  );
}

// Masked chat with the other person on the current trip. Phone numbers are never exchanged.
export function Messages({ role }) {
  const active = useApi('/rides/active');
  const ride = active.data?.driver ? active.data : null;
  const log = useApi(ride ? `/rides/${ride._id}/messages` : null);
  const [text, setText] = useState('');
  const box = useRef(null);
  const { run, busy, msg } = useAction();

  const append = (m) => log.setData((list) => (list?.some((x) => x._id === m._id) ? list : [...(list || []), m]));
  useLive(({ type, data }) => { if (type === 'chat:message' && ride && data.ride === ride._id) append(data); });
  useEffect(() => { if (box.current) box.current.scrollTop = box.current.scrollHeight; }, [log.data?.length]);

  const send = async (message) => {
    if (!message) return false;
    return run(async () => append(await request(`/rides/${ride._id}/messages`, { method: 'POST', body: { message } })));
  };
  const submit = async (e) => { e.preventDefault(); if (await send(text.trim())) setText(''); };

  if (!ride) {
    return (
      <Screen back={ROLE_HOME[role]} title="Messages">
        <Empty loading={active.loading && !active.data} error={active.error}>You can write to each other once a driver has accepted the ride.</Empty>
      </Screen>
    );
  }
  const other = role === 'passenger' ? ride.driver : ride.user;
  return (
    <Screen back={ROLE_HOME[role]} fill>
      <div className="row">
        <Avatar name={other.name} />
        <Two title={other.name}>Neither of you sees the other's number</Two>
        <CallButton name={firstName(other)} />
      </div>
      <div className="chat-log" ref={box} aria-live="polite">
        {!log.data?.length && <Empty loading={log.loading} error={log.error}>No messages yet.</Empty>}
        {log.data?.map((m) => (
          <div key={m._id} className={`bubble ${m.sender === role ? 'me' : ''}`}>
            {m.message}<time>{new Date(m.sentAt).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}</time>
          </div>
        ))}
      </div>
      <Message msg={msg} />
      <div className="chips">{QUICK[role].map((q) => <button key={q} type="button" className="chip" disabled={busy} onClick={() => send(q)}>{q}</button>)}</div>
      <form className="search" onSubmit={submit}>
        <input aria-label="Message" value={text} onChange={(e) => setText(e.target.value)} placeholder={`Write to ${firstName(other)}`} maxLength={MAX_TEXT.chat} />
        <button className="btn btn-go" aria-label="Send" disabled={busy || !text.trim()}><Icon name="send" /></button>
      </form>
    </Screen>
  );
}
