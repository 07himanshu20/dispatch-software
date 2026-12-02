import { useEffect, useRef, useState } from 'react'
import { Check, MapPin } from 'lucide-react'
import { api } from '../lib/api'
import type { Place } from '../lib/types'
import { Spinner, useClickOutside } from './ui'

interface Props {
  value: Place | null
  onChange: (place: Place | null) => void
  placeholder?: string
  kind?: 'pickup' | 'dropoff'
  invalid?: boolean
  /** Bias suggestions towards this point (e.g. the pickup, when choosing a drop-off). */
  near?: { lat: number; lng: number } | null
}

interface PhotonFeature {
  geometry: { coordinates: [number, number] }
  properties: Record<string, string | undefined>
}

/**
 * Backup for when our own server cannot reach the map service (it happens on shared hosting):
 * ask the same public address service straight from this browser, and return the same shape.
 */
async function searchFromBrowser(q: string, near: Props['near'], signal: AbortSignal): Promise<{ results: Place[] }> {
  const url = new URL('https://photon.komoot.io/api/')
  url.searchParams.set('q', q)
  url.searchParams.set('limit', '6')
  url.searchParams.set('lang', 'en')
  const bias = near ?? { lat: 51.5074, lng: -0.1278 }
  url.searchParams.set('lat', String(bias.lat))
  url.searchParams.set('lon', String(bias.lng))
  const res = await fetch(url, { signal })
  if (!res.ok) throw new Error('Address search is unavailable')
  const data = (await res.json()) as { features?: PhotonFeature[] }
  const seen = new Set<string>()
  const results: Place[] = []
  for (const f of data.features ?? []) {
    const p = f.properties
    const street = [p.housenumber, p.street].filter(Boolean).join(' ')
    const parts: string[] = []
    for (const part of [p.name, street, p.district, p.city || p.county, p.postcode, p.country]) {
      if (part && !parts.some((x) => x.toLowerCase() === part.toLowerCase())) parts.push(part)
    }
    const label = parts.join(', ')
    if (!label || seen.has(label)) continue
    seen.add(label)
    const [lng, lat] = f.geometry.coordinates
    results.push({ label, lat: Math.round(lat * 1e6) / 1e6, lng: Math.round(lng * 1e6) / 1e6, name: p.name || parts[0], city: p.city || p.county || '', country: p.country || '' })
  }
  return { results }
}

/** Text box that suggests real addresses as the user types; a place must be picked from the list. */
export default function AddressInput({ value, onChange, placeholder, kind = 'pickup', invalid, near }: Props) {
  const [text, setText] = useState(value?.label ?? '')
  const [results, setResults] = useState<Place[]>([])
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [active, setActive] = useState(0)
  const [note, setNote] = useState('')
  const box = useClickOutside<HTMLDivElement>(() => setOpen(false))
  const request = useRef<AbortController | null>(null)

  useEffect(() => {
    setText(value?.label ?? '')
  }, [value])

  useEffect(() => {
    const q = text.trim()
    if (!open || q.length < 3 || q === value?.label) {
      setResults([])
      setNote(open && q.length > 0 && q.length < 3 ? 'Keep typing to see suggestions…' : '')
      return
    }
    const timer = window.setTimeout(async () => {
      request.current?.abort()
      const ctrl = new AbortController()
      request.current = ctrl
      setBusy(true)
      try {
        const data = await api<{ results: Place[] }>('/api/places/', { params: { q, lat: near?.lat, lng: near?.lng }, signal: ctrl.signal })
          .catch((err) => {
            if ((err as Error).name === 'AbortError') throw err
            return searchFromBrowser(q, near, ctrl.signal)
          })
        setResults(data.results)
        setActive(0)
        setNote(data.results.length ? '' : 'No matching addresses. Try a street, postcode or landmark.')
      } catch (err) {
        if ((err as Error).name !== 'AbortError') {
          setResults([])
          setNote('Address search is unavailable right now.')
        }
      } finally {
        if (request.current === ctrl) setBusy(false)
      }
    }, 260)
    return () => window.clearTimeout(timer)
  }, [text, open, value, near?.lat, near?.lng])

  const pick = (place: Place) => {
    onChange(place)
    setText(place.label)
    setOpen(false)
    setResults([])
  }

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!open || !results.length) return
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActive((i) => (i + 1) % results.length)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((i) => (i - 1 + results.length) % results.length)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      pick(results[active])
    } else if (e.key === 'Escape') setOpen(false)
  }

  return (
    <div className="ac" ref={box}>
      <span className="ac-lead"><span className={`ac-dot ${kind === 'dropoff' ? 'drop' : ''}`} /></span>
      <input
        className={`input ${invalid ? 'invalid' : ''}`}
        value={text}
        placeholder={placeholder}
        autoComplete="off"
        role="combobox"
        aria-expanded={open}
        aria-autocomplete="list"
        onFocus={() => setOpen(true)}
        onKeyDown={onKeyDown}
        onChange={(e) => {
          setText(e.target.value)
          setOpen(true)
          if (value) onChange(null) // edited after choosing: the old coordinates no longer apply
        }}
      />
      <span className="ac-trail">{busy ? <Spinner /> : value ? <Check size={16} /> : null}</span>
      {open && (results.length > 0 || note) && (
        <div className="ac-menu" role="listbox">
          {results.map((p, i) => (
            <button type="button" key={`${p.lat},${p.lng},${i}`} role="option" aria-selected={i === active}
              className={`ac-item ${i === active ? 'active' : ''}`} onMouseEnter={() => setActive(i)} onClick={() => pick(p)}>
              <MapPin size={16} style={{ marginTop: 2, color: 'var(--muted)', flexShrink: 0 }} />
              <span className="grow">
                <span className="ac-name">{p.name || p.label.split(',')[0]}</span>
                <span className="small muted" style={{ display: 'block' }}>{p.label}</span>
              </span>
            </button>
          ))}
          {!results.length && note && <div className="ac-note">{note}</div>}
        </div>
      )}
    </div>
  )
}
