import { useEffect, useRef, useState } from 'react'
import { Bot, MessageCircle, RotateCcw, Send, X } from 'lucide-react'
import { api } from '../lib/api'

interface Message {
  from: 'me' | 'bot'
  text: string
  sources?: string[]
}

const SOURCE_LABELS: Record<string, string> = {
  list_my_bookings: 'Your bookings',
  get_booking_details: 'Booking record',
  get_driver_details: 'Driver & vehicle record',
  get_car_location: 'Live vehicle position',
  get_dropoff_weather: 'Live weather',
  get_weather_for_place: 'Live weather',
  get_company_policy: 'Company policy',
}

const SUGGESTIONS = ['Who is my driver?', 'Where is my car?', 'When will it arrive?', "What's the weather at my drop-off?", 'What is my fare?', 'Can I cancel?']

/** Floating AI assistant. `reference` is the booking the passenger is currently looking at, if any. */
export default function ChatWidget({ reference }: { reference?: string | null }) {
  const [open, setOpen] = useState(false)
  const [messages, setMessages] = useState<Message[]>([])
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const log = useRef<HTMLDivElement>(null)

  useEffect(() => {
    log.current?.scrollTo({ top: log.current.scrollHeight, behavior: 'smooth' })
  }, [messages, busy, open])

  const send = async (text: string) => {
    const message = text.trim()
    if (!message || busy) return
    setInput('')
    setMessages((m) => [...m, { from: 'me', text: message }])
    setBusy(true)
    try {
      const res = await api<{ reply: string; tools_used: string[] }>('/api/assistant/chat/', { body: { message, reference: reference ?? undefined } })
      setMessages((m) => [...m, { from: 'bot', text: res.reply, sources: res.tools_used }])
    } catch (err) {
      setMessages((m) => [...m, { from: 'bot', text: `Sorry, I could not answer that just now. ${(err as Error).message}` }])
    } finally {
      setBusy(false)
    }
  }

  const reset = async () => {
    setMessages([])
    try {
      await api('/api/assistant/chat/', { method: 'DELETE' })
    } catch {
      /* nothing to clear */
    }
  }

  if (!open) {
    return (
      <button className="chat-fab" onClick={() => setOpen(true)} aria-label="Open the assistant">
        <MessageCircle size={22} /> Ask Meridian
      </button>
    )
  }

  return (
    <div className="chat" role="dialog" aria-label="Meridian assistant">
      <div className="chat-head">
        <div className="bot"><Bot size={20} /></div>
        <div className="grow">
          <div className="strong">Meridian Assistant</div>
          <div className="small" style={{ opacity: 0.7 }}>{reference ? `Looking at booking ${reference}` : 'Answers from your live booking data'}</div>
        </div>
        <button className="btn ghost icon sm" onClick={() => void reset()} title="Start a new conversation" aria-label="Start a new conversation"><RotateCcw size={15} /></button>
        <button className="btn ghost icon sm" onClick={() => setOpen(false)} aria-label="Close"><X size={16} /></button>
      </div>
      <div className="chat-log" ref={log}>
        <div className="msg bot">
          <div className="bubble">Hello! I can tell you who your chauffeur is, where your car is and when it will arrive, the details of any booking, and the weather at your destination. What would you like to know?</div>
        </div>
        {messages.map((m, i) => (
          <div key={i} className={`msg ${m.from}`}>
            <div className="bubble">{m.text}</div>
            {m.sources && m.sources.length > 0 && (
              <div className="src" title="The data this answer was taken from">
                {[...new Set(m.sources.map((s) => SOURCE_LABELS[s] ?? s))].map((s) => <span key={s}>✓ {s}</span>)}
              </div>
            )}
          </div>
        ))}
        {busy && <div className="msg bot"><div className="bubble"><span className="typing"><i /><i /><i /></span></div></div>}
      </div>
      <div className="chat-sugg">
        {SUGGESTIONS.map((s) => <button key={s} className="chip" onClick={() => void send(s)} disabled={busy}>{s}</button>)}
      </div>
      <form className="chat-form" onSubmit={(e) => { e.preventDefault(); void send(input) }}>
        <input className="input grow" value={input} onChange={(e) => setInput(e.target.value)} placeholder="Ask about your ride…" maxLength={800} autoFocus />
        <button className="btn primary icon" disabled={busy || !input.trim()} aria-label="Send"><Send size={16} /></button>
      </form>
    </div>
  )
}
