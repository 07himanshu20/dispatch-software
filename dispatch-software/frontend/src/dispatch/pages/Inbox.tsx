/* Inbox: booking requests that came in by WhatsApp or email.
   Open a message and it is read into a booking card. Check it, fix anything with the pencil, confirm. */
import { useEffect, useMemo, useState } from 'react'
import type { FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  ArrowRight, CalendarClock, Car, Check, CheckCircle2, ClipboardPaste, Mail, MapPin, MessageCircle, Pencil, Phone, RefreshCw,
  Sparkles, StickyNote, Trash2, Undo2, User, Users, Wallet,
} from 'lucide-react'
import AddressInput from '../../components/AddressInput'
import { Empty, Field, Loading, Modal, Spinner, useLoad, useToast } from '../../components/ui'
import { api, ApiError } from '../../lib/api'
import { dateTime, km, minutes, money, relative } from '../../lib/format'
import type { Booking, Meta, Place } from '../../lib/types'
import { PageHeader } from '../kit'
import { useLive } from '../live'
import type { InboxMessage } from '../live'

interface Draft {
  engine: 'gemini' | 'rules'
  is_booking_request: boolean
  passenger_name: string
  passenger_phone: string
  passenger_email: string
  pickup: Place | null
  pickup_text: string
  dropoff: Place | null
  dropoff_text: string
  booking_type: 'now' | 'scheduled'
  scheduled_at: string | null
  day: string
  clock: string
  guests: number
  vehicle_class: string
  vehicle_class_label: string
  flight_number: string
  notes: string
  estimate: { distance_m: number; duration_s: number; fare: number } | null
  missing: string[]
}

interface FullMessage extends InboxMessage {
  body: string
  parsed: Draft | null
}

interface Card {
  passenger_name: string
  passenger_phone: string
  passenger_email: string
  pickup: Place | null
  dropoff: Place | null
  now: boolean
  day: string
  clock: string
  guests: number
  vehicle_class: string
  notes: string
  payment_method: string
}

type Tab = 'new' | 'converted' | 'dismissed'
const TABS: [Tab, string][] = [['new', 'To review'], ['converted', 'Booked'], ['dismissed', 'Dismissed']]

function toCard(d: Draft): Card {
  return {
    passenger_name: d.passenger_name, passenger_phone: d.passenger_phone, passenger_email: d.passenger_email,
    pickup: d.pickup, dropoff: d.dropoff, now: d.booking_type === 'now', day: d.day, clock: d.clock,
    guests: d.guests, vehicle_class: d.vehicle_class, notes: d.notes, payment_method: 'card',
  }
}

/** What still has to be filled in before the card can become a booking. */
function gaps(c: Card): string[] {
  const out: string[] = []
  if (c.passenger_name.trim().length < 2) out.push('passenger name')
  if (!/^\+?[0-9 ()-]{7,20}$/.test(c.passenger_phone.trim())) out.push('mobile number')
  if (!c.pickup) out.push('pickup address')
  if (!c.dropoff) out.push('drop-off address')
  if (!c.now && !(c.day && c.clock)) out.push('pickup date and time')
  return out
}

function ChannelIcon({ channel, size = 16 }: { channel: string; size?: number }) {
  return <span className={`ib-chan ${channel}`}>{channel === 'email' ? <Mail size={size} /> : <MessageCircle size={size} />}</span>
}

// Sample messages for the demo buttons, used until a real WhatsApp number and mailbox are connected.
const DEMO_MESSAGES: Record<'whatsapp' | 'email', { sender_name: string; sender_contact: string; subject: string; body: string }[]> = {
  whatsapp: [
    { sender_name: 'Daniel Okafor', sender_contact: '+44 7700 900412', subject: '',
      body: 'Hi, can I get a car tomorrow at 9:30am from Paddington Station to Canary Wharf? Just me, one suitcase. Thanks, Daniel' },
    { sender_name: 'Sophie Laurent', sender_contact: '+44 7700 900518', subject: '',
      body: 'Hello! Need an MPV on Saturday 7pm from The Ritz London to the O2 Arena for 6 people please. Sophie' },
    { sender_name: 'Mark Ellison', sender_contact: '+44 7700 900733', subject: '',
      body: 'Morning. Airport run please: Heathrow Terminal 3 to Kensington High Street, Friday 6:15am, 2 passengers, flight VS4.' },
  ],
  email: [
    { sender_name: 'Helen Marsh', sender_contact: 'helen.marsh@oakfield-partners.example', subject: 'Car for client dinner on Thursday',
      body: 'Good afternoon,\n\nPlease book a luxury saloon for our client Mr Robert Hale on Thursday at 18:45, from 1 Canada Square, Canary Wharf to The Savoy, Strand. Two passengers. His mobile is 07700 900845.\n\nKind regards,\nHelen Marsh' },
    { sender_name: 'Imran Qureshi', sender_contact: 'imran.q@brightline-events.example', subject: 'Gatwick pickup next Monday',
      body: 'Hi team,\n\nCould you collect Ms Anna Weiss from Gatwick South Terminal next Monday at 14:20 and take her to the Royal Albert Hall? One passenger, two large cases. Contact number 07700 900926.\n\nThanks,\nImran' },
  ],
}

export default function Inbox() {
  const toast = useToast()
  const { inboxVersion, setInboxUnread } = useLive()
  const [params, setParams] = useSearchParams()
  const [tab, setTab] = useState<Tab>('new')
  const [pasting, setPasting] = useState(false)
  const [sending, setSending] = useState<'whatsapp' | 'email' | null>(null)

  /** Stand-in for a real WhatsApp / email connection: adds one sample message, as if it had just arrived. */
  const sendDemo = async (channel: 'whatsapp' | 'email') => {
    const pool = DEMO_MESSAGES[channel]
    const sample = pool[Math.floor(Math.random() * pool.length)]
    setSending(channel)
    try {
      const saved = await api<InboxMessage>('/api/dispatch/inbox/', { body: { channel, ...sample } })
      reload()
      setTab('new')
      open(saved.id)
    } catch (err) {
      toast((err as Error).message, 'bad')
    } finally {
      setSending(null)
    }
  }
  const selected = Number(params.get('m')) || null
  const list = useLoad(() => api<{ results: InboxMessage[]; unread: number }>('/api/dispatch/inbox/'), [])
  const { reload } = list

  useEffect(() => {
    if (inboxVersion) reload()
  }, [inboxVersion, reload])

  const rows = useMemo(() => (list.data?.results ?? []).filter((m) => m.status === tab), [list.data, tab])
  const counts = useMemo(() => {
    const c: Record<Tab, number> = { new: 0, converted: 0, dismissed: 0 }
    for (const m of list.data?.results ?? []) c[m.status] += 1
    return c
  }, [list.data])

  const open = (id: number | null) => setParams(id ? { m: String(id) } : {}, { replace: true })

  // A message opened from a notification may sit under another tab.
  useEffect(() => {
    const hit = selected && list.data?.results.find((m) => m.id === selected)
    if (hit && hit.status !== tab) setTab(hit.status)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, list.data])

  return (
    <div className="stack loose">
      <PageHeader title="Inbox"
        subtitle="Booking requests from WhatsApp and email. Open one, check the booking card, and confirm. Nothing is booked until you say so."
        actions={<>
          <button className="btn" disabled={!!sending} onClick={() => void sendDemo('whatsapp')}>
            {sending === 'whatsapp' ? <Spinner /> : <MessageCircle size={16} />} WhatsApp message <span className="ib-demo-tag">Demo</span>
          </button>
          <button className="btn" disabled={!!sending} onClick={() => void sendDemo('email')}>
            {sending === 'email' ? <Spinner /> : <Mail size={16} />} Email message <span className="ib-demo-tag">Demo</span>
          </button>
          <button className="btn primary" onClick={() => setPasting(true)}><ClipboardPaste size={16} /> Paste a message</button>
        </>} />

      <div className="alert info ib-demo-note">
        <b>Demo mode.</b> WhatsApp and email are not connected yet. The two demo buttons above drop in a sample
        message, so you can try the full flow: notification, booking card, edit, confirm.
      </div>

      <div className="ib">
        <div className="card ib-list">
          <div className="ib-tabs" role="tablist">
            {TABS.map(([key, label]) => (
              <button key={key} role="tab" aria-selected={tab === key} className={tab === key ? 'on' : ''} onClick={() => setTab(key)}>
                {label} <span className="ib-tab-n">{counts[key]}</span>
              </button>
            ))}
          </div>
          {list.loading && !list.data ? <Loading label="Loading messages…" /> : list.error && !list.data ? (
            <div className="alert bad" style={{ margin: 14 }}>{list.error}</div>
          ) : rows.length === 0 ? (
            <Empty title={tab === 'new' ? 'Nothing to review' : tab === 'converted' ? 'No booked messages yet' : 'Nothing dismissed'}
              hint={tab === 'new' ? 'New WhatsApp and email requests appear here the moment they arrive.' : undefined} />
          ) : (
            <div className="ib-rows">
              {rows.map((m) => (
                <button key={m.id} className={`ib-row ${selected === m.id ? 'on' : ''}`} onClick={() => open(m.id)}>
                  <ChannelIcon channel={m.channel} />
                  <span className="grow" style={{ minWidth: 0 }}>
                    <span className="row between" style={{ gap: 8 }}>
                      <span className="strong truncate">{m.sender_name || m.sender_contact || 'Unknown sender'}</span>
                      <span className="small faint nowrap">{relative(m.received_at)}</span>
                    </span>
                    {m.subject && <span className="small truncate" style={{ display: 'block' }}>{m.subject}</span>}
                    <span className="small muted ib-preview">{m.preview}</span>
                    {m.booking && <span className="pill ok" style={{ marginTop: 6 }}>Booked · {m.booking}</span>}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="ib-main">
          {selected ? (
            <MessagePanel key={selected} id={selected}
              onChanged={(unread, next) => {
                setInboxUnread(unread)
                reload()
                if (next) setTab(next)
              }} />
          ) : (
            <div className="card ib-blank">
              <Sparkles size={22} />
              <h3>Choose a message</h3>
              <p className="muted">The message is read for you and laid out as a booking card: who, where from, where to, when, how many. You only check it and confirm.</p>
            </div>
          )}
        </div>
      </div>

      {pasting && (
        <PasteModal onClose={() => setPasting(false)}
          onSaved={(m) => {
            setPasting(false)
            toast('Message added to the inbox', 'ok')
            setTab('new')
            reload()
            open(m.id)
          }} />
      )}
    </div>
  )
}

// ── One message: the original text beside the booking card ────────────
function MessagePanel({ id, onChanged }: { id: number; onChanged: (unread: number, tab?: Tab) => void }) {
  const toast = useToast()
  const { data: meta } = useLoad<Meta>(() => api('/api/meta/'), [])
  const [msg, setMsg] = useState<FullMessage | null>(null)
  const [error, setError] = useState('')
  const [reading, setReading] = useState(true)
  const [card, setCard] = useState<Card | null>(null)
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState('')
  const [created, setCreated] = useState<Booking | null>(null)

  const read = async (force = false) => {
    setReading(true)
    setError('')
    try {
      const m = await api<FullMessage>(`/api/dispatch/inbox/${id}/parse/`, { method: 'POST', body: force ? { force: true } : {} })
      setMsg(m)
      if (m.parsed) {
        const c = toCard(m.parsed)
        setCard(c)
        setEditing(m.status === 'new' && gaps(c).length > 0) // something is missing: open it for editing straight away
      }
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setReading(false)
    }
  }
  useEffect(() => {
    read()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id])

  const set = <K extends keyof Card>(key: K, value: Card[K]) => {
    setCard((c) => (c ? { ...c, [key]: value } : c))
    setFieldErrors({})
    setFormError('')
  }

  const confirm = async (e?: FormEvent) => {
    e?.preventDefault()
    if (!card) return
    const need = gaps(card)
    if (need.length) {
      setEditing(true)
      setFormError(`Please add the ${need.join(', ')}.`)
      return
    }
    setBusy(true)
    setFormError('')
    try {
      const res = await api<{ booking: Booking; unread: number }>(`/api/dispatch/inbox/${id}/convert/`, {
        body: {
          passenger_name: card.passenger_name.trim(), passenger_phone: card.passenger_phone.trim(), passenger_email: card.passenger_email.trim(),
          pickup: card.pickup, dropoff: card.dropoff, booking_type: card.now ? 'now' : 'scheduled',
          scheduled_at: card.now ? null : new Date(`${card.day}T${card.clock}`).toISOString(),
          guests: card.guests, vehicle_class: card.vehicle_class, notes: card.notes, payment_method: card.payment_method,
        },
      })
      setCreated(res.booking)
      toast(`Booking ${res.booking.reference} created from the message`, 'ok')
      onChanged(res.unread, 'converted')
    } catch (err) {
      if (err instanceof ApiError && Object.keys(err.fields).length) {
        setFieldErrors(err.fields)
        setEditing(true)
        setFormError(err.fields.scheduled_at || err.fields.dropoff || 'Please correct the highlighted fields.')
      } else setFormError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const dismiss = async (restore = false) => {
    setBusy(true)
    try {
      const res = await api<{ message: FullMessage; unread: number }>(`/api/dispatch/inbox/${id}/dismiss/`, { body: restore ? { restore: true } : {} })
      setMsg(res.message)
      toast(restore ? 'Message moved back to review' : 'Message dismissed', 'ok')
      onChanged(res.unread, restore ? 'new' : 'dismissed')
    } catch (err) {
      toast((err as Error).message, 'bad')
    } finally {
      setBusy(false)
    }
  }

  if (error && !msg) return <div className="card pad"><div className="alert bad">{error} <button className="link" onClick={() => read()}>Try again</button></div></div>
  if (!msg || !card) {
    return (
      <div className="card ib-blank">
        <Spinner />
        <h3>Reading the message…</h3>
        <p className="muted">Picking out the passenger, the addresses, the date and the time.</p>
      </div>
    )
  }

  const draft = msg.parsed!
  const need = gaps(card)
  const classes = meta?.vehicle_classes ?? []
  const classLabel = classes.find((v) => v.key === card.vehicle_class)?.label ?? draft.vehicle_class_label
  const whenText = card.now ? 'As soon as possible' : card.day && card.clock ? dateTime(new Date(`${card.day}T${card.clock}`).toISOString()) : ''
  const done = msg.status === 'converted' || !!created
  const reference = created?.reference ?? msg.booking

  return (
    <div className="ib-pair">
      <section className="card ib-original">
        <div className="card-head">
          <div className="row" style={{ gap: 10, minWidth: 0 }}>
            <ChannelIcon channel={msg.channel} size={18} />
            <div style={{ minWidth: 0 }}>
              <h3 className="truncate">{msg.sender_name || 'Unknown sender'}</h3>
              <div className="small muted truncate">{msg.sender_contact} · {msg.channel_label} · {dateTime(msg.received_at)}</div>
            </div>
          </div>
        </div>
        <div className="card-body">
          <div className="section-label" style={{ marginBottom: 8 }}>Original message</div>
          {msg.subject && <div className="strong" style={{ marginBottom: 6 }}>{msg.subject}</div>}
          <div className={`ib-bubble ${msg.channel}`}>{msg.body}</div>
        </div>
      </section>

      <form className="card ib-card" onSubmit={confirm}>
        <div className="card-head">
          <div>
            <h3>Booking card</h3>
            <div className="small muted">
              {draft.engine === 'gemini' ? 'Read from the message by the AI assistant' : 'Read from the message by simple rules (AI is not reachable just now)'}
            </div>
          </div>
          {!done && msg.status === 'new' && (
            <div className="row" style={{ gap: 6 }}>
              <button type="button" className="btn sm icon" title="Read the message again" aria-label="Read the message again" disabled={reading || busy} onClick={() => read(true)}>
                {reading ? <Spinner /> : <RefreshCw size={14} />}
              </button>
              <button type="button" className={`btn sm ${editing ? 'navy' : ''}`} onClick={() => setEditing((v) => !v)} aria-pressed={editing}>
                {editing ? <><Check size={14} /> Done editing</> : <><Pencil size={14} /> Edit</>}
              </button>
            </div>
          )}
        </div>

        {done ? (
          <div className="card-body ib-done">
            <CheckCircle2 size={30} />
            <h3>Booked as {reference}</h3>
            <p className="muted">{card.passenger_name} · {whenText || '—'}</p>
            <div className="row wrap" style={{ justifyContent: 'center' }}>
              <Link className="btn primary" to={`/dispatch/bookings?ref=${reference}`}>Allocate a driver <ArrowRight size={15} /></Link>
            </div>
          </div>
        ) : (
          <div className="card-body stack">
            {!draft.is_booking_request && msg.status === 'new' && (
              <div className="alert warn">This does not look like a booking request. Dismiss it, or fill the card in by hand.</div>
            )}
            {need.length > 0 && msg.status === 'new' && (
              <div className="alert warn">Still needed: <b>{need.join(', ')}</b>. The message did not say, so please add {need.length === 1 ? 'it' : 'them'}.</div>
            )}
            {formError && <div className="alert bad" role="alert">{formError}</div>}

            {editing ? (
              <div className="stack">
                <div className="grid c2">
                  <Field label="Passenger name" error={fieldErrors.passenger_name}>
                    <input className="input" value={card.passenger_name} onChange={(e) => set('passenger_name', e.target.value)} />
                  </Field>
                  <Field label="Mobile number" error={fieldErrors.passenger_phone}>
                    <input className="input" inputMode="tel" value={card.passenger_phone} onChange={(e) => set('passenger_phone', e.target.value)} placeholder="+44 7…" />
                  </Field>
                </div>
                <Field label="Email (optional)" error={fieldErrors.passenger_email}>
                  <input className="input" type="email" value={card.passenger_email} onChange={(e) => set('passenger_email', e.target.value)} />
                </Field>
                <Field label="Pickup address" hint={!card.pickup && draft.pickup_text ? `The message said “${draft.pickup_text}”. Pick the right address from the list.` : undefined} error={fieldErrors.pickup}>
                  <AddressInput kind="pickup" value={card.pickup} onChange={(p) => set('pickup', p)} placeholder="Street, hotel, airport…" />
                </Field>
                <Field label="Drop-off address" hint={!card.dropoff && draft.dropoff_text ? `The message said “${draft.dropoff_text}”. Pick the right address from the list.` : undefined} error={fieldErrors.dropoff}>
                  <AddressInput kind="dropoff" value={card.dropoff} onChange={(p) => set('dropoff', p)} near={card.pickup} placeholder="Street, hotel, airport…" />
                </Field>
                <div className="grid c3">
                  <Field label="When">
                    <select className="select" value={card.now ? 'now' : 'later'} onChange={(e) => set('now', e.target.value === 'now')}>
                      <option value="later">On a date</option>
                      <option value="now">As soon as possible</option>
                    </select>
                  </Field>
                  <Field label="Date">
                    <input className="input" type="date" disabled={card.now} value={card.day} onChange={(e) => set('day', e.target.value)} />
                  </Field>
                  <Field label="Time" error={fieldErrors.scheduled_at ? ' ' : undefined}>
                    <input className="input" type="time" disabled={card.now} value={card.clock} onChange={(e) => set('clock', e.target.value)} />
                  </Field>
                </div>
                <div className="grid c3">
                  <Field label="Passengers">
                    <select className="select" value={card.guests}
                      onChange={(e) => {
                        const n = Number(e.target.value)
                        set('guests', n)
                        // A bigger party moves up to the first vehicle that seats everyone.
                        const fits = classes.find((v) => v.key === card.vehicle_class && v.seats >= n) ?? classes.find((v) => v.seats >= n)
                        if (fits && fits.key !== card.vehicle_class) set('vehicle_class', fits.key)
                      }}>
                      {[1, 2, 3, 4, 5, 6, 7].map((n) => <option key={n} value={n}>{n}</option>)}
                    </select>
                  </Field>
                  <Field label="Vehicle">
                    <select className="select" value={card.vehicle_class} onChange={(e) => set('vehicle_class', e.target.value)}>
                      {classes.map((v) => <option key={v.key} value={v.key} disabled={v.seats < card.guests}>{v.label} ({v.seats})</option>)}
                    </select>
                  </Field>
                  <Field label="Payment">
                    <select className="select" value={card.payment_method} onChange={(e) => set('payment_method', e.target.value)}>
                      <option value="card">Card</option>
                      <option value="cash">Cash to driver</option>
                      <option value="account">On account</option>
                    </select>
                  </Field>
                </div>
                <Field label="Note for the driver">
                  <textarea className="textarea" value={card.notes} maxLength={500} onChange={(e) => set('notes', e.target.value)} />
                </Field>
              </div>
            ) : (
              <dl className="ib-summary">
                <Line icon={<User size={16} />} label="Passenger" value={card.passenger_name} />
                <Line icon={<Phone size={16} />} label="Mobile" value={card.passenger_phone} extra={card.passenger_email} />
                <Line icon={<MapPin size={16} />} label="Pickup" value={card.pickup?.label} heard={draft.pickup_text} />
                <Line icon={<MapPin size={16} />} label="Drop-off" value={card.dropoff?.label} heard={draft.dropoff_text} />
                <Line icon={<CalendarClock size={16} />} label="When" value={whenText} />
                <Line icon={<Users size={16} />} label="Passengers" value={String(card.guests)} />
                <Line icon={<Car size={16} />} label="Vehicle" value={classLabel} />
                {card.notes && <Line icon={<StickyNote size={16} />} label="Note" value={card.notes} />}
                {draft.estimate && (
                  <Line icon={<Wallet size={16} />} label="Estimate" value={`about ${money(draft.estimate.fare)}`}
                    extra={`${km(draft.estimate.distance_m)} · ${minutes(draft.estimate.duration_s)} · final fare is set when you confirm`} />
                )}
              </dl>
            )}
          </div>
        )}

        {!done && (
          <div className="ib-foot">
            {msg.status === 'dismissed' ? (
              <button type="button" className="btn" disabled={busy} onClick={() => dismiss(true)}><Undo2 size={15} /> Move back to review</button>
            ) : (
              <>
                <button type="button" className="btn danger" disabled={busy} onClick={() => dismiss()}><Trash2 size={15} /> Dismiss</button>
                <button className="btn primary" disabled={busy}>{busy ? <Spinner /> : <Check size={16} />} Confirm booking</button>
              </>
            )}
          </div>
        )}
      </form>
    </div>
  )
}

function Line({ icon, label, value, extra, heard }: { icon: React.ReactNode; label: string; value?: string | null; extra?: string; heard?: string }) {
  return (
    <div className={`ib-line ${value ? '' : 'missing'}`}>
      <span className="ib-line-icon">{icon}</span>
      <dt>{label}</dt>
      <dd>
        {value || <span className="ib-need">Not in the message{heard ? ` (it said “${heard}”)` : ''}</span>}
        {extra && <span className="small muted" style={{ display: 'block' }}>{extra}</span>}
      </dd>
    </div>
  )
}

// ── Paste a message by hand ───────────────────────────────────────────
function PasteModal({ onClose, onSaved }: { onClose: () => void; onSaved: (m: InboxMessage) => void }) {
  const [channel, setChannel] = useState<'whatsapp' | 'email'>('whatsapp')
  const [name, setName] = useState('')
  const [contact, setContact] = useState('')
  const [subject, setSubject] = useState('')
  const [body, setBody] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!body.trim()) {
      setError('Paste the message text first.')
      return
    }
    setBusy(true)
    try {
      onSaved(await api<InboxMessage>('/api/dispatch/inbox/', { body: { channel, sender_name: name, sender_contact: contact, subject, body } }))
    } catch (err) {
      setError((err as Error).message)
      setBusy(false)
    }
  }

  return (
    <Modal title="Paste a message" onClose={onClose}
      footer={<>
        <button className="btn" type="button" onClick={onClose}>Cancel</button>
        <button className="btn primary" form="paste-form" disabled={busy}>{busy && <Spinner />} Add to inbox</button>
      </>}>
      <form id="paste-form" className="stack" onSubmit={submit}>
        <p className="muted">Copy a WhatsApp chat or an email here and it is read into a booking card, the same as a message that arrives by itself.</p>
        {error && <div className="alert bad">{error}</div>}
        <div className="segmented" style={{ alignSelf: 'flex-start' }}>
          <button type="button" className={channel === 'whatsapp' ? 'on' : ''} onClick={() => setChannel('whatsapp')}>WhatsApp</button>
          <button type="button" className={channel === 'email' ? 'on' : ''} onClick={() => setChannel('email')}>Email</button>
        </div>
        <div className="grid c2">
          <Field label="Sender name"><input className="input" value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <Field label={channel === 'email' ? 'Sender email' : 'Sender mobile'}>
            <input className="input" value={contact} onChange={(e) => setContact(e.target.value)} placeholder={channel === 'email' ? 'name@example.com' : '+44 7…'} />
          </Field>
        </div>
        {channel === 'email' && <Field label="Subject"><input className="input" value={subject} onChange={(e) => setSubject(e.target.value)} /></Field>}
        <Field label="Message">
          <textarea className="textarea" style={{ minHeight: 150 }} value={body} autoFocus
            onChange={(e) => {
              setBody(e.target.value)
              setError('')
            }}
            placeholder="Hi, can I book a car tomorrow at 9am from The Ritz to Heathrow Terminal 5 for 2 people?" />
        </Field>
      </form>
    </Modal>
  )
}
