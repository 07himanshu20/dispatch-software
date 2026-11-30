/* Finance Report and Generate Invoice. */
import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { CheckCircle2, FileText } from 'lucide-react'
import { Empty, Loading, useLoad, useToast } from '../../../components/ui'
import { api } from '../../../lib/api'
import { date, money, number } from '../../../lib/format'
import { BarChart, BarList, KpiTile, PageHeader } from '../../kit'
import { downloadCsv, today } from './shared'

interface Split { label: string; jobs: number; revenue: number }
interface Report {
  days: number
  currency: string
  totals: Record<'revenue' | 'jobs' | 'average_fare' | 'invoiced' | 'collected' | 'outstanding' | 'overdue' | 'refunds' | 'driver_payouts' | 'margin', number>
  daily: { date: string; revenue: number }[]
  by_class: Split[]
  by_source: Split[]
  by_payment: Split[]
  ageing: { label: string; amount: number }[]
  top_clients: { name: string; jobs: number; revenue: number }[]
}

export function FinanceReport() {
  const [days, setDays] = useState(30)
  const [open, setOpen] = useState<string | null>(null)
  const [openClient, setOpenClient] = useState<number | null>(null)
  const { data, loading, error } = useLoad<Report>(() => api('/api/dispatch/finance/report/', { params: { days } }), [days])
  const cur = data?.currency ?? 'GBP'
  const m = (n: number, digits = 2) => money(n, cur, digits)
  const toggle = (key: string) => setOpen((o) => (o === key ? null : key))

  const best = useMemo(() => (data ? [...data.daily].sort((a, b) => b.revenue - a.revenue).slice(0, 5) : []), [data])

  if (loading && !data) return <><PageHeader title="Finance Report" /><Loading /></>
  if (error || !data) return <><PageHeader title="Finance Report" /><div className="alert bad">{error || 'No data.'}</div></>
  const t = data.totals
  const pct = (part: number, whole: number) => (whole ? `${Math.round((100 * part) / whole)}%` : '0%')
  const splitItems = (rows: Split[]) => rows.map((r) => ({ title: r.label, subtitle: `${r.jobs} journeys`, value: m(r.revenue) }))

  const exportCsv = () => downloadCsv(`finance-report-${data.days}-days.csv`, ['Date', `Revenue (${cur})`], data.daily.map((d) => [d.date, d.revenue.toFixed(2)]))

  return (
    <div className="stack loose">
      <PageHeader title="Finance Report" subtitle={`Completed journeys, invoicing and payouts for the last ${data.days} days.`}
        actions={<>
          <div className="segmented">
            {[7, 30, 90].map((d) => <button key={d} className={days === d ? 'on' : ''} onClick={() => setDays(d)}>{d} days</button>)}
          </div>
          <button className="btn" onClick={exportCsv}>Export CSV</button>
        </>} />

      <div className="grid c4">
        <KpiTile label="Revenue" value={m(t.revenue, 0)} hint={`${number(t.jobs)} completed journeys`} open={open === 'revenue'} onToggle={() => toggle('revenue')}
          items={splitItems(data.by_class)} />
        <KpiTile label="Average fare" value={m(t.average_fare)} hint="per completed journey" open={open === 'avg'} onToggle={() => toggle('avg')}
          items={data.by_class.map((r) => ({ title: r.label, subtitle: `${r.jobs} journeys`, value: m(r.jobs ? r.revenue / r.jobs : 0) }))} />
        <KpiTile label="Margin" value={m(t.margin, 0)} hint={`${pct(t.margin, t.revenue)} of revenue`} tone={t.margin >= 0 ? 'ok' : 'bad'} open={open === 'margin'} onToggle={() => toggle('margin')}
          items={[
            { title: 'Revenue', subtitle: 'Fares on completed journeys', value: m(t.revenue) },
            { title: 'Less driver payouts', subtitle: 'Net pay on weekly statements', value: m(-t.driver_payouts) },
            { title: 'Less refunds', subtitle: 'Processed in the period', value: m(-t.refunds) },
            { title: 'Margin', subtitle: 'What the company keeps', value: m(t.margin) },
          ]} />
        <KpiTile label="Journeys" value={number(t.jobs)} hint={`${(t.jobs / data.days).toFixed(1)} a day on average`} open={open === 'jobs'} onToggle={() => toggle('jobs')}
          items={data.by_source.map((r) => ({ title: r.label, subtitle: `${pct(r.jobs, t.jobs)} of journeys`, value: number(r.jobs) }))} />
      </div>
      <div className="grid c4">
        <KpiTile label="Invoiced" value={m(t.invoiced, 0)} hint="invoices issued in the period" open={open === 'invoiced'} onToggle={() => toggle('invoiced')} link="/dispatch/finance/invoices" linkLabel="Invoice Summary"
          items={[
            { title: 'Collected', subtitle: 'Invoices marked paid', value: m(t.collected) },
            { title: 'Not yet collected', subtitle: 'Issued in the period, still open', value: m(Math.max(0, t.invoiced - t.collected)) },
          ]} />
        <KpiTile label="Outstanding" value={m(t.outstanding, 0)} hint={t.overdue ? `${m(t.overdue, 0)} overdue` : 'nothing overdue'} tone={t.overdue ? 'warn' : 'ok'} open={open === 'outstanding'} onToggle={() => toggle('outstanding')} link="/dispatch/finance/invoices" linkLabel="Chase invoices"
          items={data.ageing.map((a) => ({ title: a.label, subtitle: pct(a.amount, t.outstanding) + ' of outstanding', value: m(a.amount) }))} />
        <KpiTile label="Driver payouts" value={m(t.driver_payouts, 0)} hint={`${pct(t.driver_payouts, t.revenue)} of revenue`} open={open === 'payouts'} onToggle={() => toggle('payouts')} link="/dispatch/finance/driver-payments" linkLabel="Driver Payment Summary"
          items={[{ title: 'Net pay to drivers', subtitle: 'Weekly statements ending in the period', value: m(t.driver_payouts) }]} />
        <KpiTile label="Refunds" value={m(t.refunds, 0)} hint={`${pct(t.refunds, t.revenue)} of revenue`} tone={t.refunds > t.revenue * 0.05 ? 'warn' : ''} open={open === 'refunds'} onToggle={() => toggle('refunds')} link="/dispatch/finance/refunds" linkLabel="Refund Summary"
          items={[{ title: 'Processed refunds', subtitle: 'Returned to customers in the period', value: m(t.refunds) }]} />
      </div>

      <div className="card">
        <div className="card-head">
          <div><h3>Daily revenue</h3><span className="small muted">Fares on journeys completed each day · hover a bar for the figure</span></div>
          <span className="small muted">Best day: {best[0] ? `${date(best[0].date)} · ${m(best[0].revenue, 0)}` : '—'}</span>
        </div>
        <div className="card-body">
          <BarChart height={220} format={(n) => m(n, 0)}
            data={data.daily.map((d) => ({ label: new Date(d.date + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }), title: date(d.date), value: d.revenue }))} />
        </div>
      </div>

      <div className="grid c2">
        <div className="card">
          <div className="card-head"><h3>Revenue by vehicle class</h3></div>
          <div className="card-body"><BarList format={(n) => m(n, 0)} data={data.by_class.map((r) => ({ label: r.label, value: r.revenue, note: `${r.jobs} jobs` }))} /></div>
        </div>
        <div className="card">
          <div className="card-head"><h3>Revenue by booking source</h3></div>
          <div className="card-body"><BarList format={(n) => m(n, 0)} data={data.by_source.map((r) => ({ label: r.label, value: r.revenue, note: `${r.jobs} jobs` }))} /></div>
        </div>
        <div className="card">
          <div className="card-head"><h3>Revenue by payment method</h3></div>
          <div className="card-body"><BarList format={(n) => m(n, 0)} data={data.by_payment.map((r) => ({ label: r.label, value: r.revenue, note: `${r.jobs} jobs` }))} /></div>
        </div>
        <div className="card">
          <div className="card-head"><h3>Unpaid invoices by age</h3><Link className="link small" to="/dispatch/finance/invoices">Open invoices</Link></div>
          <div className="card-body"><BarList format={(n) => m(n, 0)} data={data.ageing.map((a) => ({ label: a.label, value: a.amount }))} /></div>
        </div>
      </div>

      <div className="card">
        <div className="card-head"><h3>Top clients</h3><span className="small muted">By revenue in the period · click a row for detail</span></div>
        {!data.top_clients.length ? <Empty title="No completed journeys in this period" /> : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th style={{ width: 44 }}>#</th><th>Client</th><th className="right">Journeys</th><th className="right">Average fare</th><th className="right">Revenue</th><th className="right">Share</th></tr></thead>
              <tbody>
                {data.top_clients.map((c, i) => (
                  <tr key={c.name} className={`clickable ${openClient === i ? 'open' : ''}`} onClick={() => setOpenClient(openClient === i ? null : i)}>
                    <td className="muted num">{i + 1}</td>
                    <td>
                      <span className="strong">{c.name}</span>
                      {openClient === i && <span className="small muted" style={{ display: 'block' }}>{c.jobs} journeys averaging {m(c.revenue / c.jobs)} — {pct(c.revenue, t.revenue)} of all revenue in the last {data.days} days.</span>}
                    </td>
                    <td className="right num">{c.jobs}</td>
                    <td className="right num">{m(c.revenue / c.jobs)}</td>
                    <td className="right num strong">{m(c.revenue)}</td>
                    <td className="right num">{pct(c.revenue, t.revenue)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}

// ── Generate invoice ──────────────────────────────────────────────────
interface BillableJob { reference: string; date: string; description: string; passenger: string; amount: number }
interface BillableGroup { key: string; client_name: string; client_email: string; corporate: number | null; bookings: BillableJob[]; subtotal: number }

export function GenerateInvoice() {
  const toast = useToast()
  const { data, loading, error, reload } = useLoad<{ results: BillableGroup[]; vat_rate: number }>(() => api('/api/dispatch/finance/billable/'), [])
  const [groupKey, setGroupKey] = useState<string | null>(null)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [notes, setNotes] = useState('')
  const [busy, setBusy] = useState(false)
  const [created, setCreated] = useState<{ number: string; total: number; client: string } | null>(null)

  const groups = data?.results ?? []
  const group = groups.find((g) => g.key === groupKey) ?? null
  const vatRate = data?.vat_rate ?? 0.2
  const chosen = group ? group.bookings.filter((b) => picked.has(b.reference)) : []
  const subtotal = chosen.reduce((s, b) => s + b.amount, 0)
  const vat = Math.round(subtotal * vatRate * 100) / 100

  const choose = (g: BillableGroup) => {
    setGroupKey(g.key)
    setPicked(new Set(g.bookings.map((b) => b.reference)))
    setCreated(null)
  }
  const togglePick = (ref: string) => setPicked((p) => {
    const next = new Set(p)
    if (next.has(ref)) next.delete(ref)
    else next.add(ref)
    return next
  })

  const generate = async () => {
    if (!group || !chosen.length) return
    setBusy(true)
    try {
      const res = await api<{ number: string; total: number }>('/api/dispatch/finance/invoices/generate/', { body: { references: chosen.map((b) => b.reference), notes } })
      setCreated({ ...res, client: group.client_name })
      toast(`Invoice ${res.number} created`, 'ok')
      setGroupKey(null)
      setPicked(new Set())
      setNotes('')
      reload()
    } catch (err) {
      toast((err as Error).message, 'bad')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="stack loose">
      <PageHeader title="Generate Invoice" subtitle="Turn completed, unbilled journeys into an invoice. Pick a client, tick the journeys, check the totals."
        actions={<Link className="btn" to="/dispatch/finance/invoices"><FileText size={15} /> Invoice Summary</Link>} />

      {created && (
        <div className="card pad success-panel">
          <CheckCircle2 size={28} />
          <div className="grow">
            <h3>Invoice <span className="mono">{created.number}</span> created for {created.client}</h3>
            <p className="muted">Total {money(created.total)} including VAT. It has been marked as sent and the journeys are now flagged as invoiced.</p>
          </div>
          <Link className="btn primary" to="/dispatch/finance/invoices">View in Invoice Summary</Link>
        </div>
      )}

      {loading ? <Loading /> : error ? <div className="alert bad">{error}</div> : !groups.length ? (
        <div className="card"><Empty title="Nothing to invoice" hint="Every completed account journey has already been invoiced or paid." /></div>
      ) : (
        <>
          <div>
            <div className="section-label" style={{ marginBottom: 10 }}>1 · Choose a client ({groups.length} with unbilled journeys)</div>
            <div className="grid c3">
              {groups.map((g) => (
                <button key={g.key} type="button" className={`select-card ${g.key === groupKey ? 'on' : ''}`} onClick={() => choose(g)}>
                  <span className="row between">
                    <span className="strong truncate">{g.client_name}</span>
                    <span className={`pill plain ${g.corporate ? 'navy' : ''}`}>{g.corporate ? 'Corporate' : 'Private'}</span>
                  </span>
                  <span className="small muted truncate">{g.client_email || 'No email on file'}</span>
                  <span className="row between" style={{ marginTop: 6 }}>
                    <span className="small muted">{g.bookings.length} journey{g.bookings.length === 1 ? '' : 's'}</span>
                    <span className="num strong">{money(g.subtotal)}</span>
                  </span>
                </button>
              ))}
            </div>
          </div>

          {group && (
            <div className="invoice-builder">
              <div className="card">
                <div className="card-head">
                  <div><div className="section-label">2 · Journeys to include</div><h3>{group.client_name}</h3></div>
                  <div className="row">
                    <button className="btn sm" onClick={() => setPicked(new Set(group.bookings.map((b) => b.reference)))}>Select all</button>
                    <button className="btn sm" onClick={() => setPicked(new Set())}>Clear</button>
                  </div>
                </div>
                <div className="table-wrap">
                  <table className="table">
                    <thead><tr><th style={{ width: 36 }} /><th>Booking</th><th>Date</th><th>Journey</th><th>Passenger</th><th className="right">Fare</th></tr></thead>
                    <tbody>
                      {group.bookings.map((b) => (
                        <tr key={b.reference} className={`clickable ${picked.has(b.reference) ? 'open' : ''}`} onClick={() => togglePick(b.reference)}>
                          <td><input type="checkbox" checked={picked.has(b.reference)} onChange={() => togglePick(b.reference)} onClick={(e) => e.stopPropagation()} aria-label={`Include ${b.reference}`} /></td>
                          <td className="mono strong">{b.reference}</td>
                          <td className="nowrap">{date(b.date)}</td>
                          <td>{b.description}</td>
                          <td>{b.passenger}</td>
                          <td className="right num">{money(b.amount)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="card pad invoice-sheet sticky">
                <div className="section-label">3 · Preview</div>
                <div className="row between top">
                  <div>
                    <h2>Invoice</h2>
                    <div className="small muted">Issued {date(today())}</div>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <div className="section-label">Bill to</div>
                    <div className="strong">{group.client_name}</div>
                    <div className="small muted">{group.client_email}</div>
                  </div>
                </div>
                <hr className="divider" />
                {chosen.length ? chosen.map((b) => (
                  <div key={b.reference} className="row between small">
                    <span className="truncate"><span className="mono">{b.reference}</span> · {b.description}</span>
                    <span className="num nowrap">{money(b.amount)}</span>
                  </div>
                )) : <div className="small muted">Tick at least one journey.</div>}
                <div className="invoice-totals">
                  <div><span className="muted">Subtotal ({chosen.length})</span><span className="num">{money(subtotal)}</span></div>
                  <div><span className="muted">VAT {Math.round(vatRate * 100)}%</span><span className="num">{money(vat)}</span></div>
                  <div className="grand"><span>Total due</span><span className="num">{money(subtotal + vat)}</span></div>
                </div>
                <div className="field">
                  <label>Note on the invoice (optional)</label>
                  <input className="input" maxLength={255} placeholder="e.g. PO number 44871" value={notes} onChange={(e) => setNotes(e.target.value)} />
                </div>
                <button className="btn primary lg block" disabled={!chosen.length || busy} onClick={generate}>{busy ? 'Generating…' : `Generate invoice · ${money(subtotal + vat)}`}</button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  )
}
