/* Shared Platform: offer bookings to partner operators and track jobs coming back. */
import { Fragment, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Share2 } from 'lucide-react'
import { Chevron, Empty, Loading, StatusPill, useLoad, useToast } from '../../../components/ui'
import { api } from '../../../lib/api'
import { date, dateTime, humanize, money, shortAddress } from '../../../lib/format'
import type { Booking, Row } from '../../../lib/types'
import { KpiTile, PageHeader } from '../../kit'
import { num, scrollToRow, sum, today } from './shared'

const COLUMNS = ['offered', 'accepted', 'completed', 'declined'] as const
const NEXT: Record<string, { label: string; status: string; kind: string }[]> = {
  offered: [{ label: 'Accepted', status: 'accepted', kind: 'navy' }, { label: 'Declined', status: 'declined', kind: 'danger' }],
  accepted: [{ label: 'Completed', status: 'completed', kind: 'primary' }],
  declined: [{ label: 'Re-offer', status: 'offered', kind: '' }],
  completed: [],
}

export function SharedPlatform() {
  const toast = useToast()
  const jobs = useLoad<Row[]>(async () => (await api<{ results: Row[] }>('/api/dispatch/r/affiliate-jobs/')).results, [])
  const partners = useLoad<Row[]>(async () => (await api<{ results: Row[] }>('/api/dispatch/r/affiliates/', { params: { status: 'active' } })).results, [])
  const pending = useLoad<Booking[]>(async () => (await api<{ results: Booking[] }>('/api/dispatch/bookings/', { params: { scope: 'open', status: 'pending' } })).results, [])

  const [openKpi, setOpenKpi] = useState<string | null>(null)
  const [openBooking, setOpenBooking] = useState<string | null>(null)
  const [openJob, setOpenJob] = useState<number | null>(null)
  const [form, setForm] = useState({ affiliate: '', price: '', note: '' })
  const [busy, setBusy] = useState(false)

  const all = useMemo(() => jobs.data ?? [], [jobs.data])
  const inPlay = useMemo(() => new Set(all.filter((j) => ['offered', 'accepted'].includes(j.status)).map((j) => j.booking)), [all])
  const shareable = (pending.data ?? []).filter((b) => !inPlay.has(b.id))
  const by = (field: string, value: string) => all.filter((j) => j[field] === value)
  const toggleKpi = (key: string) => setOpenKpi((o) => (o === key ? null : key))
  const focusJob = (id: number) => {
    setOpenKpi(null)
    setOpenJob(id)
    scrollToRow(`job-${id}`)
  }
  const jobItems = (rows: Row[]) => rows.slice(0, 8).map((j) => ({ title: `${j.booking_label || 'Job'} · ${j.affiliate_label}`, subtitle: `${humanize(j.direction)} ${date(j.created_on)}`, value: money(j.agreed_price), onClick: () => focusJob(j.id) }))

  const openShare = (b: Booking) => {
    if (openBooking === b.reference) return setOpenBooking(null)
    setOpenBooking(b.reference)
    setForm({ affiliate: String(partners.data?.[0]?.id ?? ''), price: (num(b.fare) * 0.9).toFixed(2), note: '' })
  }

  const share = async (b: Booking) => {
    if (!form.affiliate || !(Number(form.price) > 0)) {
      toast('Choose a partner and enter an agreed price.', 'bad')
      return
    }
    setBusy(true)
    try {
      await api('/api/dispatch/r/affiliate-jobs/', { body: { booking: b.id, affiliate: Number(form.affiliate), direction: 'sent', agreed_price: Number(form.price), status: 'offered', created_on: today(), note: form.note } })
      toast(`${b.reference} offered to ${partners.data?.find((p) => String(p.id) === form.affiliate)?.name ?? 'partner'}`, 'ok')
      setOpenBooking(null)
      jobs.reload()
    } catch (err) {
      toast((err as Error).message, 'bad')
    } finally {
      setBusy(false)
    }
  }

  const move = async (job: Row, status: string) => {
    setBusy(true)
    try {
      await api(`/api/dispatch/r/affiliate-jobs/${job.id}/`, { method: 'PATCH', body: { status } })
      toast(`${job.booking_label || 'Job'} marked ${status}`, 'ok')
      jobs.reload()
    } catch (err) {
      toast((err as Error).message, 'bad')
    } finally {
      setBusy(false)
    }
  }

  const selectedPartner = partners.data?.find((p) => String(p.id) === form.affiliate)

  return (
    <div className="stack loose">
      <PageHeader title="Shared Platform" subtitle="Pass work you cannot cover to trusted partner operators, and track the jobs they send you."
        actions={<>
          <Link className="btn" to="/dispatch/affiliate/partners">Affiliate Partners</Link>
          <Link className="btn" to="/dispatch/affiliate/jobs">All affiliate jobs</Link>
        </>} />

      <div className="grid c4">
        <KpiTile label="Offers awaiting reply" value={by('status', 'offered').length} hint="partners yet to respond" tone={by('status', 'offered').length ? 'warn' : 'ok'} open={openKpi === 'offered'} onToggle={() => toggleKpi('offered')} items={jobItems(by('status', 'offered'))} />
        <KpiTile label="Accepted, in progress" value={by('status', 'accepted').length} hint="being covered by a partner" open={openKpi === 'accepted'} onToggle={() => toggleKpi('accepted')} items={jobItems(by('status', 'accepted'))} />
        <KpiTile label="Sent to partners" value={by('direction', 'sent').length} hint={`${money(sum(by('direction', 'sent'), (j) => j.agreed_price), 'GBP', 0)} agreed in total`} open={openKpi === 'sent'} onToggle={() => toggleKpi('sent')} items={jobItems(by('direction', 'sent'))} />
        <KpiTile label="Received from partners" value={by('direction', 'received').length} hint={`${money(sum(by('direction', 'received'), (j) => j.agreed_price), 'GBP', 0)} agreed in total`} tone="ok" open={openKpi === 'received'} onToggle={() => toggleKpi('received')} items={jobItems(by('direction', 'received'))} />
      </div>

      <div className="card">
        <div className="card-head">
          <div><h3><Share2 size={15} style={{ verticalAlign: -2, marginRight: 6 }} />Share a booking</h3><span className="small muted">Bookings still waiting for a driver. Click one to offer it to a partner.</span></div>
          <span className="pill plain navy">{shareable.length} available</span>
        </div>
        {pending.loading ? <Loading /> : pending.error ? <div className="card-body"><div className="alert bad">{pending.error}</div></div> : !shareable.length ? (
          <Empty title="Nothing waiting to be shared" hint="Every pending booking is either allocated or already offered to a partner." />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th style={{ width: 36 }} /><th>Booking</th><th>Pickup time</th><th>Journey</th><th>Class</th><th className="right">Guests</th><th className="right">Fare</th></tr></thead>
              <tbody>
                {shareable.map((b) => {
                  const isOpen = openBooking === b.reference
                  return (
                    <Fragment key={b.reference}>
                      <tr className={`clickable ${isOpen ? 'open' : ''}`} onClick={() => openShare(b)}>
                        <td><Chevron open={isOpen} /></td>
                        <td><span className="mono strong">{b.reference}</span><span className="small muted" style={{ display: 'block' }}>{b.passenger_name}</span></td>
                        <td className="nowrap">{dateTime(b.scheduled_at)}</td>
                        <td>{shortAddress(b.pickup_address)} → {shortAddress(b.dropoff_address)}</td>
                        <td><span className="pill plain navy">{b.vehicle_class_label}</span></td>
                        <td className="right num">{b.guests}</td>
                        <td className="right num strong">{money(b.fare)}</td>
                      </tr>
                      {isOpen && (
                        <tr className="detail">
                          <td colSpan={7}>
                            {!partners.data?.length ? <div className="alert warn">There are no active affiliate partners. Add one under Affiliate Partners first.</div> : (
                              <div className="share-form">
                                <div className="field">
                                  <label>Partner operator</label>
                                  <select className="select" value={form.affiliate} onChange={(e) => setForm({ ...form, affiliate: e.target.value })}>
                                    {partners.data.map((p) => <option key={p.id} value={p.id}>{p.name} — {p.coverage_area}</option>)}
                                  </select>
                                  {selectedPartner && <span className="hint">Usual commission {num(selectedPartner.commission_pct)}% · rated {num(selectedPartner.rating).toFixed(1)}/5</span>}
                                </div>
                                <div className="field">
                                  <label>Agreed price (£)</label>
                                  <input className="input" type="number" min="0" step="0.01" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} />
                                  <span className="hint">You keep {money(Math.max(0, num(b.fare) - num(form.price)))} of the {money(b.fare)} fare</span>
                                </div>
                                <div className="field grow">
                                  <label>Note to partner</label>
                                  <input className="input" maxLength={200} placeholder="e.g. Airport transfer overflow" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
                                </div>
                                <button className="btn primary" disabled={busy} onClick={() => share(b)}>Offer to partner</button>
                              </div>
                            )}
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div>
        <div className="section-label" style={{ marginBottom: 10 }}>Jobs board · click a card for details and actions</div>
        {jobs.loading ? <Loading /> : jobs.error ? <div className="alert bad">{jobs.error}</div> : (
          <div className="board">
            {COLUMNS.map((status) => {
              const rows = by('status', status)
              return (
                <div key={status} className="board-col">
                  <div className="row between board-head">
                    <StatusPill status={status} />
                    <span className="small muted num">{rows.length} · {money(sum(rows, (j) => j.agreed_price), 'GBP', 0)}</span>
                  </div>
                  {!rows.length && <div className="small muted board-empty">No jobs</div>}
                  {rows.map((j) => {
                    const isOpen = openJob === j.id
                    return (
                      <div key={j.id} id={`job-${j.id}`} className={`board-card ${isOpen ? 'open' : ''}`}>
                        <button type="button" className="board-face" onClick={() => setOpenJob(isOpen ? null : j.id)}>
                          <span className="row between">
                            <span className="mono strong">{j.booking_label || 'Unlinked job'}</span>
                            <span className={`pill plain ${j.direction === 'sent' ? 'navy' : 'info'}`}>{j.direction === 'sent' ? '↗ Sent' : '↙ Received'}</span>
                          </span>
                          <span className="truncate">{j.affiliate_label}</span>
                          <span className="row between small muted">
                            <span>{date(j.created_on)}</span>
                            <span className="num strong" style={{ color: 'var(--ink)' }}>{money(j.agreed_price)}</span>
                          </span>
                        </button>
                        {isOpen && (
                          <div className="board-detail">
                            {j.note && <div className="small">“{j.note}”</div>}
                            <div className="small muted">{j.direction === 'sent' ? `Offered to ${j.affiliate_label}` : `Received from ${j.affiliate_label}`} on {date(j.created_on)}.</div>
                            <div className="row wrap">
                              {NEXT[status].map((n) => <button key={n.status} className={`btn sm ${n.kind}`} disabled={busy} onClick={() => move(j, n.status)}>{n.label}</button>)}
                              {!NEXT[status].length && <span className="small muted">No further action.</span>}
                            </div>
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
