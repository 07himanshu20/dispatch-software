import { useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ArrowDownUp, ArrowRight, ArrowUpRight, Briefcase, CalendarDays, Clock, Luggage, MapPin, Plane, Plus, ShieldCheck, Tag, Users, X } from 'lucide-react'
import { api, SISTER_URL } from '../lib/api'
import { useSession } from '../lib/session'
import type { Meta, Place } from '../lib/types'
import AddressInput from '../components/AddressInput'
import { useLoad } from '../components/ui'
import { LEAD_MINUTES, MAX_STOPS, dayInput, readDraft, saveDraft } from './BookingWizard'

export function Brand({ to = '/' }: { to?: string }) {
  return (
    <Link to={to} className="brand">
      <span className="brand-mark">M</span>
      <span className="name">Meridian<small>Chauffeurs</small></span>
    </Link>
  )
}

const SERVICES = [
  { img: 'airport', tag: 'Most booked', title: 'Airport transfers', text: 'We watch your flight and adjust the pickup. Your chauffeur meets you in arrivals and takes the bags.' },
  { img: 'corporate', tag: 'For teams', title: 'Business travel', text: 'Punctual cars for meetings, roadshows and visiting clients, billed to one monthly account.' },
  { img: 'evening', tag: 'After dark', title: 'Evenings and occasions', text: 'Dinners, theatre and weddings. The car waits nearby and is at the door when you are ready.' },
  { img: 'sunset', tag: 'Flexible', title: 'By the hour', text: 'Keep the same chauffeur for the day and change your plans as often as you need to.' },
]

const STEPS = [
  ['Tell us where and when', 'Pick your addresses from live suggestions. Booking for a guest takes one extra line.'],
  ['Choose the route and the car', 'Every route is drawn on the map with its fixed fare. Pick the one you prefer, then the car.'],
  ['Follow your chauffeur', 'See the car approach in real time, with the driver’s name, number plate and arrival time.'],
]

const FACTS = [
  { icon: Clock, title: 'Open 24 hours', text: 'A dispatch desk every day of the year' },
  { icon: Tag, title: 'Fixed fares', text: 'The price is shown before you book' },
  { icon: Plane, title: 'Flight tracking', text: 'On every airport pickup, at no charge' },
  { icon: ShieldCheck, title: 'Licensed', text: 'Vetted chauffeurs, private hire operator' },
]

const pad = (n: number) => String(n).padStart(2, '0')

/** Scroll back to the booking bar and put the cursor in the pickup box. */
function toForm() {
  window.scrollTo({ top: 0, behavior: 'smooth' })
  window.setTimeout(() => document.querySelector<HTMLInputElement>('.qb .ac input')?.focus({ preventScroll: true }), 350)
}

interface Stop { id: number; place: Place | null }

/** The booking bar under the hero photo. It collects the whole journey and opens the booking steps at the route. */
function QuickBook() {
  const navigate = useNavigate()
  const [draft] = useState(readDraft) // coming back with "Change journey": the bar is filled in again
  const nextId = useRef(0)
  const [pickup, setPickup] = useState<Place | null>(draft?.pickup ?? null)
  const [dropoff, setDropoff] = useState<Place | null>(draft?.dropoff ?? null)
  const [stops, setStops] = useState<Stop[]>(() => (draft?.stops ?? []).map((place) => ({ id: nextId.current++, place })))
  const [start] = useState(() => {
    // default pickup: an hour from now, on the next quarter of an hour
    const d = new Date(Date.now() + 60 * 60 * 1000)
    d.setMinutes(Math.ceil(d.getMinutes() / 15) * 15, 0, 0)
    const kept = draft?.day && new Date(`${draft.day}T${draft.clock || '09:00'}`).getTime() > Date.now() + LEAD_MINUTES * 60 * 1000
    return kept ? { day: draft!.day!, clock: draft!.clock || '09:00' } : { day: dayInput(d), clock: `${pad(d.getHours())}:${pad(d.getMinutes())}` }
  })
  const [day, setDay] = useState(start.day)
  const [clock, setClock] = useState(start.clock)
  const [bad, setBad] = useState<Record<string, boolean>>({})
  const [error, setError] = useState('')
  const today = dayInput(new Date())

  const clear = () => { setBad({}); setError('') }
  const addStop = () => { clear(); setStops((list) => (list.length < MAX_STOPS ? [...list, { id: nextId.current++, place: null }] : list)) }
  const setStop = (id: number, place: Place | null) => { clear(); setStops((list) => list.map((s) => (s.id === id ? { ...s, place } : s))) }
  const removeStop = (id: number) => { clear(); setStops((list) => list.filter((s) => s.id !== id)) }
  const swap = () => { clear(); setPickup(dropoff); setDropoff(pickup) }

  const search = () => {
    const wrong: Record<string, boolean> = {}
    let message = ''
    const when = new Date(`${day}T${clock}`)
    if (!day || !clock || Number.isNaN(when.getTime())) { wrong.when = true; message = 'Choose the pickup date and time.' }
    else if (when.getTime() < Date.now() + LEAD_MINUTES * 60 * 1000) { wrong.when = true; message = `Choose a pickup time at least ${LEAD_MINUTES} minutes from now.` }
    for (const s of stops) if (!s.place) { wrong[`stop-${s.id}`] = true; message = 'Choose each via address from the suggestions, or remove it.' }
    if (!dropoff) { wrong.dropoff = true; message = 'Choose a drop-off address from the suggestions.' }
    if (!pickup) { wrong.pickup = true; message = 'Choose a pickup address from the suggestions.' }
    if (pickup && dropoff && Object.keys(wrong).length > 1) message = 'Please check the boxes marked in red.'
    setBad(wrong)
    setError(message)
    if (message) return
    saveDraft({ pickup, dropoff, stops: stops.map((s) => s.place!), day, clock })
    navigate('/book') // straight to the routes; visitors are asked for an account just before payment
  }

  return (
    <form className={`qb ${stops.length ? 'has-stops' : ''}`} onSubmit={(e) => { e.preventDefault(); search() }} noValidate>
      <div className="qb-top">
        <h2 className="qb-title"><CalendarDays size={17} /> Schedule a ride</h2>
        <button type="button" className="qb-add" onClick={addStop} disabled={stops.length >= MAX_STOPS}><Plus size={15} /> Via address</button>
      </div>
      <div className="qb-row">
        <div className="qb-route">
          <div className={`qb-cell ${bad.pickup ? 'bad' : ''}`}>
            <span className="qb-lab"><i className="qb-dot" />Pickup</span>
            <AddressInput value={pickup} onChange={(p) => { clear(); setPickup(p) }} placeholder="Address, airport or hotel" kind="pickup" />
          </div>
          {stops.length === 0 && (
            <button type="button" className="qb-swap" onClick={swap} aria-label="Swap pickup and drop-off" title="Swap pickup and drop-off"><ArrowDownUp size={15} /></button>
          )}
          {stops.map((s, i) => (
            <div className={`qb-cell via ${bad[`stop-${s.id}`] ? 'bad' : ''}`} key={s.id}>
              <span className="qb-lab"><i className="qb-dot via" />Via {stops.length > 1 ? i + 1 : 'address'}</span>
              <AddressInput value={s.place} onChange={(p) => setStop(s.id, p)} placeholder="A stop on the way" near={pickup} />
              <button type="button" className="qb-x" onClick={() => removeStop(s.id)} aria-label={`Remove via address ${i + 1}`} title="Remove this stop"><X size={14} /></button>
            </div>
          ))}
          <div className={`qb-cell ${bad.dropoff ? 'bad' : ''}`}>
            <span className="qb-lab"><i className="qb-dot drop" />Drop-off</span>
            <AddressInput value={dropoff} onChange={(p) => { clear(); setDropoff(p) }} placeholder="Where to?" kind="dropoff" near={pickup} />
          </div>
        </div>
        <div className="qb-when">
          <label className={`qb-cell ${bad.when ? 'bad' : ''}`}>
            <span className="qb-lab"><CalendarDays size={13} />Date</span>
            <input type="date" min={today} value={day} onChange={(e) => { clear(); setDay(e.target.value) }} />
          </label>
          <label className={`qb-cell ${bad.when ? 'bad' : ''}`}>
            <span className="qb-lab"><Clock size={13} />Time</span>
            <input type="time" step={300} value={clock} onChange={(e) => { clear(); setClock(e.target.value) }} />
          </label>
        </div>
        <button type="submit" className="qb-go">Search ride <ArrowRight size={18} /></button>
      </div>
      {error && <p className="qb-error" role="alert">{error}</p>}
    </form>
  )
}

export default function Home() {
  const { user } = useSession()
  const { data: meta } = useLoad<Meta>(() => api('/api/meta/', { anonymous: true }))
  const [car, setCar] = useState(0)
  const fleet = meta?.vehicle_classes ?? []
  const shown = fleet[Math.min(car, fleet.length - 1)]

  return (
    <div className="home">
      <header className="hero on-dark">
        <img className="hero-photo" src="/img/hero.jpg" alt="" />
        <nav className="home-nav">
          <Brand />
          <div className="links">
            <a href="#services" className="hide-sm">Services</a>
            <a href="#how" className="hide-sm">How it works</a>
            <a href="#fleet" className="hide-sm">Fleet</a>
            {user && <Link to="/app/bookings" className="btn primary">My bookings</Link>}
          </div>
        </nav>
        <div className="hero-body">
          <h1 className="hero-title">Every journey,<br />quietly on time.</h1>
        </div>
      </header>
      <div className="hero-dock"><QuickBook /></div>

      <ul className="facts">
        {FACTS.map((f) => (
          <li key={f.title}><span className="facts-ico"><f.icon size={19} /></span><div><b>{f.title}</b><span>{f.text}</span></div></li>
        ))}
      </ul>

      <section className="home-section" id="services">
        <div className="sec-head">
          <div><p className="eyebrow">Services</p><h2>One standard, whatever the journey.</h2></div>
          <p>Vetted chauffeurs and late-model cars for the airport run, the working day and the evening out.</p>
        </div>
        <div className="svc-grid">
          {SERVICES.map((s) => (
            <button type="button" className="svc" key={s.title} onClick={toForm}>
              <img src={`/img/${s.img}.jpg`} alt="" loading="lazy" />
              <span className="svc-tag">{s.tag}</span>
              <span className="svc-go" aria-hidden="true"><ArrowUpRight size={18} /></span>
              <div className="svc-text">
                <h3>{s.title}</h3>
                <p>{s.text}</p>
              </div>
            </button>
          ))}
        </div>
      </section>

      <section className="how-band on-dark" id="how">
        <div className="how-inner">
          <div className="how-photo">
            <img src="/img/hourly.jpg" alt="A chauffeur at the wheel in the city at dusk" loading="lazy" />
            <div className="how-live" aria-hidden="true">
              <span className="how-live-ico"><MapPin size={16} /></span>
              <div><b>Your chauffeur is 4 minutes away</b><span>Live on the map, with name and number plate</span></div>
            </div>
          </div>
          <div className="how-text">
            <p className="eyebrow">How it works</p>
            <h2>Booked in three short steps.</h2>
            <ol className="how">
              {STEPS.map(([title, text]) => (
                <li key={title}><h3>{title}</h3><p>{text}</p></li>
              ))}
            </ol>
            <p className="how-note">Questions on the day? Ask the assistant in your account: who the driver is, where the car is, when it arrives.</p>
          </div>
        </div>
      </section>

      <section className="home-section" id="fleet">
        <div className="sec-head">
          <div><p className="eyebrow">The fleet</p><h2>Choose the car that fits the day.</h2></div>
          <p>Four classes, all in black, none older than three years.</p>
        </div>
        {shown && (
          <div className="fleet">
            <div className="fleet-tabs" role="tablist" aria-label="Vehicle classes">
              {fleet.map((v, i) => (
                <button type="button" role="tab" aria-selected={v.key === shown.key} key={v.key} className={v.key === shown.key ? 'on' : ''} onClick={() => setCar(i)}>
                  <span className="n">{pad(i + 1)}</span>
                  <span className="t"><b>{v.label}</b><small>{v.example} or similar</small></span>
                  <ArrowRight size={17} />
                </button>
              ))}
            </div>
            <div className="fleet-show" key={shown.key}>
              <img src={`/img/${shown.key}.jpg`} alt={shown.example} />
              <div className="fleet-info">
                <div>
                  <h3>{shown.label}</h3>
                  <p>{shown.example} or similar</p>
                </div>
                <ul className="fleet-specs">
                  <li><Users size={16} /><b>{shown.seats}</b><span>passengers</span></li>
                  <li><Luggage size={16} /><b>{shown.suitcases}</b><span>suitcases</span></li>
                  <li><Briefcase size={16} /><b>{shown.carry_on}</b><span>carry-on</span></li>
                </ul>
                <button type="button" className="btn primary lg" onClick={toForm}>Book this car <ArrowRight size={17} /></button>
              </div>
            </div>
          </div>
        )}
      </section>

      <section className="closing on-dark">
        <div>
          <h2>Ready when you are.</h2>
          <p>Tell us where and when. You will see the fixed fare before you decide.</p>
          <div className="row wrap">
            <button type="button" className="btn primary lg" onClick={toForm}>Book a ride <ArrowRight size={18} /></button>
          </div>
        </div>
      </section>

      <footer className="home-foot on-dark">
        <div className="foot-inner">
          <div className="foot-grid">
            <div>
              <Brand />
              <p className="foot-about">Private hire to every airport, station and address, at any hour.</p>
            </div>
            <div>
              <h4>Travel</h4>
              <a href="#services">Services</a>
              <a href="#fleet">Fleet</a>
              <a href="#how">How it works</a>
            </div>
            <div>
              <h4>Your journeys</h4>
              <a href="#top" onClick={(e) => { e.preventDefault(); toForm() }}>Book a ride</a>
              <Link to={user ? '/app/bookings' : '/login'}>Manage my bookings</Link>
            </div>
            <div>
              <h4>Operators</h4>
              <a href={`${SISTER_URL}/dispatch`}>Dispatch desk</a>
              <a href={`${SISTER_URL}/dispatch/open-api`}>Open API</a>
            </div>
          </div>
          <p className="foot-legal">© {new Date().getFullYear()} Meridian Chauffeurs. Licensed private hire operator.</p>
        </div>
      </footer>
    </div>
  )
}
