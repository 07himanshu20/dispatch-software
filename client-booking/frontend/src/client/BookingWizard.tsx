import { useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowLeft, ArrowRight, ArrowUpDown, Baby, BatteryCharging, Briefcase, Building2, CalendarDays, Check, Cigarette, Citrus,
  Clock, Coffee, CreditCard, GlassWater, Landmark, Lock, Luggage, Music, Newspaper, PawPrint, Pencil, Plus, Search,
  ShieldCheck, Sparkles, UserRound, Users, Wifi, Wine, X, Zap,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import AddressInput from '../components/AddressInput'
import MapView from '../components/MapView'
import type { MapMarker, MapRoute } from '../components/MapView'
import { Field, Spinner, useLoad } from '../components/ui'
import { api, ApiError } from '../lib/api'
import { km, minutes, money, shortAddress } from '../lib/format'
import type { Booking, Meta, Place, RoutePlan, User } from '../lib/types'
import './wizard.css'
import { Login, Signup } from './Auth'

export interface BookingNotifications {
  demo: boolean
  email: string
  sms: string
}

interface Props {
  /** Null while a visitor has not signed in yet: they are asked to just before payment. */
  user: User | null
  /** Logo row shown inside the photo header, for pages that have no top bar of their own. */
  brand?: ReactNode
  onCreated: (booking: Booking, notifications?: BookingNotifications) => void
}

const BASE_STEPS = ['Journey', 'Route', 'Vehicle', 'Preferences', 'Payment']
const ACCOUNT_TITLE = ['Your details', 'Log in or create an account so we can confirm the booking and keep you updated.']
const BASE_TITLES = [
  ['Where may we take you?', 'Tell us the journey. Your fare is fixed and shown before you confirm.'],
  ['Choose your route', 'Pick the way you would like to travel, or describe it in your own words.'],
  ['Select your vehicle', 'Every vehicle comes with a professional chauffeur. Prices are for the whole car.'],
  ['Tailor your journey', 'Tell us who is travelling and what you would like waiting in the car.'],
  ['Confirm and pay', 'Review your journey and choose how you would like to pay.'],
]
const PREF_EXAMPLES = ['via Hammersmith', 'avoid the M25', 'take the A40', 'shortest route']
const PHONE = /^\+?[0-9 ()-]{7,20}$/
const AMENITY_ICONS: Record<string, LucideIcon> = {
  water_bottle: GlassWater, warm_water: Coffee, juice: Citrus, music: Music, wifi: Wifi, phone_charger: BatteryCharging,
  newspaper: Newspaper, child_seat: Baby, cigarettes: Cigarette, champagne: Wine,
}
const BANKS = ['Barclays', 'HSBC', 'Lloyds Bank', 'NatWest', 'Santander', 'Nationwide', 'Monzo', 'Starling Bank']

const pad = (n: number) => String(n).padStart(2, '0')
const dateInput = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const timeInput = (d: Date) => `${pad(d.getHours())}:${pad(Math.floor(d.getMinutes() / 5) * 5)}`
const placeName = (p: Place) => p.name || shortAddress(p.label)

export interface JourneyDraft { pickup: Place | null; dropoff: Place | null; day?: string; clock?: string }
const DRAFT_KEY = 'meridian.journey-draft'
/** The homepage booking box hands its answers to the wizard through the browser's session storage. */
export function saveDraft(draft: JourneyDraft) {
  try { sessionStorage.setItem(DRAFT_KEY, JSON.stringify(draft)) } catch { /* private window: the wizard simply starts empty */ }
}
function takeDraft(): JourneyDraft | null {
  try {
    const raw = sessionStorage.getItem(DRAFT_KEY)
    if (!raw) return null
    sessionStorage.removeItem(DRAFT_KEY)
    return JSON.parse(raw) as JourneyDraft
  } catch { return null }
}

/** Step-by-step booking: journey → route → vehicle → preferences → (account, for visitors) → payment. One step is on screen at a time. */
export default function BookingWizard({ user, onCreated, brand }: Props) {
  const { data: meta } = useLoad<Meta>(() => api('/api/meta/', { anonymous: true }))
  const [step, setStep] = useState(0)
  const [reached, setReached] = useState(0) // furthest step unlocked so far
  // A visitor who starts without an account gets one extra step, just before payment.
  const [needsAccount] = useState(!user)
  const ACCOUNT = needsAccount ? 4 : -1
  const PAY = needsAccount ? 5 : 4
  const STEPS = needsAccount ? [...BASE_STEPS.slice(0, 4), 'Account', 'Payment'] : BASE_STEPS
  const TITLES = needsAccount ? [...BASE_TITLES.slice(0, 4), ACCOUNT_TITLE, BASE_TITLES[4]] : BASE_TITLES
  const [accountMode, setAccountMode] = useState<'login' | 'signup'>('signup')

  // Step 1 — journey
  const [who, setWho] = useState<'me' | 'other'>('me')
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [email, setEmail] = useState('')
  const [draft] = useState(takeDraft) // journey started in the homepage booking box, if any
  const [pickup, setPickup] = useState<Place | null>(draft?.pickup ?? null)
  const [dropoff, setDropoff] = useState<Place | null>(draft?.dropoff ?? null)
  const [via, setVia] = useState<Place | null>(null)
  const [showVia, setShowVia] = useState(false)
  const [kind, setKind] = useState<'now' | 'scheduled'>(draft?.day ? 'scheduled' : 'now')
  const soon = useMemo(() => new Date(Date.now() + 2 * 3600 * 1000), [])
  const [day, setDay] = useState(() => draft?.day || dateInput(soon))
  const [clock, setClock] = useState(() => draft?.clock || timeInput(soon))
  // Step 2 — route
  const [plan, setPlan] = useState<RoutePlan | null>(null)
  const [routeIndex, setRouteIndex] = useState(0)
  const [prefText, setPrefText] = useState('')
  const [pref, setPref] = useState('')
  const [planning, setPlanning] = useState(false)
  // Step 3 — vehicle
  const [vehicle, setVehicle] = useState('')
  // Step 4 — preferences
  const [guests, setGuests] = useState(1)
  const [amenities, setAmenities] = useState<string[]>([])
  const [hasPet, setHasPet] = useState(false)
  const [petDetails, setPetDetails] = useState('')
  const [notes, setNotes] = useState('')
  // Step 5 — payment
  const [method, setMethod] = useState<'card' | 'netbanking'>('card')
  const [cardType, setCardType] = useState<'credit' | 'debit'>('credit')
  const [card, setCard] = useState({ number: '', holder: '', expiry: '', cvv: '' })
  const [bank, setBank] = useState('')

  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState('')
  const [saving, setSaving] = useState(false)

  const currency = plan?.currency ?? meta?.currency ?? 'GBP'
  const route = plan?.routes[routeIndex] ?? null
  const classes = meta?.vehicle_classes ?? []
  const car = classes.find((v) => v.key === vehicle) ?? null
  const when = kind === 'scheduled' ? new Date(`${day}T${clock}`) : null

  const baseFare = route && vehicle ? route.fares[vehicle] : null
  const extras = useMemo(
    () => (meta?.amenities ?? []).filter((a) => amenities.includes(a.key) && a.price > 0),
    [meta, amenities],
  )
  const total = baseFare === null ? null
    : baseFare + extras.reduce((sum, a) => sum + a.price, 0) + (hasPet ? meta?.pet_surcharge ?? 0 : 0)

  // Anything that changes the journey makes the later steps out of date.
  useEffect(() => {
    setPlan(null)
    setReached(0)
  }, [pickup, dropoff])
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }, [step])
  // A message about a field goes away as soon as the passenger starts correcting it.
  useEffect(() => {
    setErrors({})
  }, [who, name, phone, pickup, dropoff, via, showVia, kind, day, clock, method, cardType, card, bank])

  const go = (n: number) => {
    setErrors({})
    setFormError('')
    setStep(n)
    setReached((r) => Math.max(r, n))
  }

  const loadPlan = async (preference: string) => {
    if (!pickup || !dropoff) return false
    setPlanning(true)
    setFormError('')
    try {
      const data = await api<RoutePlan>('/api/routes/plan/', { body: { pickup, dropoff, guests: 1, route_preference: preference } })
      setPlan(data)
      setRouteIndex(data.selected)
      setPref(preference)
      setPrefText(preference)
      return true
    } catch (err) {
      setFormError((err as Error).message)
      return false
    } finally {
      setPlanning(false)
    }
  }

  // ── Step 1 → 2 ──────────────────────────────────────────────────────
  const searchRide = async () => {
    const errs: Record<string, string> = {}
    if (who === 'other') {
      if (!name.trim()) errs.passenger_name = 'Enter the passenger name.'
      if (!PHONE.test(phone.trim())) errs.passenger_phone = 'Enter a valid mobile number.'
    } else if (user && !PHONE.test(user.phone.trim())) errs.me = 'Your profile has no valid mobile number. Please add one in My profile.'
    if (!pickup) errs.pickup = 'Choose a pickup address from the suggestions.'
    if (!dropoff) errs.dropoff = 'Choose a drop-off address from the suggestions.'
    if (showVia && !via) errs.via = 'Choose the stop from the suggestions, or remove it.'
    if (when && !(when.getTime() >= Date.now() + 10 * 60 * 1000)) errs.scheduled_at = 'Choose a time at least 10 minutes from now.'
    setErrors(errs)
    if (Object.keys(errs).length) return
    const preference = via ? `via ${placeName(via)}` : plan ? pref : ''
    if ((plan && preference === pref) || (await loadPlan(preference))) go(1)
  }

  const swap = () => {
    setPickup(dropoff)
    setDropoff(pickup)
  }
  const pickVehicle = (key: string) => {
    setVehicle(key)
    const seats = classes.find((v) => v.key === key)?.seats ?? 1
    setGuests((g) => Math.min(g, seats))
    go(3)
  }
  const toggleAmenity = (key: string) => setAmenities((list) => (list.includes(key) ? list.filter((k) => k !== key) : [...list, key]))

  // ── Step 5: confirm ─────────────────────────────────────────────────
  const confirm = async () => {
    const errs: Record<string, string> = {}
    if (method === 'card') {
      const digits = card.number.replace(/\D/g, '')
      const [mm, yy] = card.expiry.split('/').map((x) => Number(x))
      if (digits.length < 13) errs.card_number = 'Enter the full card number.'
      if (!card.holder.trim()) errs.card_holder = 'Enter the name on the card.'
      if (!(mm >= 1 && mm <= 12) || !(new Date(2000 + yy, mm) > new Date())) errs.card_expiry = 'Enter a valid expiry date.'
      if (!/^\d{3,4}$/.test(card.cvv)) errs.card_cvv = 'Enter the security code.'
    } else if (!bank) errs.bank = 'Choose your bank.'
    setErrors(errs)
    setFormError('')
    if (Object.keys(errs).length || !pickup || !dropoff || !user) return
    setSaving(true)
    try {
      // Card and bank details are for the demo screen only: they are never sent to the server.
      const res = await api<{ booking: Booking; notifications?: BookingNotifications }>('/api/bookings/', {
        body: {
          passenger_name: who === 'me' ? user.name : name.trim(),
          passenger_phone: who === 'me' ? user.phone.trim() : phone.trim(),
          passenger_email: who === 'me' ? user.email : email.trim(),
          pickup, dropoff, booking_type: kind, scheduled_at: when ? when.toISOString() : null,
          route_preference: pref, route_index: routeIndex, vehicle_class: vehicle, guests,
          amenities, has_pet: hasPet, pet_details: hasPet ? petDetails.trim() : '', notes: notes.trim(),
          payment_method: method === 'card' ? `${cardType}_card` : 'netbanking',
        },
      })
      onCreated(res.booking, res.notifications)
    } catch (err) {
      if (err instanceof ApiError && Object.keys(err.fields).length) {
        setFormError(Object.values(err.fields).join(' '))
      } else setFormError((err as Error).message || 'Something went wrong. Please try again.')
    } finally {
      setSaving(false)
    }
  }

  // ── Map ─────────────────────────────────────────────────────────────
  const mapRoutes: MapRoute[] = useMemo(
    () => (plan?.routes ?? [])
      .filter((r) => step === 1 || r.index === routeIndex)
      .map((r) => ({ id: r.index, geometry: r.geometry, selected: r.index === routeIndex, label: `${r.label} · ${minutes(r.duration_s)}` })),
    [plan, routeIndex, step],
  )
  const mapMarkers: MapMarker[] = useMemo(() => {
    const out: MapMarker[] = []
    if (pickup) out.push({ id: 'pickup', lat: pickup.lat, lng: pickup.lng, kind: 'pickup', label: 'Pickup' })
    if (dropoff) out.push({ id: 'dropoff', lat: dropoff.lat, lng: dropoff.lng, kind: 'dropoff', label: 'Drop-off' })
    if (route?.via?.length) for (const v of route.via) out.push({ id: `via-${v.name}`, lat: v.lat, lng: v.lng, kind: 'via', label: `Via ${v.name}` })
    else if (via && !plan) out.push({ id: 'via', lat: via.lat, lng: via.lng, kind: 'via', label: 'Stop' })
    return out
  }, [pickup, dropoff, via, route, plan])

  const whenLabel = when
    ? when.toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
    : 'As soon as possible'
  const nav = (next: ReactNode) => (
    <div className="wz-nav">
      <button type="button" className="wz-back" onClick={() => go(step - 1)}><ArrowLeft size={16} /> Back</button>
      {next}
    </div>
  )

  return (
    <div className="wz">
      {/* ── Progress ─────────────────────────────────────────────── */}
      <header className="wz-head on-dark">
        {brand && <div className="wz-head-brand">{brand}</div>}
        <div className="wz-head-top">
          <div>
            <div className="wz-eyebrow">Step {step + 1} of {STEPS.length}</div>
            <h1 className="wz-title">{TITLES[step][0]}</h1>
            <p className="wz-sub">{TITLES[step][1]}</p>
          </div>
          {step > 0 && (
            <button type="button" className="wz-edit" onClick={() => go(0)}>Edit journey details <Pencil size={14} /></button>
          )}
        </div>
        <ol className="wz-steps">
          {STEPS.map((label, i) => (
            <li key={label} className={i === step ? 'now' : i < step ? 'done' : ''}>
              <button type="button" disabled={i > reached || i === step} onClick={() => go(i)} aria-current={i === step ? 'step' : undefined}>
                <span className="dot">{i < step ? <Check size={15} strokeWidth={3} /> : i + 1}</span>
                <span className="lbl">{label}</span>
              </button>
              {i < STEPS.length - 1 && <span className="bar" />}
            </li>
          ))}
        </ol>
      </header>

      <div className="wz-body">
        <section className="wz-main" key={step}>
          {/* ── 1 · Journey ───────────────────────────────────────── */}
          {step === 0 && (
            <div className="wz-card">
              <div className={`wz-who ${who}`} role="tablist" aria-label="Who is travelling">
                <span className="thumb" />
                <button type="button" role="tab" aria-selected={who === 'me'} onClick={() => setWho('me')}><UserRound size={16} /> Booking for me</button>
                <button type="button" role="tab" aria-selected={who === 'other'} onClick={() => setWho('other')}><Users size={16} /> Booking for someone else</button>
              </div>

              <div className="wz-swap">
                {who === 'me' ? (
                  <div className="wz-pane from-left" key="me">
                    {user ? (
                      <div className="wz-me">
                        <span className="av">{user.name.split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase()}</span>
                        <span className="grow">
                          <b>{user.name}</b>
                          <span>{user.phone || 'No mobile number on your profile'} · {user.email}</span>
                        </span>
                        <span className="tag"><ShieldCheck size={13} /> Your account details</span>
                      </div>
                    ) : (
                      <div className="wz-me">
                        <span className="av"><UserRound size={20} /></span>
                        <span className="grow">
                          <b>You are the passenger</b>
                          <span>No details needed yet. We ask for your name and mobile just before payment.</span>
                        </span>
                      </div>
                    )}
                    {errors.me && <div className="alert bad" style={{ marginTop: 10 }}>{errors.me} <Link className="link" to="/app/profile">Open My profile</Link></div>}
                  </div>
                ) : (
                  <div className="wz-pane from-right" key="other">
                    <div className="grid c2">
                      <Field label="Passenger name" error={errors.passenger_name}>
                        <input className={`input ${errors.passenger_name ? 'invalid' : ''}`} value={name} onChange={(e) => setName(e.target.value)} placeholder="Full name" autoComplete="off" />
                      </Field>
                      <Field label="Passenger mobile number" error={errors.passenger_phone}>
                        <input className={`input ${errors.passenger_phone ? 'invalid' : ''}`} value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+44 7700 900123" inputMode="tel" autoComplete="off" />
                      </Field>
                    </div>
                    <Field label="Passenger email (optional)" hint="The chauffeur's details are sent to the passenger as well as to you.">
                      <input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="passenger@example.com" autoComplete="off" />
                    </Field>
                  </div>
                )}
              </div>

              <div className="wz-rule" />

              <div className="wz-places">
                <Field label="Pickup address" error={errors.pickup}>
                  <AddressInput value={pickup} onChange={setPickup} kind="pickup" placeholder="Start typing an address, postcode or landmark" invalid={!!errors.pickup} />
                </Field>
                {showVia ? (
                  <Field label="Via address" error={errors.via}>
                    <div className="row">
                      <div className="grow"><AddressInput value={via} onChange={setVia} placeholder="A stop on the way" invalid={!!errors.via} near={pickup} /></div>
                      <button type="button" className="btn icon ghost" aria-label="Remove stop" onClick={() => { setShowVia(false); setVia(null) }}><X size={16} /></button>
                    </div>
                  </Field>
                ) : null}
                <div className="wz-place-tools">
                  {!showVia && <button type="button" className="wz-link" onClick={() => setShowVia(true)}><Plus size={15} /> Via address</button>}
                  <button type="button" className="wz-round" onClick={swap} disabled={!pickup && !dropoff} aria-label="Swap pickup and drop-off" title="Swap pickup and drop-off"><ArrowUpDown size={16} /></button>
                </div>
                <Field label="Drop-off address" error={errors.dropoff}>
                  <AddressInput value={dropoff} onChange={setDropoff} kind="dropoff" placeholder="Where are you going?" invalid={!!errors.dropoff} near={pickup} />
                </Field>
              </div>

              <div className="wz-when">
                <div className="segmented" role="tablist" aria-label="When">
                  <button type="button" className={kind === 'now' ? 'on' : ''} onClick={() => setKind('now')}><Zap size={14} /> Pick me up now</button>
                  <button type="button" className={kind === 'scheduled' ? 'on' : ''} onClick={() => setKind('scheduled')}><Clock size={14} /> Schedule for later</button>
                </div>
                {kind === 'scheduled' && (
                  <div className="grid c2 wz-fade">
                    <Field label="Select date" error={errors.scheduled_at}>
                      <div className="wz-ico-input"><CalendarDays size={16} />
                        <input className={`input ${errors.scheduled_at ? 'invalid' : ''}`} type="date" value={day} min={dateInput(new Date())} onChange={(e) => setDay(e.target.value)} />
                      </div>
                    </Field>
                    <Field label="Select time">
                      <div className="wz-ico-input"><Clock size={16} />
                        <input className="input" type="time" step={300} value={clock} onChange={(e) => setClock(e.target.value)} />
                      </div>
                    </Field>
                  </div>
                )}
              </div>

              {formError && <div className="alert bad">{formError}</div>}
              <button type="button" className="wz-cta block" onClick={() => void searchRide()} disabled={planning}>
                {planning ? <Spinner /> : <Search size={18} />} {planning ? 'Finding the best routes…' : 'Search ride'}
              </button>
            </div>
          )}

          {/* ── 2 · Route ─────────────────────────────────────────── */}
          {step === 1 && plan && (
            <div className="wz-card">
              <div className="wz-routes">
                {plan.routes.map((r) => (
                  <button type="button" key={r.index} className={`wz-route ${r.index === routeIndex ? 'on' : ''}`} onClick={() => setRouteIndex(r.index)} aria-pressed={r.index === routeIndex}>
                    <span className="radio">{r.index === routeIndex && <Check size={13} strokeWidth={3.5} />}</span>
                    <span className="grow">
                      <b>{r.label}</b>
                      <span>{r.summary}</span>
                      <span className="meta">{km(r.distance_m)} · {minutes(r.duration_s)}{r.approximate ? ' · estimate' : ''}</span>
                    </span>
                    <span className="price"><small>from</small>{money(Math.min(...Object.values(r.fares)), currency)}</span>
                  </button>
                ))}
              </div>
              {plan.note && <div className="alert info">{plan.note}</div>}

              <div className="wz-pref">
                <label htmlFor="wz-pref"><Sparkles size={15} /> Prefer a particular way? Tell us in your own words.</label>
                <div className="row">
                  <input id="wz-pref" className="input grow" value={prefText} onChange={(e) => setPrefText(e.target.value)} maxLength={300}
                    placeholder="e.g. I want to go via Hammersmith and avoid the M25"
                    onKeyDown={(e) => { if (e.key === 'Enter') void loadPlan(prefText.trim()) }} />
                  <button type="button" className="btn navy" onClick={() => void loadPlan(prefText.trim())} disabled={planning || prefText.trim() === pref}>
                    {planning ? <Spinner /> : null} Update routes
                  </button>
                </div>
                <div className="row wrap">
                  {PREF_EXAMPLES.map((ex) => <button type="button" key={ex} className="chip" onClick={() => void loadPlan(ex)}>{ex}</button>)}
                  {pref && <button type="button" className="link small" onClick={() => void loadPlan('')}>Clear preference</button>}
                </div>
              </div>
              {formError && <div className="alert bad">{formError}</div>}
              {nav(<button type="button" className="wz-cta" onClick={() => go(2)} disabled={planning}>Choose vehicle <ArrowRight size={17} /></button>)}
            </div>
          )}

          {/* ── 3 · Vehicle ───────────────────────────────────────── */}
          {step === 2 && route && (
            <div className="wz-cars">
              {classes.map((v) => (
                <article key={v.key} className={`wz-car ${v.key === vehicle ? 'on' : ''}`}>
                  <img className="stage" src={`/img/${v.key}.jpg`} alt={`${v.label}: ${v.example}`} loading="lazy" />
                  <div className="info">
                    <h3>{v.label}</h3>
                    <div className="eg">{v.example} or similar</div>
                    <div className="specs">
                      <span><Users size={15} /> {v.seats} passengers</span>
                      <span><Luggage size={15} /> {v.suitcases} suitcases</span>
                      <span><Briefcase size={15} /> {v.carry_on} carry-on</span>
                    </div>
                  </div>
                  <div className="buy">
                    <div className="amount">{money(route.fares[v.key], currency)}</div>
                    <div className="small muted">Fixed fare · all inclusive</div>
                    <button type="button" className="wz-cta" onClick={() => pickVehicle(v.key)}>
                      {v.key === vehicle ? 'Selected' : 'Select'} <ArrowRight size={16} />
                    </button>
                  </div>
                </article>
              ))}
              {nav(vehicle ? <button type="button" className="wz-cta" onClick={() => go(3)}>Continue <ArrowRight size={17} /></button> : <span />)}
            </div>
          )}

          {/* ── 4 · Preferences ───────────────────────────────────── */}
          {step === 3 && car && (
            <div className="wz-card">
              <div className="wz-block">
                <div>
                  <h3>Passengers</h3>
                  <p className="muted small">Your {car.label} seats up to {car.seats}. Travelling with more? <button type="button" className="link" onClick={() => go(2)}>Change vehicle</button></p>
                </div>
                <div className="wz-count">
                  <button type="button" onClick={() => setGuests((g) => Math.max(1, g - 1))} disabled={guests <= 1} aria-label="Fewer passengers">−</button>
                  <span className="num" aria-live="polite">{guests}</span>
                  <button type="button" onClick={() => setGuests((g) => Math.min(car.seats, g + 1))} disabled={guests >= car.seats} aria-label="More passengers">+</button>
                </div>
              </div>

              <div className="wz-rule" />
              <h3>Amenities in the car</h3>
              <p className="muted small" style={{ marginBottom: 12 }}>Tap everything you would like. Most are with our compliments.</p>
              <div className="wz-amenities">
                {(meta?.amenities ?? []).map((a) => {
                  const Icon = AMENITY_ICONS[a.key] ?? Sparkles
                  const on = amenities.includes(a.key)
                  return (
                    <button type="button" key={a.key} className={on ? 'on' : ''} onClick={() => toggleAmenity(a.key)} aria-pressed={on}>
                      <span className="tick">{on && <Check size={12} strokeWidth={3.5} />}</span>
                      <Icon size={22} strokeWidth={1.6} />
                      <b>{a.label}</b>
                      <span>{a.price ? `+ ${money(a.price, currency, 0)}` : 'Complimentary'}</span>
                    </button>
                  )
                })}
              </div>

              <label className={`wz-pet ${hasPet ? 'on' : ''}`}>
                <input type="checkbox" checked={hasPet} onChange={(e) => setHasPet(e.target.checked)} />
                <PawPrint size={20} strokeWidth={1.6} />
                <span className="grow"><b>Travelling with a pet</b><span>We prepare the car with a protective cover.</span></span>
                {meta && <span className="small muted">+ {money(meta.pet_surcharge, currency, 0)}</span>}
              </label>
              {hasPet && (
                <Field label="Tell us about your pet">
                  <input className="input" value={petDetails} onChange={(e) => setPetDetails(e.target.value)} placeholder="e.g. Small dog in a carrier" maxLength={120} />
                </Field>
              )}

              <div className="wz-rule" />
              <Field label="Note for your chauffeur (optional)" hint="Sent to our dispatch desk and to your chauffeur with the booking.">
                <textarea className="textarea" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500}
                  placeholder="Flight number, door or gate code, help with luggage, a quiet ride…" />
              </Field>
              {nav(<button type="button" className="wz-cta" onClick={() => go(user ? PAY : ACCOUNT)}>{user ? 'Continue to payment' : 'Continue'} <ArrowRight size={17} /></button>)}
            </div>
          )}

          {/* ── Account (visitors only): log in or sign up, right before payment ── */}
          {step === ACCOUNT && (
            <div className="wz-card">
              {user ? (
                <>
                  <div className="wz-me">
                    <span className="av">{user.name.split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase()}</span>
                    <span className="grow">
                      <b>{user.name}</b>
                      <span>{user.phone} · {user.email}</span>
                    </span>
                    <span className="tag"><ShieldCheck size={13} /> Signed in</span>
                  </div>
                  {nav(<button type="button" className="wz-cta" onClick={() => go(PAY)}>Continue to payment <ArrowRight size={17} /></button>)}
                </>
              ) : (
                <>
                  <div className={`wz-who ${accountMode === 'login' ? 'other' : 'me'}`} role="tablist" aria-label="Account">
                    <span className="thumb" />
                    <button type="button" role="tab" aria-selected={accountMode === 'signup'} onClick={() => setAccountMode('signup')}>I am new here</button>
                    <button type="button" role="tab" aria-selected={accountMode === 'login'} onClick={() => setAccountMode('login')}>I have an account</button>
                  </div>
                  <p className="muted">Your journey and fare are saved. This is the last step before payment.</p>
                  {accountMode === 'login' ? <Login embedded={{ onDone: () => go(PAY) }} /> : <Signup embedded={{ onDone: () => go(PAY) }} />}
                  <div className="wz-nav"><button type="button" className="wz-back" onClick={() => go(step - 1)}><ArrowLeft size={16} /> Back</button><span /></div>
                </>
              )}
            </div>
          )}

          {/* ── Payment ───────────────────────────────────────────── */}
          {step === PAY && user && car && route && total !== null && (
            <div className="wz-card">
              <h3>How would you like to pay?</h3>
              <div className="wz-methods">
                <button type="button" className={method === 'card' ? 'on' : ''} onClick={() => setMethod('card')} aria-pressed={method === 'card'}>
                  <CreditCard size={22} strokeWidth={1.6} /><span><b>Card</b><span>Credit or debit card</span></span>
                </button>
                <button type="button" className={method === 'netbanking' ? 'on' : ''} onClick={() => setMethod('netbanking')} aria-pressed={method === 'netbanking'}>
                  <Landmark size={22} strokeWidth={1.6} /><span><b>Net banking</b><span>Pay from your bank account</span></span>
                </button>
              </div>

              {method === 'card' ? (
                <div className="wz-pane from-left" key="card">
                  <div className="segmented" role="tablist" aria-label="Card type" style={{ alignSelf: 'flex-start' }}>
                    <button type="button" className={cardType === 'credit' ? 'on' : ''} onClick={() => setCardType('credit')}>Credit card</button>
                    <button type="button" className={cardType === 'debit' ? 'on' : ''} onClick={() => setCardType('debit')}>Debit card</button>
                  </div>
                  <Field label="Card number" error={errors.card_number}>
                    <input className={`input ${errors.card_number ? 'invalid' : ''}`} inputMode="numeric" autoComplete="cc-number" placeholder="1234 5678 9012 3456" value={card.number}
                      onChange={(e) => setCard({ ...card, number: e.target.value.replace(/\D/g, '').slice(0, 19).replace(/(.{4})/g, '$1 ').trim() })} />
                  </Field>
                  <Field label="Name on card" error={errors.card_holder}>
                    <input className={`input ${errors.card_holder ? 'invalid' : ''}`} autoComplete="cc-name" placeholder="As printed on the card" value={card.holder} onChange={(e) => setCard({ ...card, holder: e.target.value })} />
                  </Field>
                  <div className="grid c2">
                    <Field label="Expiry date" error={errors.card_expiry}>
                      <input className={`input ${errors.card_expiry ? 'invalid' : ''}`} inputMode="numeric" autoComplete="cc-exp" placeholder="MM/YY" value={card.expiry}
                        onChange={(e) => { const d = e.target.value.replace(/\D/g, '').slice(0, 4); setCard({ ...card, expiry: d.length > 2 ? `${d.slice(0, 2)}/${d.slice(2)}` : d }) }} />
                    </Field>
                    <Field label="Security code" error={errors.card_cvv}>
                      <input className={`input ${errors.card_cvv ? 'invalid' : ''}`} type="password" inputMode="numeric" autoComplete="cc-csc" placeholder="CVV" value={card.cvv}
                        onChange={(e) => setCard({ ...card, cvv: e.target.value.replace(/\D/g, '').slice(0, 4) })} />
                    </Field>
                  </div>
                </div>
              ) : (
                <div className="wz-pane from-right" key="bank">
                  <span className="label">Choose your bank</span>
                  <div className="wz-banks">
                    {BANKS.map((b) => (
                      <button type="button" key={b} className={bank === b ? 'on' : ''} onClick={() => setBank(b)} aria-pressed={bank === b}><Building2 size={16} /> {b}</button>
                    ))}
                  </div>
                  {errors.bank && <span className="small" style={{ color: 'var(--bad)' }}>{errors.bank}</span>}
                </div>
              )}

              <div className="wz-secure"><Lock size={14} /> Demo payment: nothing is charged, and these details stay in your browser. They are not sent or stored.</div>
              {formError && <div className="alert bad">{formError}</div>}
              {nav(
                <button type="button" className="wz-cta gold" onClick={() => void confirm()} disabled={saving}>
                  {saving ? <Spinner /> : <Lock size={16} />} Confirm booking · {money(total, currency)}
                </button>,
              )}
            </div>
          )}
        </section>

        {/* ── Map and running summary ─────────────────────────────── */}
        <aside className="wz-side">
          <div className={`wz-map ${step >= 2 ? 'short' : ''}`}>
            <MapView key={step >= 2 ? 'summary' : 'planning'} routes={mapRoutes} markers={mapMarkers} onSelectRoute={(id) => step === 1 && setRouteIndex(Number(id))}
              fitKey={`${pickup?.lat ?? ''},${pickup?.lng ?? ''}|${dropoff?.lat ?? ''},${dropoff?.lng ?? ''}|${via?.lat ?? ''}|${plan?.routes.length ?? 0}|${step >= 2}`} />
          </div>
          {step > 0 && pickup && dropoff && (
            <div className="wz-summary">
              <div className="wz-eyebrow">Your journey</div>
              <ul className="legs">
                <li className="a"><span>Pickup</span>{shortAddress(pickup.label)}</li>
                <li className="b"><span>Drop-off</span>{shortAddress(dropoff.label)}</li>
              </ul>
              <dl>
                <div><dt>When</dt><dd>{whenLabel}</dd></div>
                <div><dt>Passenger</dt><dd>{who === 'me' ? user?.name ?? 'You' : name}</dd></div>
                {route && <div><dt>Route</dt><dd>{route.label} · {km(route.distance_m)} · {minutes(route.duration_s)}</dd></div>}
                {car && step > 2 && <div><dt>Vehicle</dt><dd>{car.label}</dd></div>}
                {step > 3 && <div><dt>Passengers</dt><dd>{guests}</dd></div>}
              </dl>
              {step > 2 && baseFare !== null && total !== null && (
                <div className="bill">
                  <div><span>Journey fare</span><span className="num">{money(baseFare, currency)}</span></div>
                  {extras.map((a) => <div key={a.key}><span>{a.label}</span><span className="num">{money(a.price, currency)}</span></div>)}
                  {hasPet && meta && <div><span>Pet surcharge</span><span className="num">{money(meta.pet_surcharge, currency)}</span></div>}
                  <div className="total"><span>Total</span><span className="num">{money(total, currency)}</span></div>
                </div>
              )}
            </div>
          )}
        </aside>
      </div>
    </div>
  )
}
