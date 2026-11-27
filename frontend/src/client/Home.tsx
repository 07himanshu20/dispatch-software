import { Link } from 'react-router-dom'
import { ArrowRight, Briefcase, Clock, GlassWater, MapPinned, MessageCircle, Plane, ShieldCheck } from 'lucide-react'
import { api, backendUrl } from '../lib/api'
import { useSession } from '../lib/session'
import type { Meta } from '../lib/types'
import { useLoad } from '../components/ui'

export function Brand({ to = '/' }: { to?: string }) {
  return (
    <Link to={to} className="brand">
      <span className="brand-mark">M</span>
      <span className="name">Meridian<small>Chauffeurs</small></span>
    </Link>
  )
}

/** The poster: a chauffeur car under a night skyline, drawn in SVG so it needs no image file. */
function Poster() {
  const windows: [number, number][] = []
  const towers = [[18, 150, 46, 250], [70, 110, 38, 290], [114, 175, 52, 225], [172, 90, 40, 310], [218, 140, 58, 260], [282, 60, 44, 340], [332, 125, 50, 275], [388, 165, 44, 235], [438, 100, 50, 300]]
  towers.forEach(([x, y, w, h], t) => {
    for (let wx = x + 7; wx < x + w - 6; wx += 10) for (let wy = y + 12; wy < y + h - 10; wy += 16) if ((wx * 7 + wy * 13 + t * 5) % 5 < 2) windows.push([wx, wy])
  })
  return (
    <svg viewBox="0 0 500 600" preserveAspectRatio="xMidYMid slice" role="img" aria-label="A chauffeur-driven saloon on a city street at night">
      <defs>
        <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#0b1733" /><stop offset="0.55" stopColor="#1c3468" /><stop offset="1" stopColor="#3a2f55" /></linearGradient>
        <linearGradient id="road" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#141c30" /><stop offset="1" stopColor="#070b16" /></linearGradient>
        <linearGradient id="body" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#2b3550" /><stop offset="0.45" stopColor="#0d1324" /><stop offset="1" stopColor="#05070e" /></linearGradient>
        <radialGradient id="moon" cx="0.5" cy="0.5" r="0.5"><stop offset="0" stopColor="#fff6dd" /><stop offset="1" stopColor="#fff6dd" stopOpacity="0" /></radialGradient>
        <radialGradient id="beam" cx="0" cy="0.5" r="1"><stop offset="0" stopColor="#ffe9a8" stopOpacity="0.85" /><stop offset="1" stopColor="#ffe9a8" stopOpacity="0" /></radialGradient>
      </defs>
      <rect width="500" height="600" fill="url(#sky)" />
      <circle cx="392" cy="92" r="70" fill="url(#moon)" opacity="0.5" />
      <circle cx="392" cy="92" r="24" fill="#fff3d1" />
      {[[40, 50], [110, 30], [190, 62], [250, 24], [300, 80], [460, 40], [80, 96], [150, 20]].map(([x, y], i) => <circle key={i} cx={x} cy={y} r="1.2" fill="#fff" opacity="0.7" />)}
      {towers.map(([x, y, w, h], i) => <rect key={i} x={x} y={y} width={w} height={h} fill={i % 2 ? '#0e1a38' : '#122147'} />)}
      {windows.map(([x, y], i) => <rect key={i} x={x} y={y} width="4" height="7" fill="#ffd98a" opacity={0.35 + ((i * 37) % 50) / 100} />)}
      <rect x="302" y="36" width="4" height="26" fill="#122147" />
      <circle cx="304" cy="34" r="2.5" fill="#ff5d5d" />
      <rect y="400" width="500" height="200" fill="url(#road)" />
      <rect y="398" width="500" height="3" fill="#2a3552" />
      {[0, 1, 2, 3, 4].map((i) => <rect key={i} x={20 + i * 110} y="520" width="60" height="5" rx="2" fill="#c8a45a" opacity="0.55" />)}
      <ellipse cx="250" cy="492" rx="190" ry="14" fill="#000" opacity="0.55" />
      <path d="M418 452 h70 v40 h-70z" fill="url(#beam)" opacity="0.5" />
      {/* saloon */}
      <path d="M62 470 C62 448 78 440 104 436 L150 430 C176 404 206 392 252 392 L300 392 C336 392 362 408 386 432 L420 438 C438 442 446 452 446 468 L446 478 C446 484 442 488 436 488 L72 488 C66 488 62 484 62 478 Z" fill="url(#body)" />
      <path d="M168 430 C188 410 212 402 250 402 L262 402 L262 430 Z" fill="#7fa4d8" opacity="0.5" />
      <path d="M272 402 L298 402 C328 402 348 414 366 430 L272 430 Z" fill="#7fa4d8" opacity="0.5" />
      <path d="M104 436 L150 430 L386 432 L420 438" stroke="#55627f" strokeWidth="1.5" fill="none" />
      <rect x="264" y="402" width="6" height="84" fill="#05070e" opacity="0.6" />
      <rect x="60" y="474" width="388" height="3" fill="#c8a45a" opacity="0.5" />
      <rect x="424" y="446" width="20" height="9" rx="3" fill="#fff1c2" />
      <rect x="62" y="448" width="14" height="8" rx="3" fill="#ff4a4a" />
      {[136, 372].map((cx) => (
        <g key={cx}>
          <circle cx={cx} cy="486" r="30" fill="#05070e" />
          <circle cx={cx} cy="486" r="19" fill="#1b2440" stroke="#8a94a8" strokeWidth="2" />
          <circle cx={cx} cy="486" r="6" fill="#c8a45a" />
          {[0, 60, 120].map((a) => <rect key={a} x={cx - 1} y="468" width="2" height="36" fill="#8a94a8" transform={`rotate(${a} ${cx} 486)`} />)}
        </g>
      ))}
      <rect width="500" height="600" fill="url(#sky)" opacity="0.12" />
    </svg>
  )
}

const SERVICES = [
  { icon: Plane, title: 'Airport transfers', text: 'Flight-tracked pickups at every London airport, with a chauffeur waiting in arrivals and time to spare.' },
  { icon: Briefcase, title: 'Corporate travel', text: 'Discreet, punctual cars for board meetings, roadshows and client hospitality, on one monthly account.' },
  { icon: GlassWater, title: 'Events & occasions', text: 'Weddings, premieres and evenings out, with the car prepared exactly as you like it.' },
  { icon: Clock, title: 'By the hour', text: 'Keep a chauffeur at your disposal for the day and change your plans as often as you need.' },
]

export default function Home() {
  const { user } = useSession()
  const { data: meta } = useLoad<Meta>(() => api('/api/meta/', { anonymous: true }))
  const bookTo = user ? '/app/new' : '/signup'

  return (
    <div className="home">
      <header className="home-hero on-dark">
        <nav className="home-nav">
          <Brand />
          <div className="links">
            <a href="#services" className="hide-sm">Services</a>
            <a href="#fleet" className="hide-sm">Fleet</a>
            <a href="#how" className="hide-sm">How it works</a>
            {user ? (
              <Link to="/app/new" className="btn primary">Open my portal</Link>
            ) : (
              <>
                <Link to="/login" className="btn ghost">Log in</Link>
                <Link to="/signup" className="btn primary">Sign up</Link>
              </>
            )}
          </div>
        </nav>
        <div className="hero-grid">
          <div>
            <div className="banner"><b>MERIDIAN</b> London's private chauffeur service · available 24/7</div>
            <h1 className="hero-title">Every journey, <em>quietly</em> exceptional.</h1>
            <p className="hero-copy">
              A professional chauffeur, an immaculate car and a route planned around you. Book in under a minute,
              choose the way you want to travel, and follow your car live from door to door.
            </p>
            <div className="hero-cta">
              {user ? (
                <Link to="/app/new" className="btn primary lg">Book a ride <ArrowRight size={18} /></Link>
              ) : (
                <>
                  <Link to="/login" className="btn primary lg">Log in to book <ArrowRight size={18} /></Link>
                  <Link to="/signup" className="btn outline lg">Create an account</Link>
                </>
              )}
            </div>
            <div className="hero-stats">
              <div><b>24/7</b><span>dispatch desk</span></div>
              <div><b>4.8 / 5</b><span>average chauffeur rating</span></div>
              <div><b>4 classes</b><span>from saloon to seven-seat MPV</span></div>
            </div>
          </div>
          <div className="poster">
            <Poster />
            <div className="poster-cap">
              <div>
                <div className="s">Chauffeured cars</div>
                <div className="t">Your car is waiting.</div>
              </div>
              <div className="poster-tag"><b>Live tracking</b>from pickup to drop-off</div>
            </div>
          </div>
        </div>
      </header>

      <section className="home-section" id="services">
        <div className="eyebrow">Chauffeured car services</div>
        <h2>One standard, whatever the occasion.</h2>
        <p className="lede">Licensed, vetted chauffeurs and late-model executive vehicles, with fixed fares shown before you book.</p>
        <div className="grid c4" style={{ marginTop: 32 }}>
          {SERVICES.map((s) => (
            <div className="svc" key={s.title}>
              <div className="svc-icon"><s.icon size={20} /></div>
              <h3>{s.title}</h3>
              <p>{s.text}</p>
            </div>
          ))}
        </div>
      </section>

      <div className="band">
        <section className="home-section" id="how">
          <div className="eyebrow">How it works</div>
          <h2>Booked in three steps.</h2>
          <div className="grid c3 steps" style={{ marginTop: 32 }}>
            <div className="step"><h3>Tell us where and when</h3><p className="muted">Pick addresses from live suggestions, add guests, pets and the amenities you want in the car.</p></div>
            <div className="step"><h3>Choose your route</h3><p className="muted">See every route on the map, or simply write “via Hammersmith” and we will plan it your way.</p></div>
            <div className="step"><h3>Follow your car live</h3><p className="muted">Watch your chauffeur approach in real time and ask our assistant anything about your ride.</p></div>
          </div>
          <div className="grid c3" style={{ marginTop: 40 }}>
            <div className="row top"><MapPinned size={22} color="var(--accent)" /><div><h3>Real-time tracking</h3><p className="muted">Your car on the map, with a live arrival time.</p></div></div>
            <div className="row top"><MessageCircle size={22} color="var(--accent)" /><div><h3>AI concierge</h3><p className="muted">Who is my driver? Where is my car? Just ask.</p></div></div>
            <div className="row top"><ShieldCheck size={22} color="var(--accent)" /><div><h3>Licensed and insured</h3><p className="muted">Every chauffeur and vehicle fully licensed for private hire.</p></div></div>
          </div>
        </section>
      </div>

      <section className="home-section" id="fleet">
        <div className="eyebrow">The fleet</div>
        <h2>The right car for every party.</h2>
        <div className="grid c4" style={{ marginTop: 32 }}>
          {(meta?.vehicle_classes ?? []).map((v) => (
            <div className="fleet-card" key={v.key}>
              <h3>{v.label}</h3>
              <p className="muted">{v.example}</p>
              <p className="seats" style={{ marginTop: 12 }}>Up to {v.seats} guests</p>
            </div>
          ))}
        </div>
        <div className="cta-band" style={{ marginTop: 48 }}>
          <div>
            <h2>Ready when you are.</h2>
            <p style={{ opacity: 0.75, marginTop: 6 }}>Log in or create an account to book your first journey.</p>
          </div>
          <div className="row wrap">
            {!user && <Link to="/login" className="btn lg">Log in</Link>}
            <Link to={bookTo} className="btn primary lg">{user ? 'Book a ride' : 'Sign up'} <ArrowRight size={18} /></Link>
          </div>
        </div>
      </section>

      <footer className="home-foot">
        <span>© {new Date().getFullYear()} Meridian Chauffeurs. Licensed private hire operator.</span>
        <span className="row" style={{ gap: 18 }}>
          <Link to="/dispatch">Dispatch desk login</Link>
          <a href={backendUrl('/api/docs/')} target="_blank" rel="noreferrer">Open API</a>
        </span>
      </footer>
    </div>
  )
}
