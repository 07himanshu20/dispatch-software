/* The list screens of the dispatch dashboard, each a ResourcePage configuration. */
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Send } from 'lucide-react'
import { Empty, Loading, StatusPill, useLoad } from '../../../components/ui'
import { api } from '../../../lib/api'
import { date, dateTime, humanize, money, shortAddress } from '../../../lib/format'
import { useSession } from '../../../lib/session'
import type { Booking, Row } from '../../../lib/types'
import DriverTools from './driver-tools'
import ResourcePage from './ResourcePage'
import type { Ctx, FormField, ResourceConfig } from './ResourcePage'
import { daysUntil, num, Stars, sum, today } from './shared'

const opts = (...values: string[]): [string, string][] => values.map((v) => [v, humanize(v)])
const is = (field: string, ...values: string[]) => (r: Row) => values.includes(String(r[field]))
const count = (rows: Row[], pred: (r: Row) => boolean) => rows.filter(pred).length
const soon = (value: string | null, days = 30) => {
  const d = daysUntil(value)
  return d !== null && d <= days
}
const VEHICLE_CLASSES = opts('executive', 'luxury', 'suv', 'mpv')

// ── Drivers ───────────────────────────────────────────────────────────
// Adding a driver asks only for the essentials; the rest can be filled in later with Edit.
const driverForm: FormField[] = [
  { key: 'name', label: 'Full name', required: true },
  { key: 'phone', label: 'Mobile', required: true, hint: 'The driver signs in to the phone app with this number.' },
  { key: 'vehicle', label: 'Vehicle', type: 'fk', resource: 'vehicles', optionLabel: (v) => `${v.registration} · ${v.make} ${v.model}` },
  { key: 'email', label: 'Email', type: 'email' },
  { key: 'pco_licence_no', label: 'PCO licence number' },
  { key: 'pco_expiry', label: 'PCO licence expiry', type: 'date' },
  { key: 'status', label: 'Status', type: 'select', choices: opts('available', 'off_duty', 'suspended'), required: true, default: 'available', editOnly: true },
  { key: 'languages', label: 'Languages', default: 'English', editOnly: true },
  { key: 'dvla_licence_no', label: 'DVLA licence number', editOnly: true },
  { key: 'dvla_expiry', label: 'DVLA licence expiry', type: 'date', editOnly: true },
  { key: 'dbs_check_date', label: 'DBS check date', type: 'date', editOnly: true },
  { key: 'commission_pct', label: 'Commission %', type: 'number', default: 20, editOnly: true },
  { key: 'joined_on', label: 'Joined on', type: 'date', default: today, editOnly: true },
]

const drivers: ResourceConfig = {
  title: 'Driver Roster', subtitle: 'Every chauffeur, their vehicle, availability and licence status.',
  resource: 'drivers', noun: 'driver', titleOf: (r) => r.name, subtitleOf: (r) => r.vehicle_label || 'No vehicle assigned',
  columns: [
    { key: 'name', label: 'Driver', render: (r) => <span className="strong">{r.name}</span> },
    { key: 'phone', label: 'Mobile' },
    { key: 'vehicle', label: 'Vehicle', value: (r) => r.vehicle_label },
    { key: 'status', label: 'Status', type: 'status' },
    { key: 'rating', label: 'Rating', type: 'rating' },
    { key: 'pco_licence_no', label: 'PCO licence' },
    { key: 'pco_expiry', label: 'PCO expiry', render: (r) => <Expiry value={r.pco_expiry} /> },
  ],
  kpis: [
    { label: 'Available', value: (rows) => count(rows, is('status', 'available')), hint: () => 'ready for allocation', tone: () => 'ok', rows: (rows) => rows.filter(is('status', 'available')), itemValue: (r) => `★ ${num(r.rating).toFixed(2)}` },
    { label: 'On a job', value: (rows) => count(rows, is('status', 'on_job')), hint: () => 'currently with passengers', rows: (rows) => rows.filter(is('status', 'on_job')), itemValue: () => 'On job', itemStatus: () => 'on_job' },
    { label: 'Off duty', value: (rows) => count(rows, is('status', 'off_duty', 'suspended')), hint: (rows) => `${count(rows, is('status', 'suspended'))} suspended`, rows: (rows) => rows.filter(is('status', 'off_duty', 'suspended')), itemValue: (r) => humanize(r.status), itemStatus: (r) => r.status },
    { label: 'Average rating', value: (rows) => (rows.length ? (sum(rows, (r) => r.rating) / rows.length).toFixed(2) : '—'), hint: () => 'out of 5 · top rated listed', rows: (rows) => [...rows].sort((a, b) => num(b.rating) - num(a.rating)), itemValue: (r) => `★ ${num(r.rating).toFixed(2)}` },
  ],
  chips: [{ field: 'status', values: ['available', 'on_job', 'off_duty', 'suspended'] }],
  hideKeys: ['partner', 'lat', 'lng', 'vehicle'], detailLabels: { vehicle: 'Vehicle' },
  detail: (r) => (
    <div className="stack">
      <div className="row wrap"><span className="pill navy plain">{r.vehicle_label || 'No vehicle assigned'}</span><span className="pill plain">{r.languages}</span></div>
      <DriverTools driver={r} />
    </div>
  ),
  form: driverForm,
  actions: [
    { label: 'Set off duty', when: is('status', 'available'), patch: () => ({ status: 'off_duty' }) },
    { label: 'Set available', when: is('status', 'off_duty', 'suspended'), patch: () => ({ status: 'available' }), kind: 'navy' },
    { label: 'Suspend', when: is('status', 'available', 'off_duty'), patch: () => ({ status: 'suspended' }), kind: 'danger' },
  ],
  rowTone: (r) => (soon(r.pco_expiry, 0) ? 'bad' : soon(r.pco_expiry) ? 'warn' : ''),
}

function Expiry({ value }: { value: string | null }) {
  const d = daysUntil(value)
  if (d === null) return <span className="faint">—</span>
  return (
    <span className="row nowrap" style={{ gap: 8 }}>
      {date(value)}
      {d < 0 ? <span className="pill bad">Expired</span> : d <= 30 ? <span className="pill warn">{d} d left</span> : null}
    </span>
  )
}

const vehicleExpiring = (r: Row) => soon(r.phv_expiry) || soon(r.mot_expiry) || soon(r.insurance_expiry)

const vehicles: ResourceConfig = {
  title: 'Vehicles', subtitle: 'The licensed fleet with PHV, MOT and insurance dates.',
  resource: 'vehicles', noun: 'vehicle', titleOf: (r) => r.registration, subtitleOf: (r) => `${r.colour} ${r.make} ${r.model}`,
  columns: [
    { key: 'registration', label: 'Registration', render: (r) => <span className="strong mono">{r.registration}</span> },
    { key: 'make', label: 'Vehicle', value: (r) => `${r.make} ${r.model}`, render: (r) => <>{r.make} {r.model} <span className="muted small">· {r.colour}</span></> },
    { key: 'vehicle_class', label: 'Class', render: (r) => <span className="pill navy plain">{humanize(r.vehicle_class)}</span> },
    { key: 'seats', label: 'Seats', type: 'number' },
    { key: 'phv_expiry', label: 'PHV licence', render: (r) => <Expiry value={r.phv_expiry} /> },
    { key: 'mot_expiry', label: 'MOT', render: (r) => <Expiry value={r.mot_expiry} /> },
    { key: 'insurance_expiry', label: 'Insurance', render: (r) => <Expiry value={r.insurance_expiry} /> },
    { key: 'status', label: 'Status', type: 'status' },
  ],
  kpis: [
    { label: 'Active', value: (rows) => count(rows, is('status', 'active')), hint: (rows) => `of ${rows.length} vehicles`, tone: () => 'ok', rows: (rows) => rows.filter(is('status', 'active')), itemValue: (r) => humanize(r.vehicle_class) },
    { label: 'In maintenance', value: (rows) => count(rows, is('status', 'maintenance', 'off_road')), hint: () => 'not available for jobs', tone: (rows) => (count(rows, is('status', 'maintenance', 'off_road')) ? 'warn' : ''), rows: (rows) => rows.filter(is('status', 'maintenance', 'off_road')), itemValue: (r) => humanize(r.status), itemStatus: (r) => r.status },
    { label: 'Documents expiring', value: (rows) => count(rows, vehicleExpiring), hint: () => 'PHV, MOT or insurance within 30 days', tone: (rows) => (count(rows, vehicleExpiring) ? 'warn' : 'ok'), rows: (rows) => rows.filter(vehicleExpiring), itemValue: (r) => date([r.phv_expiry, r.mot_expiry, r.insurance_expiry].filter(Boolean).sort()[0]), link: '/dispatch/drivers/documents', linkLabel: 'All licences & documents' },
  ],
  chips: [{ field: 'status' }, { field: 'vehicle_class', label: 'Class' }],
  hideKeys: ['partner'],
  form: [
    { key: 'registration', label: 'Registration', required: true },
    { key: 'make', label: 'Make', required: true },
    { key: 'model', label: 'Model', required: true },
    { key: 'colour', label: 'Colour', default: 'Black' },
    { key: 'vehicle_class', label: 'Class', type: 'select', choices: VEHICLE_CLASSES, required: true, default: 'executive' },
    { key: 'seats', label: 'Passenger seats', type: 'number', default: 3, required: true },
    { key: 'year', label: 'Year', type: 'number', default: new Date().getFullYear() },
    { key: 'status', label: 'Status', type: 'select', choices: opts('active', 'maintenance', 'off_road'), required: true, default: 'active' },
    { key: 'phv_licence_no', label: 'PHV licence number' },
    { key: 'phv_expiry', label: 'PHV licence expiry', type: 'date' },
    { key: 'mot_expiry', label: 'MOT expiry', type: 'date' },
    { key: 'insurance_expiry', label: 'Insurance expiry', type: 'date' },
  ],
  actions: [
    { label: 'Send to maintenance', when: is('status', 'active'), patch: () => ({ status: 'maintenance' }) },
    { label: 'Return to service', when: is('status', 'maintenance', 'off_road'), patch: () => ({ status: 'active' }), kind: 'navy' },
  ],
  rowTone: (r) => (vehicleExpiring(r) ? 'warn' : ''),
}

async function loadDocuments(): Promise<Row[]> {
  const [d, v] = await Promise.all([
    api<{ results: Row[] }>('/api/dispatch/r/drivers/'),
    api<{ results: Row[] }>('/api/dispatch/r/vehicles/'),
  ])
  const docs: Row[] = []
  const add = (document: string, holder_type: string, holder: string, numberText: string, expires: string | null, extra: string) => {
    if (!expires) return
    const days = daysUntil(expires)!
    docs.push({ id: docs.length + 1, document, holder_type, holder, number: numberText || '—', expires, days_left: days, status: days < 0 ? 'expired' : days <= 30 ? 'expiring' : 'valid', notes: extra })
  }
  for (const r of d.results) {
    add('PCO driver licence', 'driver', r.name, r.pco_licence_no, r.pco_expiry, r.phone)
    add('DVLA driving licence', 'driver', r.name, r.dvla_licence_no, r.dvla_expiry, r.phone)
    if (r.dbs_check_date) {
      const renew = new Date(r.dbs_check_date + 'T00:00:00')
      renew.setFullYear(renew.getFullYear() + 3)
      add('DBS check (3-year renewal)', 'driver', r.name, '', renew.toISOString().slice(0, 10), `Checked ${date(r.dbs_check_date)}`)
    }
  }
  for (const r of v.results) {
    const car = `${r.make} ${r.model}`
    add('PHV vehicle licence', 'vehicle', r.registration, r.phv_licence_no, r.phv_expiry, car)
    add('MOT', 'vehicle', r.registration, '', r.mot_expiry, car)
    add('Insurance', 'vehicle', r.registration, '', r.insurance_expiry, car)
  }
  return docs.sort((a, b) => a.days_left - b.days_left).map((doc, i) => ({ ...doc, id: i + 1 }))
}

const documents: ResourceConfig = {
  title: 'Licences & Documents', subtitle: 'Every driver and vehicle document in one place, soonest expiry first.',
  load: loadDocuments, noun: 'document', titleOf: (r) => `${r.holder} · ${r.document}`, subtitleOf: (r) => `Expires ${date(r.expires)}`,
  columns: [
    { key: 'document', label: 'Document', render: (r) => <span className="strong">{r.document}</span> },
    { key: 'holder', label: 'Holder' },
    { key: 'holder_type', label: 'Type', render: (r) => <span className="pill navy plain">{humanize(r.holder_type)}</span> },
    { key: 'number', label: 'Number', render: (r) => <span className="mono">{r.number}</span> },
    { key: 'expires', label: 'Expires', type: 'date' },
    { key: 'days_left', label: 'Days left', type: 'number', render: (r) => <span className={`num ${r.days_left < 0 ? 'accent-text strong' : ''}`}>{r.days_left < 0 ? `${-r.days_left} overdue` : r.days_left}</span> },
    { key: 'status', label: 'Status', type: 'status' },
  ],
  kpis: [
    { label: 'Expired', value: (rows) => count(rows, is('status', 'expired')), hint: () => 'must not work until renewed', tone: (rows) => (count(rows, is('status', 'expired')) ? 'bad' : 'ok'), rows: (rows) => rows.filter(is('status', 'expired')), itemValue: () => 'Expired', itemStatus: () => 'expired' },
    { label: 'Expiring in 30 days', value: (rows) => count(rows, is('status', 'expiring')), hint: () => 'renewals to chase', tone: (rows) => (count(rows, is('status', 'expiring')) ? 'warn' : 'ok'), rows: (rows) => rows.filter(is('status', 'expiring')), itemValue: (r) => `${r.days_left} d`, itemStatus: () => 'expiring' },
    { label: 'Valid', value: (rows) => count(rows, is('status', 'valid')), hint: (rows) => `of ${rows.length} documents tracked`, tone: () => 'ok', rows: (rows) => rows.filter(is('status', 'valid')), itemValue: (r) => date(r.expires) },
  ],
  chips: [{ field: 'status', values: ['expired', 'expiring', 'valid'] }, { field: 'holder_type', label: 'Holder' }],
  detailLabels: { notes: 'Details' },
  rowTone: (r) => (r.status === 'expired' ? 'bad' : r.status === 'expiring' ? 'warn' : ''),
  note: <>Scanned copies are attached to each driver: open the driver in Driver Roster to add or view the files. Renew a date by editing the driver in <Link className="link" to="/dispatch/drivers/roster">Driver Roster</Link> or the vehicle in <Link className="link" to="/dispatch/drivers/vehicles">Vehicles</Link>.</>,
}

// ── Clients ───────────────────────────────────────────────────────────
function ClientBookings({ client }: { client: Row }) {
  const { data, loading, error } = useLoad(async () => {
    const res = await api<{ results: Booking[] }>('/api/dispatch/bookings/', { params: { scope: 'all', q: client.name } })
    const own = res.results.filter((b) => b.customer === client.id || (!!client.email && b.passenger_email === client.email))
    return own
  }, [client.id])
  if (loading) return <Loading label="Loading bookings…" />
  if (error) return <div className="alert bad">{error}</div>
  if (!data?.length) return <div className="small muted">No bookings on this account yet.</div>
  return (
    <div className="stack tight">
      <span className="section-label">Bookings ({data.length})</span>
      <div className="table-wrap inner-table">
        <table className="table">
          <thead><tr><th>Reference</th><th>Pickup time</th><th>Journey</th><th>Driver</th><th>Status</th><th className="right">Fare</th></tr></thead>
          <tbody>
            {data.slice(0, 25).map((b) => (
              <tr key={b.reference}>
                <td className="mono strong">{b.reference}</td>
                <td className="nowrap">{dateTime(b.scheduled_at)}</td>
                <td>{shortAddress(b.pickup_address)} → {shortAddress(b.dropoff_address)}</td>
                <td>{b.driver?.name ?? <span className="faint">—</span>}</td>
                <td><StatusPill status={b.status} label={b.status_label} /></td>
                <td className="right num">{money(b.fare)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

const clients: ResourceConfig = {
  title: 'Client Directory', subtitle: 'Everyone registered on the client booking portal, with their booking history.',
  endpoint: '/api/dispatch/clients/', noun: 'client', titleOf: (r) => r.name, subtitleOf: (r) => r.email,
  searchPlaceholder: 'Search by name, email or phone…',
  columns: [
    { key: 'name', label: 'Client', render: (r) => <span><span className="strong">{r.name}</span><span className="small muted" style={{ display: 'block' }}>@{r.username}</span></span> },
    { key: 'email', label: 'Email' },
    { key: 'phone', label: 'Phone' },
    { key: 'id_type_label', label: 'ID proof', render: (r) => (r.id_type_label ? <span className="row" style={{ gap: 6 }}>{r.id_type_label}{r.id_verified && <span className="pill ok">Uploaded</span>}</span> : <span className="faint">—</span>) },
    { key: 'bookings_count', label: 'Bookings', type: 'number' },
    { key: 'spend', label: 'Spend', type: 'money' },
    { key: 'last_booking', label: 'Last booking', type: 'date' },
    { key: 'joined', label: 'Joined', type: 'date' },
  ],
  kpis: [
    { label: 'Clients', value: (rows) => rows.length, hint: () => 'registered accounts', rows: (rows) => rows, itemValue: (r) => date(r.joined) },
    { label: 'With bookings', value: (rows) => count(rows, (r) => r.bookings_count > 0), hint: (rows) => `${count(rows, (r) => !r.bookings_count)} yet to book`, rows: (rows) => rows.filter((r) => r.bookings_count > 0).sort((a, b) => b.bookings_count - a.bookings_count), itemValue: (r) => `${r.bookings_count} bookings` },
    { label: 'Total spend', value: (rows) => money(sum(rows, (r) => r.spend), 'GBP', 0), hint: () => 'completed journeys · top spenders listed', rows: (rows) => [...rows].filter((r) => r.spend > 0).sort((a, b) => b.spend - a.spend), itemValue: (r) => money(r.spend) },
    { label: 'ID uploaded', value: (rows) => count(rows, (r) => r.id_verified), hint: (rows) => `${count(rows, (r) => !r.id_verified)} without a document`, rows: (rows) => rows.filter((r) => !r.id_verified), itemValue: () => 'No document', itemStatus: () => 'pending' },
  ],
  hideKeys: ['id_verified'], detailLabels: { id_type_label: 'ID type' },
  detail: (r) => <ClientBookings client={r} />,
  create: {
    url: '/api/dispatch/clients/',
    hint: 'Three details are enough. The client can set a password later from the booking site with "Forgot password".',
    fields: [
      { key: 'name', label: 'Full name', required: true },
      { key: 'phone', label: 'Mobile', required: true },
      { key: 'email', label: 'Email', type: 'email', required: true },
    ],
  },
}

const corporate: ResourceConfig = {
  title: 'Corporate Accounts', subtitle: 'Companies billed on account, with credit limits and payment terms.',
  resource: 'corporate-accounts', noun: 'account', titleOf: (r) => r.name, subtitleOf: (r) => r.contact_name,
  columns: [
    { key: 'name', label: 'Company', render: (r) => <span className="strong">{r.name}</span> },
    { key: 'contact_name', label: 'Contact' },
    { key: 'email', label: 'Email' },
    { key: 'credit_limit', label: 'Credit limit', type: 'money' },
    { key: 'payment_terms_days', label: 'Terms', render: (r) => `${r.payment_terms_days} days` },
    { key: 'status', label: 'Status', type: 'status' },
  ],
  kpis: [
    { label: 'Active accounts', value: (rows) => count(rows, is('status', 'active')), hint: (rows) => `of ${rows.length}`, tone: () => 'ok', rows: (rows) => rows.filter(is('status', 'active')), itemValue: (r) => money(r.credit_limit, 'GBP', 0) },
    { label: 'On hold', value: (rows) => count(rows, is('status', 'on_hold')), hint: () => 'no new account bookings', tone: (rows) => (count(rows, is('status', 'on_hold')) ? 'warn' : 'ok'), rows: (rows) => rows.filter(is('status', 'on_hold')), itemValue: () => 'On hold', itemStatus: () => 'on_hold' },
    { label: 'Total credit extended', value: (rows) => money(sum(rows.filter(is('status', 'active')), (r) => r.credit_limit), 'GBP', 0), hint: () => 'across active accounts', rows: (rows) => [...rows].sort((a, b) => num(b.credit_limit) - num(a.credit_limit)), itemValue: (r) => money(r.credit_limit, 'GBP', 0) },
  ],
  chips: [{ field: 'status' }],
  form: [
    { key: 'name', label: 'Company name', required: true },
    { key: 'contact_name', label: 'Contact name', required: true },
    { key: 'email', label: 'Accounts email', type: 'email', required: true },
    { key: 'phone', label: 'Phone' },
    { key: 'billing_address', label: 'Billing address' },
    { key: 'credit_limit', label: 'Credit limit', type: 'number', default: 5000 },
    { key: 'payment_terms_days', label: 'Payment terms (days)', type: 'number', default: 30 },
    { key: 'status', label: 'Status', type: 'select', choices: opts('active', 'on_hold', 'closed'), required: true, default: 'active' },
  ],
  actions: [
    { label: 'Put on hold', when: is('status', 'active'), patch: () => ({ status: 'on_hold' }) },
    { label: 'Reactivate', when: is('status', 'on_hold', 'closed'), patch: () => ({ status: 'active' }), kind: 'navy' },
  ],
}

// ── CRM ───────────────────────────────────────────────────────────────
const leadOverdue = (r: Row) => !['won', 'lost'].includes(r.stage) && (daysUntil(r.next_action_on) ?? 1) < 0
const stageKpi = (stage: string, hint: string) => ({
  label: humanize(stage), value: (rows: Row[]) => count(rows, is('stage', stage)),
  hint: (rows: Row[]) => `${money(sum(rows.filter(is('stage', stage)), (r) => r.estimated_value), 'GBP', 0)} ${hint}`,
  rows: (rows: Row[]) => rows.filter(is('stage', stage)), itemValue: (r: Row) => money(r.estimated_value, 'GBP', 0),
})

const leads: ResourceConfig = {
  title: 'Leads Pipeline', subtitle: 'Prospective accounts from first contact to won or lost.',
  resource: 'leads', noun: 'lead', titleOf: (r) => r.name, subtitleOf: (r) => r.company || 'Private client',
  columns: [
    { key: 'name', label: 'Lead', render: (r) => <span><span className="strong">{r.name}</span>{r.company && <span className="small muted" style={{ display: 'block' }}>{r.company}</span>}</span> },
    { key: 'source', label: 'Source', render: (r) => <span className="pill plain">{humanize(r.source)}</span> },
    { key: 'stage', label: 'Stage', type: 'status' },
    { key: 'estimated_value', label: 'Est. annual value', type: 'money' },
    { key: 'owner', label: 'Owner' },
    { key: 'next_action', label: 'Next action', render: (r) => (r.next_action ? <span>{r.next_action}<span className={`small ${leadOverdue(r) ? 'accent-text strong' : 'muted'}`} style={{ display: 'block' }}>{leadOverdue(r) ? 'Overdue · ' : ''}{date(r.next_action_on)}</span></span> : <span className="faint">—</span>) },
  ],
  kpis: [stageKpi('new', 'untouched'), { ...stageKpi('contacted', 'in conversation'), label: 'Contacted' }, stageKpi('quoted', 'awaiting decision'), { ...stageKpi('won', 'won'), tone: () => 'ok' as const }],
  chips: [{ field: 'stage', values: ['new', 'contacted', 'quoted', 'won', 'lost'] }, { field: 'source', label: 'Source' }],
  form: [
    { key: 'name', label: 'Name', required: true },
    { key: 'company', label: 'Company' },
    { key: 'email', label: 'Email', type: 'email' },
    { key: 'phone', label: 'Phone' },
    { key: 'source', label: 'Source', type: 'select', choices: opts('website', 'referral', 'event', 'cold_call', 'partner'), required: true, default: 'website' },
    { key: 'stage', label: 'Stage', type: 'select', choices: opts('new', 'contacted', 'quoted', 'won', 'lost'), required: true, default: 'new' },
    { key: 'estimated_value', label: 'Estimated annual value', type: 'number', default: 0 },
    { key: 'owner', label: 'Owner' },
    { key: 'next_action', label: 'Next action' },
    { key: 'next_action_on', label: 'Next action date', type: 'date' },
    { key: 'notes', label: 'Notes', type: 'textarea' },
  ],
  actions: [
    { label: 'Mark contacted', when: is('stage', 'new'), patch: () => ({ stage: 'contacted' }) },
    { label: 'Mark quoted', when: is('stage', 'new', 'contacted'), patch: () => ({ stage: 'quoted' }) },
    { label: 'Won', when: is('stage', 'contacted', 'quoted'), patch: () => ({ stage: 'won', next_action: '', next_action_on: null }), kind: 'primary' },
    { label: 'Lost', when: is('stage', 'new', 'contacted', 'quoted'), patch: () => ({ stage: 'lost', next_action: '', next_action_on: null }), kind: 'danger' },
    { label: 'Reopen', when: is('stage', 'won', 'lost'), patch: () => ({ stage: 'contacted' }) },
  ],
  rowTone: (r) => (leadOverdue(r) ? 'warn' : ''),
}

const feedback: ResourceConfig = {
  title: 'Customer Feedback', subtitle: 'Ratings and comments left after journeys.',
  resource: 'feedback', noun: 'feedback entry', titleOf: (r) => r.customer_name, subtitleOf: (r) => r.comment,
  columns: [
    { key: 'customer_name', label: 'Customer', render: (r) => <span className="strong">{r.customer_name}</span> },
    { key: 'rating', label: 'Rating', type: 'rating' },
    { key: 'comment', label: 'Comment', render: (r) => <span className="clamp">{r.comment}</span> },
    { key: 'booking', label: 'Booking', value: (r) => r.booking_label, render: (r) => (r.booking_label ? <span className="mono">{r.booking_label}</span> : <span className="faint">—</span>) },
    { key: 'channel', label: 'Channel', render: (r) => <span className="pill plain">{humanize(r.channel)}</span> },
    { key: 'received_on', label: 'Received', type: 'date' },
  ],
  kpis: [
    { label: 'Average rating', value: (rows) => (rows.length ? (sum(rows, (r) => r.rating) / rows.length).toFixed(1) : '—'), hint: (rows) => `from ${rows.length} responses`, rows: (rows) => [...rows].sort((a, b) => b.rating - a.rating), itemValue: (r) => '★'.repeat(r.rating) },
    { label: '5-star', value: (rows) => count(rows, (r) => r.rating === 5), hint: (rows) => `${rows.length ? Math.round((100 * count(rows, (r) => r.rating === 5)) / rows.length) : 0}% of responses`, tone: () => 'ok', rows: (rows) => rows.filter((r) => r.rating === 5), itemValue: () => '★★★★★' },
    { label: '4-star', value: (rows) => count(rows, (r) => r.rating === 4), hint: () => 'good, with a note', rows: (rows) => rows.filter((r) => r.rating === 4), itemValue: () => '★★★★' },
    { label: '3-star or lower', value: (rows) => count(rows, (r) => r.rating <= 3), hint: () => 'worth a follow-up call', tone: (rows) => (count(rows, (r) => r.rating <= 3) ? 'warn' : 'ok'), rows: (rows) => rows.filter((r) => r.rating <= 3), itemValue: (r) => '★'.repeat(r.rating) },
  ],
  chips: [{ field: 'rating', label: 'Stars', values: ['5', '4', '3', '2', '1'] }, { field: 'channel', label: 'Channel' }],
  hideKeys: ['booking'],
  detail: (r) => <div className="stack tight"><Stars value={r.rating} size={18} /><p className="quote">“{r.comment}”</p>{r.booking_label && <span className="small muted">Booking <span className="mono">{r.booking_label}</span></span>}</div>,
  form: [
    { key: 'customer_name', label: 'Customer name', required: true },
    { key: 'rating', label: 'Rating', type: 'select', choices: [['5', '5 – Excellent'], ['4', '4 – Good'], ['3', '3 – Average'], ['2', '2 – Poor'], ['1', '1 – Very poor']], required: true, default: '5' },
    { key: 'channel', label: 'Channel', type: 'select', choices: opts('app', 'email', 'phone'), required: true, default: 'phone' },
    { key: 'received_on', label: 'Received on', type: 'date', required: true, default: today },
    { key: 'comment', label: 'Comment', type: 'textarea' },
  ],
}

// ── Affiliates ────────────────────────────────────────────────────────
const affiliates: ResourceConfig = {
  title: 'Affiliate Partners', subtitle: 'Partner operators who cover areas and peaks beyond the house fleet.',
  resource: 'affiliates', noun: 'affiliate', titleOf: (r) => r.name, subtitleOf: (r) => r.coverage_area,
  columns: [
    { key: 'name', label: 'Operator', render: (r) => <span className="strong">{r.name}</span> },
    { key: 'coverage_area', label: 'Coverage' },
    { key: 'contact_name', label: 'Contact' },
    { key: 'phone', label: 'Phone' },
    { key: 'commission_pct', label: 'Commission', align: 'right', value: (r) => num(r.commission_pct), render: (r) => <span className="num">{num(r.commission_pct)}%</span> },
    { key: 'rating', label: 'Rating', type: 'rating' },
    { key: 'status', label: 'Status', type: 'status' },
  ],
  kpis: [
    { label: 'Active partners', value: (rows) => count(rows, is('status', 'active')), hint: (rows) => `of ${rows.length}`, tone: () => 'ok', rows: (rows) => rows.filter(is('status', 'active')), itemValue: (r) => `${num(r.commission_pct)}%` },
    { label: 'Paused', value: (rows) => count(rows, is('status', 'paused', 'ended')), hint: () => 'not receiving work', rows: (rows) => rows.filter(is('status', 'paused', 'ended')), itemValue: (r) => humanize(r.status), itemStatus: (r) => r.status },
    { label: 'Average commission', value: (rows) => (rows.length ? `${(sum(rows, (r) => r.commission_pct) / rows.length).toFixed(1)}%` : '—'), hint: () => 'on jobs passed to partners', rows: (rows) => [...rows].sort((a, b) => num(a.commission_pct) - num(b.commission_pct)), itemValue: (r) => `${num(r.commission_pct)}%`, link: '/dispatch/affiliate/jobs', linkLabel: 'View affiliate jobs' },
  ],
  chips: [{ field: 'status' }],
  form: [
    { key: 'name', label: 'Operator name', required: true },
    { key: 'coverage_area', label: 'Coverage area', required: true },
    { key: 'contact_name', label: 'Contact name', required: true },
    { key: 'email', label: 'Email', type: 'email', required: true },
    { key: 'phone', label: 'Phone' },
    { key: 'commission_pct', label: 'Commission %', type: 'number', default: 10 },
    { key: 'rating', label: 'Rating (0–5)', type: 'number', default: 4.5 },
    { key: 'status', label: 'Status', type: 'select', choices: opts('active', 'paused', 'ended'), required: true, default: 'active' },
  ],
  actions: [
    { label: 'Pause', when: is('status', 'active'), patch: () => ({ status: 'paused' }) },
    { label: 'Reactivate', when: is('status', 'paused', 'ended'), patch: () => ({ status: 'active' }), kind: 'navy' },
  ],
}

const jobActions: ResourceConfig['actions'] = [
  { label: 'Mark accepted', when: is('status', 'offered'), patch: () => ({ status: 'accepted' }), kind: 'navy', done: 'Job accepted' },
  { label: 'Mark declined', when: is('status', 'offered'), patch: () => ({ status: 'declined' }), kind: 'danger', done: 'Job declined' },
  { label: 'Mark completed', when: is('status', 'accepted'), patch: () => ({ status: 'completed' }), kind: 'primary', done: 'Job completed' },
  { label: 'Re-offer', when: is('status', 'declined'), patch: () => ({ status: 'offered' }) },
]

const affiliateJobs: ResourceConfig = {
  title: 'Affiliate Jobs', subtitle: 'Bookings sent to, or received from, partner operators.',
  resource: 'affiliate-jobs', noun: 'affiliate job', titleOf: (r) => `${r.booking_label || 'Job'} · ${r.affiliate_label}`, subtitleOf: (r) => `${humanize(r.direction)} ${date(r.created_on)}`,
  columns: [
    { key: 'booking', label: 'Booking', value: (r) => r.booking_label, render: (r) => <span className="mono strong">{r.booking_label || '—'}</span> },
    { key: 'affiliate', label: 'Partner', value: (r) => r.affiliate_label },
    { key: 'direction', label: 'Direction', render: (r) => <span className={`pill plain ${r.direction === 'sent' ? 'navy' : 'info'}`}>{r.direction === 'sent' ? '↗ Sent' : '↙ Received'}</span> },
    { key: 'agreed_price', label: 'Agreed price', type: 'money' },
    { key: 'status', label: 'Status', type: 'status' },
    { key: 'created_on', label: 'Date', type: 'date' },
    { key: 'note', label: 'Note' },
  ],
  kpis: [
    { label: 'Sent to partners', value: (rows) => count(rows, is('direction', 'sent')), hint: (rows) => `${money(sum(rows.filter(is('direction', 'sent')), (r) => r.agreed_price), 'GBP', 0)} agreed`, rows: (rows) => rows.filter(is('direction', 'sent')), itemValue: (r) => money(r.agreed_price) },
    { label: 'Received', value: (rows) => count(rows, is('direction', 'received')), hint: (rows) => `${money(sum(rows.filter(is('direction', 'received')), (r) => r.agreed_price), 'GBP', 0)} agreed`, rows: (rows) => rows.filter(is('direction', 'received')), itemValue: (r) => money(r.agreed_price) },
    { label: 'Awaiting response', value: (rows) => count(rows, is('status', 'offered')), hint: () => 'offers not yet answered', tone: (rows) => (count(rows, is('status', 'offered')) ? 'warn' : 'ok'), rows: (rows) => rows.filter(is('status', 'offered')), itemValue: () => 'Offered', itemStatus: () => 'offered', link: '/dispatch/shared', linkLabel: 'Open Shared Platform' },
    { label: 'Completed', value: (rows) => count(rows, is('status', 'completed')), hint: () => 'journeys delivered', tone: () => 'ok', rows: (rows) => rows.filter(is('status', 'completed')), itemValue: (r) => money(r.agreed_price) },
  ],
  chips: [{ field: 'direction' }, { field: 'status', label: 'Status', values: ['offered', 'accepted', 'completed', 'declined'] }],
  hideKeys: ['booking', 'affiliate'],
  form: [
    { key: 'affiliate', label: 'Partner', type: 'fk', resource: 'affiliates', required: true },
    { key: 'direction', label: 'Direction', type: 'select', choices: opts('sent', 'received'), required: true, default: 'received' },
    { key: 'agreed_price', label: 'Agreed price', type: 'number', required: true, default: 0 },
    { key: 'status', label: 'Status', type: 'select', choices: opts('offered', 'accepted', 'declined', 'completed'), required: true, default: 'offered' },
    { key: 'created_on', label: 'Date', type: 'date', required: true, default: today },
    { key: 'note', label: 'Note' },
  ],
  actions: jobActions,
}

// ── Finance lists ─────────────────────────────────────────────────────
const thisMonth = (value: string | null) => !!value && value.slice(0, 7) === today().slice(0, 7)

function InvoiceLines({ invoice }: { invoice: Row }) {
  const lines: { reference: string; description: string; amount: number }[] = invoice.lines ?? []
  return (
    <div className="invoice-sheet">
      <div className="row between top wrap">
        <div>
          <span className="section-label">Invoice</span>
          <h3 className="mono">{invoice.number}</h3>
          <div className="small muted">Issued {date(invoice.issued_on)} · Due {date(invoice.due_on)}{invoice.paid_on ? ` · Paid ${date(invoice.paid_on)}` : ''}</div>
        </div>
        <div style={{ textAlign: 'right' }}>
          <span className="section-label">Bill to</span>
          <div className="strong">{invoice.client_name}</div>
          <div className="small muted">{invoice.client_email}</div>
        </div>
      </div>
      <div className="table-wrap inner-table">
        <table className="table">
          <thead><tr><th>Booking</th><th>Description</th><th className="right">Amount</th></tr></thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={i}><td className="mono">{l.reference}</td><td>{l.description}</td><td className="right num">{money(l.amount)}</td></tr>
            ))}
            {!lines.length && <tr><td colSpan={3} className="muted">No line items recorded.</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="invoice-totals">
        <div><span className="muted">Subtotal</span><span className="num">{money(invoice.subtotal)}</span></div>
        <div><span className="muted">VAT</span><span className="num">{money(invoice.vat)}</span></div>
        <div className="grand"><span>Total</span><span className="num">{money(invoice.total)}</span></div>
      </div>
      {invoice.notes && <div className="small muted">Note: {invoice.notes}</div>}
    </div>
  )
}

const invoiceColumns: ResourceConfig['columns'] = [
  { key: 'number', label: 'Invoice', render: (r) => <span className="mono strong">{r.number}</span> },
  { key: 'client_name', label: 'Client' },
  { key: 'issued_on', label: 'Issued', type: 'date' },
  { key: 'due_on', label: 'Due', render: (r) => <span className="nowrap">{date(r.due_on)}{r.status === 'overdue' && <span className="small accent-text strong"> · {-(daysUntil(r.due_on) ?? 0)} d late</span>}</span> },
  { key: 'lines', label: 'Journeys', align: 'right', value: (r) => (r.lines ?? []).length, render: (r) => <span className="num">{(r.lines ?? []).length}</span> },
  { key: 'total', label: 'Total', type: 'money' },
  { key: 'status', label: 'Status', type: 'status' },
]
const invoiceBase = {
  resource: 'invoices', noun: 'invoice', titleOf: (r: Row) => r.number, subtitleOf: (r: Row) => r.client_name,
  columns: invoiceColumns, hideGrid: true, detail: (r: Row) => <InvoiceLines invoice={r} />,
  searchPlaceholder: 'Search by invoice number or client…',
}

const invoices: ResourceConfig = {
  ...invoiceBase,
  title: 'Invoice Summary', subtitle: <>Live invoices. Create new ones in <Link className="link" to="/dispatch/finance/generate">Generate Invoice</Link>.</>,
  filters: { archived: 'false' },
  kpis: [
    { label: 'Outstanding', value: (rows) => money(sum(rows.filter(is('status', 'sent', 'overdue')), (r) => r.total)), hint: (rows) => `${count(rows, is('status', 'sent', 'overdue'))} invoices awaiting payment`, rows: (rows) => rows.filter(is('status', 'sent', 'overdue')), itemValue: (r) => money(r.total), itemStatus: (r) => r.status },
    { label: 'Overdue', value: (rows) => money(sum(rows.filter(is('status', 'overdue')), (r) => r.total)), hint: (rows) => `${count(rows, is('status', 'overdue'))} past their due date`, tone: (rows) => (count(rows, is('status', 'overdue')) ? 'bad' : 'ok'), rows: (rows) => rows.filter(is('status', 'overdue')), itemValue: (r) => money(r.total), itemStatus: () => 'overdue' },
    { label: 'Paid this month', value: (rows) => money(sum(rows.filter((r) => r.status === 'paid' && thisMonth(r.paid_on)), (r) => r.total)), hint: (rows) => `${count(rows, (r) => r.status === 'paid' && thisMonth(r.paid_on))} invoices settled`, tone: () => 'ok', rows: (rows) => rows.filter((r) => r.status === 'paid' && thisMonth(r.paid_on)), itemValue: (r) => money(r.total) },
    { label: 'Drafts', value: (rows) => count(rows, is('status', 'draft')), hint: () => 'not yet sent', rows: (rows) => rows.filter(is('status', 'draft')), itemValue: (r) => money(r.total), link: '/dispatch/finance/generate', linkLabel: 'Generate an invoice' },
  ],
  chips: [{ field: 'status', values: ['draft', 'sent', 'overdue', 'paid', 'void'] }],
  actions: [
    { label: 'Mark sent', when: is('status', 'draft'), patch: () => ({ status: 'sent' }), done: 'Invoice marked as sent' },
    { label: 'Mark paid', when: is('status', 'sent', 'overdue'), patch: () => ({ status: 'paid', paid_on: today() }), kind: 'primary', done: 'Invoice marked as paid' },
    { label: 'Mark overdue', when: (r) => r.status === 'sent' && (daysUntil(r.due_on) ?? 1) < 0, patch: () => ({ status: 'overdue' }) },
    { label: 'Void', when: is('status', 'draft', 'sent', 'overdue'), patch: () => ({ status: 'void' }), kind: 'danger', done: 'Invoice voided' },
    { label: 'Archive', when: is('status', 'paid', 'void'), patch: () => ({ archived: true }), done: 'Invoice archived' },
  ],
  rowTone: (r) => (r.status === 'overdue' ? 'bad' : ''),
}

const archived: ResourceConfig = {
  ...invoiceBase,
  title: 'Archived Invoice', subtitle: 'Settled and voided invoices kept for the record.',
  filters: { archived: 'true' },
  kpis: [
    { label: 'Archived invoices', value: (rows) => rows.length, hint: () => 'kept for audit', rows: (rows) => rows, itemValue: (r) => money(r.total) },
    { label: 'Archived value', value: (rows) => money(sum(rows, (r) => r.total)), hint: () => 'including VAT', rows: (rows) => [...rows].sort((a, b) => num(b.total) - num(a.total)), itemValue: (r) => money(r.total) },
    { label: 'Clients', value: (rows) => new Set(rows.map((r) => r.client_name)).size, hint: () => 'with archived invoices', link: '/dispatch/finance/invoices', linkLabel: 'Back to live invoices' },
  ],
  chips: [{ field: 'status' }],
  actions: [{ label: 'Restore to Invoice Summary', patch: () => ({ archived: false }), kind: 'navy', done: 'Invoice restored' }],
}

const paymentLinks: ResourceConfig = {
  title: 'Payment Link Summary', subtitle: 'Pay-by-link requests sent to passengers by email or SMS.',
  resource: 'payment-links', noun: 'payment link', titleOf: (r) => r.booking_label || r.token, subtitleOf: (r) => r.sent_to,
  note: 'Demo mode: links are recorded here but nothing is actually sent to the passenger and no card payment is taken.',
  columns: [
    { key: 'booking', label: 'Booking', value: (r) => r.booking_label, render: (r) => <span className="mono strong">{r.booking_label || '—'}</span> },
    { key: 'sent_to', label: 'Sent to' },
    { key: 'channel', label: 'Channel', render: (r) => <span className="pill plain">{String(r.channel).toUpperCase()}</span> },
    { key: 'amount', label: 'Amount', type: 'money' },
    { key: 'created_on', label: 'Created', type: 'date' },
    { key: 'expires_on', label: 'Expires', type: 'date' },
    { key: 'status', label: 'Status', type: 'status' },
  ],
  kpis: [
    { label: 'Awaiting payment', value: (rows) => money(sum(rows.filter(is('status', 'active')), (r) => r.amount)), hint: (rows) => `${count(rows, is('status', 'active'))} active links`, tone: (rows) => (count(rows, is('status', 'active')) ? 'warn' : 'ok'), rows: (rows) => rows.filter(is('status', 'active')), itemValue: (r) => money(r.amount) },
    { label: 'Paid by link', value: (rows) => money(sum(rows.filter(is('status', 'paid')), (r) => r.amount)), hint: (rows) => `${count(rows, is('status', 'paid'))} links paid`, tone: () => 'ok', rows: (rows) => rows.filter(is('status', 'paid')), itemValue: (r) => money(r.amount) },
    { label: 'Expired unpaid', value: (rows) => count(rows, is('status', 'expired')), hint: (rows) => `${money(sum(rows.filter(is('status', 'expired')), (r) => r.amount))} not collected`, rows: (rows) => rows.filter(is('status', 'expired')), itemValue: (r) => money(r.amount) },
  ],
  chips: [{ field: 'status', values: ['active', 'paid', 'expired'] }, { field: 'channel', label: 'Channel' }],
  hideKeys: ['booking'],
  detail: (r) => <div className="row wrap"><span className="section-label">Link</span><code className="mono">https://pay.meridian.example/{r.token}</code></div>,
  form: [
    { key: 'sent_to', label: 'Sent to (email or mobile)', required: true },
    { key: 'channel', label: 'Channel', type: 'select', choices: [['email', 'Email'], ['sms', 'SMS']], required: true, default: 'email' },
    { key: 'amount', label: 'Amount', type: 'number', required: true },
    { key: 'token', label: 'Link token', required: true, createOnly: true, default: () => 'pl_' + Math.random().toString(36).slice(2, 14) },
    { key: 'status', label: 'Status', type: 'select', choices: opts('active', 'paid', 'expired'), required: true, default: 'active' },
    { key: 'created_on', label: 'Created on', type: 'date', required: true, default: today },
    { key: 'expires_on', label: 'Expires on', type: 'date', required: true, default: () => new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10) },
  ],
  actions: [
    { label: 'Mark paid', when: is('status', 'active'), patch: () => ({ status: 'paid', paid_on: today() }), kind: 'primary' },
    { label: 'Expire link', when: is('status', 'active'), patch: () => ({ status: 'expired' }) },
    { label: 'Reactivate for 7 days', when: is('status', 'expired'), patch: () => ({ status: 'active', expires_on: new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10) }) },
  ],
}

const payouts: ResourceConfig = {
  title: 'Driver Payment Summary', subtitle: 'Weekly driver statements: gross fares, company commission and net pay.',
  resource: 'driver-payouts', noun: 'driver payment', titleOf: (r) => r.driver_label, subtitleOf: (r) => `${date(r.period_start)} – ${date(r.period_end)}`,
  columns: [
    { key: 'driver', label: 'Driver', value: (r) => r.driver_label, render: (r) => <span className="strong">{r.driver_label}</span> },
    { key: 'period_start', label: 'Week', render: (r) => <span className="nowrap">{date(r.period_start)} – {date(r.period_end)}</span> },
    { key: 'jobs', label: 'Jobs', type: 'number' },
    { key: 'gross', label: 'Gross', type: 'money' },
    { key: 'commission', label: 'Commission', type: 'money' },
    { key: 'net', label: 'Net pay', type: 'money' },
    { key: 'status', label: 'Status', type: 'status' },
  ],
  kpis: [
    { label: 'Pending approval', value: (rows) => money(sum(rows.filter(is('status', 'pending')), (r) => r.net)), hint: (rows) => `${count(rows, is('status', 'pending'))} statements to review`, tone: (rows) => (count(rows, is('status', 'pending')) ? 'warn' : 'ok'), rows: (rows) => rows.filter(is('status', 'pending')), itemValue: (r) => money(r.net) },
    { label: 'Approved, unpaid', value: (rows) => money(sum(rows.filter(is('status', 'approved')), (r) => r.net)), hint: (rows) => `${count(rows, is('status', 'approved'))} ready for the next pay run`, rows: (rows) => rows.filter(is('status', 'approved')), itemValue: (r) => money(r.net) },
    { label: 'Paid', value: (rows) => money(sum(rows.filter(is('status', 'paid')), (r) => r.net)), hint: (rows) => `${count(rows, is('status', 'paid'))} statements settled`, tone: () => 'ok', rows: (rows) => rows.filter(is('status', 'paid')), itemValue: (r) => money(r.net) },
    { label: 'Commission earned', value: (rows) => money(sum(rows, (r) => r.commission)), hint: () => 'company share of fares', rows: (rows) => [...rows].sort((a, b) => num(b.commission) - num(a.commission)), itemValue: (r) => money(r.commission) },
  ],
  chips: [{ field: 'status', values: ['pending', 'approved', 'paid'] }],
  hideKeys: ['driver'],
  actions: [
    { label: 'Approve', when: is('status', 'pending'), patch: () => ({ status: 'approved' }), kind: 'navy', done: 'Statement approved' },
    { label: 'Mark paid', when: is('status', 'approved'), patch: () => ({ status: 'paid', paid_on: today() }), kind: 'primary', done: 'Driver payment recorded' },
    { label: 'Return to pending', when: is('status', 'approved'), patch: () => ({ status: 'pending' }) },
  ],
  form: [
    { key: 'driver', label: 'Driver', type: 'fk', resource: 'drivers', required: true },
    { key: 'period_start', label: 'Period start', type: 'date', required: true },
    { key: 'period_end', label: 'Period end', type: 'date', required: true },
    { key: 'jobs', label: 'Jobs', type: 'number', default: 0 },
    { key: 'gross', label: 'Gross fares', type: 'number', default: 0 },
    { key: 'commission', label: 'Commission', type: 'number', default: 0 },
    { key: 'net', label: 'Net pay', type: 'number', default: 0 },
    { key: 'status', label: 'Status', type: 'select', choices: opts('pending', 'approved', 'paid'), required: true, default: 'pending' },
  ],
}

const refunds: ResourceConfig = {
  title: 'Refund Summary', subtitle: 'Refund requests and their outcome.',
  resource: 'refunds', noun: 'refund', titleOf: (r) => r.customer_name, subtitleOf: (r) => r.reason,
  columns: [
    { key: 'customer_name', label: 'Customer', render: (r) => <span className="strong">{r.customer_name}</span> },
    { key: 'booking', label: 'Booking', value: (r) => r.booking_label, render: (r) => <span className="mono">{r.booking_label || '—'}</span> },
    { key: 'reason', label: 'Reason' },
    { key: 'method', label: 'Method', render: (r) => <span className="pill plain">{humanize(r.method)}</span> },
    { key: 'amount', label: 'Amount', type: 'money' },
    { key: 'requested_on', label: 'Requested', type: 'date' },
    { key: 'status', label: 'Status', type: 'status' },
  ],
  kpis: [
    { label: 'Awaiting decision', value: (rows) => count(rows, is('status', 'requested')), hint: (rows) => `${money(sum(rows.filter(is('status', 'requested')), (r) => r.amount))} requested`, tone: (rows) => (count(rows, is('status', 'requested')) ? 'warn' : 'ok'), rows: (rows) => rows.filter(is('status', 'requested')), itemValue: (r) => money(r.amount) },
    { label: 'Approved, to pay', value: (rows) => money(sum(rows.filter(is('status', 'approved')), (r) => r.amount)), hint: (rows) => `${count(rows, is('status', 'approved'))} approved`, rows: (rows) => rows.filter(is('status', 'approved')), itemValue: (r) => money(r.amount) },
    { label: 'Refunded', value: (rows) => money(sum(rows.filter(is('status', 'processed')), (r) => r.amount)), hint: (rows) => `${count(rows, is('status', 'processed'))} processed`, rows: (rows) => rows.filter(is('status', 'processed')), itemValue: (r) => money(r.amount) },
    { label: 'Rejected', value: (rows) => count(rows, is('status', 'rejected')), hint: () => 'declined requests', rows: (rows) => rows.filter(is('status', 'rejected')), itemValue: (r) => money(r.amount) },
  ],
  chips: [{ field: 'status', values: ['requested', 'approved', 'processed', 'rejected'] }],
  hideKeys: ['booking'],
  form: [
    { key: 'customer_name', label: 'Customer name', required: true },
    { key: 'amount', label: 'Amount', type: 'number', required: true },
    { key: 'reason', label: 'Reason', required: true },
    { key: 'method', label: 'Method', type: 'select', choices: opts('card', 'bank_transfer', 'credit_note'), required: true, default: 'card' },
    { key: 'status', label: 'Status', type: 'select', choices: opts('requested', 'approved', 'processed', 'rejected'), required: true, default: 'requested' },
    { key: 'requested_on', label: 'Requested on', type: 'date', required: true, default: today },
  ],
  actions: [
    { label: 'Approve', when: is('status', 'requested'), patch: () => ({ status: 'approved' }), kind: 'navy', done: 'Refund approved' },
    { label: 'Reject', when: is('status', 'requested'), patch: () => ({ status: 'rejected' }), kind: 'danger', done: 'Refund rejected' },
    { label: 'Mark processed', when: is('status', 'approved'), patch: () => ({ status: 'processed', processed_on: today() }), kind: 'primary', done: 'Refund processed' },
  ],
}

// ── Compliance lists ──────────────────────────────────────────────────
const FAILURE_TYPES = opts('late_arrival', 'no_show', 'vehicle_breakdown', 'wrong_vehicle', 'driver_conduct', 'other')

const failures: ResourceConfig = {
  title: 'Service Failure Reports', subtitle: 'Late arrivals, no-shows and other failures, with root cause and whether TfL has been told.',
  resource: 'service-failures', noun: 'service failure', titleOf: (r) => `${humanize(r.category)} · ${date(r.occurred_on)}`, subtitleOf: (r) => r.description,
  columns: [
    { key: 'occurred_on', label: 'Date', type: 'date' },
    { key: 'category', label: 'Type', render: (r) => <span className="pill navy plain">{humanize(r.category)}</span> },
    { key: 'booking', label: 'Booking', value: (r) => r.booking_label, render: (r) => <span className="mono">{r.booking_label || '—'}</span> },
    { key: 'description', label: 'What happened', render: (r) => <span className="clamp">{r.description}</span> },
    { key: 'minutes_late', label: 'Mins late', type: 'number' },
    { key: 'reported_to_tfl', label: 'Reported to TfL', type: 'bool' },
    { key: 'status', label: 'Status', type: 'status' },
  ],
  kpis: [
    { label: 'Open', value: (rows) => count(rows, is('status', 'open')), hint: () => 'not yet looked at', tone: (rows) => (count(rows, is('status', 'open')) ? 'warn' : 'ok'), rows: (rows) => rows.filter(is('status', 'open')), itemValue: () => 'Open', itemStatus: () => 'open' },
    { label: 'Investigating', value: (rows) => count(rows, is('status', 'investigating')), hint: () => 'root cause in progress', rows: (rows) => rows.filter(is('status', 'investigating')), itemValue: () => 'Investigating', itemStatus: () => 'investigating' },
    { label: 'Not reported to TfL', value: (rows) => count(rows, (r) => !r.reported_to_tfl), hint: () => 'include in the next return', tone: (rows) => (count(rows, (r) => !r.reported_to_tfl) ? 'warn' : 'ok'), rows: (rows) => rows.filter((r) => !r.reported_to_tfl), itemValue: (r) => humanize(r.status), itemStatus: (r) => r.status },
    { label: 'Average delay', value: (rows) => { const late = rows.filter((r) => r.minutes_late > 0); return late.length ? `${Math.round(sum(late, (r) => r.minutes_late) / late.length)} min` : '—' }, hint: () => 'across late arrivals', rows: (rows) => rows.filter((r) => r.minutes_late > 0).sort((a, b) => b.minutes_late - a.minutes_late), itemValue: (r) => `${r.minutes_late} min` },
  ],
  chips: [{ field: 'status', values: ['open', 'investigating', 'closed'] }, { field: 'category', label: 'Type' }],
  hideKeys: ['booking'], detailLabels: { reported_to_tfl: 'Reported to TfL' },
  form: [
    { key: 'occurred_on', label: 'Date', type: 'date', required: true, default: today },
    { key: 'category', label: 'Type', type: 'select', choices: FAILURE_TYPES, required: true, default: 'late_arrival' },
    { key: 'minutes_late', label: 'Minutes late', type: 'number', default: 0 },
    { key: 'status', label: 'Status', type: 'select', choices: opts('open', 'investigating', 'closed'), required: true, default: 'open' },
    { key: 'description', label: 'What happened', type: 'textarea', required: true },
    { key: 'root_cause', label: 'Root cause' },
    { key: 'action_taken', label: 'Action taken' },
    { key: 'reported_to_tfl', label: 'Reported to TfL', type: 'checkbox' },
  ],
  actions: [
    { label: 'Start investigation', when: is('status', 'open'), patch: () => ({ status: 'investigating' }), kind: 'navy' },
    { label: 'Close with action taken', when: is('status', 'open', 'investigating'), patch: () => ({ status: 'closed' }), prompt: { key: 'action_taken', label: 'Action taken to prevent a repeat', placeholder: 'e.g. Earlier dispatch buffer for airport runs' }, kind: 'primary', done: 'Service failure closed' },
    { label: 'Mark reported to TfL', when: (r) => !r.reported_to_tfl, patch: () => ({ reported_to_tfl: true }), done: 'Marked as reported to TfL' },
    { label: 'Unmark TfL report', when: (r) => r.reported_to_tfl, patch: () => ({ reported_to_tfl: false }) },
    { label: 'Reopen', when: is('status', 'closed'), patch: () => ({ status: 'investigating' }) },
  ],
}

const complaints: ResourceConfig = {
  title: 'Complaints', subtitle: 'The complaints register TfL expects every operator to keep.',
  resource: 'complaints', noun: 'complaint', titleOf: (r) => r.reference, subtitleOf: (r) => `${r.complainant} · ${humanize(r.category)}`,
  columns: [
    { key: 'reference', label: 'Ref', render: (r) => <span className="mono strong">{r.reference}</span> },
    { key: 'received_on', label: 'Received', type: 'date' },
    { key: 'complainant', label: 'Complainant' },
    { key: 'category', label: 'Category', render: (r) => <span className="pill navy plain">{humanize(r.category)}</span> },
    { key: 'description', label: 'Complaint', render: (r) => <span className="clamp">{r.description}</span> },
    { key: 'status', label: 'Status', type: 'status' },
    { key: 'resolved_on', label: 'Resolved', type: 'date' },
  ],
  kpis: [
    { label: 'Open', value: (rows) => count(rows, is('status', 'open')), hint: () => 'awaiting first response', tone: (rows) => (count(rows, is('status', 'open')) ? 'warn' : 'ok'), rows: (rows) => rows.filter(is('status', 'open')), itemValue: () => 'Open', itemStatus: () => 'open' },
    { label: 'Investigating', value: (rows) => count(rows, is('status', 'investigating')), hint: () => 'being looked into', rows: (rows) => rows.filter(is('status', 'investigating')), itemValue: () => 'Investigating', itemStatus: () => 'investigating' },
    { label: 'Escalated', value: (rows) => count(rows, is('status', 'escalated')), hint: () => 'with management', tone: (rows) => (count(rows, is('status', 'escalated')) ? 'bad' : 'ok'), rows: (rows) => rows.filter(is('status', 'escalated')), itemValue: () => 'Escalated', itemStatus: () => 'escalated' },
    { label: 'Resolved', value: (rows) => count(rows, is('status', 'resolved')), hint: (rows) => { const done = rows.filter((r) => r.status === 'resolved' && r.resolved_on); return done.length ? `avg ${Math.round(sum(done, (r) => (new Date(r.resolved_on).getTime() - new Date(r.received_on).getTime()) / 86400000) / done.length)} days to resolve` : 'none yet' }, tone: () => 'ok', rows: (rows) => rows.filter(is('status', 'resolved')), itemValue: (r) => date(r.resolved_on) },
  ],
  chips: [{ field: 'status', values: ['open', 'investigating', 'escalated', 'resolved'] }, { field: 'category', label: 'Category' }],
  hideKeys: ['booking'],
  detail: (r) => (r.booking_label ? <span className="small muted">Relates to booking <span className="mono">{r.booking_label}</span></span> : null),
  form: [
    { key: 'reference', label: 'Reference', required: true, createOnly: true, default: () => `CMP-${Math.floor(2000 + Math.random() * 7999)}` },
    { key: 'received_on', label: 'Received on', type: 'date', required: true, default: today },
    { key: 'complainant', label: 'Complainant', required: true },
    { key: 'contact', label: 'Contact (email or phone)' },
    { key: 'category', label: 'Category', type: 'select', choices: opts('driver', 'vehicle', 'punctuality', 'billing', 'safety', 'other'), required: true, default: 'driver' },
    { key: 'status', label: 'Status', type: 'select', choices: opts('open', 'investigating', 'resolved', 'escalated'), required: true, default: 'open' },
    { key: 'description', label: 'Complaint', type: 'textarea', required: true },
    { key: 'resolution', label: 'Resolution' },
  ],
  actions: [
    { label: 'Investigate', when: is('status', 'open'), patch: () => ({ status: 'investigating' }), kind: 'navy' },
    { label: 'Resolve', when: is('status', 'open', 'investigating', 'escalated'), patch: () => ({ status: 'resolved', resolved_on: today() }), prompt: { key: 'resolution', label: 'How was this resolved?', placeholder: 'e.g. Apology issued and 25% refund' }, kind: 'primary', done: 'Complaint resolved' },
    { label: 'Escalate', when: is('status', 'open', 'investigating'), patch: () => ({ status: 'escalated' }), kind: 'danger', done: 'Complaint escalated' },
    { label: 'Reopen', when: is('status', 'resolved'), patch: () => ({ status: 'investigating', resolved_on: null }) },
  ],
}

const lostProperty: ResourceConfig = {
  title: 'Lost Property', subtitle: 'Items found in vehicles, where they are kept and who claimed them.',
  resource: 'lost-property', noun: 'lost item', titleOf: (r) => r.item, subtitleOf: (r) => `${r.reference} · found ${date(r.found_on)}`,
  columns: [
    { key: 'reference', label: 'Ref', render: (r) => <span className="mono strong">{r.reference}</span> },
    { key: 'item', label: 'Item', render: (r) => <span><span className="strong">{r.item}</span><span className="small muted" style={{ display: 'block' }}>{r.description}</span></span> },
    { key: 'found_on', label: 'Found', type: 'date' },
    { key: 'found_by', label: 'Found by' },
    { key: 'stored_at', label: 'Stored at' },
    { key: 'claimant', label: 'Claimant' },
    { key: 'status', label: 'Status', type: 'status' },
  ],
  kpis: [
    { label: 'Held', value: (rows) => count(rows, is('status', 'held')), hint: () => 'waiting for an owner', tone: (rows) => (count(rows, is('status', 'held')) ? 'warn' : 'ok'), rows: (rows) => rows.filter(is('status', 'held')), itemValue: (r) => `${-(daysUntil(r.found_on) ?? 0)} d`, itemStatus: () => 'held' },
    { label: 'Claimed', value: (rows) => count(rows, is('status', 'claimed')), hint: () => 'owner identified, to hand over', rows: (rows) => rows.filter(is('status', 'claimed')), itemValue: (r) => r.claimant || 'Claimed', itemStatus: () => 'claimed' },
    { label: 'Returned', value: (rows) => count(rows, is('status', 'returned')), hint: () => 'back with their owner', tone: () => 'ok', rows: (rows) => rows.filter(is('status', 'returned')), itemValue: (r) => date(r.returned_on) },
    { label: 'Disposed', value: (rows) => count(rows, is('status', 'disposed')), hint: () => 'unclaimed after the holding period', rows: (rows) => rows.filter(is('status', 'disposed')), itemValue: (r) => date(r.found_on) },
  ],
  chips: [{ field: 'status', values: ['held', 'claimed', 'returned', 'disposed'] }],
  hideKeys: ['booking'],
  detail: (r) => (r.booking_label ? <span className="small muted">Found after booking <span className="mono">{r.booking_label}</span></span> : null),
  form: [
    { key: 'reference', label: 'Reference', required: true, createOnly: true, default: () => `LP-${Math.floor(3000 + Math.random() * 6999)}` },
    { key: 'item', label: 'Item', required: true },
    { key: 'description', label: 'Description' },
    { key: 'found_on', label: 'Found on', type: 'date', required: true, default: today },
    { key: 'found_by', label: 'Found by' },
    { key: 'stored_at', label: 'Stored at', default: 'Operating centre safe' },
    { key: 'status', label: 'Status', type: 'select', choices: opts('held', 'claimed', 'returned', 'disposed'), required: true, default: 'held' },
    { key: 'claimant', label: 'Claimant' },
  ],
  actions: [
    { label: 'Record a claim', when: is('status', 'held'), patch: () => ({ status: 'claimed' }), prompt: { key: 'claimant', label: 'Who is claiming the item?', placeholder: 'Name of the owner' }, kind: 'navy', done: 'Claim recorded' },
    { label: 'Mark returned', when: is('status', 'held', 'claimed'), patch: () => ({ status: 'returned', returned_on: today() }), kind: 'primary', done: 'Item returned' },
    { label: 'Dispose', when: is('status', 'held'), patch: () => ({ status: 'disposed' }), kind: 'danger', done: 'Item disposed' },
  ],
}

const staffGap = (r: Row) => r.status === 'active' && (!r.training_completed || !r.tfl_notified || !r.right_to_work_checked)

const staff: ResourceConfig = {
  title: 'TFL Staff Register', subtitle: 'Everyone who takes bookings or dispatches vehicles, with their checks.',
  resource: 'staff', noun: 'staff member', titleOf: (r) => r.name, subtitleOf: (r) => humanize(r.role),
  columns: [
    { key: 'name', label: 'Name', render: (r) => <span className="strong">{r.name}</span> },
    { key: 'role', label: 'Role', render: (r) => <span className="pill navy plain">{humanize(r.role)}</span> },
    { key: 'start_date', label: 'Started', type: 'date' },
    { key: 'dbs_check_date', label: 'DBS check', type: 'date' },
    { key: 'right_to_work_checked', label: 'Right to work', type: 'bool' },
    { key: 'training_completed', label: 'Training', type: 'bool' },
    { key: 'tfl_notified', label: 'TfL notified', type: 'bool' },
    { key: 'status', label: 'Status', type: 'status' },
  ],
  kpis: [
    { label: 'Active staff', value: (rows) => count(rows, is('status', 'active')), hint: (rows) => `${count(rows, is('status', 'left'))} have left`, tone: () => 'ok', rows: (rows) => rows.filter(is('status', 'active')), itemValue: (r) => humanize(r.role) },
    { label: 'Checks outstanding', value: (rows) => count(rows, staffGap), hint: () => 'training, right to work or TfL notice', tone: (rows) => (count(rows, staffGap) ? 'warn' : 'ok'), rows: (rows) => rows.filter(staffGap), itemValue: (r) => (!r.training_completed ? 'Training' : !r.tfl_notified ? 'TfL notice' : 'Right to work'), itemStatus: () => 'pending' },
    { label: 'Controllers & dispatchers', value: (rows) => count(rows, (r) => r.status === 'active' && ['controller', 'dispatcher'].includes(r.role)), hint: () => 'on the dispatch desk', rows: (rows) => rows.filter((r) => r.status === 'active' && ['controller', 'dispatcher'].includes(r.role)), itemValue: (r) => humanize(r.role) },
  ],
  chips: [{ field: 'status' }, { field: 'role', label: 'Role' }],
  detailLabels: { tfl_notified: 'TfL notified', dbs_check_date: 'DBS check date' },
  form: [
    { key: 'name', label: 'Full name', required: true },
    { key: 'role', label: 'Role', type: 'select', choices: opts('controller', 'dispatcher', 'operations_manager', 'accounts', 'customer_service'), required: true, default: 'dispatcher' },
    { key: 'email', label: 'Email', type: 'email' },
    { key: 'start_date', label: 'Start date', type: 'date', required: true, default: today },
    { key: 'dbs_check_date', label: 'DBS check date', type: 'date' },
    { key: 'status', label: 'Status', type: 'select', choices: opts('active', 'left'), required: true, default: 'active' },
    { key: 'right_to_work_checked', label: 'Right to work checked', type: 'checkbox', default: true },
    { key: 'training_completed', label: 'Training completed', type: 'checkbox', default: false },
    { key: 'tfl_notified', label: 'TfL notified', type: 'checkbox', default: false },
  ],
  actions: [
    { label: 'Mark training completed', when: (r) => !r.training_completed, patch: () => ({ training_completed: true }) },
    { label: 'Mark TfL notified', when: (r) => !r.tfl_notified, patch: () => ({ tfl_notified: true }) },
    { label: 'Record as left', when: is('status', 'active'), patch: () => ({ status: 'left', end_date: today() }), kind: 'danger' },
    { label: 'Reinstate', when: is('status', 'left'), patch: () => ({ status: 'active', end_date: null }) },
  ],
  rowTone: (r) => (staffGap(r) ? 'warn' : ''),
}

// ── Help desk ─────────────────────────────────────────────────────────
function TicketThread({ ticket, ctx }: { ticket: Row; ctx: Ctx }) {
  const { user } = useSession()
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const replies: { author: string; text: string; at: string }[] = ticket.replies ?? []
  const me = user?.name ?? 'Dispatch desk'
  const send = async () => {
    if (!text.trim()) return
    setSending(true)
    const ok = await ctx.patch(ticket, { replies: [...replies, { author: me, text: text.trim(), at: new Date().toISOString() }], status: ticket.status === 'resolved' ? 'resolved' : 'pending' }, 'Reply added')
    setSending(false)
    if (ok) setText('')
  }
  return (
    <div className="thread">
      <div className="row wrap small muted">
        <span>From <span className="strong" style={{ color: 'var(--ink)' }}>{ticket.requester}</span>{ticket.requester_email && ` · ${ticket.requester_email}`}</span>
        <span>· Opened {dateTime(ticket.created_at)}</span>
        <span>· Assigned to {ticket.assigned_to || 'nobody yet'}</span>
      </div>
      <div className="bubble theirs"><div className="small muted">{ticket.requester}</div>{ticket.description}</div>
      {replies.map((r, i) => (
        <div key={i} className="bubble ours"><div className="small muted">{r.author} · {dateTime(r.at)}</div>{r.text}</div>
      ))}
      {!replies.length && <Empty title="No replies yet" hint="The requester is waiting for a first response." />}
      <div className="reply-box">
        <textarea className="textarea" placeholder={`Reply as ${me}…`} value={text} onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) send() }} />
        <div className="row between">
          <span className="small muted">Replying sets the ticket to pending. Ctrl/⌘ + Enter to send.</span>
          <button className="btn primary sm" onClick={send} disabled={sending || !text.trim()}><Send size={14} /> Send reply</button>
        </div>
      </div>
    </div>
  )
}

function HelpDeskScreen() {
  const { user } = useSession()
  const me = user?.name ?? 'Dispatch desk'
  const config: ResourceConfig = {
    title: 'Help Desk', subtitle: 'Support requests from passengers, clients and drivers.',
    resource: 'tickets', noun: 'ticket', titleOf: (r) => r.subject, subtitleOf: (r) => `${r.reference} · ${r.requester}`,
    defaultSort: { key: 'updated_at', dir: -1 },
    columns: [
      { key: 'reference', label: 'Ticket', render: (r) => <span className="mono strong">{r.reference}</span> },
      { key: 'subject', label: 'Subject', render: (r) => <span><span className="strong">{r.subject}</span><span className="small muted" style={{ display: 'block' }}>{r.requester}</span></span> },
      { key: 'category', label: 'Category', render: (r) => <span className="pill plain">{humanize(r.category)}</span> },
      { key: 'priority', label: 'Priority', type: 'status' },
      { key: 'status', label: 'Status', type: 'status' },
      { key: 'assigned_to', label: 'Assigned to' },
      { key: 'replies', label: 'Replies', align: 'right', value: (r) => (r.replies ?? []).length, render: (r) => <span className="num">{(r.replies ?? []).length}</span> },
      { key: 'updated_at', label: 'Updated', type: 'datetime' },
    ],
    kpis: [
      { label: 'Open', value: (rows) => count(rows, is('status', 'open')), hint: () => 'need a first reply', tone: (rows) => (count(rows, is('status', 'open')) ? 'warn' : 'ok'), rows: (rows) => rows.filter(is('status', 'open')), itemValue: (r) => humanize(r.priority), itemStatus: (r) => r.priority },
      { label: 'Pending', value: (rows) => count(rows, is('status', 'pending')), hint: () => 'waiting on the requester', rows: (rows) => rows.filter(is('status', 'pending')), itemValue: (r) => humanize(r.priority), itemStatus: (r) => r.priority },
      { label: 'Resolved', value: (rows) => count(rows, is('status', 'resolved')), hint: () => 'closed tickets', tone: () => 'ok', rows: (rows) => rows.filter(is('status', 'resolved')), itemValue: (r) => dateTime(r.updated_at) },
      { label: 'Urgent & high', value: (rows) => count(rows, (r) => r.status !== 'resolved' && ['urgent', 'high'].includes(r.priority)), hint: () => 'unresolved priority tickets', tone: (rows) => (count(rows, (r) => r.status !== 'resolved' && r.priority === 'urgent') ? 'bad' : ''), rows: (rows) => rows.filter((r) => r.status !== 'resolved' && ['urgent', 'high'].includes(r.priority)), itemValue: (r) => humanize(r.priority), itemStatus: (r) => r.priority },
    ],
    chips: [{ field: 'status', label: 'Status', values: ['open', 'pending', 'resolved'] }, { field: 'priority', label: 'Priority', values: ['urgent', 'high', 'normal', 'low'] }],
    hideGrid: true,
    detail: (r, ctx) => <TicketThread ticket={r} ctx={ctx} />,
    form: [
      { key: 'reference', label: 'Reference', required: true, createOnly: true, default: () => `HD-${Math.floor(1000 + Math.random() * 9000)}` },
      { key: 'subject', label: 'Subject', required: true },
      { key: 'requester', label: 'Requester name', required: true },
      { key: 'requester_email', label: 'Requester email', type: 'email' },
      { key: 'category', label: 'Category', type: 'select', choices: opts('booking', 'billing', 'driver', 'technical', 'account'), required: true, default: 'booking' },
      { key: 'priority', label: 'Priority', type: 'select', choices: opts('low', 'normal', 'high', 'urgent'), required: true, default: 'normal' },
      { key: 'assigned_to', label: 'Assigned to', default: me },
      { key: 'description', label: 'Description', type: 'textarea', required: true },
    ],
    actions: [
      { label: 'Assign to me', when: (r) => r.assigned_to !== me, patch: () => ({ assigned_to: me }), done: 'Ticket assigned to you' },
      { label: 'Resolve', when: is('status', 'open', 'pending'), patch: () => ({ status: 'resolved' }), kind: 'primary', done: 'Ticket resolved' },
      { label: 'Reopen', when: is('status', 'resolved'), patch: () => ({ status: 'open' }), done: 'Ticket reopened' },
      { label: 'Raise priority', when: (r) => r.status !== 'resolved' && r.priority !== 'urgent', patch: (r) => ({ priority: ({ low: 'normal', normal: 'high', high: 'urgent' } as Record<string, string>)[r.priority] ?? 'urgent' }) },
    ],
    rowTone: (r) => (r.status !== 'resolved' && r.priority === 'urgent' ? 'bad' : ''),
  }
  return <ResourcePage config={config} />
}

// Each screen is its own component so React remounts (and resets filters) when the route changes.
export const DriverRoster = () => <ResourcePage config={drivers} />
export const Vehicles = () => <ResourcePage config={vehicles} />
export const DriverDocuments = () => <ResourcePage config={documents} />
export const ClientDirectory = () => <ResourcePage config={clients} />
export const CorporateAccounts = () => <ResourcePage config={corporate} />
export const Leads = () => <ResourcePage config={leads} />
export const CustomerFeedback = () => <ResourcePage config={feedback} />
export const AffiliatePartners = () => <ResourcePage config={affiliates} />
export const AffiliateJobs = () => <ResourcePage config={affiliateJobs} />
export const InvoiceSummary = () => <ResourcePage config={invoices} />
export const ArchivedInvoices = () => <ResourcePage config={archived} />
export const PaymentLinks = () => <ResourcePage config={paymentLinks} />
export const DriverPayments = () => <ResourcePage config={payouts} />
export const Refunds = () => <ResourcePage config={refunds} />
export const ServiceFailures = () => <ResourcePage config={failures} />
export const Complaints = () => <ResourcePage config={complaints} />
export const LostProperty = () => <ResourcePage config={lostProperty} />
export const StaffRegister = () => <ResourcePage config={staff} />
export const HelpDesk = HelpDeskScreen
