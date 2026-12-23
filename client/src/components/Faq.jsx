import { DEVIATION_M, inr, MAX_CONTACTS, SERVICE_AREA, TIERS, TOP_UP } from '../../../shared/rules.mjs';

const FAQ_SECTIONS = [
  {
    category: 'About',
    items: [
      { q: 'What is this service?', a: 'A ride-hailing service for women only. Women ride. Women drive.' },
      { q: 'Who can use it?', a: 'Women only. Riders and drivers must both be women.' },
      { q: 'Where is it available?', a: `${SERVICE_AREA.name}. Pickup and drop must both be within ${SERVICE_AREA.radiusKm} km of the city centre. All fares are in INR (₹).` },
      { q: 'Which vehicles are available?', a: `${TIERS.map((t) => `${t.name} (${t.desc})`).join(' and ')}.` },
    ],
  },
  {
    category: 'Account and Verification',
    items: [
      {
        q: 'How do I sign up?',
        steps: [
          'Choose Get started, then Passenger or Driver.',
          'Enter your details.',
          'Passengers can book at once. Drivers upload a driving licence and wait for approval.',
        ],
      },
      { q: 'How do you check that I am a woman?', a: 'Everyone declares her gender at sign-up, and only women can register. Our admin team also checks the documents of each driver by hand before she can take rides. Passengers are not checked by hand.' },
      { q: 'How long does driver approval take?', a: 'It depends on the review queue. The You tab shows the result.' },
      { q: 'Why was my driver account rejected?', a: 'The review team could not confirm your documents. Open You, then Your documents, and upload clear copies. You can also write to support.' },
      { q: 'Can a man book a ride for me?', a: 'No. Only women can have an account.' },
    ],
  },
  {
    category: 'Booking',
    items: [
      {
        q: 'How do I book a ride?',
        steps: [
          'On the Ride tab, type where you want to go, or tap a saved place.',
          'Check the pick-up place. Tap Change if it is wrong.',
          `Choose ${TIERS.map((t) => t.short).join(' or ')} and check the fare.`,
          'Tap Book.',
        ],
      },
      { q: 'Can I book for another woman?', a: 'No. Each passenger books from her own account, so that the ride code and SOS alerts reach the right person.' },
      { q: 'Can I schedule a ride for later?', a: 'Not at this time.' },
    ],
  },
  {
    category: 'Safety',
    items: [
      {
        q: 'What safety features do I get?',
        bullets: [
          { label: 'SOS button:', text: 'alerts our control room and emails your emergency contacts in one tap.' },
          { label: 'Live trip sharing:', text: 'your emergency contacts get an email when a driver is assigned and when the ride starts, ends or is cancelled. Each email has the driver, the car and its last known location.' },
          { label: 'Ride code (OTP):', text: 'the ride starts only after the driver enters your 6-digit code. Check the number plate before you tell her.' },
          { label: 'Route deviation alert:', text: `you and our control room get an alert if the car goes more than ${DEVIATION_M} m off the planned route, or if its GPS signal is lost.` },
        ],
      },
      { q: 'How does the ride code (OTP) work?', a: 'The app shows a 6-digit code once a driver accepts. Tell it to her only when you are inside the car. She enters it to start the ride. Never share it with anyone else.' },
      { q: 'What do I do in an emergency?', a: 'Call 112 if you are in immediate danger: the app does not call the police for you. Press SOS to alert our control room and email your emergency contacts.' },
      { q: 'What happens if my cab leaves the route?', a: 'You and our control room get an alert. Check the map on the Ride tab and press SOS if you feel unsafe. You cannot end a started ride yourself, but the control room can.' },
      { q: 'How do I share my trip?', a: `Open You and add up to ${MAX_CONTACTS} people under Who we tell in an emergency. Keep Share my trip on. They then get trip emails automatically.` },
    ],
  },
  {
    category: 'Payments',
    items: [
      { q: 'How do I pay?', a: 'By wallet. The fare is taken from your wallet when the trip is completed.' },
      { q: 'How do I add money to my wallet?', a: `Open You, tap Add money and enter ${inr(TOP_UP.min)} to ${inr(TOP_UP.max)}. This is a demo: no real money moves.` },
      { q: 'Can I pay with cash, UPI or card?', a: 'No. Wallet only.' },
      { q: 'What if my wallet balance is low?', a: 'Add money first. You cannot book a ride with an insufficient balance.' },
      { q: 'How do refunds work?', a: 'A cancelled ride is never charged, so there is nothing to refund. If a completed trip was charged wrongly, write to us in You, Help and support.' },
    ],
  },
  {
    category: 'Fares and Cancellations',
    items: [
      { q: 'How is the fare calculated?', a: 'A base fare plus a rate per km. Time and demand do not change it. The app shows the fare before you confirm.' },
      { q: 'Is there a cancellation fee?', a: 'No. Cancelling is free.' },
      { q: 'When can I cancel?', a: 'Any time before the driver enters your code. After that, only the control room can cancel the ride.' },
    ],
  },
  {
    category: 'Support',
    items: [
      { q: 'How do I contact support?', a: 'Open You, then Help and support, and write to us. The reply appears on the same page.' },
      { q: 'I left something in the cab. What do I do?', a: 'Write to us in Help and support with the trip details.' },
      { q: 'How do I report a driver or rider?', a: 'Passengers: open Trips, tap Get help on the trip and describe the problem. Drivers: write to us in Help and support.' },
    ],
  },
  {
    category: 'Privacy',
    items: [
      { q: 'Who can see my data?', a: 'Your driver sees your name, pickup and drop, but not your phone number. Your emergency contacts see what is in the trip and SOS emails. Our admin team can see account and ride details.' },
      { q: 'How do I delete my account?', a: 'Open You, then Your details. Drivers can do this from 24 hours after their last trip. Choose Delete my account and enter your password. Your personal details are removed; past trips, chats and support tickets stay on record without your name.' },
    ],
  },
];

export const FaqItem = ({ item }) => (
  <details>
    <summary>{item.q}</summary>
    <div className="answer">
      {item.a && <p>{item.a}</p>}
      {item.steps && <ol>{item.steps.map((t) => <li key={t}>{t}</li>)}</ol>}
      {item.bullets && <ul>{item.bullets.map((b) => <li key={b.label}><strong>{b.label}</strong> {b.text}</li>)}</ul>}
    </div>
  </details>
);

export const FaqList = () => FAQ_SECTIONS.map((sec) => (
  <div key={sec.category} className="faq">
    <h3 style={{ margin: '.8rem 0 .5rem' }}>{sec.category}</h3>
    {sec.items.map((item) => <FaqItem key={item.q} item={item} />)}
  </div>
));
