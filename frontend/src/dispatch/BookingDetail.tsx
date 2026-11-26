/* Booking drill-down shared by the Bookings table and the live Map: actions, details, route map. */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Ban, CreditCard, Navigation, Send, Star, UserPlus, Zap } from 'lucide-react'
import MapView from '../components/MapView'
import type { MapMarker, MapRoute } from '../components/MapView'
import { Field, Loading, Modal, Spinner, StatusPill, useClickOutside, useToast } from '../components/ui'
import { api } from '../lib/api'
import { dateTime, humanize, km, minutes, money } from '../lib/format'
import type { Booking, Tracking } from '../lib/types'

const LIVE = ['en_route', 'arrived', 'on_trip']

interface Candidate {
  id: number
  name: string
  rating: number
  distance_km: number
  eta_min: number
  vehicle: string
  vehicle_class: string
  seats: number
  fits: boolean
  class_match: boolean
}

interface DetailResponse {
  booking: Booking
  tracking: Tracking
}

/** Allocate / dispatch / cancel / payment-link buttons for one booking. */
export function BookingActions({ booking, onDone, compact }: { booking: Booking; onDone: (b?: Booking) => void; compact?: boolean }) {
  const toast = useToast()
  const [busy, setBusy] = useState('')
  const [picker, setPicker] = useState(false)
  const [candidates, setCandidates] = useState<Candidate[] | null>(null)
  const [cancelling, setCancelling] = useState(false)
  const [reason, setReason] = useState('')
  const [payMenu, setPayMenu] = useState(false)
  const pickerRef = useClickOutside<HTMLDivElement>(() => setPicker(false))
  const payRef = useClickOutside<HTMLDivElement>(() => setPayMenu(false))
  const base = `/api/dispatch/bookings/${booking.reference}`
  const size = compact ? 'btn sm' : 'btn'
  const canAllocate = booking.status === 'pending' || booking.status === 'allocated'
  const canCancel = !['completed', 'cancelled', 'on_trip'].includes(booking.status)

  const run = async (key: string, path: string, body: unknown, done: string) => {
    setBusy(key)
    try {
      const res = await api<DetailResponse>(`${base}/${path}/`, { method: 'POST', body })
      toast(done.replace('{driver}', res.booking.driver?.name ?? 'driver'), 'ok')
      onDone(res.booking)
      return true
    } catch (err) {
      toast((err as Error).message, 'bad')
      return false
    } finally {
      setBusy('')
    }
  }

  const openPicker = async () => {
    setPicker((v) => !v)
    if (picker) return
    setCandidates(null)
    try {
      const res = await api<{ results: Candidate[] }>(`${base}/candidates/`)
      setCandidates(res.results)
    } catch (err) {
      toast((err as Error).message, 'bad')
      setPicker(false)
    }
  }

  const sendLink = async (channel: 'email' | 'sms') => {
    setPayMenu(false)
    setBusy('pay')
    try {
      await api('/api/dispatch/finance/payment-links/', { method: 'POST', body: { reference: booking.reference, channel } })
      toast(`Payment link sent by ${channel === 'sms' ? 'SMS' : 'email'} (demo)`, 'ok')
    } catch (err) {
      toast((err as Error).message, 'bad')
    } finally {
      setBusy('')
    }
  }

  return (
    <div className="row wrap" onClick={(e) => e.stopPropagation()}>
      {canAllocate && (
        <>
          <button className={`${size} primary`} disabled={!!busy} onClick={() => run('auto', 'allocate', {}, 'Allocated to {driver}')}>
            {busy === 'auto' ? <Spinner /> : <Zap size={15} />} Auto-allocate nearest
          </button>
          <div className="dx-pop" ref={pickerRef}>
            <button className={size} disabled={!!busy} onClick={openPicker} aria-expanded={picker}>
              <UserPlus size={15} /> {booking.driver ? 'Change driver' : 'Allocate driver'}
            </button>
            {picker && (
              <div className="dx-menu wide">
                <div className="dx-menu-title">Available drivers · nearest first</div>
                {!candidates && <div className="dx-menu-note"><Spinner /> Finding drivers…</div>}
                {candidates && candidates.length === 0 && <div className="dx-menu-note">No drivers are available right now.</div>}
                {candidates?.map((c) => (
                  <button key={c.id} className="dx-menu-item" disabled={!!busy}
                    onClick={async () => {
                      setPicker(false)
                      await run('pick', 'allocate', { driver_id: c.id }, 'Allocated to {driver}')
                    }}>
                    <span className="grow" style={{ minWidth: 0 }}>
                      <span className="row" style={{ gap: 6 }}>
                        <span className="strong">{c.name}</span>
                        <span className="small muted row" style={{ gap: 2 }}><Star size={12} /> {c.rating.toFixed(2)}</span>
                      </span>
                      <span className="small muted truncate" style={{ display: 'block' }}>{c.vehicle} · {c.seats} seats</span>
                      <span className="row wrap" style={{ gap: 4, marginTop: 4 }}>
                        <span className={`pill plain ${c.fits ? 'ok' : 'bad'}`}>{c.fits ? 'Seats the party' : 'Too few seats'}</span>
                        {c.class_match && <span className="pill plain info">Class match</span>}
                      </span>
                    </span>
                    <span className="nowrap" style={{ textAlign: 'right' }}>
                      <span className="strong num">{c.distance_km} km</span>
                      <span className="small muted" style={{ display: 'block' }}>~{c.eta_min} min</span>
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </>
      )}
      {booking.status === 'allocated' && (
        <button className={`${size} navy`} disabled={!!busy} onClick={() => run('dispatch', 'dispatch', {}, '{driver} dispatched to pickup')}>
          {busy === 'dispatch' ? <Spinner /> : <Navigation size={15} />} Dispatch now
        </button>
      )}
      {!compact && booking.status !== 'cancelled' && (
        <div className="dx-pop" ref={payRef}>
          <button className={size} disabled={!!busy} onClick={() => setPayMenu((v) => !v)} aria-expanded={payMenu}>
            {busy === 'pay' ? <Spinner /> : <CreditCard size={15} />} Send payment link
          </button>
          {payMenu && (
            <div className="dx-menu">
              <button className="dx-menu-item" onClick={() => sendLink('email')}><Send size={14} /> By email{booking.passenger_email ? ` · ${booking.passenger_email}` : ''}</button>
              <button className="dx-menu-item" onClick={() => sendLink('sms')}><Send size={14} /> By SMS · {booking.passenger_phone}</button>
            </div>
          )}
        </div>
      )}
      {canCancel && (
        <button className={`${size} danger`} disabled={!!busy} onClick={() => setCancelling(true)}>
          <Ban size={15} /> Cancel
        </button>
      )}
      {cancelling && (
        <Modal title={`Cancel booking ${booking.reference}?`} onClose={() => setCancelling(false)}
          footer={
            <>
              <button className="btn" onClick={() => setCancelling(false)}>Keep booking</button>
              <button className="btn primary" disabled={busy === 'cancel'}
                onClick={async () => {
                  if (await run('cancel', 'cancel', { reason }, 'Booking cancelled')) setCancelling(false)
                }}>
                {busy === 'cancel' && <Spinner />} Cancel booking
              </button>
            </>
          }>
          <div className="stack">
            <p className="muted">
              {booking.passenger_name} · {booking.pickup_address.split(',')[0]} → {booking.dropoff_address.split(',')[0]}.
              {booking.driver ? ` ${booking.driver.name} will be released for other jobs.` : ''}
            </p>
            <Field label="Reason (recorded on the booking)">
              <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Customer called to cancel" autoFocus />
            </Field>
          </div>
        </Modal>
      )}
    </div>
  )
}

function Item({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  )
}

/** Route map for one booking, with the live car when it is on the road. */
export function bookingMapLayers(booking: Booking, tracking: Tracking | null): { routes: MapRoute[]; markers: MapMarker[] } {
  const routes: MapRoute[] = []
  if (booking.route_geometry?.length) routes.push({ id: 'route', geometry: booking.route_geometry, selected: true, label: booking.route_summary })
  if (booking.status === 'en_route' && booking.approach_geometry?.length) routes.push({ id: 'approach', geometry: booking.approach_geometry, dashed: true, label: 'Approach to pickup' })
  const markers: MapMarker[] = [
    { id: 'pickup', kind: 'pickup', lat: booking.pickup_lat, lng: booking.pickup_lng, label: `Pickup · ${booking.pickup_address.split(',')[0]}` },
    { id: 'dropoff', kind: 'dropoff', lat: booking.dropoff_lat, lng: booking.dropoff_lng, label: `Drop-off · ${booking.dropoff_address.split(',')[0]}` },
  ]
  if (tracking?.position && [...LIVE, 'allocated'].includes(tracking.status)) {
    markers.push({ id: 'car', kind: 'car', lat: tracking.position.lat, lng: tracking.position.lng, bearing: tracking.bearing,
      status: 'on_job', pulse: LIVE.includes(tracking.status), label: booking.driver?.name ?? 'Chauffeur', pinned: true })
  }
  return { routes, markers }
}

/** Full expandable detail panel: actions, live status, every field, timeline, notes and a map. */
export default function BookingDetail({ reference, onChanged, currency = 'GBP' }: { reference: string; onChanged: () => void; currency?: string }) {
  const toast = useToast()
  const [data, setData] = useState<DetailResponse | null>(null)
  const [error, setError] = useState('')
  const [notes, setNotes] = useState('')
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const status = data?.booking.status
  const live = !!status && LIVE.includes(status)
  const onChangedRef = useRef(onChanged)
  onChangedRef.current = onChanged

  useEffect(() => {
    let alive = true
    const load = () =>
      api<DetailResponse>(`/api/dispatch/bookings/${reference}/`)
        .then((d) => {
          if (!alive) return
          setData((prev) => {
            if (prev && prev.booking.status !== d.booking.status) onChangedRef.current()
            return d
          })
          setError('')
        })
        .catch((e: Error) => alive && setError(e.message))
    load()
    const timer = live ? window.setInterval(load, 2000) : undefined
    return () => {
      alive = false
      window.clearInterval(timer)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reference, live])

  useEffect(() => {
    if (data && !dirty) setNotes(data.booking.notes ?? '')
  }, [data, dirty])

  const layers = useMemo(() => (data ? bookingMapLayers(data.booking, data.tracking) : { routes: [], markers: [] }), [data])

  if (error && !data) return <div className="alert bad">{error}</div>
  if (!data) return <Loading label="Loading booking…" />
  const b = data.booking
  const t = data.tracking

  const saveNotes = async () => {
    setSaving(true)
    try {
      const res = await api<DetailResponse>(`/api/dispatch/bookings/${reference}/`, { method: 'PATCH', body: { notes } })
      setData(res)
      setDirty(false)
      toast('Notes saved', 'ok')
    } catch (err) {
      toast((err as Error).message, 'bad')
    } finally {
      setSaving(false)
    }
  }

  const steps: [string, string | null][] = [
    ['Booked', b.created_at], ['Allocated', b.allocated_at], ['Dispatched', b.dispatched_at], ['Arrived', b.arrived_at],
    ['Trip started', b.trip_started_at], ['Completed', b.completed_at],
  ]
  if (b.cancelled_at) steps.push(['Cancelled', b.cancelled_at])

  return (
    <div className="bd" onClick={(e) => e.stopPropagation()}>
      <div className="bd-main stack loose">
        <div className="row between wrap">
          <div className="row wrap">
            <StatusPill status={b.status} label={b.status_label} />
            {t.phase && <span className="muted small">{t.phase}</span>}
            {t.eta_label && live && <span className="pill plain navy">{t.eta_label}</span>}
          </div>
          <BookingActions booking={b} onDone={(nb) => {
            if (nb) setData((prev) => (prev ? { ...prev, booking: nb } : prev))
            onChanged()
          }} />
        </div>
        {b.status === 'on_trip' && (
          <div className="bd-progress" aria-label="Journey progress"><span style={{ width: `${Math.round(t.progress * 100)}%` }} /></div>
        )}

        <div>
          <div className="section-label" style={{ marginBottom: 10 }}>Passenger & journey</div>
          <dl className="dl">
            <Item label="Passenger">{b.passenger_name}</Item>
            <Item label="Mobile"><a className="link" href={`tel:${b.passenger_phone}`}>{b.passenger_phone}</a></Item>
            <Item label="Email">{b.passenger_email || '—'}</Item>
            <Item label="Account">{b.customer_name || (b.corporate ? 'Corporate account' : 'Guest')}</Item>
            <Item label="Pickup">{b.pickup_address}</Item>
            <Item label="Drop-off">{b.dropoff_address}</Item>
            <Item label="Pickup time">{dateTime(b.scheduled_at)} · {b.booking_type === 'now' ? 'Book now' : 'Scheduled'}</Item>
            <Item label="Guests">{b.guests}</Item>
            <Item label="Pet">{b.has_pet ? b.pet_details || 'Yes' : 'No'}</Item>
            <Item label="Amenities">
              {b.amenity_labels.length ? <span className="row wrap" style={{ gap: 4 }}>{b.amenity_labels.map((a) => <span key={a} className="pill plain">{a}</span>)}</span> : 'None requested'}
            </Item>
            <Item label="Vehicle class">{b.vehicle_class_label}</Item>
            <Item label="Source">{b.source_label}</Item>
          </dl>
        </div>

        <div>
          <div className="section-label" style={{ marginBottom: 10 }}>Route & fare</div>
          <dl className="dl">
            <Item label="Route">{b.route_summary || '—'}</Item>
            <Item label="Distance / time">{km(b.distance_m)} · {minutes(b.duration_s)}</Item>
            <Item label="Passenger's route note">{b.route_preference || '—'}</Item>
            <Item label="How it was applied">{b.route_note || '—'}</Item>
            <Item label="Fare"><span className="num strong">{money(b.fare, currency)}</span></Item>
            <Item label="Payment"><StatusPill status={b.payment_status} /> <span className="muted small">{humanize(b.payment_method)}</span></Item>
            {b.cancel_reason && <Item label="Cancel reason">{b.cancel_reason}</Item>}
          </dl>
        </div>

        <div>
          <div className="section-label" style={{ marginBottom: 10 }}>Chauffeur & vehicle</div>
          {b.driver ? (
            <dl className="dl">
              <Item label="Chauffeur">{b.driver.name}</Item>
              <Item label="Phone"><a className="link" href={`tel:${b.driver.phone}`}>{b.driver.phone}</a></Item>
              <Item label="Rating">{b.driver.rating.toFixed(2)} / 5</Item>
              <Item label="PCO licence"><span className="mono">{b.driver.pco_licence_no || '—'}</span></Item>
              <Item label="Vehicle">{b.vehicle?.description ?? '—'}</Item>
              <Item label="Registration"><span className="mono">{b.vehicle?.registration ?? '—'}</span></Item>
            </dl>
          ) : (
            <div className="muted small">No chauffeur allocated yet.</div>
          )}
        </div>

        <div>
          <div className="section-label" style={{ marginBottom: 10 }}>Timeline</div>
          <div className="bd-steps">
            {steps.map(([label, at]) => (
              <div key={label} className={`bd-step ${at ? 'done' : ''} ${label === 'Cancelled' ? 'bad' : ''}`}>
                <span className="bd-dot" />
                <span className="strong small">{label}</span>
                <span className="small muted">{at ? dateTime(at) : 'Pending'}</span>
              </div>
            ))}
          </div>
        </div>

        <Field label="Internal notes (not shown to the passenger)">
          <textarea className="textarea" value={notes} placeholder="Add a note for the dispatch team…"
            onChange={(e) => {
              setNotes(e.target.value)
              setDirty(true)
            }} />
          {dirty && (
            <div className="row" style={{ marginTop: 6 }}>
              <button className="btn sm navy" disabled={saving} onClick={saveNotes}>{saving && <Spinner />} Save notes</button>
              <button className="btn sm ghost" onClick={() => setDirty(false)}>Discard</button>
            </div>
          )}
        </Field>
      </div>
      <div className="bd-map">
        <MapView routes={layers.routes} markers={layers.markers} fitKey={`${b.reference}:${b.status === 'en_route' ? 'a' : 'r'}`} followId={live ? 'car' : undefined} />
      </div>
    </div>
  )
}
