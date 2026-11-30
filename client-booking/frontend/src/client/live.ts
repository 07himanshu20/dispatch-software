import { useEffect, useRef } from 'react'
import { useToast } from '../components/ui'
import { wsUrl } from '../lib/api'
import type { Booking } from '../lib/types'

const EVENT = 'meridian:booking'

interface BookingEvent {
  event: string
  booking: Booking
  notice: string
}

/**
 * One websocket per signed-in passenger (/ws/me/). The dispatch app reports every change to a
 * booking to our backend over REST, and the backend pushes it here at once. Shows the change as
 * a toast and tells any open page to refresh. Mount once, in the portal layout.
 */
export function useAccountEvents(enabled: boolean) {
  const toast = useToast()
  const toastRef = useRef(toast)
  toastRef.current = toast

  useEffect(() => {
    if (!enabled) return
    let alive = true
    let socket: WebSocket | null = null
    let timer = 0
    let retry = 0
    const connect = () => {
      socket = new WebSocket(wsUrl('/ws/me/'))
      socket.onopen = () => {
        retry = 0
      }
      socket.onmessage = (ev) => {
        const msg = JSON.parse(ev.data)
        if (msg.type !== 'booking') return
        if (msg.notice) toastRef.current(msg.notice, msg.event === 'cancelled' ? 'bad' : 'ok')
        window.dispatchEvent(new CustomEvent<BookingEvent>(EVENT, { detail: msg }))
      }
      socket.onclose = () => {
        if (alive) timer = window.setTimeout(connect, Math.min(1000 * 2 ** retry++, 15000))
      }
    }
    connect()
    return () => {
      alive = false
      window.clearTimeout(timer)
      socket?.close()
    }
  }, [enabled])
}

/** Run `handler` whenever one of the passenger's bookings changes. */
export function useBookingEvents(handler: (e: BookingEvent) => void) {
  const ref = useRef(handler)
  ref.current = handler
  useEffect(() => {
    const listen = (e: Event) => ref.current((e as CustomEvent<BookingEvent>).detail)
    window.addEventListener(EVENT, listen)
    return () => window.removeEventListener(EVENT, listen)
  }, [])
}
