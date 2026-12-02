/* The driver card: opens as a pop-up when a row of the Driver Roster is clicked.
   Search, photo and name, driver details, bank and app access, four document tiles, recent jobs. */
import { useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Camera, Car, ExternalLink, Eye, EyeOff, FileText, KeyRound, Pencil, Phone, RefreshCw, Search, Smartphone, Star, Trash2, Upload, X,
} from 'lucide-react'
import { Loading, Spinner, StatusPill, useLoad, useToast } from '../../../components/ui'
import { api, ApiError, backendUrl, readSession } from '../../../lib/api'
import { date, dateTime, initials, money, shortAddress } from '../../../lib/format'
import type { Row } from '../../../lib/types'
import { bookingLink } from '../Dashboard'
import { expiryLabel, openPrivateFile } from './driver-tools'
import type { PopupCtx } from './ResourcePage'
import './driver-card.css'

interface Profile {
  id: number; name: string; phone: string; email: string; status: string; status_label: string; rating: number; languages: string
  vehicle: string; vehicle_registration: string; has_photo: boolean; photo_version: string
  date_of_birth: string | null; dvla_code: string; licence_points: number
  claim_last_5y: boolean; refused_cover: boolean; non_motoring_conviction: boolean
  driving_since: string; previous_companies: string; call_sign: string; joined_on: string | null
  bank_account_number: string; bank_sort_code: string; last_login_at: string | null; has_pin: boolean; jobs_count: number
}
interface Doc {
  id: number; kind: string; kind_label: string; name: string; expires_on: string | null; days_left: number | null
  uploaded_by: string; uploaded_at: string; status: 'valid' | 'expiring' | 'expired' | 'no_expiry'
}
interface Job {
  reference: string; scheduled_at: string; status: string; status_label: string
  pickup_address: string; dropoff_address: string; passenger_name: string; fare: number
}
interface Jobs { mode: 'recent' | 'range'; count: number; total: number; results: Job[] }

/** The four document tiles, always shown in this order. */
const SLOTS = [
  { kind: 'driver_pco', label: 'Driver PCO' },
  { kind: 'driver_pco_1', label: 'Driver PCO 1' },
  { kind: 'driver_ttt', label: 'Driver TTT doc' },
  { kind: 'driver_test_card1', label: 'Driver Test Doc Card1' },
]
const SLOT_KINDS = SLOTS.map((s) => s.kind)
const IMAGE = /\.(jpe?g|png|webp)$/i
const auth = () => `Token ${readSession()?.token ?? ''}`
const yesNo = (v: boolean) => (v ? 'Yes' : 'No')

type Form = Pick<Profile, 'dvla_code' | 'licence_points' | 'claim_last_5y' | 'refused_cover' | 'non_motoring_conviction' | 'driving_since'
  | 'previous_companies' | 'call_sign' | 'bank_account_number' | 'bank_sort_code'> & { date_of_birth: string; joined_on: string }

const toForm = (p: Profile): Form => ({
  date_of_birth: p.date_of_birth ?? '', dvla_code: p.dvla_code, licence_points: p.licence_points, claim_last_5y: p.claim_last_5y,
  refused_cover: p.refused_cover, non_motoring_conviction: p.non_motoring_conviction, driving_since: p.driving_since,
  previous_companies: p.previous_companies, call_sign: p.call_sign, joined_on: p.joined_on ?? '',
  bank_account_number: p.bank_account_number, bank_sort_code: p.bank_sort_code,
})

/** Private files (photo, document previews) are fetched with the sign-in and shown from memory. */
function usePrivateImage(path: string | null) {
  const [url, setUrl] = useState('')
  useEffect(() => {
    if (!path) {
      setUrl('')
      return
    }
    let made = ''
    let gone = false
    fetch(backendUrl(path), { headers: { Authorization: auth() } })
      .then((r) => (r.ok ? r.blob() : Promise.reject(new Error('not found'))))
      .then((blob) => {
        if (gone) return
        made = URL.createObjectURL(blob)
        setUrl(made)
      })
      .catch(() => !gone && setUrl(''))
    return () => {
      gone = true
      if (made) URL.revokeObjectURL(made)
    }
  }, [path])
  return url
}

/** Text with the searched words marked. */
function Hi({ text, q }: { text: string; q: string }) {
  const at = q ? text.toLowerCase().indexOf(q) : -1
  if (at < 0) return <>{text}</>
  return <>{text.slice(0, at)}<mark>{text.slice(at, at + q.length)}</mark>{text.slice(at + q.length)}</>
}

export default function DriverCard({ driver, ctx }: { driver: Row; ctx: PopupCtx }) {
  const toast = useToast()
  const navigate = useNavigate()
  const base = `/api/dispatch/drivers/${driver.id}`
  const profile = useLoad<Profile>(() => api(`${base}/profile/`), [driver.id])
  const docs = useLoad<{ results: Doc[] }>(() => api(`${base}/documents/`), [driver.id])
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const ranged = !!from && !!to
  const jobs = useLoad<Jobs>(() => api(`${base}/jobs/`, { params: ranged ? { from, to } : {} }), [driver.id, ranged ? `${from}|${to}` : ''])

  const [search, setSearch] = useState('')
  const q = search.trim().toLowerCase()
  const [editing, setEditing] = useState(false)
  const [form, setForm] = useState<Form | null>(null)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState('')
  const [showAccount, setShowAccount] = useState(false)
  const [pin, setPin] = useState('')
  const photoInput = useRef<HTMLInputElement>(null)

  const p = profile.data
  const photo = usePrivateImage(p?.has_photo ? `${base}/photo/?v=${encodeURIComponent(p.photo_version)}` : null)

  // Escape closes the card (or leaves edit mode first).
  const closeRef = useRef(ctx.close)
  closeRef.current = ctx.close
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      if (editing) setEditing(false)
      else closeRef.current()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [editing])

  const hit = (...texts: (string | number | null | undefined)[]) => !q || texts.some((t) => String(t ?? '').toLowerCase().includes(q))

  // ── Profile: edit and save ──────────────────────────────────────────
  const startEdit = () => {
    if (!p) return
    setForm(toForm(p))
    setErrors({})
    setEditing(true)
  }
  const set = <K extends keyof Form>(key: K, value: Form[K]) => setForm((f) => (f ? { ...f, [key]: value } : f))
  const save = async (e: FormEvent) => {
    e.preventDefault()
    if (!form) return
    setBusy('save')
    setErrors({})
    try {
      await api(`${base}/profile/`, { method: 'PATCH', body: form })
      toast('Driver details saved', 'ok')
      setEditing(false)
      profile.reload()
    } catch (err) {
      if (err instanceof ApiError && Object.keys(err.fields).length) setErrors(err.fields)
      else toast((err as Error).message, 'bad')
    } finally {
      setBusy('')
    }
  }
  const uploadPhoto = async (file: File | undefined) => {
    if (!file) return
    const data = new FormData()
    data.set('photo', file)
    setBusy('photo')
    try {
      await api(`${base}/profile/`, { method: 'PATCH', form: data })
      toast('Photo updated', 'ok')
      profile.reload()
    } catch (err) {
      toast(err instanceof ApiError && err.fields.photo ? err.fields.photo : (err as Error).message, 'bad')
    } finally {
      setBusy('')
      if (photoInput.current) photoInput.current.value = ''
    }
  }
  const savePin = async (e: FormEvent) => {
    e.preventDefault()
    setBusy('pin')
    try {
      const res = await api<{ detail: string }>(`${base}/pin/`, { body: { pin } })
      toast(res.detail, 'ok')
      setPin('')
      profile.reload()
    } catch (err) {
      toast((err as Error).message, 'bad')
    } finally {
      setBusy('')
    }
  }

  // ── What the search leaves on screen ────────────────────────────────
  const details: { key: keyof Form; label: string; value: string }[] = p ? [
    { key: 'date_of_birth', label: 'Date of Birth', value: p.date_of_birth ? date(p.date_of_birth) : 'Not set' },
    { key: 'dvla_code', label: 'DVLA Code', value: p.dvla_code || 'Not set' },
    { key: 'licence_points', label: 'Points in driving licence', value: String(p.licence_points) },
    { key: 'claim_last_5y', label: 'Claim in last 5 years?', value: yesNo(p.claim_last_5y) },
    { key: 'refused_cover', label: 'Refused to cover?', value: yesNo(p.refused_cover) },
    { key: 'non_motoring_conviction', label: 'Non-motoring conviction?', value: yesNo(p.non_motoring_conviction) },
    { key: 'driving_since', label: 'Driving since (MM/YY)', value: p.driving_since || 'Not set' },
    { key: 'previous_companies', label: 'Previously worked companies', value: p.previous_companies || 'None listed' },
    { key: 'call_sign', label: 'Driver ID / Call sign', value: p.call_sign || 'Not set' },
    { key: 'joined_on', label: 'Join / Login date', value: p.joined_on ? date(p.joined_on) : 'Not set' },
  ] : []
  const masked = p?.bank_account_number ? `•••• ${p.bank_account_number.slice(-4)}` : 'Not set'
  const bank = p ? [
    { key: 'bank_account_number', label: 'Account number', value: showAccount ? p.bank_account_number || 'Not set' : masked, secret: true },
    { key: 'bank_sort_code', label: 'Sort code', value: p.bank_sort_code || 'Not set' },
    { key: 'last_login_at', label: 'Last login date', value: p.last_login_at ? dateTime(p.last_login_at) : 'Never signed in to the app' },
    { key: 'jobs_count', label: 'No. of jobs', value: String(p.jobs_count) },
  ] : []
  const shownDetails = editing ? details : details.filter((f) => hit(f.label, f.value))
  // A hidden account number is only found by its label, never by its digits.
  const shownBank = editing ? bank : bank.filter((f) => hit(f.label, f.secret && !showAccount ? '' : f.value))
  const appHit = hit('Driver phone app', 'PIN', 'app access')

  const allDocs = docs.data?.results ?? []
  const slots = SLOTS.map((s) => ({ ...s, doc: allDocs.find((d) => d.kind === s.kind) ?? null }))
  const shownSlots = slots.filter((s) => hit(s.label, s.doc?.name, s.doc ? expiryLabel(s.doc) : 'missing'))
  const others = allDocs.filter((d) => !SLOT_KINDS.includes(d.kind) && hit(d.kind_label, d.name))
  const jobRows = useMemo(() => jobs.data?.results ?? [], [jobs.data])
  const shownJobs = jobRows.filter((j) => hit(j.reference, j.pickup_address, j.dropoff_address, j.status_label, j.passenger_name, dateTime(j.scheduled_at)))
  const nothing = !!q && !editing && !shownDetails.length && !shownBank.length && !appHit && !shownSlots.length && !others.length && !shownJobs.length

  const field = (f: { key: string; label: string; value: string; secret?: boolean }) => (
    <div className="dc-field" key={f.key}>
      <dt><Hi text={f.label} q={q} /></dt>
      <dd>
        <span className={f.value.startsWith('Not set') || f.value.startsWith('None') || f.value.startsWith('Never') ? 'faint' : ''}>
          {f.secret && !showAccount ? f.value : <Hi text={f.value} q={q} />}
        </span>
        {f.secret && p?.bank_account_number && (
          <button type="button" className="dc-eye" onClick={() => setShowAccount((s) => !s)} aria-label={showAccount ? 'Hide account number' : 'Show account number'} title={showAccount ? 'Hide' : 'Show'}>
            {showAccount ? <EyeOff size={15} /> : <Eye size={15} />}
          </button>
        )}
      </dd>
    </div>
  )
  const input = (key: keyof Form, label: string, control: ReactNode) => (
    <div className="field" key={key}>
      <label>{label}</label>
      {control}
      {errors[key] && <span className="error">{errors[key]}</span>}
    </div>
  )
  const toggle = (key: 'claim_last_5y' | 'refused_cover' | 'non_motoring_conviction', label: string) => form && input(key, label, (
    <div className="segmented dc-toggle" role="group" aria-label={label}>
      <button type="button" className={!form[key] ? 'on' : ''} onClick={() => set(key, false)}>No</button>
      <button type="button" className={form[key] ? 'on' : ''} onClick={() => set(key, true)}>Yes</button>
    </div>
  ))

  return (
    <div className="overlay dc-overlay" onMouseDown={(e) => e.target === e.currentTarget && ctx.close()}>
      <div className="dc" role="dialog" aria-modal="true" aria-label={`Driver card: ${driver.name}`}>
        {/* ── Search ─────────────────────────────────────────────── */}
        <div className="dc-top">
          <label className="dc-search">
            <Search size={16} />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search this driver's details, documents and jobs…" aria-label="Search this driver" autoFocus />
            {search && <button type="button" onClick={() => setSearch('')} aria-label="Clear search"><X size={14} /></button>}
          </label>
          <button className="btn ghost icon" onClick={ctx.close} aria-label="Close"><X size={18} /></button>
        </div>

        <div className="dc-body">
          {profile.loading && !p ? <Loading label="Opening driver card…" /> : profile.error && !p ? <div className="alert bad">{profile.error}</div> : p && (
            <>
              {/* ── Photo and name ───────────────────────────────── */}
              <header className="dc-head">
                <div className="dc-photo">
                  {photo ? <img src={photo} alt={`Photo of ${p.name}`} /> : <span>{initials(p.name)}</span>}
                  <button type="button" onClick={() => photoInput.current?.click()} disabled={busy === 'photo'} aria-label={p.has_photo ? 'Replace photo' : 'Add photo'} title={p.has_photo ? 'Replace photo' : 'Add photo'}>
                    {busy === 'photo' ? <Spinner /> : <Camera size={15} />}
                  </button>
                  <input ref={photoInput} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => void uploadPhoto(e.target.files?.[0])} />
                </div>
                <div className="grow" style={{ minWidth: 0 }}>
                  <h2 className="dc-name">{p.name}</h2>
                  <div className="dc-meta">
                    <StatusPill status={p.status} label={p.status_label} />
                    <span><Phone size={14} /> {p.phone}</span>
                    <span><Car size={14} /> {p.vehicle || 'No vehicle assigned'}</span>
                    <span><Star size={14} /> {p.rating.toFixed(2)}</span>
                  </div>
                </div>
                <div className="dc-head-actions">
                  {ctx.actions.map((a) => (
                    <button key={a.label} className={`btn sm ${a.kind ?? ''}`} disabled={ctx.busy} onClick={() => ctx.run(a)}>{a.label}</button>
                  ))}
                </div>
              </header>

              {nothing && (
                <div className="dc-none">
                  <Search size={20} />
                  <div className="strong">Nothing on this card matches “{search.trim()}”</div>
                  <button className="btn sm" onClick={() => setSearch('')}>Clear search</button>
                </div>
              )}

              <form className="dc-edit" onSubmit={save}>
                {/* ── Driver details ─────────────────────────────── */}
                {(editing || shownDetails.length > 0) && (
                  <section className="dc-section">
                    <div className="dc-section-head">
                      <h3>Driver details</h3>
                      {!editing && <button type="button" className="btn sm" onClick={startEdit}><Pencil size={14} /> Edit</button>}
                    </div>
                    {editing && form ? (
                      <div className="dc-form">
                        {input('date_of_birth', 'Date of Birth', <input className="input" type="date" value={form.date_of_birth} onChange={(e) => set('date_of_birth', e.target.value)} />)}
                        {input('dvla_code', 'DVLA Code', <input className="input" value={form.dvla_code} maxLength={24} onChange={(e) => set('dvla_code', e.target.value)} />)}
                        {input('licence_points', 'Points in driving licence', <input className="input" type="number" min={0} max={12} value={form.licence_points} onChange={(e) => set('licence_points', Number(e.target.value))} />)}
                        {toggle('claim_last_5y', 'Claim in last 5 years?')}
                        {toggle('refused_cover', 'Refused to cover?')}
                        {toggle('non_motoring_conviction', 'Non-motoring conviction?')}
                        {input('driving_since', 'Driving since (MM/YY)', <input className="input" value={form.driving_since} placeholder="06/14" maxLength={5} inputMode="numeric"
                          onChange={(e) => set('driving_since', e.target.value.replace(/[^\d/]/g, ''))} />)}
                        {input('call_sign', 'Driver ID / Call sign', <input className="input" value={form.call_sign} maxLength={20} onChange={(e) => set('call_sign', e.target.value)} />)}
                        {input('joined_on', 'Join / Login date', <input className="input" type="date" value={form.joined_on} onChange={(e) => set('joined_on', e.target.value)} />)}
                        <div className="dc-wide">
                          {input('previous_companies', 'Previously worked companies', <input className="input" value={form.previous_companies} maxLength={255} placeholder="Company names, separated by commas" onChange={(e) => set('previous_companies', e.target.value)} />)}
                        </div>
                      </div>
                    ) : <dl className="dc-grid">{shownDetails.map(field)}</dl>}
                  </section>
                )}

                {/* ── Bank details and app access ────────────────── */}
                {(editing || shownBank.length > 0 || appHit) && (
                  <section className="dc-section">
                    <div className="dc-section-head"><h3>Bank details &amp; app access details</h3></div>
                    {editing && form ? (
                      <div className="dc-form">
                        {input('bank_account_number', 'Account number', <input className="input" value={form.bank_account_number} inputMode="numeric" maxLength={10} autoComplete="off" onChange={(e) => set('bank_account_number', e.target.value.replace(/\D/g, ''))} />)}
                        {input('bank_sort_code', 'Sort code', <input className="input" value={form.bank_sort_code} placeholder="20-45-77" maxLength={8} autoComplete="off" onChange={(e) => set('bank_sort_code', e.target.value.replace(/[^\d-]/g, ''))} />)}
                      </div>
                    ) : shownBank.length > 0 && <dl className="dc-grid four">{shownBank.map(field)}</dl>}
                    {editing && (
                      <div className="dc-save">
                        <button type="button" className="btn" onClick={() => setEditing(false)} disabled={busy === 'save'}>Cancel</button>
                        <button className="btn primary" disabled={busy === 'save'}>{busy === 'save' && <Spinner />} Save details</button>
                      </div>
                    )}
                  </section>
                )}
              </form>

              {!editing && appHit && (
                <form className="dc-app" onSubmit={savePin}>
                  <span className="dc-app-icon"><Smartphone size={16} /></span>
                  <div className="grow" style={{ minWidth: 0 }}>
                    <div className="strong">Driver phone app</div>
                    <div className="small muted">{p.has_pin ? `A PIN is set. The driver signs in with ${p.phone} and that PIN.` : 'No PIN yet. Set one so the driver can sign in.'}</div>
                  </div>
                  <input className="input" inputMode="numeric" pattern="\d{4,6}" maxLength={6} placeholder="New 4–6 digit PIN" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} aria-label="New PIN" />
                  <button className="btn" disabled={busy === 'pin' || pin.length < 4}>{busy === 'pin' ? <Spinner /> : <KeyRound size={15} />} {p.has_pin ? 'Reset PIN' : 'Set PIN'}</button>
                </form>
              )}

              {/* ── Documents: four tiles in a grid ──────────────── */}
              {!editing && (shownSlots.length > 0 || others.length > 0) && (
                <section className="dc-section">
                  <div className="dc-section-head"><h3>Driver's documents</h3><span className="small muted">PDF or photo, up to 8 MB</span></div>
                  {docs.loading && !docs.data ? <Loading label="Loading documents…" /> : (
                    <div className="dc-docs">
                      {shownSlots.map((s) => <DocTile key={s.kind} base={base} kind={s.kind} label={s.label} doc={s.doc} q={q} onChanged={docs.reload} />)}
                    </div>
                  )}
                  {others.length > 0 && (
                    <div className="dc-others">
                      <span className="section-label">Other documents</span>
                      {others.map((d) => <OtherDoc key={d.id} doc={d} q={q} onChanged={docs.reload} />)}
                    </div>
                  )}
                </section>
              )}

              {/* ── Recent jobs ──────────────────────────────────── */}
              {!editing && (!q || shownJobs.length > 0) && (
                <section className="dc-section">
                  <div className="dc-section-head">
                    <div>
                      <h3>Recent jobs</h3>
                      <span className="small muted" data-jobs-note>
                        {jobs.data ? (jobs.data.mode === 'range'
                          ? `${jobs.data.count} ${jobs.data.count === 1 ? 'job' : 'jobs'} from ${date(from)} to ${date(to)}`
                          : `Last ${jobs.data.count} of ${jobs.data.total} jobs`) : ' '}
                        {(from || to) && !ranged && ' · choose both dates to filter'}
                      </span>
                    </div>
                    <div className="dc-range">
                      <label>From <input className="input sm" type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} aria-label="From date" /></label>
                      <label>To <input className="input sm" type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} aria-label="To date" /></label>
                      {(from || to) && <button type="button" className="btn sm" onClick={() => { setFrom(''); setTo('') }}><RefreshCw size={13} /> Last 5</button>}
                    </div>
                  </div>
                  {jobs.loading && !jobs.data ? <Loading label="Loading jobs…" /> : jobs.error ? <div className="alert bad">{jobs.error}</div> : !shownJobs.length ? (
                    <div className="dc-empty">{ranged ? 'No jobs in these dates.' : 'This driver has not done a job yet.'}</div>
                  ) : (
                    <div className="dc-jobs">
                      {shownJobs.map((j) => (
                        <button type="button" className="dc-job" key={j.reference} onClick={() => navigate(bookingLink(j.reference, j.status))}>
                          <span className="dc-job-ref"><b className="mono"><Hi text={j.reference} q={q} /></b><span className="small muted">{dateTime(j.scheduled_at)}</span></span>
                          <span className="dc-job-route truncate"><Hi text={shortAddress(j.pickup_address)} q={q} /> → <Hi text={shortAddress(j.dropoff_address)} q={q} /></span>
                          <StatusPill status={j.status} label={j.status_label} />
                          <b className="num dc-job-fare">{money(j.fare)}</b>
                        </button>
                      ))}
                    </div>
                  )}
                </section>
              )}
            </>
          )}
        </div>

        {/* ── Name, mobile, vehicle and licence numbers use the usual driver form ── */}
        {!editing && (ctx.edit || ctx.remove) && (
          <div className="dc-foot">
            <span className="small muted">Name, mobile, vehicle and licence numbers</span>
            <span className="grow" />
            {ctx.edit && <button className="btn sm" onClick={ctx.edit}><Pencil size={14} /> Edit driver</button>}
            {ctx.remove && <button className="btn sm danger" onClick={ctx.remove}><Trash2 size={14} /> Delete</button>}
          </div>
        )}
      </div>
    </div>
  )
}

/** One of the four document slots. */
function DocTile({ base, kind, label, doc, q, onChanged }: { base: string; kind: string; label: string; doc: Doc | null; q: string; onChanged: () => void }) {
  const toast = useToast()
  const input = useRef<HTMLInputElement>(null)
  const [expires, setExpires] = useState(doc?.expires_on ?? '')
  const [busy, setBusy] = useState('')
  const isImage = !!doc && IMAGE.test(doc.name)
  const preview = usePrivateImage(isImage ? `/api/dispatch/driver-documents/${doc!.id}/` : null)
  useEffect(() => setExpires(doc?.expires_on ?? ''), [doc?.id, doc?.expires_on])

  const upload = async (file: File | undefined) => {
    if (!file) return
    const form = new FormData()
    form.set('file', file)
    form.set('kind', kind)
    if (expires) form.set('expires_on', expires)
    setBusy('upload')
    try {
      await api(`${base}/documents/`, { form })
      if (doc) await api(`/api/dispatch/driver-documents/${doc.id}/`, { method: 'DELETE' }) // a replacement takes the old file's place
      toast(`${label} ${doc ? 'replaced' : 'uploaded'}`, 'ok')
      onChanged()
    } catch (err) {
      toast((err as Error).message, 'bad')
    } finally {
      setBusy('')
      if (input.current) input.current.value = ''
    }
  }
  const remove = async () => {
    if (!doc) return
    setBusy('delete')
    try {
      await api(`/api/dispatch/driver-documents/${doc.id}/`, { method: 'DELETE' })
      toast(`${label} removed`, 'ok')
      onChanged()
    } catch (err) {
      toast((err as Error).message, 'bad')
    } finally {
      setBusy('')
    }
  }
  const changeExpiry = async (value: string) => {
    setExpires(value)
    if (!doc) return // kept and sent with the upload
    try {
      await api(`/api/dispatch/driver-documents/${doc.id}/`, { method: 'PATCH', body: { expires_on: value || null } })
      onChanged()
    } catch (err) {
      toast((err as Error).message, 'bad')
    }
  }
  const open = () => doc && openPrivateFile(`/api/dispatch/driver-documents/${doc.id}/`, auth()).catch((err) => toast(err.message, 'bad'))

  return (
    <article className={`dc-doc ${doc ? '' : 'missing'}`} data-kind={kind}>
      <button type="button" className="dc-doc-view" onClick={doc ? open : () => input.current?.click()} aria-label={doc ? `Open ${label}` : `Upload ${label}`}>
        {preview ? <img src={preview} alt="" /> : doc ? <FileText size={30} /> : <Upload size={24} />}
        {!doc && <span>Upload</span>}
      </button>
      <div className="dc-doc-body">
        <div className="strong truncate"><Hi text={label} q={q} /></div>
        <div className="small muted truncate" title={doc?.name}>{doc ? <Hi text={doc.name} q={q} /> : 'Not uploaded yet'}</div>
        {doc ? <StatusPill status={doc.status === 'no_expiry' ? '' : doc.status} label={expiryLabel(doc)} /> : <span className="pill warn plain">Missing</span>}
        <label className="dc-doc-exp">Expiry <input className="input sm" type="date" value={expires} onChange={(e) => void changeExpiry(e.target.value)} aria-label={`${label} expiry date`} /></label>
      </div>
      <div className="dc-doc-actions">
        <button type="button" className="btn sm" onClick={() => input.current?.click()} disabled={!!busy}>{busy === 'upload' ? <Spinner /> : <Upload size={14} />} {doc ? 'Replace' : 'Upload'}</button>
        {doc && <button type="button" className="btn sm icon" onClick={open} aria-label={`Open ${label}`} title="Open"><ExternalLink size={14} /></button>}
        {doc && <button type="button" className="btn sm icon danger" onClick={remove} disabled={!!busy} aria-label={`Delete ${label}`} title="Delete"><Trash2 size={14} /></button>}
      </div>
      <input ref={input} type="file" accept="application/pdf,image/jpeg,image/png,image/webp" hidden onChange={(e) => void upload(e.target.files?.[0])} />
    </article>
  )
}

/** A document attached earlier under another type: kept visible so nothing is lost. */
function OtherDoc({ doc, q, onChanged }: { doc: Doc; q: string; onChanged: () => void }) {
  const toast = useToast()
  const remove = async () => {
    try {
      await api(`/api/dispatch/driver-documents/${doc.id}/`, { method: 'DELETE' })
      toast('Document removed', 'ok')
      onChanged()
    } catch (err) {
      toast((err as Error).message, 'bad')
    }
  }
  return (
    <span className="dc-other">
      <FileText size={14} />
      <button type="button" className="link" title={doc.name} onClick={() => openPrivateFile(`/api/dispatch/driver-documents/${doc.id}/`, auth()).catch((err) => toast(err.message, 'bad'))}>
        <Hi text={doc.kind_label} q={q} />
      </button>
      <span className="small muted">{expiryLabel(doc)}</span>
      <button type="button" className="dc-other-x" onClick={remove} aria-label={`Delete ${doc.kind_label}`} title="Delete"><X size={13} /></button>
    </span>
  )
}
