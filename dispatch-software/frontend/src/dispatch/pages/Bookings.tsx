/* Live bookings queue (scope "open") and cleared bookings archive (scope "cleared"). */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { CalendarPlus, Search, X } from 'lucide-react'
import { Empty, Loading, StatusPill, useLoad } from '../../components/ui'
import { api } from '../../lib/api'
import { dateTime, money, number, relative, shortAddress } from '../../lib/format'
import type { Booking } from '../../lib/types'
import BookingDetail from '../BookingDetail'
import { KpiTile, PageHeader, PopCard } from '../kit'
import { useLive } from '../live'

const STATUSES: Record<'open' | 'cleared', { key: string; label: string }[]> = {
  open: [
    { key: 'pending', label: 'Awaiting allocation' },
    { key: 'allocated', label: 'Driver allocated' },
    { key: 'en_route', label: 'Driver en route' },
    { key: 'arrived', label: 'Driver arrived' },
    { key: 'on_trip', label: 'On trip' },
  ],
  cleared: [
    { key: 'completed', label: 'Completed' },
    { key: 'cancelled', label: 'Cancelled' },
  ],
}
/** Ready-made views that the dashboard tiles open (?when=…). The tile's link carries the dates, so both count the same days. */
const VIEWS: Record<string, { label: string; scope?: string; keep?: (b: Booking) => boolean }> = {
  today: { label: 'Pickups today, every status', scope: 'all' },
  upcoming: { label: 'Upcoming, next 7 days', keep: (b) => ['pending', 'allocated'].includes(b.status) },
  live: { label: 'Live and allocated', keep: (b) => b.status !== 'pending' },
  day: { label: 'Pickups on the chosen day, every status', scope: 'all' },
}
const SOURCES = [['portal', 'Client portal'], ['dispatch', 'Dispatch desk'], ['api', 'Open API'], ['affiliate', 'Affiliate']]

export default function Bookings({ scope }: { scope: 'open' | 'cleared' }) {
  const [params, setParams] = useSearchParams()
  const { bookingVersion } = useLive()
  const status = params.get('status') ?? ''
  const source = params.get('source') ?? ''
  const vehicleClass = params.get('class') ?? ''
  const view = scope === 'open' ? VIEWS[params.get('when') ?? ''] : undefined
  const dateFrom = params.get('date_from') ?? ''
  const dateTo = params.get('date_to') ?? ''
  // A day picked from the calendar in the top bar names its date on the filter chip.
  const viewLabel = view && params.get('when') === 'day' && dateFrom
    ? `Pickups on ${new Date(dateFrom + 'T00:00:00').toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' })}, every status`
    : view?.label
  const q = params.get('q') ?? ''
  const ref = (params.get('ref') ?? '').toUpperCase()
  const [text, setText] = useState(q)
  const [open, setOpen] = useState<string | null>(ref || null)
  const [openKpi, setOpenKpi] = useState<string | null>(null)
  const scrolled = useRef('')

  const set = (changes: Record<string, string>) => {
    const next = new URLSearchParams(params)
    for (const [k, v] of Object.entries(changes)) {
      if (v) next.set(k, v)
      else next.delete(k)
    }
    setParams(next, { replace: true })
  }

  // Debounced search box -> ?q=
  useEffect(() => setText(q), [q])
  useEffect(() => {
    if (text === q) return
    const timer = window.setTimeout(() => set({ q: text.trim() }), 300)
    return () => window.clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text])

  const { data, loading, error, reload } = useLoad(
    () => api<{ results: Booking[]; count: number }>('/api/dispatch/bookings/', { params: { scope: view?.scope ?? scope, q, source, date_from: dateFrom, date_to: dateTo } }),
    [scope, view?.scope, q, source, dateFrom, dateTo],
  )
  useEffect(() => {
    if (bookingVersion) reload()
  }, [bookingVersion, reload])
  // Statuses advance on the server as cars move; keep the open queue fresh.
  useEffect(() => {
    if (scope !== 'open') return
    const timer = window.setInterval(reload, 10000)
    return () => window.clearInterval(timer)
  }, [scope, reload])

  useEffect(() => {
    setOpen(ref || null)
  }, [ref, scope])
  useEffect(() => {
    if (!open || !data || scrolled.current === open) return
    const row = document.getElementById(`bk-${open}`)
    if (row) {
      scrolled.current = open
      if (open === ref) row.scrollIntoView({ block: 'start', behavior: 'smooth' })
    }
  }, [open, data, ref])
  useEffect(() => {
    if (!openKpi) return
    const close = (e: MouseEvent) => !(e.target as HTMLElement).closest('.kpi') && setOpenKpi(null)
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [openKpi])

  const all = useMemo(() => (data?.results ?? []).filter((b) => !view?.keep || view.keep(b)), [data, view])
  const inClass = useMemo(() => (vehicleClass ? all.filter((b) => b.vehicle_class === vehicleClass) : all), [all, vehicleClass])
  const rows = useMemo(() => (status ? inClass.filter((b) => b.status === status) : inClass), [inClass, status])
  const totalFare = rows.reduce((sum, b) => sum + Number(b.fare), 0)
  const filtered = !!(status || source || q || dateFrom || dateTo || vehicleClass || view)
  const close = () => {
    setOpen(null)
    if (ref) set({ ref: '' })
  }
  const shown = open ? all.find((b) => b.reference === open) ?? null : null

  const tiles = STATUSES[scope]
  return (
    <div className="stack loose">
      <PageHeader
        title={scope === 'open' ? 'Live bookings' : 'Cleared bookings'}
        subtitle={scope === 'open'
          ? 'Every booking that still needs action, soonest pickup first. Click a row to open its card: allocate, dispatch or follow the car.'
          : 'Completed and cancelled journeys. Click a row to open the full record.'}
        actions={<Link className="btn primary" to="/dispatch/new-booking"><CalendarPlus size={16} /> New booking</Link>} />

      <div className={`grid ${scope === 'open' ? 'bk-tiles5' : 'c3'}`}>
        {tiles.map((s) => {
          const list = inClass.filter((b) => b.status === s.key)
          return (
            <KpiTile key={s.key} label={s.label} value={number(list.length)} tone={s.key === 'pending' && list.length ? 'warn' : ''}
              hint={status === s.key ? 'Filter on · click to manage' : list.length ? money(list.reduce((n, b) => n + Number(b.fare), 0), 'GBP', 0) : 'None'}
              open={openKpi === s.key} onToggle={() => setOpenKpi((o) => (o === s.key ? null : s.key))}
              items={list.slice(0, 8).map((b) => ({
                title: `${b.reference} · ${b.passenger_name}`,
                subtitle: `${dateTime(b.scheduled_at)} · ${shortAddress(b.pickup_address)} → ${shortAddress(b.dropoff_address)}`,
                value: money(b.fare),
                onClick: () => {
                  setOpenKpi(null)
                  setOpen(b.reference)
                  scrolled.current = ''
                  window.setTimeout(() => document.getElementById(`bk-${b.reference}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 50)
                },
              }))}>
              <button className="kpi-row" onClick={() => {
                set({ status: status === s.key ? '' : s.key })
                setOpenKpi(null)
              }}>
                <span className="grow strong accent-text">{status === s.key ? 'Clear this filter' : `Show only ${s.label.toLowerCase()}`}</span>
              </button>
            </KpiTile>
          )
        })}
        {scope === 'cleared' && (
          <KpiTile label="Fares in view" value={money(totalFare, 'GBP', 0)} hint={`${number(rows.length)} journeys listed`} />
        )}
      </div>

      <div className="card">
        <div className="bk-filters">
          <div className="bk-search">
            <Search size={16} />
            <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Search reference, passenger, phone, address or driver" aria-label="Search bookings" />
            {text && <button className="btn ghost icon sm" onClick={() => setText('')} aria-label="Clear search"><X size={14} /></button>}
          </div>
          <select className="select sm" style={{ width: 170 }} value={source} onChange={(e) => set({ source: e.target.value })} aria-label="Booking source">
            <option value="">All sources</option>
            {SOURCES.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
          </select>
          {scope === 'cleared' && (
            <div className="row" style={{ gap: 6 }}>
              <input className="input sm" type="date" value={dateFrom} max={dateTo || undefined} onChange={(e) => set({ date_from: e.target.value })} aria-label="From date" style={{ width: 150 }} />
              <span className="muted small">to</span>
              <input className="input sm" type="date" value={dateTo} min={dateFrom || undefined} onChange={(e) => set({ date_to: e.target.value })} aria-label="To date" style={{ width: 150 }} />
            </div>
          )}
          {filtered && (
            <button className="btn sm ghost" onClick={() => {
              setText('')
              setParams(new URLSearchParams(), { replace: true })
            }}><X size={14} /> Clear filters</button>
          )}
        </div>
        <div className="bk-chips">
          <button className={`chip ${status === '' ? 'on' : ''}`} onClick={() => set({ status: '' })}>All · {inClass.length}</button>
          {tiles.map((s) => (
            <button key={s.key} className={`chip ${status === s.key ? 'on' : ''}`} onClick={() => set({ status: status === s.key ? '' : s.key })}>
              {s.label} · {inClass.filter((b) => b.status === s.key).length}
            </button>
          ))}
          {view && <button className="chip on" onClick={() => set({ when: '', date_from: '', date_to: '' })}>{viewLabel} <X size={12} /></button>}
          {vehicleClass && <button className="chip on" onClick={() => set({ class: '' })}>Class: {vehicleClass} <X size={12} /></button>}
          <span className="grow" />
          <span className="small muted">{number(rows.length)} bookings · {money(totalFare)}</span>
        </div>

        {loading && !data ? (
          <Loading label="Loading bookings…" />
        ) : error && !data ? (
          <div style={{ padding: 20 }}><div className="alert bad">{error} <button className="link" onClick={reload}>Try again</button></div></div>
        ) : rows.length === 0 ? (
          <Empty title={filtered ? 'No bookings match these filters' : scope === 'open' ? 'No open bookings' : 'No cleared bookings yet'}
            hint={filtered ? 'Try clearing a filter or searching for something else.' : scope === 'open' ? 'New bookings from the client portal appear here instantly.' : undefined}
            action={scope === 'open' && !filtered ? <Link className="btn primary" to="/dispatch/new-booking">Create a booking</Link> : undefined} />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Reference</th>
                  <th>Pickup time</th>
                  <th>Passenger</th>
                  <th>Route</th>
                  <th>Class</th>
                  <th>Chauffeur</th>
                  <th className="right">Fare</th>
                  <th>Status</th>
                  <th>Source</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((b) => (
                      <tr key={b.reference} id={`bk-${b.reference}`} className={`clickable ${open === b.reference ? 'open' : ''}`} onClick={() => setOpen(b.reference)} title="Open booking">
                        <td><span className="mono strong">{b.reference}</span></td>
                        <td className="nowrap">
                          {dateTime(b.scheduled_at)}
                          <div className="small muted">{b.booking_type === 'now' && scope === 'open' ? 'Book now' : relative(b.scheduled_at)}</div>
                        </td>
                        <td>
                          <div className="strong">{b.passenger_name}</div>
                          <div className="small muted">{b.passenger_phone}</div>
                        </td>
                        <td style={{ maxWidth: 260 }}>
                          <div className="truncate">{shortAddress(b.pickup_address)}</div>
                          <div className="small muted truncate">→ {shortAddress(b.dropoff_address)}</div>
                        </td>
                        <td className="nowrap">{b.vehicle_class_label}<div className="small muted">{b.guests} guest{b.guests === 1 ? '' : 's'}{b.has_pet ? ' · pet' : ''}</div></td>
                        <td>
                          {b.driver ? (
                            <>
                              <div>{b.driver.name}</div>
                              <div className="small muted mono">{b.vehicle?.registration}</div>
                            </>
                          ) : (
                            <span className="faint">Unallocated</span>
                          )}
                        </td>
                        <td className="right num strong">{money(b.fare)}</td>
                        <td><StatusPill status={b.status} label={b.status_label} /></td>
                        <td className="small muted nowrap">{b.source_label}</td>
                      </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {open && (
        <PopCard key={open} size="wide" onClose={close}
          title={<span className="mono">{open}</span>}
          badge={shown ? <StatusPill status={shown.status} label={shown.status_label} /> : undefined}
          subtitle={shown ? `${shown.passenger_name} · ${dateTime(shown.scheduled_at)} · ${shortAddress(shown.pickup_address)} → ${shortAddress(shown.dropoff_address)}` : undefined}>
          <BookingDetail reference={open} onChanged={reload} />
        </PopCard>
      )}
    </div>
  )
}
