/* The driver phone app. A web page built for a phone screen; the driver adds it to the home
   screen and it opens like an app. Sign in with mobile number + PIN (set by the office). */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import {
  Briefcase, CalendarClock, Check, ChevronRight, ClipboardList, Download, FileText, LogOut, MapPin, Navigation, Phone, Power,
  Share, StickyNote, Upload, User, Users, X,
} from 'lucide-react'
import { backendUrl } from '../lib/api'
import { date, dateTime, km, minutes, money, relative, time } from '../lib/format'
import './driver.css'

// ── Talking to the server (the driver has their own sign-in, separate from the office) ──
const KEY = 'meridian.session.driver'

interface Me {
  id: number
  name: string
  phone: string
  status: 'available' | 'on_job' | 'off_duty' | 'suspended'
  status_label: string
  rating: number
  languages: string
  pco_licence_no: string
  pco_expiry: string | null
  vehicle: { registration: string; description: string; seats: number; class_label: string } | null
}

interface Job {
  reference: string
  status: string
  status_label: string
  passenger_name: string
  passenger_phone: string
  pickup_address: string
  pickup_lat: number
  pickup_lng: number
  dropoff_address: string
  dropoff_lat: number
  dropoff_lng: number
  scheduled_at: string
  booking_type: string
  guests: number
  vehicle_class_label: string
  amenities: string[]
  has_pet: boolean
  pet_details: string
  notes: string
  distance_m: number
  duration_s: number
  fare: number
  payment_method: string
  payment_status: string
  accepted: boolean
  can_decline: boolean
  completed_at: string | null
  next: { action: string; label: string } | null
}

interface Jobs {
  driver: Me
  current: Job | null
  upcoming: Job[]
  recent: Job[]
  today: { completed: number; earned: number }
}

interface Doc {
  id: number
  kind_label: string
  name: string
  expires_on: string | null
  days_left: number | null
  status: 'valid' | 'expiring' | 'expired' | 'no_expiry'
  uploaded_at: string
}

interface Docs {
  results: Doc[]
  kinds: { key: string; label: string }[]
  licences: { label: string; number: string; expires_on: string | null }[]
}

class SignedOut extends Error {}

function readToken(): string {
  try {
    return localStorage.getItem(KEY) ?? ''
  } catch {
    return ''
  }
}

function writeToken(token: string) {
  try {
    if (token) localStorage.setItem(KEY, token)
    else localStorage.removeItem(KEY)
  } catch {
    /* private mode: the sign-in lasts for this visit */
  }
}

async function call<T>(path: string, opts: { body?: unknown; form?: FormData; token?: string } = {}): Promise<T> {
  const headers: Record<string, string> = {}
  const token = opts.token ?? readToken()
  if (token) headers.Authorization = `Driver ${token}`
  let body: BodyInit | undefined
  if (opts.form) body = opts.form
  else if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json'
    body = JSON.stringify(opts.body)
  }
  let res: Response
  try {
    res = await fetch(backendUrl(path), { method: body ? 'POST' : 'GET', headers, body })
  } catch {
    throw new Error('No connection. Check your signal and try again.')
  }
  const data = await res.json().catch(() => null)
  if (res.status === 401 && token) throw new SignedOut(data?.detail ?? 'Please sign in again.')
  if (!res.ok) throw new Error(data?.detail ?? `Something went wrong (${res.status}).`)
  return data as T
}

const mapsLink = (lat: number, lng: number) => `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}&travelmode=driving`
const short = (address: string) => address.split(',').slice(0, 2).join(',')
/** Status in the driver's own words. */
const STATUS: Record<string, string> = { en_route: 'On the way to pickup', arrived: 'At pickup', on_trip: 'Passenger on board', completed: 'Completed', cancelled: 'Cancelled' }
const statusText = (job: Job) => (job.status === 'allocated' ? (job.accepted ? 'Accepted' : 'New job') : STATUS[job.status] ?? job.status_label)

/** Things a phone needs to treat this page as an app: its own name, icon, colours and full-size layout. */
function usePhoneAppSetup() {
  useEffect(() => {
    const root = document.documentElement
    root.classList.add('driver-mode')
    const added: HTMLElement[] = []
    const add = (tag: 'link' | 'meta', attrs: Record<string, string>) => {
      const el = document.createElement(tag)
      for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v)
      document.head.appendChild(el)
      added.push(el)
    }
    add('link', { rel: 'manifest', href: '/driver.webmanifest' })
    add('link', { rel: 'apple-touch-icon', href: '/icons/driver-180.png' })
    add('meta', { name: 'theme-color', content: '#0f1a33' })
    add('meta', { name: 'apple-mobile-web-app-capable', content: 'yes' })
    add('meta', { name: 'mobile-web-app-capable', content: 'yes' })
    add('meta', { name: 'apple-mobile-web-app-title', content: 'Meridian Driver' })
    add('meta', { name: 'apple-mobile-web-app-status-bar-style', content: 'black-translucent' })
    const viewport = document.querySelector('meta[name=viewport]')
    const before = viewport?.getAttribute('content') ?? ''
    viewport?.setAttribute('content', 'width=device-width, initial-scale=1.0, viewport-fit=cover')
    const title = document.title
    document.title = 'Meridian Driver'
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('/driver-sw.js', { scope: '/driver' }).catch(() => {})
    return () => {
      root.classList.remove('driver-mode')
      added.forEach((el) => el.remove())
      viewport?.setAttribute('content', before)
      document.title = title
    }
  }, [])
}

export default function DriverApp() {
  usePhoneAppSetup()
  const [token, setToken] = useState(readToken)
  const signIn = (t: string) => {
    writeToken(t)
    setToken(t)
  }
  const signOut = useCallback(() => {
    writeToken('')
    setToken('')
  }, [])
  return <div className="dv">{token ? <Home onSignOut={signOut} /> : <SignIn onSignedIn={signIn} />}</div>
}

function Mark() {
  return (
    <span className="dv-mark" aria-hidden>
      <svg viewBox="0 0 32 32" width="22" height="22"><path d="M5 23V9h3.4l7.6 9.6L23.6 9H27v14h-3.3v-8.4L16 24l-7.7-9.4V23z" fill="currentColor" /></svg>
    </span>
  )
}

// ── Sign in ───────────────────────────────────────────────────────────
function SignIn({ onSignedIn }: { onSignedIn: (token: string) => void }) {
  const [phone, setPhone] = useState('')
  const [pin, setPin] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      const res = await call<{ token: string }>('/api/driver/login/', { body: { phone, pin }, token: '' })
      onSignedIn(res.token)
    } catch (err) {
      setError((err as Error).message)
      setBusy(false)
    }
  }

  return (
    <div className="dv-signin">
      <div className="dv-signin-top">
        <Mark />
        <div className="dv-signin-brand">Meridian <span>Driver</span></div>
        <p>Your jobs for the day, on your phone.</p>
      </div>
      <form className="dv-signin-card" onSubmit={submit}>
        <h1>Sign in</h1>
        {error && <div className="alert bad" role="alert">{error}</div>}
        <label className="dv-field">
          <span>Mobile number</span>
          <input className="dv-input" type="tel" inputMode="tel" autoComplete="tel" required value={phone} placeholder="07700 900200" onChange={(e) => setPhone(e.target.value)} />
        </label>
        <label className="dv-field">
          <span>PIN</span>
          <input className="dv-input dv-pin" type="password" inputMode="numeric" autoComplete="current-password" pattern="\d{4,6}" maxLength={6} required value={pin} placeholder="••••"
            onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} />
        </label>
        <button className="dv-btn primary" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
        <p className="dv-hint">Your PIN is given to you by the office. Forgotten it? Ask the office to reset it.</p>
        <button type="button" className="dv-demo" onClick={() => {
          setPhone('07700 900200')
          setPin('2468')
        }}>Demo driver: 07700 900200 · PIN 2468</button>
        <InstallHint inside />
      </form>
    </div>
  )
}

// ── Signed in ─────────────────────────────────────────────────────────
type Tab = 'jobs' | 'documents' | 'profile'

function Home({ onSignOut }: { onSignOut: () => void }) {
  const [tab, setTab] = useState<Tab>('jobs')
  const [jobs, setJobs] = useState<Jobs | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState<{ text: string; bad?: boolean } | null>(null)
  const [busy, setBusy] = useState('')
  const [openRef, setOpenRef] = useState('')
  const known = useRef<Set<string> | null>(null)
  const noticeTimer = useRef<number | undefined>(undefined)

  const say = useCallback((text: string, bad = false) => {
    setNotice({ text, bad })
    window.clearTimeout(noticeTimer.current)
    noticeTimer.current = window.setTimeout(() => setNotice(null), 4500)
  }, [])

  const take = useCallback((data: Jobs) => {
    const refs = new Set([...data.upcoming, ...(data.current ? [data.current] : [])].map((j) => j.reference))
    if (known.current) {
      const fresh = [...refs].filter((r) => !known.current!.has(r))
      if (fresh.length) {
        say(`New job from the office: ${fresh.join(', ')}`)
        navigator.vibrate?.([120, 60, 120])
      }
    }
    known.current = refs
    setJobs(data)
    setError('')
  }, [say])

  const guard = useCallback((err: unknown) => {
    if (err instanceof SignedOut) onSignOut()
    else return (err as Error).message
    return ''
  }, [onSignOut])

  const load = useCallback(async () => {
    try {
      take(await call<Jobs>('/api/driver/jobs/'))
    } catch (err) {
      const message = guard(err)
      if (message) setError(message)
    }
  }, [take, guard])

  // New jobs appear by themselves: the list refreshes every few seconds and when the phone wakes up.
  useEffect(() => {
    load()
    const timer = window.setInterval(() => document.visibilityState === 'visible' && load(), 8000)
    const wake = () => document.visibilityState === 'visible' && load()
    document.addEventListener('visibilitychange', wake)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', wake)
    }
  }, [load])

  const act = async (job: Job, action: string) => {
    setBusy(job.reference + action)
    try {
      take(await call<Jobs>(`/api/driver/jobs/${job.reference}/${action}/`, { body: {} }))
      if (action === 'decline') {
        setOpenRef('')
        say('Job handed back to the office')
      } else if (action === 'complete') {
        setOpenRef('')
        say('Job completed. Well done.')
      }
    } catch (err) {
      const message = guard(err)
      if (message) say(message, true)
    } finally {
      setBusy('')
    }
  }

  const setDuty = async (onDuty: boolean) => {
    setBusy('duty')
    try {
      const me = await call<Me>('/api/driver/status/', { body: { on_duty: onDuty } })
      setJobs((j) => (j ? { ...j, driver: me } : j))
      say(onDuty ? 'You are on duty' : 'You are off duty')
    } catch (err) {
      const message = guard(err)
      if (message) say(message, true)
    } finally {
      setBusy('')
    }
  }

  if (!jobs) {
    return (
      <div className="dv-loading">
        {error ? <><div className="alert bad">{error}</div><button className="dv-btn" onClick={load}>Try again</button></> : <span className="spinner" />}
      </div>
    )
  }

  const me = jobs.driver
  const all = [...(jobs.current ? [jobs.current] : []), ...jobs.upcoming, ...jobs.recent]
  const opened = all.find((j) => j.reference === openRef) ?? null

  return (
    <>
      <header className="dv-top">
        <Mark />
        <div className="grow" style={{ minWidth: 0 }}>
          <div className="dv-top-name truncate">{me.name}</div>
          <div className="dv-top-sub truncate">{me.vehicle ? `${me.vehicle.registration} · ${me.vehicle.description}` : 'No vehicle assigned'}</div>
        </div>
        <span className={`dv-duty ${me.status}`}>{me.status === 'available' ? 'On duty' : me.status_label}</span>
      </header>

      {notice && <div className={`dv-notice ${notice.bad ? 'bad' : ''}`} role="status">{notice.text}</div>}

      <main className="dv-main">
        {error && <div className="alert warn">{error}</div>}
        {tab === 'jobs' && (
          <>
            {me.status === 'off_duty' && (
              <div className="dv-banner">
                <div><b>You are off duty.</b><span>The office will not send you jobs.</span></div>
                <button className="dv-btn sm primary" disabled={busy === 'duty'} onClick={() => setDuty(true)}>Go on duty</button>
              </div>
            )}
            <div className="dv-stats">
              <div><b>{jobs.today.completed}</b><span>done today</span></div>
              <div><b>{jobs.upcoming.length + (jobs.current ? 1 : 0)}</b><span>to do</span></div>
              <div><b>{money(jobs.today.earned, 'GBP', 0)}</b><span>fares today</span></div>
            </div>

            <h2 className="dv-h">Current job</h2>
            {jobs.current ? (
              <JobCard job={jobs.current} big busy={busy} onAct={act} onOpen={() => setOpenRef(jobs.current!.reference)} />
            ) : (
              <div className="dv-empty"><Briefcase size={22} /><b>No job in progress</b><span>{jobs.upcoming.length ? 'Start your next job when you set off.' : 'New jobs from the office appear here by themselves.'}</span></div>
            )}

            <h2 className="dv-h">Next jobs <span>{jobs.upcoming.length}</span></h2>
            {jobs.upcoming.length === 0 && <div className="dv-empty small"><span>Nothing booked for you yet.</span></div>}
            {jobs.upcoming.map((j) => <JobCard key={j.reference} job={j} busy={busy} onAct={act} onOpen={() => setOpenRef(j.reference)} canStart={!jobs.current} />)}

            {jobs.recent.length > 0 && (
              <>
                <h2 className="dv-h">Completed</h2>
                <div className="dv-list">
                  {jobs.recent.map((j) => (
                    <button key={j.reference} className="dv-list-row" onClick={() => setOpenRef(j.reference)}>
                      <span className="grow" style={{ minWidth: 0 }}>
                        <b className="truncate">{short(j.pickup_address).split(',')[0]} → {short(j.dropoff_address).split(',')[0]}</b>
                        <span className="truncate">{j.passenger_name} · {j.completed_at ? relative(j.completed_at) : ''}</span>
                      </span>
                      <span className="dv-fare">{money(j.fare)}</span>
                      <ChevronRight size={18} />
                    </button>
                  ))}
                </div>
              </>
            )}
          </>
        )}
        {tab === 'documents' && <Documents onError={guard} say={say} />}
        {tab === 'profile' && <Profile me={me} busy={busy === 'duty'} onDuty={setDuty} onSignOut={onSignOut} />}
      </main>

      <nav className="dv-tabs" aria-label="Sections">
        {([['jobs', 'Jobs', ClipboardList], ['documents', 'Documents', FileText], ['profile', 'Profile', User]] as const).map(([key, label, Icon]) => (
          <button key={key} className={tab === key ? 'on' : ''} onClick={() => setTab(key)} aria-current={tab === key}>
            <Icon size={22} />
            <span>{label}</span>
            {key === 'jobs' && jobs.upcoming.some((j) => !j.accepted) && <i className="dv-dot" />}
          </button>
        ))}
      </nav>

      {opened && <JobSheet job={opened} busy={busy} onAct={act} onClose={() => setOpenRef('')} canStart={!jobs.current || jobs.current.reference === opened.reference} />}
    </>
  )
}

// ── A job ─────────────────────────────────────────────────────────────
function Legs({ job }: { job: Job }) {
  return (
    <div className="dv-legs">
      <div className="dv-leg"><i /><div><span>Pickup</span><b>{short(job.pickup_address)}</b></div></div>
      <div className="dv-leg to"><i /><div><span>Drop-off</span><b>{short(job.dropoff_address)}</b></div></div>
    </div>
  )
}

function ActionButton({ job, busy, onAct, canStart = true }: { job: Job; busy: string; onAct: (job: Job, action: string) => void; canStart?: boolean }) {
  if (!job.next) return null
  const blocked = job.next.action === 'start' && !canStart
  return (
    <button className={`dv-btn primary big ${job.next.action === 'complete' ? 'ok' : ''}`} disabled={!!busy || blocked}
      onClick={(e) => {
        e.stopPropagation()
        onAct(job, job.next!.action)
      }}>
      {busy === job.reference + job.next.action ? 'Please wait…' : blocked ? 'Finish your current job first' : job.next.label}
    </button>
  )
}

function JobCard({ job, big, busy, onAct, onOpen, canStart = true }: { job: Job; big?: boolean; busy: string; onAct: (job: Job, action: string) => void; onOpen: () => void; canStart?: boolean }) {
  const toPickup = job.status === 'allocated' || job.status === 'en_route'
  return (
    <article className={`dv-job ${big ? 'big' : ''}`}>
      <button className="dv-job-head" onClick={onOpen} aria-label={`Open job ${job.reference}`}>
        <span className={`dv-status ${job.status}`}>{statusText(job)}</span>
        <span className="dv-when"><CalendarClock size={15} /> {dateTime(job.scheduled_at)}</span>
        <ChevronRight size={18} className="dv-chev" />
      </button>
      <Legs job={job} />
      <div className="dv-meta">
        <span><User size={15} /> {job.passenger_name}</span>
        <span><Users size={15} /> {job.guests}</span>
        <span>{km(job.distance_m)} · {minutes(job.duration_s)}</span>
      </div>
      {job.notes && <div className="dv-note"><StickyNote size={15} /> {job.notes}</div>}
      {big && (
        <div className="dv-quick">
          <a className="dv-btn" href={`tel:${job.passenger_phone.replace(/[^+\d]/g, '')}`}><Phone size={18} /> Call passenger</a>
          <a className="dv-btn" target="_blank" rel="noreferrer" href={toPickup ? mapsLink(job.pickup_lat, job.pickup_lng) : mapsLink(job.dropoff_lat, job.dropoff_lng)}>
            <Navigation size={18} /> Navigate
          </a>
        </div>
      )}
      <ActionButton job={job} busy={busy} onAct={onAct} canStart={canStart} />
    </article>
  )
}

function JobSheet({ job, busy, onAct, onClose, canStart }: { job: Job; busy: string; onAct: (job: Job, action: string) => void; onClose: () => void; canStart: boolean }) {
  const [declining, setDeclining] = useState(false)
  const done = job.status === 'completed'
  return (
    <div className="dv-sheet-wrap" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <section className="dv-sheet" role="dialog" aria-modal="true" aria-label={`Job ${job.reference}`}>
        <div className="dv-sheet-head">
          <div>
            <div className="dv-ref">{job.reference}</div>
            <span className={`dv-status ${job.status}`}>{statusText(job)}</span>
          </div>
          <button className="dv-x" onClick={onClose} aria-label="Close"><X size={22} /></button>
        </div>
        <div className="dv-sheet-body">
          <div className="dv-row"><CalendarClock size={18} /><div><span>Pickup time</span><b>{dateTime(job.scheduled_at)}</b><em>{relative(job.scheduled_at)}</em></div></div>
          <div className="dv-row">
            <MapPin size={18} />
            <div><span>Pickup</span><b>{job.pickup_address}</b></div>
            <a className="dv-icon-btn" href={mapsLink(job.pickup_lat, job.pickup_lng)} target="_blank" rel="noreferrer" aria-label="Navigate to pickup"><Navigation size={18} /></a>
          </div>
          <div className="dv-row">
            <MapPin size={18} />
            <div><span>Drop-off</span><b>{job.dropoff_address}</b></div>
            <a className="dv-icon-btn" href={mapsLink(job.dropoff_lat, job.dropoff_lng)} target="_blank" rel="noreferrer" aria-label="Navigate to drop-off"><Navigation size={18} /></a>
          </div>
          <div className="dv-row">
            <User size={18} />
            <div><span>Passenger</span><b>{job.passenger_name}</b><em>{job.guests} {job.guests === 1 ? 'passenger' : 'passengers'} · {job.vehicle_class_label}</em></div>
            {!done && <a className="dv-icon-btn" href={`tel:${job.passenger_phone.replace(/[^+\d]/g, '')}`} aria-label="Call passenger"><Phone size={18} /></a>}
          </div>
          {(job.amenities.length > 0 || job.has_pet) && (
            <div className="dv-row"><Check size={18} /><div><span>In the car</span><b>{[...job.amenities, ...(job.has_pet ? [`Pet${job.pet_details ? `: ${job.pet_details}` : ''}`] : [])].join(' · ')}</b></div></div>
          )}
          {job.notes && <div className="dv-row"><StickyNote size={18} /><div><span>Note from the office</span><b>{job.notes}</b></div></div>}
          <div className="dv-money">
            <div><span>Distance</span><b>{km(job.distance_m)}</b></div>
            <div><span>Drive time</span><b>{minutes(job.duration_s)}</b></div>
            <div><span>Fare</span><b>{money(job.fare)}</b></div>
            <div><span>Payment</span><b>{job.payment_method === 'cash' ? 'Cash to you' : job.payment_method === 'account' ? 'On account' : 'Paid by card'}</b></div>
          </div>
          {done && job.completed_at && <p className="dv-hint">Completed {date(job.completed_at)} at {time(job.completed_at)}.</p>}
        </div>
        {!done && (
          <div className="dv-sheet-foot">
            <ActionButton job={job} busy={busy} onAct={onAct} canStart={canStart} />
            {job.can_decline && (declining ? (
              <div className="dv-confirm">
                <span>Hand this job back to the office?</span>
                <button className="dv-btn sm" onClick={() => setDeclining(false)}>Keep it</button>
                <button className="dv-btn sm danger" disabled={!!busy} onClick={() => onAct(job, 'decline')}>Yes, decline</button>
              </div>
            ) : <button className="dv-link danger" onClick={() => setDeclining(true)}>I cannot do this job</button>)}
          </div>
        )}
      </section>
    </div>
  )
}

// ── Documents ─────────────────────────────────────────────────────────
function Documents({ onError, say }: { onError: (err: unknown) => string; say: (text: string, bad?: boolean) => void }) {
  const [docs, setDocs] = useState<Docs | null>(null)
  const [kind, setKind] = useState('pco_licence')
  const [expires, setExpires] = useState('')
  const [picked, setPicked] = useState('')
  const [busy, setBusy] = useState(false)
  const file = useRef<HTMLInputElement>(null)

  const load = useCallback(async () => {
    try {
      setDocs(await call<Docs>('/api/driver/documents/'))
    } catch (err) {
      const message = onError(err)
      if (message) say(message, true)
    }
  }, [onError, say])
  useEffect(() => {
    load()
  }, [load])

  const upload = async (e: FormEvent) => {
    e.preventDefault()
    const chosen = file.current?.files?.[0]
    if (!chosen) {
      say('Choose a photo or PDF first', true)
      return
    }
    const form = new FormData()
    form.set('file', chosen)
    form.set('kind', kind)
    if (expires) form.set('expires_on', expires)
    setBusy(true)
    try {
      await call('/api/driver/documents/', { form })
      say('Document sent to the office')
      setExpires('')
      setPicked('')
      if (file.current) file.current.value = ''
      load()
    } catch (err) {
      const message = onError(err)
      if (message) say(message, true)
    } finally {
      setBusy(false)
    }
  }

  const open = async (doc: Doc) => {
    try {
      const res = await fetch(backendUrl(`/api/driver/documents/${doc.id}/file/`), { headers: { Authorization: `Driver ${readToken()}` } })
      if (!res.ok) throw new Error('The file could not be opened.')
      window.location.assign(URL.createObjectURL(await res.blob()))
    } catch (err) {
      say((err as Error).message, true)
    }
  }

  if (!docs) return <div className="dv-loading"><span className="spinner" /></div>
  const tone = (d: { expires_on: string | null }) => {
    if (!d.expires_on) return ''
    const days = Math.round((new Date(d.expires_on + 'T00:00:00').getTime() - Date.now()) / 86400000)
    return days < 0 ? 'bad' : days <= 30 ? 'warn' : 'ok'
  }

  return (
    <>
      <h2 className="dv-h">My licences</h2>
      <div className="dv-list">
        {docs.licences.map((l) => (
          <div key={l.label} className="dv-list-row static">
            <span className="grow" style={{ minWidth: 0 }}><b>{l.label}</b><span>{l.number || 'Number not on file'}</span></span>
            <span className={`dv-chip ${tone(l)}`}>{l.expires_on ? `to ${date(l.expires_on)}` : 'No date'}</span>
          </div>
        ))}
      </div>

      <h2 className="dv-h">My documents <span>{docs.results.length}</span></h2>
      {docs.results.length === 0 && <div className="dv-empty small"><span>Nothing uploaded yet. Send the office a photo of each document below.</span></div>}
      <div className="dv-list">
        {docs.results.map((d) => (
          <button key={d.id} className="dv-list-row" onClick={() => open(d)}>
            <FileText size={20} />
            <span className="grow" style={{ minWidth: 0 }}><b className="truncate">{d.kind_label}</b><span className="truncate">{d.name}</span></span>
            <span className={`dv-chip ${d.status === 'expired' ? 'bad' : d.status === 'expiring' ? 'warn' : d.status === 'valid' ? 'ok' : ''}`}>
              {d.status === 'no_expiry' ? 'No date' : d.status === 'expired' ? 'Expired' : d.status === 'expiring' ? `${d.days_left} days left` : `to ${date(d.expires_on)}`}
            </span>
          </button>
        ))}
      </div>

      <h2 className="dv-h">Send a document</h2>
      <form className="dv-card" onSubmit={upload}>
        <label className="dv-field">
          <span>What is it?</span>
          <select className="dv-input" value={kind} onChange={(e) => setKind(e.target.value)}>
            {docs.kinds.map((k) => <option key={k.key} value={k.key}>{k.label}</option>)}
          </select>
        </label>
        <label className="dv-field">
          <span>Expiry date (if it has one)</span>
          <input className="dv-input" type="date" value={expires} onChange={(e) => setExpires(e.target.value)} />
        </label>
        <label className="dv-pick">
          <Upload size={20} />
          <span>{picked || 'Take a photo or choose a file'}</span>
          <input ref={file} type="file" accept="image/*,application/pdf" onChange={(e) => setPicked(e.target.files?.[0]?.name ?? '')} />
        </label>
        <button className="dv-btn primary" disabled={busy}>{busy ? 'Sending…' : 'Send to the office'}</button>
      </form>
    </>
  )
}

// ── Profile ───────────────────────────────────────────────────────────
function Profile({ me, busy, onDuty, onSignOut }: { me: Me; busy: boolean; onDuty: (on: boolean) => void; onSignOut: () => void }) {
  const onDutyNow = me.status === 'available' || me.status === 'on_job'
  return (
    <>
      <div className="dv-card dv-profile">
        <div className="dv-avatar">{me.name.split(/\s+/).slice(0, 2).map((p) => p[0]).join('')}</div>
        <div><b>{me.name}</b><span>{me.phone}</span><span>★ {me.rating.toFixed(2)} · {me.languages}</span></div>
      </div>

      <div className="dv-card dv-toggle-row">
        <Power size={22} />
        <div className="grow"><b>{onDutyNow ? 'On duty' : 'Off duty'}</b><span>{me.status === 'on_job' ? 'You are on a job right now.' : onDutyNow ? 'The office can send you jobs.' : 'You will not be sent jobs.'}</span></div>
        <button className={`dv-switch ${onDutyNow ? 'on' : ''}`} role="switch" aria-checked={onDutyNow} aria-label="On duty" disabled={busy || me.status === 'on_job'} onClick={() => onDuty(!onDutyNow)}><i /></button>
      </div>

      <h2 className="dv-h">My vehicle</h2>
      <div className="dv-list">
        <div className="dv-list-row static">
          <span className="grow"><b>{me.vehicle ? me.vehicle.description : 'No vehicle assigned'}</b><span>{me.vehicle ? `${me.vehicle.class_label} · ${me.vehicle.seats} passenger seats` : 'Ask the office to assign one.'}</span></span>
          {me.vehicle && <span className="dv-plate">{me.vehicle.registration}</span>}
        </div>
      </div>

      <InstallHint inside />
      <button className="dv-btn" onClick={onSignOut}><LogOut size={18} /> Sign out</button>
    </>
  )
}

// ── "Add to Home Screen" ──────────────────────────────────────────────
interface InstallEvent extends Event {
  prompt: () => Promise<void>
}

function InstallHint({ inside }: { inside?: boolean }): ReactNode {
  const [prompt, setPrompt] = useState<InstallEvent | null>(null)
  const [hidden, setHidden] = useState(false)
  useEffect(() => {
    const onPrompt = (e: Event) => {
      e.preventDefault()
      setPrompt(e as InstallEvent)
    }
    const onDone = () => setHidden(true)
    window.addEventListener('beforeinstallprompt', onPrompt)
    window.addEventListener('appinstalled', onDone)
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt)
      window.removeEventListener('appinstalled', onDone)
    }
  }, [])
  const standalone = window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true
  if (standalone || hidden) return null
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent)
  return (
    <div className={`dv-install ${inside ? 'inside' : ''}`}>
      <Download size={20} />
      <div className="grow">
        <b>Put this app on your home screen</b>
        {prompt ? <span>One tap, and it opens like any other app.</span>
          : ios ? <span>Tap <Share size={14} style={{ verticalAlign: '-2px' }} /> Share at the bottom of Safari, then “Add to Home Screen”.</span>
            : <span>Open the browser menu (⋮) and choose “Add to Home screen” or “Install app”.</span>}
      </div>
      {prompt && <button className="dv-btn sm primary" onClick={() => prompt.prompt().then(() => setPrompt(null))}>Install</button>}
    </div>
  )
}
