/* Overview: headline numbers with drill-downs, demand charts, allocation queue, activity. */
import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ArrowUpRight, CalendarPlus, MapPin, Zap } from 'lucide-react'
import { Empty, Loading, Spinner, StatusPill, useLoad, useToast } from '../../components/ui'
import { api } from '../../lib/api'
import { dateTime, initials, money, number, relative } from '../../lib/format'
import { BarChart, BarList, KpiTile, PageHeader } from '../kit'
import { useLive } from '../live'

interface Brief {
  reference?: string
  title: string
  subtitle?: string
  value?: string
  status?: string
  at?: string
  fare?: number
  message?: number
}

interface Kpi {
  key: string
  label: string
  value: number
  format: 'number' | 'money'
  hint: string
  tone?: 'ok' | 'warn' | 'bad'
  link: string
  items: Brief[]
}

interface Split { key: string; label: string; count: number }

interface DashboardData {
  kpis: Kpi[]
  daily: { date: string; bookings: number; revenue: number }[]
  currency: string
  by_status: Split[]
  by_source: Split[]
  by_class: Split[]
  top_drivers: { name: string; jobs: number; revenue: number }[]
  recent: Brief[]
  allocations: { reference: string; passenger: string; at: string; journey: string; driver: string; vehicle: string; status: string; status_label: string; accepted: boolean }[]
  allocated_total: number
  generated_at: string
}

const CLEARED = ['completed', 'cancelled']
export const bookingLink = (reference: string, status?: string) =>
  `/dispatch/${status && CLEARED.includes(status) ? 'cleared' : 'bookings'}?ref=${reference}`

export default function Dashboard() {
  const navigate = useNavigate()
  const toast = useToast()
  const { bookingVersion, connected, inboxVersion } = useLive()
  const { data, loading, error, reload } = useLoad(() => api<DashboardData>('/api/dispatch/dashboard/'), [])
  const [openKpi, setOpenKpi] = useState<string | null>(null)
  const [measure, setMeasure] = useState<'bookings' | 'revenue'>('bookings')
  const [allocating, setAllocating] = useState('')

  useEffect(() => {
    if (bookingVersion || inboxVersion) reload()
  }, [bookingVersion, inboxVersion, reload])
  useEffect(() => {
    const timer = window.setInterval(reload, 30000)
    return () => window.clearInterval(timer)
  }, [reload])
  useEffect(() => {
    if (!openKpi) return
    const close = (e: MouseEvent) => !(e.target as HTMLElement).closest('.kpi') && setOpenKpi(null)
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [openKpi])

  if (loading && !data) return <Loading label="Loading the overview…" />
  if (error && !data) return <div className="alert bad">{error} <button className="link" onClick={reload}>Try again</button></div>
  if (!data) return null
  const cur = data.currency
  const pending = data.kpis.find((k) => k.key === 'pending')?.items ?? []

  const autoAllocate = async (reference: string) => {
    setAllocating(reference)
    try {
      const res = await api<{ booking: { driver: { name: string } | null; status_label: string } }>(`/api/dispatch/bookings/${reference}/allocate/`, { method: 'POST', body: {} })
      toast(`${reference} allocated to ${res.booking.driver?.name ?? 'a driver'} · ${res.booking.status_label}`, 'ok')
      reload()
    } catch (err) {
      toast((err as Error).message, 'bad')
    } finally {
      setAllocating('')
    }
  }

  const dayLabel = (iso: string) => new Date(iso + 'T00:00:00').toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })
  const dayTitle = (iso: string) => new Date(iso + 'T00:00:00').toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })
  const total14 = data.daily.reduce((sum, d) => sum + d[measure], 0)

  return (
    <div className="stack loose">
      <PageHeader title="Overview"
        subtitle={<>Today's bookings, who is driving what, and new requests. Updated {relative(data.generated_at)} · <span className={connected ? 'dash-live on' : 'dash-live'}>{connected ? 'live feed connected' : 'live feed reconnecting'}</span></>}
        actions={
          <>
            <Link className="btn" to="/dispatch/map"><MapPin size={16} /> Live map</Link>
            <Link className="btn primary" to="/dispatch/new-booking"><CalendarPlus size={16} /> New booking</Link>
          </>
        } />

      <div className="grid c4">
        {data.kpis.map((k) => (
          <KpiTile key={k.key} label={k.label} hint={k.hint} tone={k.tone === 'ok' ? '' : (k.tone ?? '')}
            value={k.format === 'money' ? money(k.value, cur, 0) : number(k.value)}
            open={openKpi === k.key} onToggle={() => setOpenKpi((o) => (o === k.key ? null : k.key))}
            link={k.link} linkLabel={`Open ${k.label.toLowerCase()}`}
            items={k.items.map((it) => ({
              title: it.reference ? `${it.reference} · ${it.title}` : it.title,
              subtitle: it.subtitle,
              value: k.key === 'revenue' ? money(it.value, cur) : it.value,
              status: k.key === 'revenue' ? undefined : it.status,
              onClick: () => navigate(it.message ? `/dispatch/inbox?m=${it.message}` : it.reference ? bookingLink(it.reference, it.status) : k.link),
            }))} />
        ))}
      </div>

      <div className="dash-cols">
        <div className="card">
          <div className="card-head">
            <div>
              <h3>{measure === 'bookings' ? 'Bookings per day' : 'Revenue per day'}</h3>
              <div className="small muted">
                Last 14 days · {measure === 'bookings' ? `${number(total14)} bookings` : `${money(total14, cur, 0)} from completed journeys`} · click a bar to open that day
              </div>
            </div>
            <div className="segmented" role="tablist">
              <button className={measure === 'bookings' ? 'on' : ''} onClick={() => setMeasure('bookings')}>Bookings</button>
              <button className={measure === 'revenue' ? 'on' : ''} onClick={() => setMeasure('revenue')}>Revenue</button>
            </div>
          </div>
          <div className="card-body">
            <BarChart height={306}
              data={data.daily.map((d) => ({ label: dayLabel(d.date), title: dayTitle(d.date), value: d[measure] }))}
              format={(n) => (measure === 'revenue' ? money(n, cur, 0) : number(n))}
              onSelect={(_, i) => navigate(`/dispatch/cleared?date_from=${data.daily[i].date}&date_to=${data.daily[i].date}`)} />
          </div>
        </div>

        <div className="card">
          <div className="card-head">
            <div>
              <h3>Awaiting allocation</h3>
              <div className="small muted">{pending.length ? 'Soonest pickup first' : 'Queue is clear'}</div>
            </div>
            <Link to="/dispatch/bookings?status=pending" className="link small row" style={{ gap: 4 }}>Open queue <ArrowUpRight size={14} /></Link>
          </div>
          {pending.length === 0 ? (
            <Empty title="Nothing waiting" hint="Every open booking has a chauffeur." />
          ) : (
            <div className="dash-list">
              {pending.slice(0, 6).map((b) => (
                <div key={b.reference} className="dash-row clickable" onClick={() => navigate(bookingLink(b.reference!))}>
                  <div className="grow" style={{ minWidth: 0 }}>
                    <div className="row" style={{ gap: 8 }}>
                      <span className="mono strong">{b.reference}</span>
                      <span className="small muted nowrap">{b.at ? `${dateTime(b.at)} · ${relative(b.at)}` : ''}</span>
                    </div>
                    <div className="small truncate">{b.title} · <span className="muted">{b.subtitle}</span></div>
                  </div>
                  <button className="btn sm" disabled={!!allocating}
                    onClick={(e) => {
                      e.stopPropagation()
                      autoAllocate(b.reference!)
                    }}>
                    {allocating === b.reference ? <Spinner /> : <Zap size={14} />} Auto-allocate
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="card">
        <div className="card-head">
          <div>
            <h3>Who is driving what</h3>
            <div className="small muted">{data.allocated_total ? `${data.allocated_total} bookings have a driver · soonest pickup first` : 'No booking has a driver right now'}</div>
          </div>
          <Link to="/dispatch/bookings" className="link small row" style={{ gap: 4 }}>All live bookings <ArrowUpRight size={14} /></Link>
        </div>
        {data.allocations.length === 0 ? (
          <Empty title="No allocations yet" hint="Allocate a driver from the queue above and the pairing shows here." />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Driver</th><th>Booking</th><th>Passenger</th><th>Journey</th><th>Pickup time</th><th>Status</th></tr></thead>
              <tbody>
                {data.allocations.map((a) => (
                  <tr key={a.reference} className="clickable" onClick={() => navigate(bookingLink(a.reference, a.status))}>
                    <td>
                      <span className="alloc-driver">
                        <span className="alloc-avatar">{initials(a.driver)}</span>
                        <span style={{ minWidth: 0 }}>
                          <span className="strong truncate" style={{ display: 'block' }}>{a.driver}</span>
                          <span className="small muted truncate" style={{ display: 'block' }}>{a.vehicle}</span>
                        </span>
                      </span>
                    </td>
                    <td className="mono strong">{a.reference}</td>
                    <td>{a.passenger}</td>
                    <td>{a.journey}</td>
                    <td className="nowrap">{dateTime(a.at)} <span className="small muted">· {relative(a.at)}</span></td>
                    <td>
                      <StatusPill status={a.status} label={a.status_label} />
                      {a.status === 'allocated' && <span className="small muted" style={{ display: 'block', marginTop: 2 }}>{a.accepted ? 'Accepted by driver' : 'Waiting for driver to accept'}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="grid c3">
        <div className="card">
          <div className="card-head"><h3>By status</h3><span className="small muted">Last 30 days</span></div>
          <div className="card-body">
            <BarList data={data.by_status.map((s) => ({ label: s.label, value: s.count }))}
              onSelect={(i) => {
                const s = data.by_status[i].key
                navigate(`/dispatch/${CLEARED.includes(s) ? 'cleared' : 'bookings'}?status=${s}`)
              }} />
          </div>
        </div>
        <div className="card">
          <div className="card-head"><h3>By booking source</h3><span className="small muted">Last 30 days</span></div>
          <div className="card-body">
            <BarList data={data.by_source.map((s) => ({ label: s.label, value: s.count }))}
              onSelect={(i) => navigate(`/dispatch/cleared?source=${data.by_source[i].key}`)} />
          </div>
        </div>
        <div className="card">
          <div className="card-head"><h3>By vehicle class</h3><span className="small muted">Last 30 days</span></div>
          <div className="card-body">
            <BarList data={data.by_class.map((s) => ({ label: s.label, value: s.count }))}
              onSelect={(i) => navigate(`/dispatch/cleared?class=${data.by_class[i].key}`)} />
          </div>
        </div>
      </div>

      <div className="dash-cols">
        <div className="card">
          <div className="card-head">
            <h3>Recent activity</h3>
            <Link to="/dispatch/bookings" className="link small row" style={{ gap: 4 }}>All live bookings <ArrowUpRight size={14} /></Link>
          </div>
          <div className="dash-list">
            {data.recent.map((b) => (
              <div key={b.reference} className="dash-row clickable" onClick={() => navigate(bookingLink(b.reference!, b.status))}>
                <span className="mono strong">{b.reference}</span>
                <div className="grow" style={{ minWidth: 0 }}>
                  <div className="truncate">{b.title}</div>
                  <div className="small muted truncate">{b.subtitle}</div>
                </div>
                <span className="num small nowrap">{money(b.fare, cur)}</span>
                <StatusPill status={b.status} label={b.value} />
              </div>
            ))}
          </div>
        </div>

        <div className="card">
          <div className="card-head">
            <div>
              <h3>Top chauffeurs</h3>
              <div className="small muted">Completed journeys, last 30 days</div>
            </div>
            <Link to="/dispatch/drivers/roster" className="link small row" style={{ gap: 4 }}>Roster <ArrowUpRight size={14} /></Link>
          </div>
          {data.top_drivers.length === 0 ? (
            <Empty title="No completed journeys yet" />
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Chauffeur</th><th className="right">Jobs</th><th className="right">Revenue</th></tr></thead>
                <tbody>
                  {data.top_drivers.map((d, i) => (
                    <tr key={d.name} className="clickable" onClick={() => navigate(`/dispatch/cleared?q=${encodeURIComponent(d.name)}`)}>
                      <td><span className="dash-rank">{i + 1}</span> {d.name}</td>
                      <td className="right num">{d.jobs}</td>
                      <td className="right num strong">{money(d.revenue, cur, 0)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
