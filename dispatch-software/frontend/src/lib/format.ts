export type Tone = 'ok' | 'warn' | 'bad' | 'info' | 'navy' | ''

const TONES: Record<string, Tone> = {
  // bookings
  pending: 'warn', allocated: 'info', en_route: 'info', arrived: 'info', on_trip: 'navy', completed: 'ok', cancelled: 'bad',
  // people and fleet
  available: 'ok', on_job: 'navy', off_duty: '', suspended: 'bad', active: 'ok', maintenance: 'warn', off_road: 'bad',
  inactive: '', on_hold: 'warn', closed: '', paused: 'warn', ended: '', left: '', trial: 'info',
  // finance
  draft: '', sent: 'info', paid: 'ok', overdue: 'bad', void: '', expired: '', approved: 'info', processed: 'ok',
  requested: 'warn', rejected: 'bad', unpaid: 'warn', invoiced: 'info', refunded: '',
  // crm, compliance, help desk
  new: 'info', contacted: 'navy', quoted: 'warn', won: 'ok', lost: 'bad', open: 'warn', investigating: 'info',
  resolved: 'ok', escalated: 'bad', held: 'warn', claimed: 'info', returned: 'ok', disposed: '',
  offered: 'warn', accepted: 'ok', declined: 'bad', expiring: 'warn',
  low: '', normal: 'info', high: 'warn', urgent: 'bad',
}

/** Colour tone for a status value; use as `className={'pill ' + tone(status)}`. */
export function tone(status: string | null | undefined): Tone {
  return TONES[String(status ?? '').toLowerCase()] ?? ''
}

/** 'on_trip' -> 'On trip' */
export function humanize(value: string | null | undefined): string {
  const s = String(value ?? '').replace(/_/g, ' ')
  return s ? s[0].toUpperCase() + s.slice(1) : ''
}

const SYMBOLS: Record<string, string> = { GBP: '£', USD: '$', EUR: '€', INR: '₹' }

export function money(value: number | string | null | undefined, currency = 'GBP', digits = 2): string {
  const n = Number(value ?? 0)
  const sym = SYMBOLS[currency] ?? currency + ' '
  return (n < 0 ? '-' : '') + sym + Math.abs(n).toLocaleString('en-GB', { minimumFractionDigits: digits, maximumFractionDigits: digits })
}

export function number(value: number | string | null | undefined): string {
  return Number(value ?? 0).toLocaleString('en-GB')
}

export function km(metres: number): string {
  return (metres / 1000).toFixed(metres < 10000 ? 1 : 0) + ' km'
}

export function minutes(seconds: number): string {
  const m = Math.max(1, Math.round(seconds / 60))
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`
}

export function date(value: string | null | undefined): string {
  if (!value) return '—'
  return new Date(value.length === 10 ? value + 'T00:00:00' : value).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
}

export function time(value: string | null | undefined): string {
  if (!value) return '—'
  return new Date(value).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
}

export function dateTime(value: string | null | undefined): string {
  if (!value) return '—'
  return new Date(value).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })
}

/** 'in 2 h', '5 min ago', 'Tomorrow 09:30' */
export function relative(value: string | null | undefined): string {
  if (!value) return '—'
  const diff = new Date(value).getTime() - Date.now()
  const abs = Math.abs(diff)
  const mins = Math.round(abs / 60000)
  if (mins < 1) return 'now'
  const text = mins < 60 ? `${mins} min` : mins < 1440 ? `${Math.round(mins / 60)} h` : `${Math.round(mins / 1440)} d`
  return diff > 0 ? `in ${text}` : `${text} ago`
}

export function initials(name: string): string {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase()).join('')
}

/** First part of an address, for compact lists. */
export function shortAddress(address: string): string {
  return address.split(',')[0]
}

/** Local value for <input type="datetime-local"> */
export function toLocalInput(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}
