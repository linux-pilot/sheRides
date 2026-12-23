import { useEffect, useState } from 'react';
import { Bars, Card, Empty, fmtDate, Head, Icon, Message, Stat, State } from '../components/ui.jsx';
import { downloadFile, useAction, useApi } from '../api.js';
import { CHOICES, DEFAULTS, PEOPLE, RANGES, rangeText, SHEETS, sheetsOf, TIMELINE_INPUTS } from '../../../shared/reportFilters.mjs';
import { inr, MAX_TEXT, STATUS_LABEL, TIER_NAME } from '../../../shared/rules.mjs';

/* ---------- Filters ---------- */

const NO_DATES = Object.fromEntries(Object.values(TIMELINE_INPUTS).flat().map((name) => [name, '']));
const BLANK = { ...DEFAULTS, ...NO_DATES, search: '', ...Object.fromEntries(Object.values(RANGES).flatMap(({ min, max }) => [[min, ''], [max, '']])) };
// These choose how the report is laid out; every other filter narrows it, so it gets a chip to remove it with.
const LAYOUT = ['type', 'groupBy', 'sort'];
const QUICK_TIMELINES = ['all', 'today', '7d', '30d', 'this_month', 'last_month'];

// Only what differs from the defaults. A timeline waits for its date: until one is typed (the shortest is a 4-digit
// year) the report shows all time.
function reportQuery(filters) {
  const needs = TIMELINE_INPUTS[filters.timeline];
  const waiting = needs && !needs.some((name) => filters[name].length >= 4);
  const f = waiting ? { ...filters, ...NO_DATES, timeline: DEFAULTS.timeline } : filters;
  return new URLSearchParams(Object.entries(f).filter(([name, value]) => value !== BLANK[name])).toString();
}

// [text, the change that removes it] for each narrowing filter in use.
function chipsOf(filters, report) {
  const names = { driverId: report?.options.drivers, passengerId: report?.options.passengers };
  const optionName = (name, options) => options[filters[name]] || names[name]?.find((p) => p._id === filters[name])?.name || '';
  return [
    ...Object.entries({ ...CHOICES, ...PEOPLE }).filter(([name]) => !LAYOUT.includes(name) && filters[name] !== DEFAULTS[name])
      .map(([name, { label, options }]) => (name === 'timeline'
        ? [`${label}: ${report?.timelineLabel || optionName(name, options)}`, { ...NO_DATES, timeline: DEFAULTS.timeline }]
        : [`${label}: ${optionName(name, options)}`, { [name]: DEFAULTS[name] }])),
    ...Object.values(RANGES).filter(({ min, max }) => filters[min] || filters[max])
      .map(({ label, min, max }) => [`${label}: ${rangeText(filters[min], filters[max])}`, { [min]: '', [max]: '' }]),
    ...(filters.search ? [[`Search: "${filters.search}"`, { search: '' }]] : []),
  ];
}

const personName = (p) => `${p.name}, ${p.vehiclePlate || p.email}`;

function FilterForm({ filters, set, options, more }) {
  // Typing a date picks its timeline and clears the dates of the others.
  const typeDate = (name) => (e) => {
    const [timeline, inputs] = Object.entries(TIMELINE_INPUTS).find(([, list]) => list.includes(name));
    const typed = { ...Object.fromEntries(inputs.map((n) => [n, filters[n]])), [name]: e.target.value };
    set({ ...NO_DATES, ...typed, timeline: Object.values(typed).some(Boolean) ? timeline : DEFAULTS.timeline });
  };
  const choice = (name) => {
    const { label, options: fixed } = CHOICES[name] || PEOPLE[name];
    const people = { driverId: options?.drivers, passengerId: options?.passengers }[name] || [];
    return (
      <div key={name}>
        <label htmlFor={`rep-${name}`}>{label}</label>
        <select id={`rep-${name}`} value={filters[name]} onChange={(e) => set({ ...(name === 'timeline' && NO_DATES), [name]: e.target.value })}>
          {Object.entries(fixed).map(([value, text]) => <option key={value} value={value}>{text}</option>)}
          {people.map((p) => <option key={p._id} value={p._id}>{personName(p)}</option>)}
        </select>
      </div>
    );
  };
  const date = (name, label, props) => (
    <div key={name}><label htmlFor={`rep-${name}`}>{label}</label><input id={`rep-${name}`} type="date" value={filters[name]} onChange={typeDate(name)} {...props} /></div>
  );
  const range = (key) => {
    const { label, min, max, step } = RANGES[key];
    return (
      <div key={key}>
        <label htmlFor={`rep-${min}`}>{label}</label>
        <div className="row" style={{ gap: '.4rem' }}>
          {[[min, 'Min'], [max, 'Max']].map(([name, text]) => (
            <input key={name} id={`rep-${name}`} aria-label={`${text}, ${label}`} type="number" min="0" step={step} placeholder={text} value={filters[name]} onChange={(e) => set({ [name]: e.target.value })} />
          ))}
        </div>
      </div>
    );
  };
  return (
    <>
      <div className="row wrap" style={{ marginBottom: '.9rem', gap: '.4rem' }}>
        {QUICK_TIMELINES.map((id) => (
          <button key={id} type="button" className={`chip ${filters.timeline === id ? 'active' : ''}`} onClick={() => set({ ...NO_DATES, timeline: id })}>{CHOICES.timeline.options[id]}</button>
        ))}
      </div>
      <div className="grid g4">{choice('type')}{choice('timeline')}{date('month', 'Specific month', { type: 'month' })}{date('date', 'Specific date')}</div>
      <div className="grid g4">{date('dateFrom', 'From date')}{date('dateTo', 'To date')}{choice('driverId')}{choice('passengerId')}</div>
      <div className="grid g4">
        {choice('status')}{choice('tier')}{choice('timeOfDay')}
        <div>
          <label htmlFor="rep-search">Search (name, plate, route, ID)</label>
          <input id="rep-search" placeholder="e.g. Priya, Navrangpura, GJ 01…" maxLength={MAX_TEXT.search} value={filters.search} onChange={(e) => set({ search: e.target.value })} />
        </div>
      </div>
      {more && (
        <div style={{ marginTop: '.9rem', paddingTop: '.9rem', borderTop: '1px solid var(--line)' }}>
          <div className="grid g4">{['safety', 'cancelBy', 'driverStatus', 'passengerStatus'].map(choice)}</div>
          <div className="grid g4">
            {choice('paymentMethod')}{date('year', 'Specific year', { type: 'number', min: 2020, max: 2099, placeholder: 'e.g. 2026' })}{range('fare')}{range('km')}
          </div>
          <div className="grid g4">{choice('groupBy')}{choice('sort')}</div>
        </div>
      )}
    </>
  );
}

/* ---------- Preview ---------- */

const tripOf = (ride, none) => (ride ? `${ride.pickup.address} to ${ride.drop.address}` : none);
const withPlate = (d) => (d ? `${d.name}, ${d.vehiclePlate}` : '—');
const Named = ({ title, sub }) => <><strong>{title}</strong><div className="muted small">{sub}</div></>;

function RideSafety({ r }) {
  if (!r.sosCount && !r.deviated && !r.complaintStatus) return <span className="muted small">Clear</span>;
  return (
    <>
      {r.sosCount > 0 && <><State value="sos" label="SOS" /> </>}
      {r.deviated && <><State value="off_route" label="Off route" /> </>}
      {r.complaintStatus && <State value="open" label={`Complaint: ${r.complaintStatus}`} />}
    </>
  );
}

// Each sheet's columns on this page: [header, cell, class]. The Excel file has more (server/reports/workbook.js).
const COLUMNS = {
  rides: [
    ['Date', (r) => fmtDate(r.createdAt), 'small'], ['Passenger', (r) => r.user?.name || '—'], ['Driver', (r) => withPlate(r.driver)],
    ['Route', (r) => tripOf(r), 'small'], ['Tier', (r) => TIER_NAME[r.tier]], ['km', (r) => r.km ?? '—'], ['Fare', (r) => inr(r.fare)],
    ['Status', (r) => <State value={r.status} label={STATUS_LABEL[r.status]} />], ['Safety', (r) => <RideSafety r={r} />],
  ],
  drivers: [
    ['Driver', (d) => <Named title={d.name} sub={d.email} />], ['Vehicle', (d) => <>{d.vehicleModel}<div className="muted small">{d.vehiclePlate}</div></>],
    ['KYC', (d) => <State value={d.verificationStatus} />], ['Account', (d) => <State value={d.status} />], ['Period rides', (d) => d.period.rides],
    ['Completed', (d) => d.period.completed], ['Earnings', (d) => inr(d.period.fares)], ['km', (d) => d.period.km], ['Rating', (d) => d.period.rating ?? (d.rating || '—')],
  ],
  passengers: [
    ['Passenger', (u) => <Named title={u.name} sub={u.email} />], ['Phone', (u) => u.phone], ['Account', (u) => <State value={u.status} />],
    ['Wallet', (u) => inr(u.walletBalance)], ['Period rides', (u) => u.period.rides], ['Completed', (u) => u.period.completed],
    ['Spent', (u) => inr(u.period.fares)], ['SOS', (u) => u.period.sos],
  ],
  sosAlerts: [
    ['Triggered', (s) => fmtDate(s.triggeredAt), 'small'], ['Raised by', (s) => s.raisedBy], ['Passenger', (s) => s.user?.name || '—'],
    ['Driver', (s) => withPlate(s.driver)], ['Route', (s) => tripOf(s.ride, 'Outside ride'), 'small'],
    ['Status', (s) => <State value={s.status === 'active' ? 'sos' : 'resolved'} label={s.status} />], ['Resolved', (s) => (s.resolvedAt ? fmtDate(s.resolvedAt) : '—'), 'small'],
  ],
  complaints: [
    ['Date', (c) => fmtDate(c.createdAt), 'small'], ['Raised by', (c) => c.raisedBy], ['Passenger', (c) => c.ride?.user?.name || '—'],
    ['Driver', (c) => c.ride?.driver?.name || '—'], ['Description', (c) => c.description, 'small'], ['Status', (c) => <State value={c.status} />],
  ],
  payments: [
    ['Date', (p) => fmtDate(p.createdAt), 'small'], ['Passenger', (p) => p.user?.name || '—'], ['Method', (p) => p.method], ['Amount', (p) => inr(p.amount)],
    ['Status', (p) => <State value={p.status} />], ['Route / note', (p) => tripOf(p.ride, 'Wallet top-up'), 'small'],
  ],
};

const PAGE_SIZE = 25;

function SheetTable({ sheet, rows }) {
  const [page, setPage] = useState(0);
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const at = Math.min(page, pages - 1);
  if (!rows.length) return <p className="muted">No records match the current filters.</p>;
  return (
    <>
      <div className="table-wrap">
        <table>
          <thead><tr>{COLUMNS[sheet].map(([header]) => <th key={header}>{header}</th>)}</tr></thead>
          <tbody>
            {rows.slice(at * PAGE_SIZE, (at + 1) * PAGE_SIZE).map((x) => (
              <tr key={x._id}>{COLUMNS[sheet].map(([header, cell, cls]) => <td key={header} className={cls}>{cell(x)}</td>)}</tr>
            ))}
          </tbody>
        </table>
      </div>
      {pages > 1 && (
        <div className="row spread" style={{ marginTop: '.9rem' }}>
          <span className="muted small">Showing {at * PAGE_SIZE + 1}–{Math.min(rows.length, (at + 1) * PAGE_SIZE)} of {rows.length}</span>
          <div className="row">
            <button type="button" className="btn btn-plain sm" disabled={at === 0} onClick={() => setPage(at - 1)}>Prev</button>
            <span className="small muted">{at + 1} / {pages}</span>
            <button type="button" className="btn btn-plain sm" disabled={at === pages - 1} onClick={() => setPage(at + 1)}>Next</button>
          </div>
        </div>
      )}
    </>
  );
}

function Figures({ s }) {
  return (
    <>
      <div className="grid g4">
        <Stat label={`Completed / Total (${s.completionRate}%)`} value={`${s.completed} / ${s.totalRides}`} />
        <Stat label={`Gross fares (avg ${inr(s.avgFare)})`} value={inr(s.grossFares)} />
        <Stat label={`Distance (avg ${s.avgKm} km)`} value={`${s.totalKm} km`} />
        <Stat label={`Avg rating (${s.sosResolvedPct}% SOS resolved)`} value={s.avgRating ?? '—'} />
      </div>
      <div className="grid g4">
        <Stat label="Cancelled / Active" value={`${s.cancelled} / ${s.active}`} />
        <Stat label={`SOS alerts (${s.sosActive} active)`} value={s.sosTotal} />
        <Stat label={`Complaints (${s.openComplaints} open)`} value={s.complaintsTotal} />
        <Stat label="Avg wait / trip (min)" value={`${s.avgWaitMin ?? '—'} / ${s.avgDurationMin ?? '—'}`} />
      </div>
    </>
  );
}

function Breakdown({ report, filters, set }) {
  const { groupBy } = CHOICES;
  return (
    <div className="grid g2">
      <Card title={`Rides by ${report.groupedBy.toLowerCase()}`}
        action={(
          <select aria-label={groupBy.label} className="select-sm" value={filters.groupBy} onChange={(e) => set({ groupBy: e.target.value })}>
            {Object.entries(groupBy.options).map(([value, text]) => <option key={value} value={value}>{text}</option>)}
          </select>
        )}>
        {report.chart.length ? <Bars data={report.chart} label={(d) => d.label} value={(d) => d.rides} /> : <p className="muted">No matching rides for chart.</p>}
      </Card>
      <Card title="Breakdown summary">
        {!report.breakdown.length ? <p className="muted">No records match the active filters.</p> : (
          <div className="table-wrap" style={{ maxHeight: 220, overflowY: 'auto' }}>
            <table>
              <thead><tr><th>{report.groupedBy}</th><th>Rides</th><th>Done</th><th>Cancel</th><th>Fares</th><th>km</th></tr></thead>
              <tbody>
                {report.breakdown.map((b) => (
                  <tr key={b.key}><td><strong>{b.label}</strong></td><td>{b.rides}</td><td>{b.completed}</td><td>{b.cancelled}</td><td>{inr(b.fares)}</td><td>{b.km}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

export function Reports() {
  const [filters, setFilters] = useState(BLANK);
  const [search, setSearch] = useState(''); // what she typed, once she pauses
  const [more, setMore] = useState(false);
  const [picked, setPicked] = useState('rides');
  const { run, busy, msg, clear } = useAction();
  useEffect(() => {
    const t = setTimeout(() => setSearch(filters.search), 250);
    return () => clearTimeout(t);
  }, [filters.search]);

  const set = (patch) => setFilters((f) => ({ ...f, ...patch }));
  const query = reportQuery({ ...filters, search });
  const { data: r, loading, error, reload } = useApi(`/admin/reports/data?${query}`);
  const sheets = sheetsOf(filters.type);
  const sheet = sheets.includes(picked) ? picked : sheets[0];
  const chips = chipsOf(filters, r);
  const download = (type) => run(() => downloadFile(`/admin/reports/export?${reportQuery({ ...filters, search, type })}`), 'Downloaded.');

  return (
    <main className="content">
      <Head title="Reports" sub={r ? `${r.timelineLabel}, ${r.counts.rides} rides matched` : 'Choose what to include, then download it as Excel'}>
        <button type="button" className="btn btn-plain sm" onClick={() => { setFilters(BLANK); clear(); }} disabled={!chips.length && filters.type === DEFAULTS.type}>Reset filters</button>
        <button type="button" className="btn btn-go sm" onClick={() => download(filters.type)} disabled={busy || loading}>
          <Icon name="download" size={16} />{busy ? 'Preparing Excel…' : 'Download Excel (.xlsx)'}
        </button>
      </Head>
      <Message msg={{ ...msg, error: msg.error || error }} />

      <Card title="Report filters"
        action={(
          <div className="row wrap">
            <button type="button" className="btn btn-plain sm" onClick={() => setMore((v) => !v)}>{more ? 'Fewer filters' : 'More filters'}</button>
            <button type="button" className="btn btn-plain sm" onClick={reload} disabled={loading}>Refresh</button>
          </div>
        )}>
        <FilterForm filters={filters} set={set} options={r?.options} more={more} />
        {chips.length > 0 && (
          <div className="row wrap" style={{ marginTop: '.9rem' }}>
            {chips.map(([text, patch]) => (
              <span key={text} className="filter-chip">{text} <button type="button" aria-label={`Remove ${text}`} onClick={() => set(patch)}>×</button></span>
            ))}
          </div>
        )}
      </Card>

      {!r ? <Card><Empty loading={loading} error={error}>No report data.</Empty></Card> : (
        <>
          <Figures s={r.summary} />
          <Breakdown report={r} filters={filters} set={set} />
          <Card title="Report preview"
            action={(
              <div className="row wrap">
                {filters.type !== DEFAULTS.type && (
                  <button type="button" className="btn btn-plain sm" onClick={() => download(DEFAULTS.type)} disabled={busy}><Icon name="download" size={15} />Export all sheets (.xlsx)</button>
                )}
                <button type="button" className="btn btn-go sm" onClick={() => download(filters.type)} disabled={busy}><Icon name="download" size={15} />Download Excel</button>
              </div>
            )}>
            {sheets.length > 1 && (
              <div className="chips" role="tablist" style={{ marginBottom: '1rem' }}>
                {sheets.map((id) => (
                  <button key={id} type="button" role="tab" aria-selected={sheet === id} className={`chip ${sheet === id ? 'active' : ''}`} onClick={() => setPicked(id)}>{SHEETS[id].name} ({r.counts[id]})</button>
                ))}
              </div>
            )}
            <SheetTable key={`${sheet}?${query}`} sheet={sheet} rows={r[sheet]} />
          </Card>
        </>
      )}
    </main>
  );
}
