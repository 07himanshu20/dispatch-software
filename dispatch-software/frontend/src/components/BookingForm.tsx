import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, Clock, PawPrint, Route as RouteIcon, Sparkles, Zap } from 'lucide-react'
import { api, ApiError } from '../lib/api'
import { km, minutes, money, toLocalInput } from '../lib/format'
import type { Booking, Meta, Place, RoutePlan, Row } from '../lib/types'
import AddressInput from './AddressInput'
import MapView from './MapView'
import type { MapMarker, MapRoute } from './MapView'
import { Field, Spinner, useClickOutside, useLoad } from './ui'

export interface BookingNotifications {
  demo: boolean
  email: string
  sms: string
}

interface Props {
  /** 'client': a passenger booking for themselves. 'dispatch': staff booking on a passenger's behalf. */
  mode: 'client' | 'dispatch'
  defaults?: { name?: string; phone?: string; email?: string }
  onCreated: (booking: Booking, notifications?: BookingNotifications) => void
}

const PREF_EXAMPLES = ['via Hammersmith', 'avoid the M25', 'take the A40', 'shortest route']

/** The booking form with address autocomplete, a live route map and selectable routes. */
export default function BookingForm({ mode, defaults, onCreated }: Props) {
  const { data: meta } = useLoad<Meta>(() => api('/api/meta/', { anonymous: true }))
  const { data: corporates } = useLoad<{ results: Row[] }>(
    () => (mode === 'dispatch' ? api('/api/dispatch/r/corporate-accounts/', { params: { status: 'active' } }) : Promise.resolve({ results: [] })),
    [mode],
  )

  const [name, setName] = useState(defaults?.name ?? '')
  const [phone, setPhone] = useState(defaults?.phone ?? '')
  const [email, setEmail] = useState(defaults?.email ?? '')
  const [pickup, setPickup] = useState<Place | null>(null)
  const [dropoff, setDropoff] = useState<Place | null>(null)
  const [hasPet, setHasPet] = useState(false)
  const [petDetails, setPetDetails] = useState('')
  const [amenities, setAmenities] = useState<string[]>([])
  const [amenitiesOpen, setAmenitiesOpen] = useState(false)
  const [guests, setGuests] = useState(1)
  const [vehicleClass, setVehicleClass] = useState('')
  const [kind, setKind] = useState<'now' | 'scheduled'>('now')
  const [when, setWhen] = useState(() => toLocalInput(new Date(Date.now() + 2 * 3600 * 1000)))
  const [prefText, setPrefText] = useState('')
  const [pref, setPref] = useState('') // the applied route preference
  const [payment, setPayment] = useState('card')
  const [corporate, setCorporate] = useState('')
  const [notes, setNotes] = useState('')

  const [plan, setPlan] = useState<RoutePlan | null>(null)
  const [routeIndex, setRouteIndex] = useState(0)
  const [planning, setPlanning] = useState(false)
  const [planError, setPlanError] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState('')
  const [saving, setSaving] = useState(false)
  const journeyKey = useRef('')
  const amenityBox = useClickOutside<HTMLDivElement>(() => setAmenitiesOpen(false))

  const maxSeats = useMemo(() => Math.max(1, ...(meta?.vehicle_classes ?? []).map((v) => v.seats)), [meta])
  const amenityKey = amenities.join(',')

  // Re-plan whenever the journey or anything that changes the fare changes.
  useEffect(() => {
    if (!pickup || !dropoff) {
      setPlan(null)
      setPlanError('')
      journeyKey.current = ''
      return
    }
    const ctrl = new AbortController()
    const timer = window.setTimeout(async () => {
      setPlanning(true)
      setPlanError('')
      try {
        const data = await api<RoutePlan>('/api/routes/plan/', {
          body: { pickup, dropoff, guests, vehicle_class: vehicleClass || null, amenities, has_pet: hasPet, route_preference: pref },
          signal: ctrl.signal,
        })
        const key = `${pickup.lat},${pickup.lng}|${dropoff.lat},${dropoff.lng}|${pref}`
        setPlan(data)
        // New journey or new preference: take the suggested route. Otherwise keep the user's own choice.
        setRouteIndex((current) => (key !== journeyKey.current || current >= data.routes.length ? data.selected : current))
        journeyKey.current = key
      } catch (err) {
        if ((err as Error).name !== 'AbortError') {
          setPlan(null)
          setPlanError((err as Error).message)
        }
      } finally {
        if (!ctrl.signal.aborted) setPlanning(false)
      }
    }, 250)
    return () => {
      window.clearTimeout(timer)
      ctrl.abort()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pickup, dropoff, guests, vehicleClass, amenityKey, hasPet, pref])

  const route = plan?.routes[routeIndex] ?? null
  const currency = plan?.currency ?? meta?.currency ?? 'GBP'

  const mapRoutes: MapRoute[] = useMemo(
    () => (plan?.routes ?? []).map((r) => ({ id: r.index, geometry: r.geometry, selected: r.index === routeIndex, label: `${r.label} · ${minutes(r.duration_s)}` })),
    [plan, routeIndex],
  )
  const mapMarkers: MapMarker[] = useMemo(() => {
    const out: MapMarker[] = []
    if (pickup) out.push({ id: 'pickup', lat: pickup.lat, lng: pickup.lng, kind: 'pickup', label: 'Pickup' })
    if (dropoff) out.push({ id: 'dropoff', lat: dropoff.lat, lng: dropoff.lng, kind: 'dropoff', label: 'Drop-off' })
    for (const v of route?.via ?? []) out.push({ id: `via-${v.name}`, lat: v.lat, lng: v.lng, kind: 'via', label: `Via ${v.name}` })
    return out
  }, [pickup, dropoff, route])

  const toggleAmenity = (key: string) => setAmenities((list) => (list.includes(key) ? list.filter((k) => k !== key) : [...list, key]))
  const amenityLabel = amenities.length
    ? (meta?.amenities ?? []).filter((a) => amenities.includes(a.key)).map((a) => a.label).join(', ')
    : 'Select amenities'

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    const errs: Record<string, string> = {}
    if (!name.trim()) errs.passenger_name = 'Enter the passenger name.'
    if (!/^\+?[0-9 ()-]{7,20}$/.test(phone.trim())) errs.passenger_phone = 'Enter a valid mobile number.'
    if (!pickup) errs.pickup = 'Choose a pickup address from the suggestions.'
    if (!dropoff) errs.dropoff = 'Choose a drop-off address from the suggestions.'
    if (kind === 'scheduled' && new Date(when).getTime() < Date.now() + 10 * 60 * 1000) errs.scheduled_at = 'Choose a time at least 10 minutes from now.'
    setErrors(errs)
    setFormError('')
    if (Object.keys(errs).length) return
    setSaving(true)
    try {
      const body: Record<string, unknown> = {
        passenger_name: name.trim(), passenger_phone: phone.trim(), pickup, dropoff, has_pet: hasPet,
        pet_details: hasPet ? petDetails.trim() : '', amenities, guests, vehicle_class: vehicleClass || null,
        booking_type: kind, scheduled_at: kind === 'scheduled' ? new Date(when).toISOString() : null,
        route_preference: pref, route_index: plan ? routeIndex : null,
      }
      if (mode === 'dispatch') Object.assign(body, { passenger_email: email.trim(), payment_method: payment, corporate: corporate || null, notes })
      const res = await api<{ booking: Booking; notifications?: BookingNotifications }>(
        mode === 'dispatch' ? '/api/dispatch/bookings/' : '/api/bookings/', { body })
      onCreated(res.booking, res.notifications)
    } catch (err) {
      if (err instanceof ApiError) {
        setErrors(err.fields)
        setFormError(Object.keys(err.fields).length ? 'Please check the highlighted details.' : err.message)
      } else setFormError('Something went wrong. Please try again.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <form className="bf" onSubmit={submit} noValidate>
      <div className="stack loose">
        <section className="card pad stack">
          <span className="section-label">Passenger</span>
          <div className="grid c2">
            <Field label="Name" error={errors.passenger_name}>
              <input className={`input ${errors.passenger_name ? 'invalid' : ''}`} value={name} onChange={(e) => setName(e.target.value)} placeholder="Full name" autoComplete="name" />
            </Field>
            <Field label="Mobile number" error={errors.passenger_phone}>
              <input className={`input ${errors.passenger_phone ? 'invalid' : ''}`} value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+44 7700 900123" inputMode="tel" autoComplete="tel" />
            </Field>
          </div>
          {mode === 'dispatch' && (
            <Field label="Email (optional)" error={errors.passenger_email} hint="If it matches a registered client, the booking appears in their portal.">
              <input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="passenger@example.com" />
            </Field>
          )}
        </section>

        <section className="card pad stack">
          <span className="section-label">Journey</span>
          <Field label="Pickup location" error={errors.pickup}>
            <AddressInput value={pickup} onChange={setPickup} kind="pickup" placeholder="Start typing an address, postcode or landmark" invalid={!!errors.pickup} />
          </Field>
          <Field label="Drop-off" error={errors.dropoff}>
            <AddressInput value={dropoff} onChange={setDropoff} kind="dropoff" placeholder="Where are you going?" invalid={!!errors.dropoff} near={pickup} />
          </Field>

          <Field label="When">
            <div className="segmented" role="tablist">
              <button type="button" className={kind === 'now' ? 'on' : ''} onClick={() => setKind('now')}><Zap size={14} style={{ verticalAlign: -2, marginRight: 6 }} />Book now</button>
              <button type="button" className={kind === 'scheduled' ? 'on' : ''} onClick={() => setKind('scheduled')}><Clock size={14} style={{ verticalAlign: -2, marginRight: 6 }} />Schedule a ride</button>
            </div>
          </Field>
          {kind === 'scheduled' && (
            <Field label="Pickup date and time" error={errors.scheduled_at}>
              <input className={`input ${errors.scheduled_at ? 'invalid' : ''}`} type="datetime-local" value={when} min={toLocalInput(new Date())} onChange={(e) => setWhen(e.target.value)} />
            </Field>
          )}
        </section>

        <section className="card pad stack">
          <span className="section-label">Your ride</span>
          <div className="grid c2">
            <Field label="Number of guests">
              <div className="stepper">
                <button type="button" onClick={() => setGuests((g) => Math.max(1, g - 1))} disabled={guests <= 1} aria-label="Fewer guests">−</button>
                <span className="num">{guests}</span>
                <button type="button" onClick={() => setGuests((g) => Math.min(maxSeats, g + 1))} disabled={guests >= maxSeats} aria-label="More guests">+</button>
              </div>
            </Field>
            <Field label="Vehicle">
              <select className="select" value={vehicleClass} onChange={(e) => setVehicleClass(e.target.value)}>
                <option value="">Best fit for {guests} guest{guests > 1 ? 's' : ''}</option>
                {(meta?.vehicle_classes ?? []).map((v) => (
                  <option key={v.key} value={v.key} disabled={v.seats < guests}>{v.label} · {v.example} · {v.seats} seats</option>
                ))}
              </select>
            </Field>
          </div>

          <Field label="Amenities you want in the car">
            <div className="multi" ref={amenityBox}>
              <button type="button" className="input multi-btn" onClick={() => setAmenitiesOpen((o) => !o)} aria-expanded={amenitiesOpen}>
                <span className={`truncate ${amenities.length ? '' : 'faint'}`}>{amenityLabel}</span>
                <ChevronDown size={16} className="muted" />
              </button>
              {amenitiesOpen && (
                <div className="multi-menu">
                  {(meta?.amenities ?? []).map((a) => (
                    <label key={a.key}>
                      <input type="checkbox" checked={amenities.includes(a.key)} onChange={() => toggleAmenity(a.key)} />
                      <span className="grow">{a.label}</span>
                      <span className="small muted">{a.price ? `+${money(a.price, currency, 0)}` : 'Complimentary'}</span>
                    </label>
                  ))}
                </div>
              )}
            </div>
          </Field>

          <label className="check">
            <input type="checkbox" checked={hasPet} onChange={(e) => setHasPet(e.target.checked)} />
            <PawPrint size={15} /> Travelling with a pet
            {meta && <span className="small muted">(+{money(meta.pet_surcharge, currency, 0)})</span>}
          </label>
          {hasPet && (
            <Field label="Tell us about your pet">
              <input className="input" value={petDetails} onChange={(e) => setPetDetails(e.target.value)} placeholder="e.g. Small dog in a carrier" maxLength={120} />
            </Field>
          )}
        </section>

        <section className="card pad stack">
          <div className="row between">
            <span className="section-label">Route <span className="faint" style={{ textTransform: 'none', letterSpacing: 0 }}>· optional</span></span>
            {planning && <span className="row small muted"><Spinner /> Finding routes…</span>}
          </div>
          <Field label="Tell us how you would like to travel" hint="Write it in your own words — we will pick the matching route. You can also tap a route below or on the map.">
            <div className="row">
              <input className="input grow" value={prefText} onChange={(e) => setPrefText(e.target.value)} maxLength={300}
                placeholder="e.g. I want to go from Mayfair to Heathrow via Hammersmith"
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); setPref(prefText.trim()) } }} />
              <button type="button" className="btn navy" onClick={() => setPref(prefText.trim())} disabled={!pickup || !dropoff || prefText.trim() === pref}>
                <Sparkles size={15} /> Apply
              </button>
            </div>
          </Field>
          <div className="row wrap">
            {PREF_EXAMPLES.map((ex) => (
              <button type="button" key={ex} className="chip" onClick={() => { setPrefText(ex); setPref(ex) }}>{ex}</button>
            ))}
            {pref && <button type="button" className="link small" onClick={() => { setPrefText(''); setPref('') }}>Clear preference</button>}
          </div>
          {plan?.note && <div className="alert info">{plan.note}</div>}
          {planError && <div className="alert bad">{planError}</div>}
          {!pickup || !dropoff ? (
            <div className="small muted row"><RouteIcon size={15} /> Choose a pickup and drop-off to see the available routes.</div>
          ) : (
            <div className="stack tight" style={{ gap: 8 }}>
              {(plan?.routes ?? []).map((r) => (
                <button type="button" key={r.index} className={`route-opt ${r.index === routeIndex ? 'on' : ''}`} onClick={() => setRouteIndex(r.index)} aria-pressed={r.index === routeIndex}>
                  <span className="swatch" />
                  <span className="grow">
                    <span className="strong" style={{ display: 'block' }}>{r.label}</span>
                    <span className="small muted">{r.summary} · {km(r.distance_m)} · {minutes(r.duration_s)}{r.approximate ? ' · estimate' : ''}</span>
                  </span>
                  <span className="strong num">{money(r.fare, currency)}</span>
                </button>
              ))}
            </div>
          )}
        </section>

        {mode === 'dispatch' && (
          <section className="card pad stack">
            <span className="section-label">Billing & notes</span>
            <div className="grid c2">
              <Field label="Payment method">
                <select className="select" value={payment} onChange={(e) => setPayment(e.target.value)}>
                  <option value="card">Card</option>
                  <option value="account">Corporate account</option>
                  <option value="cash">Cash</option>
                </select>
              </Field>
              <Field label="Corporate account">
                <select className="select" value={corporate} onChange={(e) => { setCorporate(e.target.value); if (e.target.value) setPayment('account') }}>
                  <option value="">None</option>
                  {(corporates?.results ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </Field>
            </div>
            <Field label="Internal notes">
              <textarea className="textarea" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} placeholder="Flight number, meet & greet, access codes…" />
            </Field>
          </section>
        )}

        <section className="stack">
          <div className="fare-box">
            <div>
              <div className="small" style={{ opacity: 0.75 }}>{route ? `${km(route.distance_m)} · ${minutes(route.duration_s)}` : 'Estimated fare'}</div>
              <div className="fare num">{route ? money(route.fare, currency) : '—'}</div>
            </div>
            <button className="btn primary lg" type="submit" disabled={saving || planning}>
              {saving ? <Spinner /> : null}
              {kind === 'now' ? 'Book now' : 'Schedule ride'}
            </button>
          </div>
          {formError && <div className="alert bad">{formError}</div>}
        </section>
      </div>

      <div className="bf-map card">
        <MapView routes={mapRoutes} markers={mapMarkers} onSelectRoute={(id) => setRouteIndex(Number(id))}
          fitKey={`${pickup?.lat ?? ''},${pickup?.lng ?? ''}|${dropoff?.lat ?? ''},${dropoff?.lng ?? ''}|${plan?.routes.length ?? 0}`} />
      </div>
    </form>
  )
}
