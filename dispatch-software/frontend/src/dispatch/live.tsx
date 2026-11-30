/* One WebSocket for the whole dispatch dashboard: fleet positions and booking events. */
import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useToast } from '../components/ui'
import { readSession, wsUrl } from '../lib/api'
import type { Booking, FleetDriver } from '../lib/types'

export interface LiveEvent {
  id: number
  /** created / allocated / dispatched / arrived / on_trip / completed / cancelled */
  event: string
  booking: Booking
  /** ms since epoch when the event arrived */
  at: number
}

export interface LiveState {
  drivers: FleetDriver[]
  /** Latest booking events, newest first (about 20 kept). */
  events: LiveEvent[]
  /** Increments on every booking event; put it in an effect's deps to refetch. */
  bookingVersion: number
  connected: boolean
}

const LiveContext = createContext<LiveState>({ drivers: [], events: [], bookingVersion: 0, connected: false })

export function LiveProvider({ children }: { children: ReactNode }) {
  const [drivers, setDrivers] = useState<FleetDriver[]>([])
  const [events, setEvents] = useState<LiveEvent[]>([])
  const [bookingVersion, setBookingVersion] = useState(0)
  const [connected, setConnected] = useState(false)
  const toast = useToast()
  const toastRef = useRef(toast)
  toastRef.current = toast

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

  const value = useMemo(() => ({ drivers, events, bookingVersion, connected }), [drivers, events, bookingVersion, connected])
  return <LiveContext.Provider value={value}>{children}</LiveContext.Provider>
}

/** const { drivers, events, bookingVersion, connected } = useLive() */
export function useLive(): LiveState {
  return useContext(LiveContext)
}
