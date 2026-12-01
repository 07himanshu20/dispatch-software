/* Shown when a driver is opened in the roster: their documents, and their phone-app sign-in. */
import { useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { ExternalLink, FileText, KeyRound, Smartphone, Trash2, Upload } from 'lucide-react'
import { Loading, Spinner, StatusPill, useLoad, useToast } from '../../../components/ui'
import { api, backendUrl, readSession } from '../../../lib/api'
import { date } from '../../../lib/format'
import type { Row } from '../../../lib/types'

interface Doc {
  id: number
  kind: string
  kind_label: string
  name: string
  expires_on: string | null
  days_left: number | null
  note: string
  uploaded_by: string
  uploaded_at: string
  status: 'valid' | 'expiring' | 'expired' | 'no_expiry'
}

interface DocList {
  results: Doc[]
  kinds: { key: string; label: string }[]
  has_pin: boolean
}

/** Files are private, so they are fetched with the sign-in and opened from memory. */
export async function openPrivateFile(path: string, authorization: string) {
  const res = await fetch(backendUrl(path), { headers: { Authorization: authorization } })
  if (!res.ok) throw new Error('The file could not be opened.')
  const url = URL.createObjectURL(await res.blob())
  window.open(url, '_blank', 'noopener')
  window.setTimeout(() => URL.revokeObjectURL(url), 60000)
}

export function expiryLabel(doc: { status: string; days_left: number | null; expires_on: string | null }) {
  if (doc.status === 'no_expiry') return 'No expiry date'
  if (doc.status === 'expired') return `Expired ${date(doc.expires_on)}`
  if (doc.status === 'expiring') return `${doc.days_left} days left`
  return `Valid to ${date(doc.expires_on)}`
}

export default function DriverTools({ driver }: { driver: Row }) {
  const toast = useToast()
  const base = `/api/dispatch/drivers/${driver.id}`
  const { data, loading, error, reload } = useLoad<DocList>(() => api(`${base}/documents/`), [driver.id])
  const [kind, setKind] = useState('pco_licence')
  const [expires, setExpires] = useState('')
  const [busy, setBusy] = useState('')
  const [pin, setPin] = useState('')
  const file = useRef<HTMLInputElement>(null)

  const upload = async (e: FormEvent) => {
    e.preventDefault()
    const chosen = file.current?.files?.[0]
    if (!chosen) {
      toast('Choose a file first', 'bad')
      return
    }
    const form = new FormData()
    form.set('file', chosen)
    form.set('kind', kind)
    if (expires) form.set('expires_on', expires)
    setBusy('upload')
    try {
      await api(`${base}/documents/`, { form })
      toast('Document attached', 'ok')
      setExpires('')
      if (file.current) file.current.value = ''
      reload()
    } catch (err) {
      toast((err as Error).message, 'bad')
    } finally {
      setBusy('')
    }
  }

  const remove = async (doc: Doc) => {
    setBusy(`del${doc.id}`)
    try {
      await api(`/api/dispatch/driver-documents/${doc.id}/`, { method: 'DELETE' })
      toast('Document removed', 'ok')
      reload()
    } catch (err) {
      toast((err as Error).message, 'bad')
    } finally {
      setBusy('')
    }
  }

  const savePin = async (e: FormEvent) => {
    e.preventDefault()
    setBusy('pin')
    try {
      const res = await api<{ detail: string }>(`${base}/pin/`, { body: { pin } })
      toast(res.detail, 'ok')
      setPin('')
      reload()
    } catch (err) {
      toast((err as Error).message, 'bad')
    } finally {
      setBusy('')
    }
  }

  return (
    <div className="dtools">
      <div className="dtools-box">
        <div className="row between">
          <span className="section-label">Documents ({data?.results.length ?? 0})</span>
        </div>
        {loading && !data ? <Loading label="Loading documents…" /> : error && !data ? <div className="alert bad">{error}</div> : (
          <div>
            {data?.results.length === 0 && <div className="small muted">No documents yet. Attach the PCO licence, driving licence, DBS certificate and insurance below.</div>}
            {data?.results.map((doc) => (
              <div className="dtools-doc" key={doc.id}>
                <span className="dtools-doc-icon"><FileText size={16} /></span>
                <div className="grow" style={{ minWidth: 0 }}>
                  <div className="strong truncate">{doc.kind_label}</div>
                  <div className="small muted truncate">{doc.name} · added by {doc.uploaded_by === 'driver' ? 'the driver' : 'the office'} on {date(doc.uploaded_at)}</div>
                </div>
                <StatusPill status={doc.status === 'no_expiry' ? '' : doc.status} label={expiryLabel(doc)} />
                <button type="button" className="btn sm" onClick={() => openPrivateFile(`/api/dispatch/driver-documents/${doc.id}/`, `Token ${readSession()?.token ?? ''}`).catch((err) => toast(err.message, 'bad'))}>
                  <ExternalLink size={14} /> Open
                </button>
                <button type="button" className="btn sm icon danger" aria-label="Remove document" title="Remove" disabled={busy === `del${doc.id}`} onClick={() => remove(doc)}><Trash2 size={14} /></button>
              </div>
            ))}
          </div>
        )}
        <form className="dtools-upload" onSubmit={upload}>
          <div className="field">
            <label>Document type</label>
            <select className="select" value={kind} onChange={(e) => setKind(e.target.value)}>
              {(data?.kinds ?? [{ key: 'pco_licence', label: 'PCO licence' }]).map((k) => <option key={k.key} value={k.key}>{k.label}</option>)}
            </select>
          </div>
          <div className="field">
            <label>Expiry date</label>
            <input className="input" type="date" value={expires} onChange={(e) => setExpires(e.target.value)} />
          </div>
          <div className="dtools-file">
            <input ref={file} type="file" accept="application/pdf,image/*" aria-label="Document file" />
            <span className="grow" />
            <button className="btn navy" disabled={busy === 'upload'}>{busy === 'upload' ? <Spinner /> : <Upload size={15} />} Attach document</button>
          </div>
        </form>
      </div>

      <div className="dtools-box">
        <div className="row" style={{ gap: 10 }}>
          <span className="dtools-doc-icon"><Smartphone size={16} /></span>
          <div>
            <div className="strong">Driver phone app</div>
            <div className="small muted">{data?.has_pin ? 'A PIN is set. The driver can sign in.' : 'No PIN yet. Set one so the driver can sign in.'}</div>
          </div>
        </div>
        <p className="small muted">
          The driver opens <a className="link" href="/driver" target="_blank" rel="noreferrer">{window.location.host}/driver</a> on their phone, adds it to the home screen,
          and signs in with the mobile number <b>{driver.phone}</b> and the PIN you set here. Jobs you allocate appear on their phone.
        </p>
        <form className="row" onSubmit={savePin}>
          <input className="input" inputMode="numeric" pattern="\d{4,6}" maxLength={6} required placeholder="New 4–6 digit PIN" value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} aria-label="New PIN" />
          <button className="btn" disabled={busy === 'pin' || pin.length < 4}>{busy === 'pin' ? <Spinner /> : <KeyRound size={15} />} {data?.has_pin ? 'Reset PIN' : 'Set PIN'}</button>
        </form>
      </div>
    </div>
  )
}
