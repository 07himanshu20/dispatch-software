/* Helpers shared by the dispatch section screens. */
import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { Check, Copy, Star } from 'lucide-react'
import { StatusPill } from '../../../components/ui'
import { date, dateTime, humanize, money, number } from '../../../lib/format'

export type ColType = 'text' | 'money' | 'date' | 'datetime' | 'status' | 'number' | 'bool' | 'rating'

export function today(): string {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** Whole days from today until an ISO date (negative when past). null when there is no date. */
export function daysUntil(value: string | null | undefined): number | null {
  if (!value) return null
  const target = new Date(value.slice(0, 10) + 'T00:00:00').getTime()
  const now = new Date(today() + 'T00:00:00').getTime()
  return Math.round((target - now) / 86400000)
}

export function num(value: unknown): number {
  const n = Number(value ?? 0)
  return Number.isFinite(n) ? n : 0
}

export function sum<T>(rows: T[], pick: (row: T) => unknown): number {
  return rows.reduce((total, row) => total + num(pick(row)), 0)
}

export function useDebounced<T>(value: T, delay = 300): T {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delay)
    return () => window.clearTimeout(timer)
  }, [value, delay])
  return debounced
}

export function Stars({ value, size = 14 }: { value: number; size?: number }) {
  const rounded = Math.round(value)
  return (
    <span className="stars" aria-label={`${value} out of 5`}>
      {[1, 2, 3, 4, 5].map((i) => (
        <Star key={i} size={size} className={i <= rounded ? 'on' : ''} fill={i <= rounded ? 'currentColor' : 'none'} />
      ))}
    </span>
  )
}

/** Plain-text value for CSV export, sorting and search. */
export function plain(value: unknown, type: ColType = 'text'): string {
  if (value === null || value === undefined || value === '') return ''
  if (type === 'bool') return value ? 'Yes' : 'No'
  if (type === 'status') return humanize(String(value))
  if (typeof value === 'object') return JSON.stringify(value)
  return String(value)
}

/** Formatted value for display. */
export function formatValue(value: unknown, type: ColType = 'text', label?: string): ReactNode {
  if (type === 'bool') return <span className={`pill plain ${value ? 'ok' : ''}`}>{value ? 'Yes' : 'No'}</span>
  if (value === null || value === undefined || value === '') return <span className="faint">—</span>
  switch (type) {
    case 'money':
      return <span className="num">{money(value as number)}</span>
    case 'number':
      return <span className="num">{number(value as number)}</span>
    case 'date':
      return <span className="nowrap">{date(String(value))}</span>
    case 'datetime':
      return <span className="nowrap">{dateTime(String(value))}</span>
    case 'status':
      return <StatusPill status={String(value)} label={label} />
    case 'rating':
      return (
        <span className="row" style={{ gap: 6 }}>
          <Stars value={num(value)} />
          <span className="num small muted">{num(value).toFixed(num(value) % 1 ? 2 : 0)}</span>
        </span>
      )
    default:
      return label ?? String(value)
  }
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/
const ISO_DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/
const MONEY_KEY = /(amount|total|subtotal|vat|price|fare|gross|net|commission$|credit_limit|estimated_value|spend)/
const STATUS_KEY = /^(status|stage|priority|direction|category|kind|source|channel|method|role|vehicle_class)$/

/** Guess how to show a field from its name and value (used by the automatic detail grid). */
export function guessType(key: string, value: unknown): ColType {
  if (typeof value === 'boolean') return 'bool'
  if (key === 'rating') return 'rating'
  if (typeof value === 'string' && ISO_DATETIME.test(value)) return 'datetime'
  if (typeof value === 'string' && ISO_DATE.test(value)) return 'date'
  if (key === 'status' || key === 'stage' || key === 'priority') return 'status'
  if (MONEY_KEY.test(key) && !key.endsWith('_pct') && value !== '' && !Number.isNaN(Number(value))) return 'money'
  return 'text'
}

/** Every scalar field of a record as a label/value grid. */
export function DetailGrid({ row, hide = [], types = {}, labels = {} }: { row: Record<string, any>; hide?: string[]; types?: Record<string, ColType>; labels?: Record<string, string> }) {
  const keys = Object.keys(row).filter((k) => k !== 'id' && !k.endsWith('_label') && !hide.includes(k) && (row[k] === null || typeof row[k] !== 'object'))
  return (
    <dl className="dl">
      {keys.map((k) => {
        const type = types[k] ?? guessType(k, row[k])
        const label = row[`${k}_label`]
        const shown = STATUS_KEY.test(k) && type === 'text' && !label ? humanize(String(row[k] ?? '')) || undefined : label
        return (
          <div key={k}>
            <dt>{labels[k] ?? humanize(k.replace(/_pct$/, ' %').replace(/_no$/, ' number'))}</dt>
            <dd>{formatValue(row[k], type, shown || undefined)}</dd>
          </div>
        )
      })}
    </dl>
  )
}

function csvCell(value: unknown): string {
  const s = String(value ?? '')
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export function downloadCsv(filename: string, header: string[], rows: unknown[][]) {
  const text = [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\n')
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}

export function CopyButton({ text, label = 'Copy', className = 'btn sm' }: { text: string; label?: string; className?: string }) {
  const [done, setDone] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
    } catch {
      const area = document.createElement('textarea')
      area.value = text
      document.body.appendChild(area)
      area.select()
      document.execCommand('copy')
      area.remove()
    }
    setDone(true)
    window.setTimeout(() => setDone(false), 1600)
  }
  return (
    <button type="button" className={className} onClick={copy}>
      {done ? <Check size={14} /> : <Copy size={14} />} {done ? 'Copied' : label}
    </button>
  )
}

/** Scroll a table row into view after it has been expanded from a KPI dropdown. */
export function scrollToRow(id: string) {
  window.setTimeout(() => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 60)
}
