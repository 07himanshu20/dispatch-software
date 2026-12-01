import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ArrowRight, Briefcase, CalendarDays, Clock, Luggage, Users } from 'lucide-react'
import { api, SISTER_URL } from '../lib/api'
import { useSession } from '../lib/session'
import type { Meta, Place } from '../lib/types'
import AddressInput from '../components/AddressInput'
import { useLoad } from '../components/ui'
import { saveDraft } from './BookingWizard'

export function Brand({ to = '/' }: { to?: string }) {
  return (
    <Link to={to} className="brand">
      <span className="brand-mark">M</span>
      <span className="name">Meridian<small>Chauffeurs</small></span>
    </Link>
  )
}

const SERVICES = [
  { img: 'airport', title: 'Airport transfers', text: 'We watch your flight and adjust the pickup. Your chauffeur meets you in arrivals and takes the bags.' },
  { img: 'corporate', title: 'Business travel', text: 'Punctual cars for meetings, roadshows and visiting clients, billed to one monthly account.' },
  { img: 'evening', title: 'Evenings and occasions', text: 'Dinners, theatre and weddings. The car waits nearby and is at the door when you are ready.' },
  { img: 'sunset', title: 'By the hour', text: 'Keep the same chauffeur for the day and change your plans as often as you need to.' },
]

const STEPS = [
  ['Tell us where and when', 'Pick your addresses from live suggestions. Booking for a guest takes one extra line.'],
  ['Choose the route and the car', 'Every route is drawn on the map with its fixed fare. Pick the one you prefer, then the car.'],
  ['Follow your chauffeur', 'See the car approach in real time, with the driver’s name, number plate and arrival time.'],
]

const pad = (n: number) => String(n).padStart(2, '0')

/** The booking box in the hero. It collects the journey and hands it to the booking steps. */
function QuickBook() {
  const navigate = useNavigate()
  const [pickup, setPickup] = useState<Place | null>(null)
  const [dropoff, setDropoff] = useState<Place | null>(null)
  const [day, setDay] = useState('')
  const [clock, setClock] = useState('')
  const now = new Date()
  const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`

  const search = () => {
    saveDraft({ pickup, dropoff, day: day || undefined, clock: day ? clock || '09:00' : undefined })
    navigate('/book') // visitors book first and are asked for an account just before payment
  }

  return (
    <form className="qb" onSubmit={(e) => { e.preventDefault(); search() }}>
      <h2>Book a journey</h2>
      <div className="field">
        <label>Pickup</label>
        <AddressInput value={pickup} onChange={setPickup} placeholder="Address, airport or hotel" kind="pickup" />
      </div>
      <div className="field">
        <label>Drop-off</label>
        <AddressInput value={dropoff} onChange={setDropoff} placeholder="Address, airport or hotel" kind="dropoff" near={pickup} />
      </div>
      <div className="qb-when">
        <div className="field">
          <label htmlFor="qb-day">Date</label>
          <div className="qb-ico"><CalendarDays size={16} /><input id="qb-day" className="input" type="date" min={today} value={day} onChange={(e) => setDay(e.target.value)} /></div>
        </div>
        <div className="field">
          <label htmlFor="qb-clock">Time</label>
          <div className="qb-ico"><Clock size={16} /><input id="qb-clock" className="input" type="time" step={300} value={clock} onChange={(e) => setClock(e.target.value)} /></div>
        </div>
      </div>
      <button type="submit" className="qb-go">Search ride <ArrowRight size={17} /></button>
      <p className="qb-note">Leave the date empty to travel as soon as possible. The fare is fixed and shown before you pay.</p>
    </form>
  )
}

export default function Home() {
  const { user } = useSession()
  const { data: meta } = useLoad<Meta>(() => api('/api/meta/', { anonymous: true }))

  return (
    <div className="home">
      <header className="hero on-dark">
        <nav className="home-nav">
          <Brand />
          <div className="links">
            <a href="#services" className="hide-sm">Services</a>
            <a href="#fleet" className="hide-sm">Fleet</a>
            <a href="#how" className="hide-sm">How it works</a>
            {user && <Link to="/app/bookings" className="btn primary">My bookings</Link>}
          </div>
        </nav>
        <div className="hero-grid">
          <div className="hero-text">
            <p className="hero-kicker">Private chauffeur service</p>
            <h1 className="hero-title">Every journey, quietly on time.</h1>
            <p className="hero-copy">
              A licensed chauffeur, a spotless car and a fare agreed before you set off.
              Book in a minute and follow your car on the map from door to door.
            </p>
          </div>
          <QuickBook />
        </div>
        <ul className="hero-facts">
          <li><b>24 hours</b><span>dispatch desk, every day</span></li>
          <li><b>Fixed fares</b><span>shown before you book</span></li>
          <li><b>Flight tracking</b><span>on every airport pickup</span></li>
          <li><b>Licensed</b><span>private hire operator</span></li>
        </ul>
      </header>

      <section className="home-section" id="services">
        <div className="sec-head">
          <h2>One standard, whatever the journey.</h2>
          <p>Vetted chauffeurs and late-model cars for the airport run, the working day and the evening out.</p>
        </div>
        <div className="svc-grid">
          {SERVICES.map((s) => (
            <article className="svc" key={s.title}>
              <img src={`/img/${s.img}.jpg`} alt="" loading="lazy" />
              <div className="svc-text">
                <h3>{s.title}</h3>
                <p>{s.text}</p>
              </div>
            </article>
          ))}
        </div>
      </section>

      <section className="split" id="how">
        <img src="/img/hourly.jpg" alt="A chauffeur at the wheel in the city at dusk" loading="lazy" />
        <div className="split-text">
          <h2>Booked in three short steps.</h2>
          <ol className="how">
            {STEPS.map(([title, text]) => (
              <li key={title}><h3>{title}</h3><p>{text}</p></li>
            ))}
          </ol>
          <p className="split-note">Questions on the day? Ask the assistant in your account: who the driver is, where the car is, when it arrives.</p>
        </div>
      </section>

      <section className="home-section" id="fleet">
        <div className="sec-head">
          <h2>The fleet.</h2>
          <p>Four classes, all in black, none older than three years.</p>
        </div>
        <div className="fleet-grid">
          {(meta?.vehicle_classes ?? []).map((v) => (
            <article className="fleet-card" key={v.key}>
              <img src={`/img/${v.key}.jpg`} alt={v.example} loading="lazy" />
              <h3>{v.label}</h3>
              <p className="eg">{v.example} or similar</p>
              <p className="specs">
                <span><Users size={14} /> {v.seats}</span>
                <span><Luggage size={14} /> {v.suitcases}</span>
                <span><Briefcase size={14} /> {v.carry_on}</span>
              </p>
            </article>
          ))}
        </div>
      </section>

      <section className="closing on-dark">
        <div>
          <h2>Ready when you are.</h2>
          <p>Tell us where and when. You will see the fixed fare before you decide.</p>
          <div className="row wrap">
            <Link to="/book" className="btn primary lg">Book a ride <ArrowRight size={18} /></Link>
          </div>
        </div>
      </section>

      <footer className="home-foot">
        <div className="foot-grid">
          <div>
            <Brand />
            <p className="muted" style={{ marginTop: 14, maxWidth: 300 }}>Private hire to every airport, station and address, at any hour.</p>
          </div>
          <div>
            <h4>Travel</h4>
            <a href="#services">Services</a>
            <a href="#fleet">Fleet</a>
            <a href="#how">How it works</a>
          </div>
          <div>
            <h4>Your journeys</h4>
            <Link to="/book">Book a ride</Link>
            <Link to={user ? '/app/bookings' : '/login'}>Manage my bookings</Link>
          </div>
          <div>
            <h4>Operators</h4>
            <a href={`${SISTER_URL}/dispatch`}>Dispatch desk</a>
            <a href={`${SISTER_URL}/dispatch/open-api`}>Open API</a>
          </div>
        </div>
        <p className="foot-legal">© {new Date().getFullYear()} Meridian Chauffeurs. Licensed private hire operator.</p>
      </footer>
    </div>
  )
}
