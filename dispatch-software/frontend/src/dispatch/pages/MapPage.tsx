/* Live fleet map: every chauffeur's position, open jobs, and allocation from the map. */
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowUpRight, Search } from 'lucide-react'
import MapView from '../../components/MapView'
import type { MapMarker, MapRoute } from '../../components/MapView'
import { Chevron, Empty, StatusPill, useLoad } from '../../components/ui'
import { api } from '../../lib/api'
import { dateTime, humanize, km, minutes, money, relative, shortAddress } from '../../lib/format'
import type { Booking, FleetDriver } from '../../lib/types'
import { BookingActions } from '../BookingDetail'
import { useLive } from '../live'

interface FleetResponse {
  drivers: FleetDriver[]
  bookings: Booking[]
}

const GROUPS: { key: string; label: string }[] = [
  { key: 'available', label: 'Available' },
  { key: 'on_job', label: 'On a job' },
  { key: 'off_duty', label: 'Off duty' },
]

export default function MapPage() {
  const live = useLive()
  const { data, reload } = useLoad(() => api<FleetResponse>('/api/dispatch/fleet/'), [])
  const [tab, setTab] = useState<'drivers' | 'jobs'>('drivers')
  const [filter, setFilter] = useState('')
  const [text, setText] = useState('')
  const [driverId, setDriverId] = useState<number | null>(null)
  const [jobRef, setJobRef] = useState<string | null>(null)

  useEffect(() => {
    if (live.bookingVersion) reload()
  }, [live.bookingVersion, reload])
  useEffect(() => {
    const timer = window.setInterval(reload, 15000)
    return () => window.clearInterval(timer)
  }, [reload])

  // Websocket positions when connected; the REST snapshot until the first frame arrives.
  const drivers = live.drivers.length ? live.drivers : (data?.drivers ?? [])
  const jobs = useMemo(() => data?.bookings ?? [], [data])
  const job = jobs.find((b) => b.reference === jobRef) ?? null
  const counts = useMemo(() => {
    const c: Record<string, number> = { available: 0, on_job: 0, off_duty: 0 }
    for (const d of drivers) c[d.status === 'suspended' ? 'off_duty' : d.status] = (c[d.status === 'suspended' ? 'off_duty' : d.status] ?? 0) + 1
    return c
  }, [drivers])
  const groupOf = (d: FleetDriver) => (d.status === 'suspended' ? 'off_duty' : d.status)
  const needle = text.trim().toLowerCase()
  const shown = drivers.filter((d) => (!filter || groupOf(d) === filter) && (!needle || `${d.name} ${d.vehicle} ${d.booking ?? ''}`.toLowerCase().includes(needle)))
  const shownJobs = jobs.filter((b) => !needle || `${b.reference} ${b.passenger_name} ${b.pickup_address} ${b.dropoff_address} ${b.driver?.name ?? ''}`.toLowerCase().includes(needle))

  const selectDriver = (d: FleetDriver) => {
    const same = driverId === d.id
    setDriverId(same ? null : d.id)
    if (!same) setJobRef(d.booking && jobs.some((b) => b.reference === d.booking) ? d.booking : null)
  }
  const selectJob = (b: Booking) => {
    const same = jobRef === b.reference
    setJobRef(same ? null : b.reference)
    setDriverId(same ? null : (b.driver?.id ?? null))
  }

  const routes: MapRoute[] = useMemo(() => {
    if (!job) return []
    const out: MapRoute[] = []
    if (job.route_geometry?.length) out.push({ id: 'route', geometry: job.route_geometry, selected: true, label: `${job.reference} · ${job.route_summary}` })
    if (job.status === 'en_route' && job.approach_geometry?.length) out.push({ id: 'approach', geometry: job.approach_geometry, dashed: true, label: 'Approach to pickup' })
    return out
  }, [job])

  const markers: MapMarker[] = useMemo(() => {
    const out: MapMarker[] = shown.map((d) => ({
      id: `d${d.id}`, kind: 'car' as const, lat: d.lat, lng: d.lng, bearing: d.bearing, status: groupOf(d),
      small: d.id !== driverId, pulse: d.id === driverId, pinned: d.id === driverId,
      label: d.booking ? `${d.name} · ${d.booking}` : d.name,
      onClick: () => selectDriver(d),
    }))
    if (job) {
      out.push({ id: 'pickup', kind: 'pickup', lat: job.pickup_lat, lng: job.pickup_lng, label: `Pickup · ${shortAddress(job.pickup_address)}` })
      out.push({ id: 'dropoff', kind: 'dropoff', lat: job.dropoff_lat, lng: job.dropoff_lng, label: `Drop-off · ${shortAddress(job.dropoff_address)}` })
    } else {
      // Unallocated pickups are shown as pins so dispatchers see demand next to supply.
      for (const b of jobs) if (b.status === 'pending') out.push({ id: `p${b.reference}`, kind: 'pickup', lat: b.pickup_lat, lng: b.pickup_lng, label: `${b.reference} · awaiting allocation`, onClick: () => selectJob(b) })
    }
    return out
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, driverId, job, jobs])

  const selectedDriver = drivers.find((d) => d.id === driverId)
  const fitKey = job ? `job:${job.reference}:${job.status}` : `fleet:${filter}:${drivers.length > 0}`

  return (
    <div className="mp">
      <div className="mp-map">
        <MapView routes={routes} markers={markers} fitKey={fitKey} followId={!job && selectedDriver ? `d${selectedDriver.id}` : undefined} style={{ borderRadius: 0 }} />
        <div className="mp-overlay">
          <div className="mp-chips">
            <button className={`chip ${filter === '' ? 'on' : ''}`} onClick={() => setFilter('')}>All · {drivers.length}</button>
            {GROUPS.map((g) => (
              <button key={g.key} className={`chip ${filter === g.key ? 'on' : ''}`} onClick={() => setFilter(filter === g.key ? '' : g.key)}>
                <span className={`mp-dot ${g.key}`} /> {g.label} · {counts[g.key] ?? 0}
              </button>
            ))}
          </div>
          <span className={`mp-conn ${live.connected ? 'on' : ''}`}>{live.connected ? 'Live · positions every 2 s' : 'Reconnecting…'}</span>
        </div>
        <div className="mp-legend">
          <span className="section-label">Legend</span>
          <span><span className="mp-dot available" /> Available</span>
          <span><span className="mp-dot on_job" /> On a job</span>
          <span><span className="mp-dot off_duty" /> Off duty</span>
          <span><span className="mp-pin a" /> Pickup</span>
          <span><span className="mp-pin b" /> Drop-off</span>
          <span><span className="mp-line" /> Route</span>
          <span><span className="mp-line dashed" /> Approach</span>
        </div>
      </div>

      <aside className="mp-panel">
        <div className="mp-panel-head">
          <div className="tabs">
            <button className={tab === 'drivers' ? 'on' : ''} onClick={() => setTab('drivers')}>Drivers · {drivers.length}</button>
            <button className={tab === 'jobs' ? 'on' : ''} onClick={() => setTab('jobs')}>Jobs · {jobs.length}</button>
          </div>
          <div className="bk-search" style={{ margin: '12px 14px 0' }}>
            <Search size={15} />
            <input value={text} onChange={(e) => setText(e.target.value)} placeholder={tab === 'drivers' ? 'Find a driver or vehicle' : 'Find a job, passenger or address'} aria-label="Search" />
          </div>
        </div>
        <div className="mp-list">
          {tab === 'drivers' && (
            shown.length === 0 ? <Empty title="No drivers match" hint="Clear the filter to see the whole fleet." /> : GROUPS.filter((g) => !filter || g.key === filter).map((g) => {
              const list = shown.filter((d) => groupOf(d) === g.key)
              if (!list.length) return null
              return (
                <div key={g.key}>
                  <button className="mp-group" onClick={() => setFilter(filter === g.key ? '' : g.key)}>
                    <span className={`mp-dot ${g.key}`} /> <span className="section-label grow">{g.label}</span> <span className="small muted">{list.length}</span>
                  </button>
                  {list.map((d) => {
                    const isOpen = d.id === driverId
                    const current = d.booking ? jobs.find((b) => b.reference === d.booking) : null
                    return (
                      <div key={d.id} className={`mp-item ${isOpen ? 'open' : ''}`}>
                        <button className="mp-item-face" onClick={() => selectDriver(d)} aria-expanded={isOpen}>
                          <Chevron open={isOpen} />
                          <span className="grow" style={{ minWidth: 0 }}>
                            <span className="strong truncate" style={{ display: 'block' }}>{d.name}</span>
                            <span className="small muted truncate" style={{ display: 'block' }}>{d.booking ? `${d.booking} · ${d.phase}` : d.vehicle}</span>
                          </span>
                          <StatusPill status={groupOf(d)} label={d.status === 'suspended' ? 'Suspended' : humanize(d.status)} />
                        </button>
                        {isOpen && (
                          <div className="mp-item-body">
                            <dl className="dl" style={{ gridTemplateColumns: '1fr 1fr' }}>
                              <div><dt>Vehicle</dt><dd>{d.vehicle || '—'}</dd></div>
                              <div><dt>Position</dt><dd className="mono">{d.lat.toFixed(4)}, {d.lng.toFixed(4)}</dd></div>
                              <div><dt>Current job</dt><dd>{d.booking ? <Link className="link" to={`/dispatch/bookings?ref=${d.booking}`}>{d.booking}</Link> : 'None'}</dd></div>
                              <div><dt>ETA</dt><dd>{d.eta_label || '—'}</dd></div>
                            </dl>
                            {current && (
                              <div className="small muted" style={{ marginTop: 8 }}>
                                {current.passenger_name} · {shortAddress(current.pickup_address)} → {shortAddress(current.dropoff_address)}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              )
            })
          )}
          {tab === 'jobs' && (
            shownJobs.length === 0 ? <Empty title="No open jobs" hint="New bookings appear here the moment they are made." /> : shownJobs.map((b) => {
              const isOpen = b.reference === jobRef
              return (
                <div key={b.reference} className={`mp-item ${isOpen ? 'open' : ''}`}>
                  <button className="mp-item-face" onClick={() => selectJob(b)} aria-expanded={isOpen}>
                    <Chevron open={isOpen} />
                    <span className="grow" style={{ minWidth: 0 }}>
                      <span className="row" style={{ gap: 6 }}>
                        <span className="mono strong">{b.reference}</span>
                        <span className="small muted nowrap">{b.booking_type === 'now' ? 'Now' : relative(b.scheduled_at)}</span>
                      </span>
                      <span className="small truncate" style={{ display: 'block' }}>{shortAddress(b.pickup_address)} → {shortAddress(b.dropoff_address)}</span>
                    </span>
                    <StatusPill status={b.status} label={b.status_label} />
                  </button>
                  {isOpen && (
                    <div className="mp-item-body stack">
                      <dl className="dl" style={{ gridTemplateColumns: '1fr 1fr' }}>
                        <div><dt>Passenger</dt><dd>{b.passenger_name}</dd></div>
                        <div><dt>Pickup time</dt><dd>{dateTime(b.scheduled_at)}</dd></div>
                        <div><dt>Party</dt><dd>{b.guests} guest{b.guests === 1 ? '' : 's'} · {b.vehicle_class_label}</dd></div>
                        <div><dt>Journey</dt><dd>{km(b.distance_m)} · {minutes(b.duration_s)}</dd></div>
                        <div><dt>Chauffeur</dt><dd>{b.driver?.name ?? 'Unallocated'}</dd></div>
                        <div><dt>Fare</dt><dd className="num">{money(b.fare)}</dd></div>
                      </dl>
                      <BookingActions booking={b} compact onDone={reload} />
                      <Link className="link small row" style={{ gap: 4 }} to={`/dispatch/bookings?ref=${b.reference}`}>Open full booking <ArrowUpRight size={13} /></Link>
                    </div>
                  )}
                </div>
              )
            })
          )}
        </div>
      </aside>
    </div>
  )
}
