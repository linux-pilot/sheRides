import { Card, PageHead } from './ui.jsx';

export const FAQ_SECTIONS = [
  {
    category: 'About',
    items: [
      { q: 'What is this service?', a: 'A ride-hailing service for women only. Women ride. Women drive.' },
      { q: 'Who can use it?', a: 'Women only. Riders and drivers must both be women.' },
      { q: 'Where is it available?', a: 'India. All fares are in INR (₹).' },
      { q: 'Which vehicles are available?', a: 'Cabs.' },
    ],
  },
  {
    category: 'Account and Verification',
    items: [
      {
        q: 'How do I sign up?',
        steps: [
          'Create an account in the app or on the website.',
          'Submit your details.',
          'Wait for approval.',
        ],
      },
      { q: 'How do you check that I am a woman?', a: 'Our admin team reviews each account by hand. You can use the service after approval.' },
      { q: 'How long does approval take?', a: 'It depends on the review queue. You get a notification when it is done.' },
      { q: 'Why was my account rejected?', a: 'The review team could not confirm your details. Contact support in the app chat to try again.' },
      { q: 'Can a man book a ride for me?', a: 'No. The rider account must belong to a verified woman.' },
    ],
  },
  {
    category: 'Booking',
    items: [
      {
        q: 'How do I book a ride?',
        steps: [
          'Enter pickup and drop locations.',
          'Select a cab.',
          'Check the fare.',
          'Confirm the booking.',
        ],
      },
      { q: 'Can I book for another woman?', a: 'Only if she is a verified user and travels with you or has her own account.' },
      { q: 'Can I schedule a ride for later?', a: 'Not at this time.' },
    ],
  },
  {
    category: 'Safety',
    items: [
      {
        q: 'What safety features do I get?',
        bullets: [
          { label: 'SOS button:', text: 'alerts help in one tap.' },
          { label: 'Live trip sharing:', text: 'share your trip with trusted contacts. They see your location in real time.' },
          { label: 'Ride PIN:', text: 'you give a PIN to the driver at pickup. Do not start the trip if the PIN does not match.' },
          { label: 'Route deviation alert:', text: 'you get an alert if the cab leaves the planned route.' },
        ],
      },
      { q: 'How does the ride PIN work?', a: 'The app shows a PIN before pickup. Tell it to the driver. The driver enters it to start the trip. Never share the PIN with anyone else.' },
      { q: 'What do I do in an emergency?', a: 'Press the SOS button in the app. Call the local emergency number (112 in India) if you are in immediate danger.' },
      { q: 'What happens if my cab leaves the route?', a: 'The app sends you an alert. Check the map. Use SOS or end the trip if you feel unsafe.' },
      { q: 'How do I share my trip?', a: 'Open the trip screen. Tap Share trip. Choose a contact.' },
    ],
  },
  {
    category: 'Payments',
    items: [
      { q: 'How do I pay?', a: 'By wallet. Add money to your wallet before you book.' },
      { q: 'How do I add money to my wallet?', a: 'Open Wallet. Tap Add money. Enter the amount.' },
      { q: 'Can I pay with cash, UPI or card?', a: 'No. Wallet only.' },
      { q: 'What if my wallet balance is low?', a: 'Add money first. You cannot book a ride with an insufficient balance.' },
      { q: 'How do refunds work?', a: 'Refunds go back to your wallet. Contact support in the app chat to request one.' },
    ],
  },
  {
    category: 'Fares and Cancellations',
    items: [
      { q: 'How is the fare calculated?', a: 'The fare depends on distance, time and demand. The app shows the fare before you confirm.' },
      { q: 'Is there a cancellation fee?', a: 'Yes. A fee applies to every cancellation.' },
      { q: 'Why was I charged a fee?', a: 'You cancelled a booking. The fee applies every time.' },
    ],
  },
  {
    category: 'Support',
    items: [
      { q: 'How do I contact support?', a: 'Use the in-app chat.' },
      { q: 'I left something in the cab. What do I do?', a: 'Contact support in the app chat. Give the trip details.' },
      { q: 'How do I report a driver or rider?', a: 'Open the trip in your history. Tap Report. Describe the problem. Our team reviews every report.' },
    ],
  },
  {
    category: 'Privacy',
    items: [
      { q: 'Who can see my data?', a: 'Only the people who need it to run the service. We do not sell your data.' },
      { q: 'How do I delete my account?', a: 'Contact support in the app chat.' },
    ],
  },
];

export function FaqList() {
  return (
    <div className="grid g2">
      {FAQ_SECTIONS.map((sec) => (
        <Card key={sec.category} title={sec.category}>
          <div className="faq-list">
            {sec.items.map((item) => (
              <details key={item.q} className="faq-item">
                <summary className="faq-q">{item.q}</summary>
                <div className="faq-a muted">
                  {item.a && <p>{item.a}</p>}
                  {item.steps && <ol>{item.steps.map((s) => <li key={s}>{s}</li>)}</ol>}
                  {item.bullets && (
                    <ul>
                      {item.bullets.map((b) => (
                        <li key={b.label}><strong>{b.label}</strong> {b.text}</li>
                      ))}
                    </ul>
                  )}
                </div>
              </details>
            ))}
          </div>
        </Card>
      ))}
    </div>
  );
}

export function FaqPage() {
  return (
    <>
      <PageHead title="Frequently asked questions" sub="Answers about rides, verification, safety, payments and support" />
      <FaqList />
    </>
  );
}
