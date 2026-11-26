import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Car, Check, CheckCircle2, Mail, MapPinned, MessageSquareText, Phone, ShieldCheck, Star, XCircle } from 'lucide-react'
import BookingForm from '../components/BookingForm'
import type { BookingNotifications } from '../components/BookingForm'
import MapView from '../components/MapView'
import type { MapMarker, MapRoute } from '../components/MapView'
import { Chevron, Empty, Field, Loading, Modal, Spinner, StatusPill, useLoad, useToast } from '../components/ui'
import { api, ApiError, wsUrl } from '../lib/api'
import type { Session } from '../lib/api'
import { date, dateTime, initials, km, minutes, money, relative, shortAddress, time } from '../lib/format'
import { useSession } from '../lib/session'
import type { Booking, Tracking, User } from '../lib/types'

/** Lets a page tell the chat assistant which booking the passenger is looking at. */
export const FocusContext = createContext<(reference: string | null) => void>(() => {})

const ACTIVE = ['pending', 'allocated', 'en_route', 'arrived', 'on_trip']
const LIVE = ['en_route', 'arrived', 'on_trip']
const CANCELLABLE = ['pending', 'allocated', 'en_route', 'arrived']

// ── New booking ───────────────────────────────────────────────────────
export function NewBookingPage() {
  const { user } = useSession()
  const navigate = useNavigate()
  const [done, setDone] = useState<{ booking: Booking; sent?: BookingNotifications } | null>(null)
  const [formKey, setFormKey] = useState(0)

  return (
    <>
      <div className="portal-head">
        <div>
          <h1>New booking</h1>
          <p className="muted">Tell us where you are going. Fares are fixed and shown before you confirm.</p>
        </div>
      </div>
      <BookingForm key={formKey} mode="client" defaults={{ name: user?.name, phone: user?.phone }} onCreated={(booking, sent) => setDone({ booking, sent })} />
      {done && (
        <Modal title="Booking confirmed" onClose={() => { setDone(null); setFormKey((k) => k + 1) }}
          footer={<>
            <button className="btn" onClick={() => { setDone(null); setFormKey((k) => k + 1) }}>Book another ride</button>
            <button className="btn" onClick={() => navigate('/app/bookings')}>View my bookings</button>
            <button className="btn primary" onClick={() => navigate(`/app/tracking/${done.booking.reference}`)}>Track this ride</button>
          </>}>
          <div className="confirm">
            <div className="confirm-badge"><Check size={44} strokeWidth={3} /></div>
            <h2>Your chauffeur is booked</h2>
            <div className="confirm-ref">{done.booking.reference}</div>
            <p className="muted" style={{ marginBottom: 18 }}>
              {shortAddress(done.booking.pickup_address)} → {shortAddress(done.booking.dropoff_address)} · {dateTime(done.booking.scheduled_at)} · <b>{money(done.booking.fare)}</b>
            </p>
            <div className="sent">
              <div>
                <span className="ic"><Mail size={18} /></span>
                <span className="grow"><b>Booking details emailed</b><br /><span className="small muted">{done.sent?.email || done.booking.passenger_email || 'your email address'}</span></span>
                <CheckCircle2 className="tick" size={20} />
              </div>
              <div>
                <span className="ic"><MessageSquareText size={18} /></span>
                <span className="grow"><b>Booking details texted to your mobile</b><br /><span className="small muted">{done.sent?.sms || done.booking.passenger_phone}</span></span>
                <CheckCircle2 className="tick" size={20} />
              </div>
            </div>
            <p className="small faint" style={{ marginTop: 12 }}>Demo mode: confirmations are simulated and no message is actually sent.</p>
          </div>
        </Modal>
      )}
    </>
  )
}

// ── My bookings ───────────────────────────────────────────────────────
export function MyBookingsPage() {
  const toast = useToast()
  const setFocus = useContext(FocusContext)
  const { data, loading, error, reload } = useLoad<{ results: Booking[] }>(() => api('/api/bookings/'))
  const [tab, setTab] = useState<'upcoming' | 'past'>('upcoming')
  const [open, setOpen] = useState<string | null>(null)
  const [cancelling, setCancelling] = useState<Booking | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const timer = window.setInterval(reload, 5000) // statuses change as dispatch allocates and rides progress
    return () => window.clearInterval(timer)
  }, [reload])
  useEffect(() => {
    setFocus(open)
    return () => setFocus(null)
  }, [open, setFocus])

  const all = data?.results ?? []
  const upcoming = all.filter((b) => ACTIVE.includes(b.status)).sort((a, b) => a.scheduled_at.localeCompare(b.scheduled_at))
  const past = all.filter((b) => !ACTIVE.includes(b.status))
  const rows = tab === 'upcoming' ? upcoming : past

  const cancel = async () => {
    if (!cancelling) return
    setBusy(true)
    try {
      await api(`/api/bookings/${cancelling.reference}/cancel/`, { body: { reason: 'Cancelled by customer' } })
      toast(`Booking ${cancelling.reference} cancelled`, 'ok')
      setCancelling(null)
      reload()
    } catch (err) {
      toast((err as Error).message, 'bad')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <div className="portal-head">
        <div>
          <h1>My bookings</h1>
          <p className="muted">Every ride you have booked. Select one to see the full details.</p>
        </div>
        <Link to="/app/new" className="btn primary">New booking</Link>
      </div>
      <div className="tabs" style={{ marginBottom: 18 }}>
        <button className={tab === 'upcoming' ? 'on' : ''} onClick={() => setTab('upcoming')}>Upcoming & active ({upcoming.length})</button>
        <button className={tab === 'past' ? 'on' : ''} onClick={() => setTab('past')}>Past ({past.length})</button>
      </div>
      {loading ? <Loading /> : error ? <div className="alert bad">{error}</div> : rows.length === 0 ? (
        <div className="card"><Empty title={tab === 'upcoming' ? 'No upcoming rides' : 'No past rides yet'} hint="Your bookings appear here as soon as you make them." action={<Link to="/app/new" className="btn primary">Book a ride</Link>} /></div>
      ) : (
        <div className="stack">
          {rows.map((b) => {
            const isOpen = open === b.reference
            return (
              <div key={b.reference} className={`bk ${isOpen ? 'open' : ''}`}>
                <button className="bk-face" onClick={() => setOpen(isOpen ? null : b.reference)} aria-expanded={isOpen}>
                  <span className="bk-when">
                    <b>{dateTime(b.scheduled_at)}</b>
                    <span className="small muted mono">{b.reference}</span>
                  </span>
                  <span className="legs">
                    <span className="leg"><i /><span className="truncate">{b.pickup_address}</span></span>
                    <span className="leg to"><i /><span className="truncate">{b.dropoff_address}</span></span>
                  </span>
                  <StatusPill status={b.status} label={b.status_label} />
                  <span className="bk-fare strong num">{money(b.fare)}</span>
                  <Chevron open={isOpen} />
                </button>
                {isOpen && (
                  <div className="bk-body">
                    <dl className="dl" style={{ marginTop: 16 }}>
                      <div><dt>Passenger</dt><dd>{b.passenger_name}<br /><span className="small muted">{b.passenger_phone}</span></dd></div>
                      <div><dt>Ride type</dt><dd>{b.booking_type === 'now' ? 'Book now' : 'Scheduled'} · {relative(b.scheduled_at)}</dd></div>
                      <div><dt>Guests</dt><dd>{b.guests}</dd></div>
                      <div><dt>Vehicle</dt><dd>{b.vehicle_class_label}</dd></div>
                      <div><dt>Pet</dt><dd>{b.has_pet ? b.pet_details || 'Yes' : 'No'}</dd></div>
                      <div><dt>Amenities</dt><dd>{b.amenity_labels.length ? b.amenity_labels.join(', ') : 'None requested'}</dd></div>
                      <div><dt>Route</dt><dd>{b.route_summary}<br /><span className="small muted">{km(b.distance_m)} · {minutes(b.duration_s)}</span></dd></div>
                      {b.route_preference && <div><dt>Your route request</dt><dd>“{b.route_preference}”</dd></div>}
                      <div><dt>Fare</dt><dd>{money(b.fare)} · {b.payment_status}</dd></div>
                      <div><dt>Chauffeur</dt><dd>{b.driver ? <>{b.driver.name}<br /><span className="small muted">{b.vehicle?.description} · {b.vehicle?.registration}</span></> : 'Not yet assigned'}</dd></div>
                      {b.completed_at && <div><dt>Completed</dt><dd>{dateTime(b.completed_at)}</dd></div>}
                      {b.cancelled_at && <div><dt>Cancelled</dt><dd>{dateTime(b.cancelled_at)}<br /><span className="small muted">{b.cancel_reason}</span></dd></div>}
                    </dl>
                    <div className="bk-actions">
                      {ACTIVE.includes(b.status) && <Link className="btn primary" to={`/app/tracking/${b.reference}`}><MapPinned size={16} /> {LIVE.includes(b.status) ? 'Track live' : 'Open tracking'}</Link>}
                      {CANCELLABLE.includes(b.status) && <button className="btn danger" onClick={() => setCancelling(b)}><XCircle size={16} /> Cancel booking</button>}
                      {b.status === 'completed' && <Link className="btn" to="/app/new">Book again</Link>}
                    </div>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
      {cancelling && (
        <Modal title={`Cancel booking ${cancelling.reference}?`} onClose={() => setCancelling(null)}
          footer={<>
            <button className="btn" onClick={() => setCancelling(null)}>Keep booking</button>
            <button className="btn primary" onClick={() => void cancel()} disabled={busy}>{busy && <Spinner />} Cancel booking</button>
          </>}>
          <p>{shortAddress(cancelling.pickup_address)} → {shortAddress(cancelling.dropoff_address)} on {dateTime(cancelling.scheduled_at)}.</p>
          <p className="muted" style={{ marginTop: 8 }}>Cancellation is free until your journey starts.</p>
        </Modal>
      )}
    </>
  )
}

// ── Live tracking ─────────────────────────────────────────────────────
const STEPS: { key: string; label: string; stamp: keyof Booking }[] = [
  { key: 'pending', label: 'Booking received', stamp: 'created_at' },
  { key: 'allocated', label: 'Chauffeur assigned', stamp: 'allocated_at' },
  { key: 'en_route', label: 'Chauffeur on the way', stamp: 'dispatched_at' },
  { key: 'arrived', label: 'Arrived at pickup', stamp: 'arrived_at' },
  { key: 'on_trip', label: 'On the way to your destination', stamp: 'trip_started_at' },
  { key: 'completed', label: 'Arrived', stamp: 'completed_at' },
]

export function TrackingPage() {
  const { reference } = useParams()
  const navigate = useNavigate()
  const setFocus = useContext(FocusContext)
  const list = useLoad<{ results: Booking[] }>(() => api('/api/bookings/'))
  const candidates = useMemo(() => (list.data?.results ?? []).filter((b) => ACTIVE.includes(b.status)), [list.data])
  const ref = (reference ?? candidates.find((b) => LIVE.includes(b.status))?.reference ?? candidates[0]?.reference ?? '').toUpperCase()

  const [booking, setBooking] = useState<Booking | null>(null)
  const [tracking, setTracking] = useState<Tracking | null>(null)
  const [error, setError] = useState('')
  const [connected, setConnected] = useState(false)
  const reloadList = list.reload

  useEffect(() => {
    setFocus(ref || null)
    return () => setFocus(null)
  }, [ref, setFocus])

  // One websocket per booking: a position every second, plus a nudge whenever the booking changes.
  useEffect(() => {
    setBooking(null)
    setTracking(null)
    setError('')
    if (!ref) return
    let alive = true
    let socket: WebSocket | null = null
    let retry = 0
    let timer = 0
    let finished = false

    const loadDetail = async () => {
      try {
        const res = await api<{ booking: Booking; tracking: Tracking }>(`/api/bookings/${ref}/`)
        if (!alive) return
        setBooking(res.booking)
        setTracking((t) => t ?? res.tracking)
      } catch (err) {
        if (alive) setError(err instanceof ApiError && err.status === 404 ? `Booking ${ref} was not found on your account.` : (err as Error).message)
      }
    }
    const connect = () => {
      socket = new WebSocket(wsUrl(`/ws/track/${ref}/`))
      socket.onopen = () => {
        retry = 0
        if (alive) setConnected(true)
      }
      socket.onmessage = (ev) => {
        if (!alive) return
        const msg = JSON.parse(ev.data)
        if (msg.type === 'position') {
          setTracking((prev) => {
            if (prev && prev.status !== msg.status) {
              void loadDetail() // status moved on: refresh timestamps and driver
              reloadList()
            }
            return msg as Tracking
          })
          if (msg.final) {
            finished = true
            reloadList()
          }
        } else if (msg.type === 'booking') {
          void loadDetail()
          reloadList()
        }
      }
      socket.onclose = () => {
        if (!alive) return
        setConnected(false)
        if (!finished) timer = window.setTimeout(connect, Math.min(8000, 1000 * 2 ** retry++))
      }
    }
    void loadDetail()
    connect()
    return () => {
      alive = false
      window.clearTimeout(timer)
      socket?.close()
    }
  }, [ref, reloadList])

  const status = tracking?.status ?? booking?.status ?? 'pending'
  const stepIndex = STEPS.findIndex((s) => s.key === status)
  const routes: MapRoute[] = useMemo(() => {
    if (!booking) return []
    const out: MapRoute[] = [{ id: 'trip', geometry: booking.route_geometry ?? [], selected: true, label: booking.route_summary }]
    if (status === 'en_route' && booking.approach_geometry?.length) out.push({ id: 'approach', geometry: booking.approach_geometry, dashed: true, label: 'Chauffeur approaching' })
    return out
  }, [booking, status])
  const markers: MapMarker[] = useMemo(() => {
    if (!booking) return []
    const out: MapMarker[] = [
      { id: 'pickup', lat: booking.pickup_lat, lng: booking.pickup_lng, kind: 'pickup', label: 'Pickup' },
      { id: 'dropoff', lat: booking.dropoff_lat, lng: booking.dropoff_lng, kind: 'dropoff', label: 'Drop-off' },
    ]
    if (tracking?.position && status !== 'completed' && status !== 'cancelled') {
      out.push({ id: 'car', lat: tracking.position.lat, lng: tracking.position.lng, kind: 'car', bearing: tracking.bearing, status: 'on_job', pulse: LIVE.includes(status), label: booking.driver?.name ?? 'Your chauffeur' })
    }
    return out
  }, [booking, tracking, status])

  if (list.loading) return <Loading />
  if (!ref) {
    return (
      <>
        <div className="portal-head"><div><h1>Live tracking</h1><p className="muted">Follow your car in real time once a ride is booked.</p></div></div>
        <div className="card"><Empty title="No active ride to track" hint="Book a ride and you can follow your chauffeur here from the moment they set off." action={<Link to="/app/new" className="btn primary">Book a ride</Link>} /></div>
      </>
    )
  }

  return (
    <>
      <div className="portal-head">
        <div>
          <h1>Live tracking</h1>
          <p className="muted">Booking <span className="mono strong">{ref}</span>{booking && <> · {shortAddress(booking.pickup_address)} → {shortAddress(booking.dropoff_address)}</>}</p>
        </div>
        {candidates.length > 1 && (
          <div className="row wrap">
            {candidates.map((b) => (
              <button key={b.reference} className={`chip ${b.reference === ref ? 'on' : ''}`} onClick={() => navigate(`/app/tracking/${b.reference}`)}>
                {b.reference} · {b.status_label}
              </button>
            ))}
          </div>
        )}
      </div>
      {error ? <div className="alert bad">{error}</div> : !booking ? <Loading label="Connecting to your ride…" /> : (
        <div className="track">
          <div className="track-map card">
            <div className="track-banner">
              <span className={`live-dot ${connected && LIVE.includes(status) ? '' : 'off'}`} />
              <div className="grow">
                <div className="strong">{tracking?.status_label ?? booking.status_label}</div>
                <div className="small" style={{ opacity: 0.75 }}>{tracking?.phase}</div>
              </div>
              {tracking?.eta_label && <div className="eta">{tracking.eta_label}</div>}
            </div>
            <MapView routes={routes} markers={markers} fitKey={`${ref}|${status === 'en_route' ? 'approach' : 'trip'}`} followId={LIVE.includes(status) ? 'car' : undefined} />
          </div>
          <div className="stack">
            {status === 'pending' && (
              <div className="alert info">
                We are assigning a chauffeur. Tracking starts automatically as soon as they set off.
                <div className="small" style={{ marginTop: 6 }}>Demo tip: open the <Link className="link" to="/dispatch/bookings" target="_blank">dispatch dashboard</Link> and allocate a driver to this booking to start the ride.</div>
              </div>
            )}
            {status === 'cancelled' && <div className="alert bad">This booking was cancelled{booking.cancel_reason ? `: ${booking.cancel_reason}` : '.'}</div>}
            {status === 'on_trip' && (
              <div className="card pad stack">
                <div className="row between"><span className="section-label">Journey progress</span><span className="strong num">{Math.round((tracking?.progress ?? 0) * 100)}%</span></div>
                <div className="progress"><span style={{ width: `${(tracking?.progress ?? 0) * 100}%` }} /></div>
              </div>
            )}
            <div className="card pad stack">
              <span className="section-label">Your chauffeur</span>
              {booking.driver ? (
                <>
                  <div className="driver-card">
                    <div className="avatar lg" style={{ background: 'var(--navy-900)' }}>{initials(booking.driver.name)}</div>
                    <div className="grow">
                      <div className="strong" style={{ fontSize: 16 }}>{booking.driver.name}</div>
                      <div className="row small muted"><Star size={14} fill="#c8a45a" color="#c8a45a" /> {booking.driver.rating.toFixed(2)} · {booking.driver.languages}</div>
                    </div>
                    <a className="btn icon" href={`tel:${booking.driver.phone.replace(/\s/g, '')}`} aria-label="Call your chauffeur" title={booking.driver.phone}><Phone size={16} /></a>
                  </div>
                  {booking.vehicle && (
                    <div className="row between">
                      <span className="row"><Car size={18} color="var(--muted)" /> {booking.vehicle.description}</span>
                      <span className="plate">{booking.vehicle.registration}</span>
                    </div>
                  )}
                </>
              ) : <p className="muted">A chauffeur has not been assigned yet.</p>}
            </div>
            <div className="card pad stack">
              <span className="section-label">Ride status</span>
              <div className="timeline">
                {STEPS.map((s, i) => {
                  const state = status === 'cancelled' ? 'todo' : i < stepIndex || status === 'completed' ? 'done' : i === stepIndex ? 'now' : 'todo'
                  const stamp = booking[s.stamp] as string | null
                  return (
                    <div key={s.key} className={`tl ${state}`}>
                      <span className="dot">{state === 'done' && <Check size={13} strokeWidth={3.5} />}</span>
                      <span className="t">{s.label}</span>
                      <span className="small muted num">{state !== 'todo' && stamp ? time(stamp) : ''}</span>
                    </div>
                  )
                })}
              </div>
            </div>
            <div className="card pad">
              <dl className="dl">
                <div><dt>Pickup</dt><dd>{booking.pickup_address}</dd></div>
                <div><dt>Drop-off</dt><dd>{booking.dropoff_address}</dd></div>
                <div><dt>Route</dt><dd>{booking.route_summary}</dd></div>
                <div><dt>Fare</dt><dd>{money(booking.fare)}</dd></div>
              </dl>
            </div>
          </div>
        </div>
      )}
    </>
  )
}

// ── My profile ────────────────────────────────────────────────────────
const ID_TYPES = [
  { value: 'driving_licence', label: 'Driving licence' },
  { value: 'passport', label: 'Passport' },
  { value: 'govt_id', label: 'Government ID' },
]

export function ProfilePage() {
  const { user, updateUser, signIn } = useSession()
  const toast = useToast()
  const bookings = useLoad<{ results: Booking[] }>(() => api('/api/bookings/'))
  const [form, setForm] = useState({ full_name: user?.name ?? '', phone: user?.phone ?? '', address: user?.address ?? '', id_type: user?.id_type || 'passport', id_number: user?.id_number ?? '' })
  const [file, setFile] = useState<File | null>(null)
  const [saving, setSaving] = useState(false)
  const [pw, setPw] = useState({ current_password: '', new_password: '' })
  const [pwError, setPwError] = useState('')
  const [pwBusy, setPwBusy] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)
  if (!user) return null

  const rides = bookings.data?.results ?? []
  const completed = rides.filter((b) => b.status === 'completed')
  const spend = completed.reduce((sum, b) => sum + Number(b.fare), 0)

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true)
    const data = new FormData()
    Object.entries(form).forEach(([k, v]) => data.append(k, v))
    if (file) data.append('id_document', file)
    try {
      updateUser(await api<User>('/api/auth/me/', { method: 'PATCH', form: data }))
      setFile(null)
      if (fileInput.current) fileInput.current.value = ''
      toast('Profile updated', 'ok')
    } catch (err) {
      toast((err as Error).message, 'bad')
    } finally {
      setSaving(false)
    }
  }

  const changePassword = async (e: React.FormEvent) => {
    e.preventDefault()
    setPwBusy(true)
    setPwError('')
    try {
      signIn(await api<Session>('/api/auth/password/', { body: pw }))
      setPw({ current_password: '', new_password: '' })
      toast('Password changed', 'ok')
    } catch (err) {
      setPwError((err as Error).message)
    } finally {
      setPwBusy(false)
    }
  }

  return (
    <>
      <div className="portal-head"><div><h1>My profile</h1><p className="muted">Your contact details, identity document and password.</p></div></div>
      <div className="grid" style={{ gridTemplateColumns: 'minmax(0, 340px) minmax(0, 1fr)', alignItems: 'start' }}>
        <div className="stack">
          <div className="card pad stack" style={{ textAlign: 'center', alignItems: 'center' }}>
            <div className="avatar lg">{initials(user.name)}</div>
            <div>
              <h2>{user.name}</h2>
              <p className="muted">@{user.username}</p>
            </div>
            <span className={`pill ${user.has_id_document ? 'ok' : 'warn'}`}>{user.has_id_document ? 'ID document on file' : 'ID document not uploaded'}</span>
            <p className="small muted">Member since {date(user.joined)}</p>
          </div>
          <div className="card pad">
            <dl className="dl" style={{ gridTemplateColumns: '1fr 1fr' }}>
              <div><dt>Total rides</dt><dd className="num" style={{ fontSize: 22, fontWeight: 700 }}>{rides.length}</dd></div>
              <div><dt>Completed</dt><dd className="num" style={{ fontSize: 22, fontWeight: 700 }}>{completed.length}</dd></div>
              <div><dt>Total spend</dt><dd className="num" style={{ fontSize: 22, fontWeight: 700 }}>{money(spend, 'GBP', 0)}</dd></div>
              <div><dt>Upcoming</dt><dd className="num" style={{ fontSize: 22, fontWeight: 700 }}>{rides.filter((b) => ACTIVE.includes(b.status)).length}</dd></div>
            </dl>
          </div>
        </div>
        <div className="stack loose">
          <form className="card" onSubmit={save}>
            <div className="card-head"><h3>Personal details</h3></div>
            <div className="card-body stack">
              <div className="grid c2">
                <Field label="Full name"><input className="input" value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} /></Field>
                <Field label="Email" hint="Used to log in; contact us to change it."><input className="input" value={user.email} disabled /></Field>
                <Field label="Phone number"><input className="input" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></Field>
                <Field label="Home address"><input className="input" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} placeholder="Optional" /></Field>
              </div>
              <div className="section-label" style={{ marginTop: 6 }}>Proof of identity</div>
              <div className="grid c2">
                <Field label="ID type">
                  <select className="select" value={form.id_type} onChange={(e) => setForm({ ...form, id_type: e.target.value })}>{ID_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}</select>
                </Field>
                <Field label="ID number"><input className="input" value={form.id_number} onChange={(e) => setForm({ ...form, id_number: e.target.value })} /></Field>
              </div>
              <Field label={user.has_id_document ? 'Replace ID document' : 'Upload ID document'} hint="PDF, JPG, PNG or WebP, up to 5 MB.">
                <label className="file-drop">
                  <ShieldCheck size={20} color={user.has_id_document ? 'var(--ok)' : 'var(--muted)'} />
                  <span className="grow truncate">{file ? file.name : user.has_id_document ? 'A document is on file. Choose a file to replace it…' : 'Choose a file…'}</span>
                  <input ref={fileInput} type="file" accept=".pdf,image/jpeg,image/png,image/webp" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
                </label>
              </Field>
              <div><button className="btn primary" disabled={saving}>{saving && <Spinner />} Save changes</button></div>
            </div>
          </form>
          <form className="card" onSubmit={changePassword}>
            <div className="card-head"><h3>Change password</h3></div>
            <div className="card-body stack">
              <div className="grid c2">
                <Field label="Current password"><input className="input" type="password" value={pw.current_password} onChange={(e) => setPw({ ...pw, current_password: e.target.value })} required autoComplete="current-password" /></Field>
                <Field label="New password" hint="At least 8 characters."><input className="input" type="password" value={pw.new_password} onChange={(e) => setPw({ ...pw, new_password: e.target.value })} required minLength={8} autoComplete="new-password" /></Field>
              </div>
              {pwError && <div className="alert bad">{pwError}</div>}
              <div><button className="btn" disabled={pwBusy}>{pwBusy && <Spinner />} Update password</button></div>
            </div>
          </form>
        </div>
      </div>
    </>
  )
}
