import type { Realm, User } from './types'

/**
 * Where the backend lives. Empty in development (Vite proxies /api, /v1 and /ws to Django).
 * On a separate host such as Vercel, set VITE_API_URL, e.g. https://api.example.com
 */
const BACKEND = ((import.meta.env.VITE_API_URL as string | undefined) ?? '').replace(/\/+$/, '')

/** Full address of a backend path such as /api/docs/. */
export function backendUrl(path: string): string {
  return BACKEND + path
}

/** Website address of the sister app (the client booking portal), for links between the two. */
export const SISTER_URL = ((import.meta.env.VITE_CLIENT_URL as string | undefined) ?? (import.meta.env.DEV ? 'http://127.0.0.1:5173' : '')).replace(/\/+$/, '')

/** This app's sign-in is kept under its own name, separate from the sister app's. */
export function currentRealm(): Realm {
  return 'dispatch'
}

const storageKey = (realm: Realm) => `meridian.session.${realm}`

export interface Session {
  token: string
  user: User
}

export function readSession(realm: Realm = currentRealm()): Session | null {
  try {
    const raw = localStorage.getItem(storageKey(realm))
    return raw ? (JSON.parse(raw) as Session) : null
  } catch {
    return null
  }
}

export function writeSession(session: Session | null, realm: Realm = currentRealm()) {
  try {
    if (session) localStorage.setItem(storageKey(realm), JSON.stringify(session))
    else localStorage.removeItem(storageKey(realm))
  } catch {
    /* storage unavailable: the session simply lasts for this page view */
  }
  window.dispatchEvent(new CustomEvent('meridian:session', { detail: realm }))
}

export class ApiError extends Error {
  status: number
  data: any
  field?: string

  constructor(message: string, status: number, data: any) {
    super(message)
    this.status = status
    this.data = data
    this.field = data?.field
  }

  /** Field-level validation messages, e.g. { passenger_phone: 'Enter a valid mobile number.' } */
  get fields(): Record<string, string> {
    const out: Record<string, string> = {}
    if (this.data && typeof this.data === 'object') {
      for (const [key, value] of Object.entries(this.data)) {
        if (key === 'detail' || key === 'field') continue
        out[key] = flatten(value)
      }
    }
    if (this.field) out[this.field] = this.message
    return out
  }
}

function flatten(value: unknown): string {
  if (Array.isArray(value)) return value.map(flatten).join(' ')
  if (value && typeof value === 'object') return Object.values(value).map(flatten).join(' ')
  return String(value)
}

interface Options {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE'
  body?: unknown
  form?: FormData
  params?: Record<string, string | number | boolean | null | undefined>
  signal?: AbortSignal
  /** Send without the sign-in token (login, signup, captcha). */
  anonymous?: boolean
}

export async function api<T = any>(path: string, opts: Options = {}): Promise<T> {
  const realm = currentRealm()
  const headers: Record<string, string> = {}
  const session = opts.anonymous ? null : readSession(realm)
  if (session) headers.Authorization = `Token ${session.token}`
  let body: BodyInit | undefined
  if (opts.form) body = opts.form
  else if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json'
    body = JSON.stringify(opts.body)
  }
  let url = BACKEND + path
  if (opts.params) {
    const qs = new URLSearchParams()
    for (const [k, v] of Object.entries(opts.params)) if (v !== null && v !== undefined && v !== '') qs.set(k, String(v))
    const s = qs.toString()
    if (s) url += (url.includes('?') ? '&' : '?') + s
  }
  let res: Response
  try {
    res = await fetch(url, { method: opts.method ?? (body ? 'POST' : 'GET'), headers, body, signal: opts.signal })
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err
    throw new ApiError('Cannot reach the server. Check that the backend is running.', 0, null)
  }
  if (res.status === 204) return undefined as T
  const text = await res.text()
  let data: any = null
  try {
    data = text ? JSON.parse(text) : null
  } catch {
    data = null
  }
  if (!res.ok) {
    if (res.status === 401 && session) writeSession(null, realm) // token expired or revoked
    const message = data?.detail ?? (data && typeof data === 'object' ? flatten(data) : '') ?? ''
    throw new ApiError(message || `Request failed (${res.status}).`, res.status, data)
  }
  return data as T
}

/** WebSocket URL for a path such as /ws/track/MC-ABC123/ with the current sign-in token. */
export function wsUrl(path: string): string {
  const session = readSession()
  const origin = BACKEND || window.location.origin
  return `${origin.replace(/^http/, 'ws')}${path}?token=${encodeURIComponent(session?.token ?? '')}`
}
