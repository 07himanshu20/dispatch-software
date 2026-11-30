import { useState } from 'react'
import { Link } from 'react-router-dom'
import { CheckCircle2 } from 'lucide-react'
import BookingForm from '../../components/BookingForm'
import { dateTime, money } from '../../lib/format'
import type { Booking } from '../../lib/types'
import { PageHeader } from '../kit'

/** Dispatch desk: take a booking by phone on a passenger's behalf. */
export default function NewBooking() {
  const [created, setCreated] = useState<Booking | null>(null)
  const [formKey, setFormKey] = useState(0)

  return (
    <>
      <PageHeader title="New Booking" subtitle="Take a booking on a passenger's behalf. It joins the live queue for allocation straight away." />
      {created ? (
        <div className="card pad stack" style={{ maxWidth: 620 }}>
          <div className="row">
            <CheckCircle2 size={28} color="var(--ok)" />
            <div>
              <h2>Booking {created.reference} created</h2>
              <p className="muted">{created.passenger_name} · {dateTime(created.scheduled_at)} · {money(created.fare)}</p>
            </div>
          </div>
          <dl className="dl">
            <div><dt>Pickup</dt><dd>{created.pickup_address}</dd></div>
            <div><dt>Drop-off</dt><dd>{created.dropoff_address}</dd></div>
            <div><dt>Route</dt><dd>{created.route_summary}</dd></div>
            <div><dt>Vehicle</dt><dd>{created.vehicle_class_label}</dd></div>
          </dl>
          <div className="row wrap">
            <Link className="btn primary" to={`/dispatch/bookings?ref=${created.reference}`}>Allocate a driver</Link>
            <button className="btn" onClick={() => { setCreated(null); setFormKey((k) => k + 1) }}>Take another booking</button>
          </div>
        </div>
      ) : (
        <BookingForm key={formKey} mode="dispatch" onCreated={(b) => setCreated(b)} />
      )}
    </>
  )
}
