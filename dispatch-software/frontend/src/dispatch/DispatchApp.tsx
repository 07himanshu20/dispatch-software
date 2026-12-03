/* Dispatch dashboard: staff sign-in, navy sidebar + top bar layout, and the route table. */
import { useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { Link, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import {
  CalendarDays,
  Banknote, Bell, CalendarPlus, CarFront, CheckCheck, ChevronDown, ClipboardList, ExternalLink, Handshake, Inbox, KeyRound,
  LayoutDashboard, LifeBuoy, Lock, LogOut, Mail, MapPin, Menu, MessageCircle, Network, RefreshCw, Search, Share2, ShieldCheck, Smartphone, Users, X,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { Field, Spinner, StatusPill, useClickOutside } from '../components/ui'
import { api, backendUrl, SISTER_URL } from '../lib/api'
import type { Session } from '../lib/api'
import { humanize, initials, relative, shortAddress } from '../lib/format'
import { useSession } from '../lib/session'
import type { User } from '../lib/types'
import { LiveProvider, useLive } from './live'
import { ALL_SCREENS, NAV } from './nav'
import type { NavEntry } from './nav'
import { ROUTES } from './routes'
import './dispatch.css'
import './inbox.css'

const ICONS: Record<string, LucideIcon> = {
  LayoutDashboard, ClipboardList, MapPin, CalendarPlus, CheckCheck, Share2, Users, CarFront, Handshake, Network,
  Banknote, ShieldCheck, KeyRound, LifeBuoy, Inbox,
}

const isStaff = (user: User | null) => !!user && (user.role === 'dispatcher' || user.role === 'admin')

export default function DispatchApp() {
  const { user } = useSession()
  const staff = isStaff(user)
  return (
    <Routes>
      <Route path="login" element={staff ? <Navigate to="/dispatch" replace /> : <Login />} />
      <Route path="*" element={staff ? <Shell /> : <Navigate to="/dispatch/login" replace />} />
    </Routes>
  )
}

function BrandMark({ size = 36 }: { size?: number }) {
  return (
    <span className="dx-mark" style={{ width: size, height: size }} aria-hidden>
      <svg viewBox="0 0 32 32" width={size * 0.62} height={size * 0.62}><path d="M5 23V9h3.4l7.6 9.6L23.6 9H27v14h-3.3v-8.4L16 24l-7.7-9.4V23z" fill="currentColor" /></svg>
      <i />
    </span>
  )
}

// ── Sign-in ───────────────────────────────────────────────────────────
function Login() {
  const { signIn } = useSession()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [answer, setAnswer] = useState('')
  const [captcha, setCaptcha] = useState<{ id: string; svg: string } | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const loadCaptcha = async () => {
    setAnswer('')
    try {
      setCaptcha(await api<{ id: string; svg: string }>('/api/auth/captcha/', { anonymous: true }))
    } catch (err) {
      setCaptcha(null)
      setError((err as Error).message)
    }
  }
  useEffect(() => {
    loadCaptcha()
  }, [])

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      const session = await api<Session>('/api/auth/login/', {
        anonymous: true,
        body: { email, password, captcha_id: captcha?.id, captcha_answer: answer, portal: 'dispatch' },
      })
      signIn(session)
    } catch (err) {
      setError((err as Error).message)
      loadCaptcha()
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="dx-login">
      <div className="dx-login-side">
        <div className="row" style={{ gap: 12 }}>
          <BrandMark size={42} />
          <div>
            <div className="dx-login-brand">Meridian <span>Dispatch</span></div>
            <div className="dx-login-sub">Operations control</div>
          </div>
        </div>
        <div>
          <h1 className="dx-login-title">Every booking, driver and journey on one screen.</h1>
          <ul className="dx-login-points">
            <li>Bookings from the client portal appear the moment they are made</li>
            <li>Allocate the nearest chauffeur in one click and follow the car live</li>
            <li>WhatsApp and email requests become bookings in one click</li>
          </ul>
        </div>
        <div className="dx-login-foot">Authorised staff only · All activity is logged</div>
      </div>
      <div className="dx-login-main">
        <form className="dx-login-card" onSubmit={submit}>
          <div>
            <div className="section-label">Dispatch desk</div>
            <h2 style={{ fontSize: 22, marginTop: 4 }}>Sign in</h2>
          </div>
          {error && <div className="alert bad" role="alert">{error}</div>}
          <Field label="Work email">
            <div className="dx-input-icon">
              <Mail size={16} />
              <input className="input" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@company.com" />
            </div>
          </Field>
          <Field label="Password">
            <div className="dx-input-icon">
              <Lock size={16} />
              <input className="input" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" />
            </div>
          </Field>
          <Field label="Security check" hint="Type the characters shown. Letters are not case-sensitive.">
            <div className="row">
              <div className="dx-captcha">
                {captcha ? <img alt="Captcha" src={`data:image/svg+xml;utf8,${encodeURIComponent(captcha.svg)}`} width={170} height={56} /> : <Spinner />}
              </div>
              <button type="button" className="btn icon" onClick={loadCaptcha} aria-label="New captcha" title="New captcha"><RefreshCw size={16} /></button>
              <input className="input grow" required value={answer} onChange={(e) => setAnswer(e.target.value)} placeholder="Characters" autoComplete="off"
                style={{ textTransform: 'uppercase', letterSpacing: '0.12em' }} maxLength={5} />
            </div>
          </Field>
          <button className="btn primary lg block" disabled={busy || !captcha}>{busy && <Spinner />} Sign in to dispatch</button>
          <div className="dx-demo">
            <span className="section-label">Demo login</span>
            <button type="button" className="link" onClick={() => {
              setEmail('ops@meridian.test')
              setPassword('Dispatch@12345')
            }}>ops@meridian.test / Dispatch@12345</button>
          </div>
          <a href={SISTER_URL || '/'} className="small muted" style={{ textAlign: 'center' }}>← Back to the client booking portal</a>
        </form>
      </div>
    </div>
  )
}

// ── Layout ────────────────────────────────────────────────────────────
function Shell() {
  return (
    <LiveProvider>
      <Layout />
    </LiveProvider>
  )
}

function useRelPath() {
  const { pathname } = useLocation()
  return pathname.replace(/^\/dispatch\/?/, '').replace(/\/$/, '')
}

function Layout() {
  const [menu, setMenu] = useState(false)
  const rel = useRelPath()
  const main = useRef<HTMLElement>(null)
  useEffect(() => {
    setMenu(false)
    main.current?.scrollTo({ top: 0 })
  }, [rel])
  const fullBleed = rel === 'map'

  return (
    <div className={`dx ${menu ? 'menu-open' : ''}`}>
      <Sidebar rel={rel} onClose={() => setMenu(false)} />
      {menu && <div className="dx-scrim" onClick={() => setMenu(false)} />}
      <div className="dx-body">
        <TopBar onMenu={() => setMenu(true)} />
        <main ref={main} className={`dx-main ${fullBleed ? 'bleed' : ''}`}>
          <Routes>
            {ROUTES.map((r) => (r.path === '' ? <Route key="index" index element={r.element} /> : <Route key={r.path} path={r.path} element={r.element} />))}
            {NAV.flatMap((s) => s.entries).filter((e) => e.children?.length).map((e) => (
              <Route key={`group-${e.path}`} path={e.path} element={<Navigate to={`/dispatch/${e.children![0].path}`} replace />} />
            ))}
            <Route path="*" element={<Navigate to="/dispatch" replace />} />
          </Routes>
        </main>
      </div>
    </div>
  )
}

function Sidebar({ rel, onClose }: { rel: string; onClose: () => void }) {
  const { drivers, connected, inboxUnread } = useLive()
  const [open, setOpen] = useState<Record<string, boolean>>({})
  const [more, setMore] = useState(false)
  const inSection = (section: (typeof NAV)[number]) => section.entries.some((e) => e.path === rel || e.children?.some((c) => c.path === rel))
  const activeGroup = useMemo(
    () => NAV.flatMap((s) => s.entries).find((e) => e.children?.some((c) => c.path === rel))?.path,
    [rel],
  )
  useEffect(() => {
    if (activeGroup) setOpen((o) => (o[activeGroup] ? o : { ...o, [activeGroup]: true }))
  }, [activeGroup])
  const onRoad = drivers.filter((d) => d.status === 'on_job').length
  const available = drivers.filter((d) => d.status === 'available').length

  const entry = (e: NavEntry) => {
    const Icon = ICONS[e.icon] ?? LayoutDashboard
    if (!e.children) {
      return (
        <Link key={e.path} to={`/dispatch/${e.path}`} className={`dx-nav-item ${rel === e.path ? 'active' : ''}`}>
          <Icon size={18} /> <span className="grow">{e.label}</span>
          {e.path === 'inbox' && inboxUnread > 0 && <span className="dx-nav-count">{inboxUnread > 99 ? '99+' : inboxUnread}</span>}
        </Link>
      )
    }
    const isOpen = !!open[e.path]
    return (
      <div key={e.path} className={`dx-nav-group ${isOpen ? 'open' : ''}`}>
        <button type="button" className={`dx-nav-item ${activeGroup === e.path ? 'parent-active' : ''}`} aria-expanded={isOpen}
          onClick={() => setOpen((o) => ({ ...o, [e.path]: !o[e.path] }))}>
          <Icon size={18} /> <span className="grow">{e.label}</span> <ChevronDown size={15} className="dx-nav-chev" />
        </button>
        {isOpen && (
          <div className="dx-nav-sub">
            {e.children.map((c) => (
              <Link key={c.path} to={`/dispatch/${c.path}`} className={`dx-nav-leaf ${rel === c.path ? 'active' : ''}`}>{c.label}</Link>
            ))}
          </div>
        )}
      </div>
    )
  }

  return (
    <aside className="dx-side">
      <div className="dx-side-head">
        <Link to="/dispatch" className="row" style={{ gap: 10 }}>
          <BrandMark />
          <span className="dx-brand">Meridian<span>Dispatch</span></span>
        </Link>
        <button className="dx-side-close" onClick={onClose} aria-label="Close menu"><X size={18} /></button>
      </div>
      <Link to="/dispatch/map" className="dx-fleet-card">
        <div className="row between">
          <span className="strong">Live fleet</span>
          <span className={`dx-live ${connected ? 'on' : ''}`}>{connected ? 'Live' : 'Reconnecting'}</span>
        </div>
        <div className="dx-fleet-sub">{available} available · {onRoad} on a job</div>
        <div className="dx-fleet-bar"><span style={{ width: `${drivers.length ? (onRoad / drivers.length) * 100 : 0}%` }} /></div>
        <div className="dx-fleet-foot">{drivers.length} chauffeurs tracked</div>
      </Link>
      <nav className="dx-nav">
        {NAV.map((section) => {
          if (!section.collapsed) {
            return (
              <div key={section.title}>
                <div className="dx-nav-label">{section.title}</div>
                {section.entries.map(entry)}
              </div>
            )
          }
          const shown = more || inSection(section)
          return (
            <div key={section.title} className={`dx-nav-more ${shown ? 'open' : ''}`}>
              <button type="button" className="dx-nav-label dx-nav-toggle" aria-expanded={shown} onClick={() => setMore(!shown)}>
                <span className="grow">{section.title}</span>
                <span className="dx-nav-toggle-n">{section.entries.length}</span>
                <ChevronDown size={14} className="dx-nav-chev" />
              </button>
              {shown && section.entries.map(entry)}
            </div>
          )
        })}
      </nav>
    </aside>
  )
}

function TopBar({ onMenu }: { onMenu: () => void }) {
  const { user, signOut } = useSession()
  const navigate = useNavigate()
  const { events, inboxUnread, inboxArrivals } = useLive()

  // Screen search
  const [query, setQuery] = useState('')
  const [searchOpen, setSearchOpen] = useState(false)
  const [active, setActive] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  const searchRef = useClickOutside<HTMLDivElement>(() => setSearchOpen(false))
  const results = useMemo(() => {
    const q = query.trim().toLowerCase()
    const list = q ? ALL_SCREENS.filter((s) => s.label.toLowerCase().includes(q) || s.path.includes(q)) : ALL_SCREENS
    return list.slice(0, 9)
  }, [query])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement
      if (e.key === '/' && !['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) && !el.isContentEditable) {
        e.preventDefault()
        input.current?.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  const go = (path: string) => {
    navigate(`/dispatch/${path}`)
    setQuery('')
    setSearchOpen(false)
    input.current?.blur()
  }

  // Notifications
  const [bellOpen, setBellOpen] = useState(false)
  const [seen, setSeen] = useState(0)
  const bellRef = useClickOutside<HTMLDivElement>(() => setBellOpen(false))
  const unread = events.filter((e) => e.id > seen).length + inboxUnread

  // User menu
  const [userOpen, setUserOpen] = useState(false)
  const userRef = useClickOutside<HTMLDivElement>(() => setUserOpen(false))

  // The date in the top bar opens a calendar. Picking a day lists that day's pickups, every status.
  const dateInput = useRef<HTMLInputElement>(null)
  const location = useLocation()
  const goTo = useNavigate()
  const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  const todayIso = isoDay(new Date())
  const urlQuery = new URLSearchParams(location.search)
  const pickedIso = location.pathname.endsWith('/bookings') && ['day', 'today'].includes(urlQuery.get('when') ?? '') ? (urlQuery.get('date_from') || todayIso) : todayIso
  const shownDate = new Date(pickedIso + 'T00:00:00').toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' })
  const openCalendar = () => {
    const input = dateInput.current
    if (!input) return
    if (typeof input.showPicker === 'function') input.showPicker()
    else input.focus()
  }
  const pickDay = (iso: string) => {
    if (!iso) return
    goTo(`/dispatch/bookings?when=${iso === todayIso ? 'today' : 'day'}&date_from=${iso}&date_to=${iso}`)
  }

  return (
    <header className="dx-top">
      <button className="btn ghost icon dx-menu-btn" onClick={onMenu} aria-label="Open menu"><Menu size={18} /></button>
      <div className="dx-search" ref={searchRef}>
        <Search size={16} />
        <input ref={input} value={query} placeholder="Search screens — bookings, invoices, complaints…" aria-label="Search screens"
          onFocus={() => setSearchOpen(true)}
          onChange={(e) => {
            setQuery(e.target.value)
            setActive(0)
            setSearchOpen(true)
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault()
              setActive((i) => Math.min(results.length - 1, i + 1))
            } else if (e.key === 'ArrowUp') {
              e.preventDefault()
              setActive((i) => Math.max(0, i - 1))
            } else if (e.key === 'Enter' && results[active]) go(results[active].path)
            else if (e.key === 'Escape') {
              setSearchOpen(false)
              input.current?.blur()
            }
          }} />
        <kbd>/</kbd>
        {searchOpen && (
          <div className="dx-menu fill">
            <div className="dx-menu-title">{query ? 'Matching screens' : 'Jump to a screen'}</div>
            {results.length === 0 && <div className="dx-menu-note">No screen matches “{query}”.</div>}
            {results.map((r, i) => (
              <button key={r.path} className={`dx-menu-item ${i === active ? 'active' : ''}`} onMouseEnter={() => setActive(i)} onClick={() => go(r.path)}>
                <span className="grow">{r.label}</span>
                <span className="small faint mono">/{r.path}</span>
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="grow" />
      <button type="button" className="dx-date" onClick={openCalendar} aria-label={`${shownDate}. Choose a date to see its bookings`} title="Choose a date to see its bookings">
        <CalendarDays size={16} />
        {shownDate}
        <input ref={dateInput} type="date" value={pickedIso} onChange={(e) => pickDay(e.target.value)} tabIndex={-1} aria-hidden />
      </button>
      <div className="dx-pop" ref={bellRef}>
        <button className="dx-bell" aria-label={`Notifications, ${unread} unread`} aria-expanded={bellOpen}
          onClick={() => {
            setBellOpen((v) => !v)
            setSeen(events[0]?.id ?? seen)
          }}>
          <Bell size={18} />
          {unread > 0 && <span className="dx-badge">{unread > 9 ? '9+' : unread}</span>}
        </button>
        {bellOpen && (
          <div className="dx-menu right wide">
            {inboxUnread > 0 && (
              <>
                <div className="dx-menu-title">WhatsApp &amp; email · {inboxUnread} to review</div>
                {inboxArrivals.filter((m) => m.status === 'new').slice(0, 3).map((m) => (
                  <button key={`m${m.id}`} className="dx-menu-item"
                    onClick={() => {
                      setBellOpen(false)
                      navigate(`/dispatch/inbox?m=${m.id}`)
                    }}>
                    <span className={`ib-chan ${m.channel}`}>{m.channel === 'email' ? <Mail size={14} /> : <MessageCircle size={14} />}</span>
                    <span className="grow" style={{ minWidth: 0 }}>
                      <span className="strong truncate" style={{ display: 'block' }}>{m.sender_name || m.sender_contact || 'Unknown sender'}</span>
                      <span className="small muted truncate" style={{ display: 'block' }}>{m.preview}</span>
                    </span>
                    <span className="small faint nowrap">{relative(m.received_at)}</span>
                  </button>
                ))}
                <Link to="/dispatch/inbox" className="kpi-link" onClick={() => setBellOpen(false)}>Open the inbox</Link>
              </>
            )}
            <div className="dx-menu-title">Live booking activity</div>
            {events.length === 0 && <div className="dx-menu-note">No activity yet in this session. New bookings and status changes appear here as they happen.</div>}
            {events.map((e) => (
              <button key={e.id} className="dx-menu-item"
                onClick={() => {
                  setBellOpen(false)
                  navigate(`/dispatch/${['completed', 'cancelled'].includes(e.booking.status) ? 'cleared' : 'bookings'}?ref=${e.booking.reference}`)
                }}>
                <span className="grow" style={{ minWidth: 0 }}>
                  <span className="row" style={{ gap: 6 }}>
                    <span className="strong mono">{e.booking.reference}</span>
                    <StatusPill status={e.booking.status} label={e.event === 'created' ? 'New booking' : e.booking.status_label} />
                  </span>
                  <span className="small muted truncate" style={{ display: 'block' }}>
                    {e.booking.passenger_name} · {shortAddress(e.booking.pickup_address)} → {shortAddress(e.booking.dropoff_address)}
                  </span>
                </span>
                <span className="small faint nowrap">{relative(new Date(e.at).toISOString())}</span>
              </button>
            ))}
            <Link to="/dispatch/bookings" className="kpi-link" onClick={() => setBellOpen(false)}>Open live bookings</Link>
          </div>
        )}
      </div>
      {user && (
        <div className="dx-pop" ref={userRef}>
          <button className="dx-user" onClick={() => setUserOpen((v) => !v)} aria-expanded={userOpen}>
            <span className="dx-avatar">{initials(user.name)}</span>
            <span className="dx-user-text">
              <span className="strong truncate">{user.name}</span>
              <span className="small muted">{user.role === 'admin' ? 'Administrator' : 'Dispatcher'}</span>
            </span>
            <span className="dx-role">{humanize(user.role).toUpperCase()}</span>
            <ChevronDown size={15} className="faint" />
          </button>
          {userOpen && (
            <div className="dx-menu right">
              <div className="dx-menu-title">{user.email}</div>
              <a className="dx-menu-item" href={SISTER_URL || '/'} target="_blank" rel="noreferrer"><ExternalLink size={15} /> Client portal</a>
              <a className="dx-menu-item" href="/driver" target="_blank" rel="noreferrer"><Smartphone size={15} /> Driver phone app</a>
              <a className="dx-menu-item" href={backendUrl('/api/docs/')} target="_blank" rel="noreferrer"><KeyRound size={15} /> Open API documentation</a>
              <button className="dx-menu-item" onClick={() => signOut()}><LogOut size={15} /> Sign out</button>
            </div>
          )}
        </div>
      )}
    </header>
  )
}
