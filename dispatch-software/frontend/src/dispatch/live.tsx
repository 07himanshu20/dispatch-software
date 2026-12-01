/* One WebSocket for the whole dispatch dashboard: fleet positions and booking events. */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useToast } from '../components/ui'
import { api, readSession, wsUrl } from '../lib/api'
import type { Booking, FleetDriver } from '../lib/types'

export interface LiveEvent {
  id: number
  /** created / allocated / dispatched / arrived / on_trip / completed / cancelled */
  event: string
  booking: Booking
  /** ms since epoch when the event arrived */
  at: number
}

/** A WhatsApp or email booking request waiting in the inbox. */
export interface InboxMessage {
  id: number
  channel: 'whatsapp' | 'email'
  channel_label: string
  sender_name: string
  sender_contact: string
  subject: string
  preview: string
  received_at: string
  status: 'new' | 'converted' | 'dismissed'
  booking: string | null
}

export interface LiveState {
  /** How many WhatsApp / email messages are waiting for review. */
  inboxUnread: number
  /** Messages that arrived while this screen was open, newest first. */
  inboxArrivals: InboxMessage[]
  /** Increments whenever the inbox changes; put it in an effect's deps to refetch. */
  inboxVersion: number
  /** Call after converting or dismissing a message, with the count the server returned. */
  setInboxUnread: (n: number) => void
  drivers: FleetDriver[]
  /** Latest booking events, newest first (about 20 kept). */
  events: LiveEvent[]
  /** Increments on every booking event; put it in an effect's deps to refetch. */
  bookingVersion: number
  connected: boolean
}

const LiveContext = createContext<LiveState>({ drivers: [], events: [], bookingVersion: 0, connected: false, inboxUnread: 0, inboxArrivals: [], inboxVersion: 0, setInboxUnread: () => {} })

export function LiveProvider({ children }: { children: ReactNode }) {
  const [drivers, setDrivers] = useState<FleetDriver[]>([])
  const [events, setEvents] = useState<LiveEvent[]>([])
  const [bookingVersion, setBookingVersion] = useState(0)
  const [connected, setConnected] = useState(false)
  const [inboxUnread, setUnread] = useState(0)
  const [inboxArrivals, setArrivals] = useState<InboxMessage[]>([])
  const [inboxVersion, setInboxVersion] = useState(0)
  const toast = useToast()
  const toastRef = useRef(toast)
  toastRef.current = toast

  useEffect(() => {
    api<{ unread: number }>('/api/dispatch/inbox/', { params: { status: 'new' } }).then((r) => setUnread(r.unread)).catch(() => {})
  }, [])

  useEffect(() => {
    let socket: WebSocket | null = null
    let timer: number | undefined
    let attempts = 0
    let closed = false
    let nextId = 1

    const connect = () => {
      if (closed || !readSession()) return
      socket = new WebSocket(wsUrl('/ws/dispatch/'))
      socket.onopen = () => {
        attempts = 0
        setConnected(true)
      }
      socket.onmessage = (msg) => {
        let data: any
        try {
          data = JSON.parse(msg.data)
        } catch {
          return
        }
        if (data.type === 'fleet') setDrivers(data.drivers ?? [])
        else if (data.type === 'booking' && data.booking) {
          const entry: LiveEvent = { id: nextId++, event: String(data.event), booking: data.booking, at: Date.now() }
          setEvents((list) => [entry, ...list].slice(0, 20))
          setBookingVersion((v) => v + 1)
          if (entry.event === 'created') toastRef.current(`New booking ${entry.booking.reference} from ${entry.booking.passenger_name}`, 'ok')
          else if (entry.event === 'declined') toastRef.current(`${entry.booking.reference} was declined by the driver and needs a new one`, 'bad')
          else if (entry.event === 'accepted') toastRef.current(`${entry.booking.driver?.name ?? 'The driver'} accepted ${entry.booking.reference}`, 'ok')
        } else if (data.type === 'inbox' && data.message) {
          const m = data.message as InboxMessage
          setUnread(Number(data.unread) || 0)
          setArrivals((list) => [m, ...list.filter((x) => x.id !== m.id)].slice(0, 8))
          setInboxVersion((v) => v + 1)
          toastRef.current(`New ${m.channel_label} booking request from ${m.sender_name || m.sender_contact || 'a customer'}`, 'info')
        }
      }
      socket.onclose = () => {
        setConnected(false)
        if (closed) return
        attempts += 1
        timer = window.setTimeout(connect, Math.min(15000, 1000 * 2 ** Math.min(attempts, 4)))
      }
      socket.onerror = () => socket?.close()
    }

    connect()
    return () => {
      closed = true
      window.clearTimeout(timer)
      if (socket) {
        socket.onclose = null
        socket.close()
      }
    }
  }, [])

  const setInboxUnread = useCallback((n: number) => {
    setUnread(n)
    setInboxVersion((v) => v + 1)
  }, [])
  const value = useMemo(() => ({ drivers, events, bookingVersion, connected, inboxUnread, inboxArrivals, inboxVersion, setInboxUnread }),
    [drivers, events, bookingVersion, connected, inboxUnread, inboxArrivals, inboxVersion, setInboxUnread])
  return <LiveContext.Provider value={value}>{children}</LiveContext.Provider>
}

/** const { drivers, events, bookingVersion, connected } = useLive() */
export function useLive(): LiveState {
  return useContext(LiveContext)
}
