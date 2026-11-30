/* TFL Report Summary and London TFL Weekly Report. */
import { Fragment, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Download, Printer } from 'lucide-react'
import { Chevron, Empty, Loading, StatusPill, useLoad } from '../../../components/ui'
import { api } from '../../../lib/api'
import { date, humanize, number } from '../../../lib/format'
import { BarChart, KpiTile, PageHeader } from '../../kit'
import { daysUntil, downloadCsv } from './shared'

interface Month { month: string; label: string; journeys: number; completed: number; cancelled: number; complaints: number; service_failures: number; lost_property: number }
interface Expiring { type: string; name: string; number: string; expires: string; status: string }
interface Summary {
  months: Month[]
  expiring: Expiring[]
  register: Record<'licensed_drivers' | 'licensed_vehicles' | 'staff' | 'open_complaints' | 'open_failures' | 'unreported_failures' | 'lost_property_held', number>
}

export function TflSummary() {
  const navigate = useNavigate()
  const { data, loading, error } = useLoad<Summary>(() => api('/api/dispatch/compliance/tfl-summary/'), [])
  const [open, setOpen] = useState<string | null>(null)
  const [openMonth, setOpenMonth] = useState<string | null>(null)
  const toggle = (key: string) => setOpen((o) => (o === key ? null : key))

  if (loading && !data) return <><PageHeader title="TFL Report Summary" /><Loading /></>
  if (error || !data) return <><PageHeader title="TFL Report Summary" /><div className="alert bad">{error || 'No data.'}</div></>
  const r = data.register
  const latest = data.months[data.months.length - 1]
  const expired = data.expiring.filter((e) => e.status === 'expired')
  const rate = (part: number, whole: number) => (whole ? `${((100 * part) / whole).toFixed(1)}%` : '0%')
  const go = (path: string) => () => navigate(path)
  const expiringItems = (rows: Expiring[]) => rows.slice(0, 8).map((e) => ({ title: e.name, subtitle: e.type, value: date(e.expires), status: e.status, onClick: go('/dispatch/drivers/documents') }))

  const exportCsv = () => downloadCsv('tfl-report-summary.csv', ['Month', 'Journeys', 'Completed', 'Cancelled', 'Complaints', 'Service failures', 'Lost property'],
    data.months.map((m) => [m.label, m.journeys, m.completed, m.cancelled, m.complaints, m.service_failures, m.lost_property]))

  return (
    <div className="stack loose">
      <PageHeader title="TFL Report Summary" subtitle="The operator's position against Transport for London private-hire record-keeping duties."
        actions={<>
          <button className="btn" onClick={exportCsv}><Download size={15} /> Export CSV</button>
          <button className="btn navy" onClick={go('/dispatch/compliance/tfl-weekly')}>Weekly TfL return</button>
        </>} />

      <div className="grid c4">
        <KpiTile label="Licensed drivers" value={r.licensed_drivers} hint={`${data.expiring.filter((e) => e.type.startsWith('Driver')).length} PCO licences expiring or expired`} open={open === 'drivers'} onToggle={() => toggle('drivers')}
          items={expiringItems(data.expiring.filter((e) => e.type.startsWith('Driver')))} link="/dispatch/drivers/roster" linkLabel="Driver Roster" />
        <KpiTile label="Licensed vehicles" value={r.licensed_vehicles} hint={`${data.expiring.filter((e) => e.type.startsWith('Vehicle')).length} PHV licences expiring or expired`} open={open === 'vehicles'} onToggle={() => toggle('vehicles')}
          items={expiringItems(data.expiring.filter((e) => e.type.startsWith('Vehicle')))} link="/dispatch/drivers/vehicles" linkLabel="Vehicles" />
        <KpiTile label="Registered staff" value={r.staff} hint="on the TfL staff register" open={open === 'staff'} onToggle={() => toggle('staff')} link="/dispatch/compliance/staff-register" linkLabel="TFL Staff Register">
          <div className="small muted" style={{ padding: '8px 10px' }}>Everyone who takes bookings or dispatches vehicles must be on the register, with right-to-work and DBS checks recorded.</div>
        </KpiTile>
        <KpiTile label="Licences needing action" value={data.expiring.length} hint={expired.length ? `${expired.length} already expired` : 'within the next 30 days'} tone={expired.length ? 'bad' : data.expiring.length ? 'warn' : 'ok'} open={open === 'expiring'} onToggle={() => toggle('expiring')}
          items={expiringItems(data.expiring)} link="/dispatch/drivers/documents" linkLabel="Licences & Documents" />
      </div>
      <div className="grid c4">
        <KpiTile label="Open complaints" value={r.open_complaints} hint="not yet resolved" tone={r.open_complaints ? 'warn' : 'ok'} open={open === 'complaints'} onToggle={() => toggle('complaints')} link="/dispatch/compliance/complaints" linkLabel="Complaints register"
          items={data.months.slice(-3).reverse().map((m) => ({ title: m.label, subtitle: 'Complaints received', value: String(m.complaints) }))} />
        <KpiTile label="Open service failures" value={r.open_failures} hint="open or under investigation" tone={r.open_failures ? 'warn' : 'ok'} open={open === 'failures'} onToggle={() => toggle('failures')} link="/dispatch/compliance/service-failures" linkLabel="Service Failure Reports"
          items={data.months.slice(-3).reverse().map((m) => ({ title: m.label, subtitle: 'Failures recorded', value: String(m.service_failures) }))} />
        <KpiTile label="Not yet reported to TfL" value={r.unreported_failures} hint="service failures to include in a return" tone={r.unreported_failures ? 'warn' : 'ok'} open={open === 'unreported'} onToggle={() => toggle('unreported')} link="/dispatch/compliance/service-failures" linkLabel="Review and mark as reported">
          <div className="small muted" style={{ padding: '8px 10px' }}>Open each failure and use “Mark reported to TfL” once it has gone in a return.</div>
        </KpiTile>
        <KpiTile label="Lost property held" value={r.lost_property_held} hint="items waiting for their owner" open={open === 'lost'} onToggle={() => toggle('lost')} link="/dispatch/compliance/lost-property" linkLabel="Lost Property"
          items={data.months.slice(-3).reverse().map((m) => ({ title: m.label, subtitle: 'Items found', value: String(m.lost_property) }))} />
      </div>

      <div className="grid c2 wide-left">
        <div className="card">
          <div className="card-head"><div><h3>Journeys per month</h3><span className="small muted">All bookings, last six months · click a bar to open that month</span></div></div>
          <div className="card-body">
            <BarChart height={210} data={data.months.map((m) => ({ label: m.label.split(' ')[0], title: m.label, value: m.journeys }))} onSelect={(_, i) => setOpenMonth(data.months[i].month)} />
          </div>
        </div>
        <div className="card">
          <div className="card-head"><h3>This month so far</h3><span className="small muted">{latest?.label}</span></div>
          <div className="card-body">
            {latest && (
              <dl className="dl">
                <div><dt>Journeys</dt><dd className="num">{number(latest.journeys)}</dd></div>
                <div><dt>Completion rate</dt><dd className="num">{rate(latest.completed, latest.journeys)}</dd></div>
                <div><dt>Cancellation rate</dt><dd className="num">{rate(latest.cancelled, latest.journeys)}</dd></div>
                <div><dt>Complaints per 100 journeys</dt><dd className="num">{latest.journeys ? ((100 * latest.complaints) / latest.journeys).toFixed(1) : '0'}</dd></div>
                <div><dt>Service failures</dt><dd className="num">{latest.service_failures}</dd></div>
                <div><dt>Lost property</dt><dd className="num">{latest.lost_property}</dd></div>
              </dl>
            )}
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-head"><h3>Month by month</h3><span className="small muted">Click a month for rates and links</span></div>
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th style={{ width: 36 }} /><th>Month</th><th className="right">Journeys</th><th className="right">Completed</th><th className="right">Cancelled</th><th className="right">Complaints</th><th className="right">Service failures</th><th className="right">Lost property</th></tr></thead>
            <tbody>
              {[...data.months].reverse().map((m) => {
                const isOpen = openMonth === m.month
                return (
                  <Fragment key={m.month}>
                    <tr className={`clickable ${isOpen ? 'open' : ''}`} onClick={() => setOpenMonth(isOpen ? null : m.month)}>
                      <td><Chevron open={isOpen} /></td>
                      <td className="strong">{m.label}</td>
                      <td className="right num">{number(m.journeys)}</td>
                      <td className="right num">{number(m.completed)}</td>
                      <td className="right num">{number(m.cancelled)}</td>
                      <td className="right num">{m.complaints}</td>
                      <td className="right num">{m.service_failures}</td>
                      <td className="right num">{m.lost_property}</td>
                    </tr>
                    {isOpen && (
                      <tr className="detail">
                        <td colSpan={8}>
                          <div className="stack">
                            <dl className="dl">
                              <div><dt>Completion rate</dt><dd className="num">{rate(m.completed, m.journeys)}</dd></div>
                              <div><dt>Cancellation rate</dt><dd className="num">{rate(m.cancelled, m.journeys)}</dd></div>
                              <div><dt>Still open / in progress</dt><dd className="num">{Math.max(0, m.journeys - m.completed - m.cancelled)}</dd></div>
                              <div><dt>Complaints per 100 journeys</dt><dd className="num">{m.journeys ? ((100 * m.complaints) / m.journeys).toFixed(1) : '0'}</dd></div>
                              <div><dt>Failures per 100 journeys</dt><dd className="num">{m.journeys ? ((100 * m.service_failures) / m.journeys).toFixed(1) : '0'}</dd></div>
                            </dl>
                            <div className="row wrap">
                              <button className="btn sm" onClick={go('/dispatch/compliance/complaints')}>Complaints</button>
                              <button className="btn sm" onClick={go('/dispatch/compliance/service-failures')}>Service failures</button>
                              <button className="btn sm" onClick={go('/dispatch/compliance/lost-property')}>Lost property</button>
                              <button className="btn sm" onClick={go('/dispatch/cleared')}>Cleared bookings</button>
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card">
        <div className="card-head"><h3>Licences expiring within 30 days</h3><button className="link small" onClick={go('/dispatch/drivers/documents')}>All documents</button></div>
        {!data.expiring.length ? <Empty title="No licences need attention" hint="Nothing expires in the next 30 days." /> : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Licence</th><th>Holder</th><th>Number</th><th>Expires</th><th className="right">Days left</th><th>Status</th></tr></thead>
              <tbody>
                {data.expiring.map((e, i) => {
                  const d = daysUntil(e.expires) ?? 0
                  return (
                    <tr key={i} className="clickable" onClick={go(e.type.startsWith('Driver') ? '/dispatch/drivers/roster' : '/dispatch/drivers/vehicles')}>
                      <td>{e.type}</td>
                      <td className="strong">{e.name}</td>
                      <td className="mono">{e.number || '—'}</td>
                      <td className="nowrap">{date(e.expires)}</td>
                      <td className={`right num ${d < 0 ? 'accent-text strong' : ''}`}>{d < 0 ? `${-d} overdue` : d}</td>
                      <td><StatusPill status={e.status} /></td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}

// ── Weekly return ─────────────────────────────────────────────────────
interface WeeklyDriver { name: string; pco_licence_no: string; pco_expiry: string | null; journeys: number; status: string }
interface WeeklyVehicle { registration: string; vehicle: string; phv_licence_no: string; phv_expiry: string | null; journeys: number; status: string }
interface Weekly { week_start: string; week_end: string; weeks: string[]; journeys: number; drivers: WeeklyDriver[]; vehicles: WeeklyVehicle[] }

export function TflWeekly() {
  const [week, setWeek] = useState('')
  const [tab, setTab] = useState<'drivers' | 'vehicles'>('drivers')
  const [open, setOpen] = useState<string | null>(null)
  const [openRow, setOpenRow] = useState<string | null>(null)
  const { data, loading, error } = useLoad<Weekly>(() => api('/api/dispatch/compliance/tfl-weekly/', { params: { week } }), [week])
  const toggle = (key: string) => setOpen((o) => (o === key ? null : key))

  if (loading && !data) return <><PageHeader title="London TFL Weekly Report" /><Loading /></>
  if (error || !data) return <><PageHeader title="London TFL Weekly Report" /><div className="alert bad">{error || 'No data.'}</div></>

  const activeDrivers = data.drivers.filter((d) => d.journeys > 0)
  const activeVehicles = data.vehicles.filter((v) => v.journeys > 0)
  const lapsed = [
    ...data.drivers.filter((d) => (daysUntil(d.pco_expiry) ?? 1) < 0).map((d) => ({ title: d.name, subtitle: `PCO ${d.pco_licence_no}`, value: date(d.pco_expiry), status: 'expired' })),
    ...data.vehicles.filter((v) => (daysUntil(v.phv_expiry) ?? 1) < 0).map((v) => ({ title: v.registration, subtitle: `PHV ${v.phv_licence_no}`, value: date(v.phv_expiry), status: 'expired' })),
  ]

  const driversCsv = () => downloadCsv(`tfl-weekly-drivers-${data.week_start}.csv`, ['Driver name', 'PCO licence number', 'PCO licence expiry', 'Journeys in week', 'Status'],
    data.drivers.map((d) => [d.name, d.pco_licence_no, d.pco_expiry ?? '', d.journeys, humanize(d.status)]))
  const vehiclesCsv = () => downloadCsv(`tfl-weekly-vehicles-${data.week_start}.csv`, ['Registration (VRM)', 'Vehicle', 'PHV licence number', 'PHV licence expiry', 'Journeys in week', 'Status'],
    data.vehicles.map((v) => [v.registration, v.vehicle, v.phv_licence_no, v.phv_expiry ?? '', v.journeys, humanize(v.status)]))

  return (
    <div className="stack loose printable">
      <PageHeader title="London TFL Weekly Report" subtitle={`The weekly driver and vehicle return for ${date(data.week_start)} – ${date(data.week_end)}.`}
        actions={<>
          <select className="select sm no-print" style={{ width: 230 }} value={data.week_start} onChange={(e) => setWeek(e.target.value)} aria-label="Week">
            {data.weeks.map((w, i) => <option key={w} value={w}>Week of {date(w)}{i === 0 ? ' (current)' : ''}</option>)}
          </select>
          <button className="btn no-print" onClick={driversCsv}><Download size={15} /> Drivers CSV</button>
          <button className="btn no-print" onClick={vehiclesCsv}><Download size={15} /> Vehicles CSV</button>
          <button className="btn navy no-print" onClick={() => window.print()}><Printer size={15} /> Print</button>
        </>} />

      <div className="alert info no-print">London private-hire operators upload the drivers and vehicles available to them each week. Download both CSV files and submit them through the TfL operator portal.</div>

      <div className="grid c4">
        <KpiTile label="Journeys in week" value={number(data.journeys)} hint="excluding cancelled bookings" open={open === 'j'} onToggle={() => toggle('j')}
          items={[...activeDrivers].sort((a, b) => b.journeys - a.journeys).slice(0, 8).map((d) => ({ title: d.name, subtitle: `PCO ${d.pco_licence_no}`, value: `${d.journeys} journeys` }))} />
        <KpiTile label="Drivers on the return" value={data.drivers.length} hint={`${activeDrivers.length} carried passengers this week`} open={open === 'd'} onToggle={() => toggle('d')}
          items={data.drivers.filter((d) => !d.journeys).slice(0, 8).map((d) => ({ title: d.name, subtitle: 'No journeys this week', value: humanize(d.status), status: d.status, onClick: () => { setTab('drivers'); setOpenRow(d.name) } }))} />
        <KpiTile label="Vehicles on the return" value={data.vehicles.length} hint={`${activeVehicles.length} used this week`} open={open === 'v'} onToggle={() => toggle('v')}
          items={data.vehicles.filter((v) => !v.journeys).slice(0, 8).map((v) => ({ title: v.registration, subtitle: `${v.vehicle} · not used this week`, value: humanize(v.status), status: v.status, onClick: () => { setTab('vehicles'); setOpenRow(v.registration) } }))} />
        <KpiTile label="Lapsed licences" value={lapsed.length} hint={lapsed.length ? 'must be renewed before working' : 'all licences in date'} tone={lapsed.length ? 'bad' : 'ok'} open={open === 'l'} onToggle={() => toggle('l')} items={lapsed} link="/dispatch/drivers/documents" linkLabel="Licences & Documents" />
      </div>

      <div className="card">
        <div className="card-head no-print">
          <div className="tabs" style={{ borderBottom: 0 }}>
            <button className={tab === 'drivers' ? 'on' : ''} onClick={() => setTab('drivers')}>Drivers ({data.drivers.length})</button>
            <button className={tab === 'vehicles' ? 'on' : ''} onClick={() => setTab('vehicles')}>Vehicles ({data.vehicles.length})</button>
          </div>
          <span className="small muted">Click a row for detail</span>
        </div>
        <div className="table-wrap">
          {tab === 'drivers' ? (
            <table className="table">
              <thead><tr><th style={{ width: 36 }} /><th>Driver</th><th>PCO licence</th><th>Licence expiry</th><th className="right">Journeys</th><th>Status</th></tr></thead>
              <tbody>
                {data.drivers.map((d) => {
                  const isOpen = openRow === d.name
                  const left = daysUntil(d.pco_expiry)
                  return (
                    <Fragment key={d.name}>
                      <tr className={`clickable ${isOpen ? 'open' : ''}`} onClick={() => setOpenRow(isOpen ? null : d.name)}>
                        <td><Chevron open={isOpen} /></td>
                        <td className="strong">{d.name}</td>
                        <td className="mono">{d.pco_licence_no || '—'}</td>
                        <td className="nowrap">{date(d.pco_expiry)} {left !== null && left < 0 ? <span className="pill bad">Expired</span> : left !== null && left <= 30 ? <span className="pill warn">{left} d left</span> : null}</td>
                        <td className="right num">{d.journeys}</td>
                        <td><StatusPill status={d.status} /></td>
                      </tr>
                      {isOpen && (
                        <tr className="detail"><td colSpan={6}>
                          <dl className="dl">
                            <div><dt>Share of the week's journeys</dt><dd className="num">{data.journeys ? `${Math.round((100 * d.journeys) / data.journeys)}%` : '0%'}</dd></div>
                            <div><dt>Licence valid for</dt><dd className="num">{left === null ? '—' : left < 0 ? `Expired ${-left} days ago` : `${left} days`}</dd></div>
                            <div><dt>Current status</dt><dd>{humanize(d.status)}</dd></div>
                          </dl>
                        </td></tr>
                      )}
                    </Fragment>
                  )
                })}
              </tbody>
            </table>
          ) : (
            <table className="table">
              <thead><tr><th style={{ width: 36 }} /><th>Registration</th><th>Vehicle</th><th>PHV licence</th><th>Licence expiry</th><th className="right">Journeys</th><th>Status</th></tr></thead>
              <tbody>
                {data.vehicles.map((v) => {
                  const isOpen = openRow === v.registration
                  const left = daysUntil(v.phv_expiry)
                  return (
                    <Fragment key={v.registration}>
                      <tr className={`clickable ${isOpen ? 'open' : ''}`} onClick={() => setOpenRow(isOpen ? null : v.registration)}>
                        <td><Chevron open={isOpen} /></td>
                        <td className="mono strong">{v.registration}</td>
                        <td>{v.vehicle}</td>
                        <td className="mono">{v.phv_licence_no || '—'}</td>
                        <td className="nowrap">{date(v.phv_expiry)} {left !== null && left < 0 ? <span className="pill bad">Expired</span> : left !== null && left <= 30 ? <span className="pill warn">{left} d left</span> : null}</td>
                        <td className="right num">{v.journeys}</td>
                        <td><StatusPill status={v.status} /></td>
                      </tr>
                      {isOpen && (
                        <tr className="detail"><td colSpan={7}>
                          <dl className="dl">
                            <div><dt>Share of the week's journeys</dt><dd className="num">{data.journeys ? `${Math.round((100 * v.journeys) / data.journeys)}%` : '0%'}</dd></div>
                            <div><dt>Licence valid for</dt><dd className="num">{left === null ? '—' : left < 0 ? `Expired ${-left} days ago` : `${left} days`}</dd></div>
                            <div><dt>Current status</dt><dd>{humanize(v.status)}</dd></div>
                          </dl>
                        </td></tr>
                      )}
                    </Fragment>
                  )
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  )
}
