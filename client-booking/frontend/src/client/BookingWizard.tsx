import { useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { Link, Navigate } from 'react-router-dom'
import {
  ArrowLeft, ArrowRight, Baby, BatteryCharging, Briefcase, Building2, Check, Cigarette, Citrus,
  Coffee, CreditCard, GlassWater, Landmark, Lock, Luggage, Music, Newspaper, PawPrint,
  ShieldCheck, Sparkles, UserRound, Users, Wifi, Wine,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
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

const BASE_STEPS = ['Route', 'Vehicle', 'Preferences', 'Payment']
const ACCOUNT_TITLE = ['Your details', 'Log in or create an account so we can confirm the booking and keep you updated.']
const BASE_TITLES = [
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
const placeName = (p: Place) => p.name || shortAddress(p.label)

export interface JourneyDraft { pickup: Place | null; dropoff: Place | null; stops?: Place[]; day?: string; clock?: string }
const DRAFT_KEY = 'meridian.journey-draft'
export const MAX_STOPS = 5
/** Earliest pickup the desk accepts: this many minutes from now. */
export const LEAD_MINUTES = 10
export const dayInput = dateInput
/** The homepage booking bar hands its answers to the booking steps through the browser's session storage. */
export function saveDraft(draft: JourneyDraft) {
  try { sessionStorage.setItem(DRAFT_KEY, JSON.stringify(draft)) } catch { /* private window: the steps send the visitor back to the form */ }
}
/** The journey last entered in the booking bar, so "Change journey" returns to a filled-in form. */
export function readDraft(): JourneyDraft | null {
  try {
    const raw = sessionStorage.getItem(DRAFT_KEY)
    return raw ? (JSON.parse(raw) as JourneyDraft) : null
  } catch { return null }
}
export function clearDraft() {
  try { sessionStorage.removeItem(DRAFT_KEY) } catch { /* nothing to clear */ }
}

/**
 * Step-by-step booking: route → vehicle → preferences → (account, for visitors) → payment. One step is on screen at a time.
 * The journey itself (addresses, stops, date and time) is entered in the booking bar on the homepage.
 */
export default function BookingWizard({ user, onCreated, brand }: Props) {
  const { data: meta } = useLoad<Meta>(() => api('/api/meta/', { anonymous: true }))
  const [step, setStep] = useState(0)
  const [reached, setReached] = useState(0) // furthest step unlocked so far
  // A visitor who starts without an account gets one extra step, just before payment.
  const [needsAccount] = useState(!user)
  const ACCOUNT = needsAccount ? 3 : -1
  const PAY = needsAccount ? 4 : 3
  const STEPS = needsAccount ? [...BASE_STEPS.slice(0, 3), 'Account', 'Payment'] : BASE_STEPS
  const TITLES = needsAccount ? [...BASE_TITLES.slice(0, 3), ACCOUNT_TITLE, BASE_TITLES[3]] : BASE_TITLES
  const [accountMode, setAccountMode] = useState<'login' | 'signup'>('signup')

  // The journey, as entered in the homepage booking bar
  const [draft] = useState(readDraft)
  const pickup = draft?.pickup ?? null
  const dropoff = draft?.dropoff ?? null
  const stops = useMemo(() => draft?.stops ?? [], [draft])
  const when = useMemo(() => (draft?.day ? new Date(`${draft.day}T${draft.clock || '09:00'}`) : null), [draft])
  // Who is travelling (asked with the preferences)
  const [who, setWho] = useState<'me' | 'other'>('me')
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  // Route
  const [plan, setPlan] = useState<RoutePlan | null>(null)
  const [routeIndex, setRouteIndex] = useState(0)
  const [prefText, setPrefText] = useState('')
  const [pref, setPref] = useState('')
  const [planning, setPlanning] = useState(true)
  // Vehicle
  const [vehicle, setVehicle] = useState('')
  // Preferences
  const [guests, setGuests] = useState(1)
  const [amenities, setAmenities] = useState<string[]>([])
  const [hasPet, setHasPet] = useState(false)
  const [petDetails, setPetDetails] = useState('')
  const [notes, setNotes] = useState('')
  // Payment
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

  const baseFare = route && vehicle ? route.fares[vehicle] : null
  const extras = useMemo(
    () => (meta?.amenities ?? []).filter((a) => amenities.includes(a.key) && a.price > 0),
    [meta, amenities],
  )
  const total = baseFare === null ? null
    : baseFare + extras.reduce((sum, a) => sum + a.price, 0) + (hasPet ? meta?.pet_surcharge ?? 0 : 0)

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }, [step])
  // A message about a field goes away as soon as the passenger starts correcting it.
  useEffect(() => {
    setErrors({})
  }, [who, name, phone, method, cardType, card, bank])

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
      const data = await api<RoutePlan>('/api/routes/plan/', { body: { pickup, dropoff, stops, guests: 1, route_preference: preference } })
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

  // The routes are worked out as soon as the page opens.
  useEffect(() => {
    void loadPlan('')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // ── Preferences → next ──────────────────────────────────────────────
  const leavePreferences = () => {
    const errs: Record<string, string> = {}
    if (who === 'other') {
      if (!name.trim()) errs.passenger_name = 'Enter the passenger name.'
      if (!PHONE.test(phone.trim())) errs.passenger_phone = 'Enter a valid mobile number.'
    } else if (user && !PHONE.test(user.phone.trim())) errs.me = 'Your profile has no valid mobile number. Please add one in My profile.'
    setErrors(errs)
    if (!Object.keys(errs).length) go(user ? PAY : ACCOUNT)
  }

  const pickVehicle = (key: string) => {
    setVehicle(key)
    const seats = classes.find((v) => v.key === key)?.seats ?? 1
    setGuests((g) => Math.min(g, seats))
    go(2)
  }
  const childSeat = (meta?.amenities ?? []).find((a) => a.key === 'child_seat')
  const toggleAmenity = (key: string) => setAmenities((list) => (list.includes(key) ? list.filter((k) => k !== key) : [...list, key]))

  // ── Confirm ─────────────────────────────────────────────────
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
          passenger_email: who === 'me' ? user.email : '',
          pickup, dropoff, stops, booking_type: when ? 'scheduled' : 'now', scheduled_at: when ? when.toISOString() : null,
          route_preference: pref, route_index: routeIndex, vehicle_class: vehicle, guests,
          amenities, has_pet: hasPet, pet_details: hasPet ? petDetails.trim() : '', notes: notes.trim(),
          payment_method: method === 'card' ? `${cardType}_card` : 'netbanking',
        },
      })
      clearDraft()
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
      .filter((r) => step === 0 || r.index === routeIndex)
      .map((r) => ({ id: r.index, geometry: r.geometry, selected: r.index === routeIndex, label: `${r.label} · ${minutes(r.duration_s)}` })),
    [plan, routeIndex, step],
  )
  const mapMarkers: MapMarker[] = useMemo(() => {
    const out: MapMarker[] = []
    if (pickup) out.push({ id: 'pickup', lat: pickup.lat, lng: pickup.lng, kind: 'pickup', label: 'Pickup' })
    if (dropoff) out.push({ id: 'dropoff', lat: dropoff.lat, lng: dropoff.lng, kind: 'dropoff', label: 'Drop-off' })
    stops.forEach((v, i) => out.push({ id: `via-${i}`, lat: v.lat, lng: v.lng, kind: 'via', label: `Stop ${i + 1}: ${placeName(v)}` }))
    if (!stops.length) for (const v of route?.via ?? []) out.push({ id: `via-${v.name}`, lat: v.lat, lng: v.lng, kind: 'via', label: `Via ${v.name}` })
    return out
  }, [pickup, dropoff, stops, route])

  const whenLabel = when
    ? when.toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
    : 'As soon as possible'
  const nav = (next: ReactNode) => (
    <div className="wz-nav">
      {step === 0
        ? <Link className="wz-back" to="/"><ArrowLeft size={16} /> Change journey</Link>
        : <button type="button" className="wz-back" onClick={() => go(step - 1)}><ArrowLeft size={16} /> Back</button>}
      {next}
    </div>
  )

  // Nothing to book yet (page opened directly): the journey is entered on the homepage.
  if (!pickup || !dropoff) return <Navigate to="/" replace />

  return (
    <div className="wz">
      {/* ── Progress ─────────────────────────────────────────────── */}
      <header className="wz-head on-dark">
        {brand && <div className="wz-head-brand">{brand}</div>}
        {/* The step name is read out to screen readers; on screen the numbered steps carry it. */}
        <h1 className="wz-sr">{TITLES[step][0]}</h1>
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
          {/* ── Route: working it out, or it could not be worked out ── */}
          {step === 0 && !plan && (
            <div className="wz-card wz-wait">
              {planning ? (
                <><Spinner /><b>Finding the best routes…</b><span className="muted">Working out the roads and your fixed fare.</span></>
              ) : (
                <>
                  <div className="alert bad">{formError || 'We could not work out this journey.'}</div>
                  <div className="wz-nav">
                    <Link className="wz-back" to="/"><ArrowLeft size={16} /> Change journey</Link>
                    <button type="button" className="wz-cta" onClick={() => void loadPlan('')}>Try again</button>
                  </div>
                </>
              )}
            </div>
          )}

          {/* ── Route ─────────────────────────────────────────────── */}
          {step === 0 && plan && (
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

              {stops.length === 0 && <div className="wz-pref">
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
              </div>}
              {formError && <div className="alert bad">{formError}</div>}
              {nav(<button type="button" className="wz-cta" onClick={() => go(1)} disabled={planning}>Choose vehicle <ArrowRight size={17} /></button>)}
            </div>
          )}

          {/* ── Vehicle ───────────────────────────────────────────── */}
          {step === 1 && route && (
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
              {nav(vehicle ? <button type="button" className="wz-cta" onClick={() => go(2)}>Continue <ArrowRight size={17} /></button> : <span />)}
            </div>
          )}

          {/* ── Preferences ───────────────────────────────────────── */}
          {step === 2 && car && (
            <div className="wz-card">
              <div className={`wz-who ${who}`} role="tablist" aria-label="Who is travelling">
                <span className="thumb" />
                <button type="button" role="tab" aria-selected={who === 'me'} onClick={() => setWho('me')}><UserRound size={16} /> Booking for me</button>
                <button type="button" role="tab" aria-selected={who === 'other'} onClick={() => setWho('other')}><Users size={16} /> Booking for someone else</button>
              </div>
              {who === 'other' && (
                <div className="grid c2 wz-fade">
                  <Field label="Passenger name" error={errors.passenger_name}>
                    <input className={`input ${errors.passenger_name ? 'invalid' : ''}`} value={name} onChange={(e) => setName(e.target.value)} placeholder="Full name" autoComplete="off" />
                  </Field>
                  <Field label="Passenger mobile number" error={errors.passenger_phone}>
                    <input className={`input ${errors.passenger_phone ? 'invalid' : ''}`} value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+44 7700 900123" inputMode="tel" autoComplete="off" />
                  </Field>
                </div>
              )}
              {errors.me && <div className="alert bad">{errors.me} <Link className="link" to="/app/profile">Open My profile</Link></div>}

              <div className="wz-rule" />
              <div className="wz-block">
                <div>
                  <h3>Passengers</h3>
                  <p className="muted small">Your {car.label} seats up to {car.seats}. Travelling with more? <button type="button" className="link" onClick={() => go(1)}>Change vehicle</button></p>
                </div>
                <div className="wz-party">
                  <div className="wz-count">
                    <button type="button" onClick={() => setGuests((g) => Math.max(1, g - 1))} disabled={guests <= 1} aria-label="Fewer passengers">−</button>
                    <span className="num" aria-live="polite">{guests}</span>
                    <button type="button" onClick={() => setGuests((g) => Math.min(car.seats, g + 1))} disabled={guests >= car.seats} aria-label="More passengers">+</button>
                  </div>
                  {childSeat && (
                    <button type="button" className={`wz-seat ${amenities.includes('child_seat') ? 'on' : ''}`} onClick={() => toggleAmenity('child_seat')} aria-pressed={amenities.includes('child_seat')}>
                      <span className="tick">{amenities.includes('child_seat') && <Check size={12} strokeWidth={3.5} />}</span>
                      <Baby size={19} strokeWidth={1.6} />
                      <span><b>Child seat</b><small>{childSeat.price ? `+ ${money(childSeat.price, currency, 0)}` : 'Complimentary'}</small></span>
                    </button>
                  )}
                </div>
              </div>

              <div className="wz-rule" />
              <h3>Amenities in the car</h3>
              <p className="muted small" style={{ marginBottom: 12 }}>Tap everything you would like. Most are with our compliments.</p>
              <div className="wz-amenities">
                {(meta?.amenities ?? []).filter((a) => a.key !== 'child_seat').map((a) => {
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
              {nav(<button type="button" className="wz-cta" onClick={leavePreferences}>{user ? 'Continue to payment' : 'Continue'} <ArrowRight size={17} /></button>)}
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
          <div className={`wz-map ${step >= 1 ? 'short' : ''}`}>
            <MapView wheelZoom={false} key={step >= 1 ? 'summary' : 'planning'} routes={mapRoutes} markers={mapMarkers} onSelectRoute={(id) => step === 0 && setRouteIndex(Number(id))}
              fitKey={`${pickup?.lat ?? ''},${pickup?.lng ?? ''}|${dropoff?.lat ?? ''},${dropoff?.lng ?? ''}|${stops.length}|${plan?.routes.length ?? 0}|${step >= 1}`} />
          </div>
          {(
            <div className="wz-summary">
              <div className="wz-eyebrow">Your journey</div>
              <ul className="legs">
                <li className="a"><span>Pickup</span>{shortAddress(pickup.label)}</li>
                {stops.map((v, i) => <li className="v" key={`${v.lat},${v.lng},${i}`}><span>Via {stops.length > 1 ? i + 1 : ''}</span>{shortAddress(v.label)}</li>)}
                <li className="b"><span>Drop-off</span>{shortAddress(dropoff.label)}</li>
              </ul>
              <dl>
                <div><dt>When</dt><dd>{whenLabel}</dd></div>
                <div><dt>Passenger</dt><dd>{who === 'me' ? user?.name ?? 'You' : name}</dd></div>
                {route && <div><dt>Route</dt><dd>{route.label} · {km(route.distance_m)} · {minutes(route.duration_s)}</dd></div>}
                {car && step > 1 && <div><dt>Vehicle</dt><dd>{car.label}</dd></div>}
                {step > 2 && <div><dt>Passengers</dt><dd>{guests}</dd></div>}
              </dl>
              {step > 1 && baseFare !== null && total !== null && (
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
