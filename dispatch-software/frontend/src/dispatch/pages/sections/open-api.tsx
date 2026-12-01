/* Open API: the subscription product — plans, subscribers, keys, usage and developer quick start. */
import { Fragment, useState } from 'react'
import { BookOpen, Check, ExternalLink, KeyRound, Plus, ShieldAlert } from 'lucide-react'
import { Chevron, Empty, Loading, Modal, StatusPill, useLoad, useToast } from '../../../components/ui'
import { api, backendUrl } from '../../../lib/api'
import { date, dateTime, money, number } from '../../../lib/format'
import type { Row } from '../../../lib/types'
import { BarChart, KpiTile, PageHeader } from '../../kit'
import { FormModal, PromptModal } from './ResourcePage'
import { CopyButton, scrollToRow } from './shared'

interface ApiKeyInfo { id: number; label: string; prefix: string; created_at: string; last_used_at: string | null; revoked: boolean }
interface Subscriber {
  id: number; name: string; kind: string; status: string; plan: string; price_monthly: number; contact: string; email: string
  keys: ApiKeyInfo[]; bookings: number; used: number; quota: number; remaining: number; used_pct: number; rate_per_minute: number
  daily: { date: string; requests: number }[]
}
interface Usage { results: Subscriber[]; mrr: number; requests_this_month: number; currency: string }

const ORIGIN = typeof window === 'undefined' ? '' : window.location.origin
const PLACE_A = '{"label":"The Savoy, Strand, London","lat":51.5103,"lng":-0.1205}'
const PLACE_B = '{"label":"Heathrow Terminal 5","lat":51.4723,"lng":-0.4885}'

const EXAMPLES: { title: string; note: string; code: string }[] = [
  { title: 'Quote a journey', note: 'Route options with a fare for each. Free-text route preferences are understood.',
    code: `curl -X POST ${ORIGIN}/v1/quotes \\\n  -H "X-API-Key: <your key>" -H "Content-Type: application/json" \\\n  -d '{"pickup":${PLACE_A},"dropoff":${PLACE_B},"guests":2,"route_preference":"via Hammersmith, avoid the M25"}'` },
  { title: 'Create a booking', note: 'Returns the booking with its reference, e.g. MC-7K2M9P.',
    code: `curl -X POST ${ORIGIN}/v1/bookings \\\n  -H "X-API-Key: <your key>" -H "Content-Type: application/json" \\\n  -d '{"passenger_name":"Jane Doe","passenger_phone":"+44 7700 900111","pickup":${PLACE_A},"dropoff":${PLACE_B},"guests":2,"amenities":["water_bottle","wifi"],"booking_type":"now"}'` },
  { title: 'Allocate the nearest driver', note: 'Omit driver_id to let the service pick the closest suitable driver.',
    code: `curl -X POST ${ORIGIN}/v1/bookings/{reference}/allocate \\\n  -H "X-API-Key: <your key>" -H "Content-Type: application/json" -d '{}'` },
  { title: 'Track the vehicle', note: 'Position, bearing and ETA. Poll once a second to draw the car on a map.',
    code: `curl ${ORIGIN}/v1/bookings/{reference}/tracking -H "X-API-Key: <your key>"` },
  { title: 'Ask the AI passenger assistant', note: 'A LangGraph agent on Gemini that answers only from live booking data.',
    code: `curl -X POST ${ORIGIN}/v1/assistant/chat \\\n  -H "X-API-Key: <your key>" -H "Content-Type: application/json" \\\n  -d '{"reference":"{reference}","message":"Where is my car and who is driving?"}'` },  { title: 'Send in a WhatsApp or email request', note: 'The message shows in the dispatch Inbox at once. Use the key of "Meridian Chauffeurs (this desk)" for your own inbox. WhatsApp and email providers that cannot add a header can use ?key=<your key> in the address.',
    code: `curl -X POST ${ORIGIN}/v1/inbound/messages \\\n  -H "X-API-Key: <your key>" -H "Content-Type: application/json" \\\n  -d '{"channel":"whatsapp","sender_name":"Charlotte Hughes","sender_contact":"+447700900412","body":"Car tomorrow 7:15am from The Savoy to Heathrow T5, 2 people"}'` },
]

const ENDPOINTS: [string, string, string][] = [
  ['GET', '/v1/plans', 'Subscription plans (no key needed)'],
  ['GET', '/v1/usage', 'Your plan, quota and recent usage'],
  ['GET', '/v1/places/autocomplete', 'Address suggestions as the passenger types'],
  ['POST', '/v1/quotes', 'Route options and fares'],
  ['GET', '/v1/bookings', 'List your bookings'],
  ['POST', '/v1/bookings', 'Create a booking'],
  ['GET', '/v1/bookings/{reference}', 'Retrieve a booking'],
  ['POST', '/v1/bookings/{reference}/allocate', 'Allocate a driver (nearest, or by id)'],
  ['POST', '/v1/bookings/{reference}/dispatch', 'Send the allocated driver to pickup'],
  ['POST', '/v1/bookings/{reference}/cancel', 'Cancel a booking'],
  ['GET', '/v1/bookings/{reference}/tracking', 'Live vehicle position and ETA'],
  ['GET', '/v1/drivers', 'List your drivers'],
  ['POST', '/v1/drivers', 'Register a driver and vehicle'],
  ['PATCH', '/v1/drivers/{id}', "Update a driver's availability or position"],
  ['POST', '/v1/assistant/chat', 'Ask the AI passenger assistant'],
  ['POST', '/v1/inbound/messages', 'Send a WhatsApp or email booking request to the inbox'],
  ['GET', '/v1/inbound/messages', 'List the messages you sent in, with the booking made from each'],
]

export function OpenApi() {
  const toast = useToast()
  const usage = useLoad<Usage>(() => api('/api/dispatch/open-api/usage/'), [])
  const plans = useLoad<Row[]>(async () => (await api<{ results: Row[] }>('/api/dispatch/r/plans/')).results, [])
  const [openKpi, setOpenKpi] = useState<string | null>(null)
  const [openId, setOpenId] = useState<number | null>(null)
  const [openPlan, setOpenPlan] = useState<number | null>(null)
  const [example, setExample] = useState(0)
  const [creating, setCreating] = useState(false)
  const [keyFor, setKeyFor] = useState<Subscriber | null>(null)
  const [secret, setSecret] = useState<{ key: string; note: string; subscriber: string } | null>(null)
  const [revoking, setRevoking] = useState<{ sub: Subscriber; key: ApiKeyInfo } | null>(null)
  const [busy, setBusy] = useState(false)

  const subs = usage.data?.results ?? []
  const cur = usage.data?.currency ?? 'GBP'
  const active = subs.filter((s) => s.status === 'active')
  const liveKeys = subs.flatMap((s) => s.keys.filter((k) => !k.revoked).map((k) => ({ ...k, subscriber: s })))
  const toggleKpi = (key: string) => setOpenKpi((o) => (o === key ? null : key))
  const focus = (id: number) => {
    setOpenKpi(null)
    setOpenId(id)
    scrollToRow(`sub-${id}`)
  }

  const run = async (work: () => Promise<unknown>, done: string) => {
    setBusy(true)
    try {
      await work()
      toast(done, 'ok')
      usage.reload()
      return true
    } catch (err) {
      toast((err as Error).message, 'bad')
      return false
    } finally {
      setBusy(false)
    }
  }

  const createKey = async (label: string) => {
    if (!keyFor) return
    setBusy(true)
    try {
      const res = await api<{ key: string; note: string }>(`/api/dispatch/open-api/partners/${keyFor.id}/keys/`, { body: { label } })
      setSecret({ ...res, subscriber: keyFor.name })
      setKeyFor(null)
      usage.reload()
    } catch (err) {
      toast((err as Error).message, 'bad')
    } finally {
      setBusy(false)
    }
  }

  const setStatus = (s: Subscriber, status: string) => run(() => api(`/api/dispatch/r/partners/${s.id}/`, { method: 'PATCH', body: { status } }), `${s.name} is now ${status}`)
  const setPlan = (s: Subscriber, planId: number) => run(() => api(`/api/dispatch/r/partners/${s.id}/`, { method: 'PATCH', body: { plan: planId } }), `${s.name} moved to ${plans.data?.find((p) => p.id === planId)?.name ?? 'new plan'}`)

  return (
    <div className="stack loose">
      <PageHeader title="Open API" subtitle="Sell dispatch as a service: chauffeur operators and dispatch-software vendors subscribe, get an API key and build on your platform."
        actions={<>
          <a className="btn" href={backendUrl('/api/docs/')} target="_blank" rel="noreferrer"><BookOpen size={15} /> API documentation <ExternalLink size={13} /></a>
          <button className="btn primary" onClick={() => setCreating(true)}><Plus size={16} /> New subscriber</button>
        </>} />

      {usage.loading && !usage.data ? <Loading /> : usage.error ? <div className="alert bad">{usage.error}</div> : (
        <>
          <div className="grid c4">
            <KpiTile label="Monthly recurring revenue" value={money(usage.data!.mrr, cur, 0)} hint={`${money(usage.data!.mrr * 12, cur, 0)} a year at this rate`} tone="ok" open={openKpi === 'mrr'} onToggle={() => toggleKpi('mrr')}
              items={[...active].sort((a, b) => b.price_monthly - a.price_monthly).map((s) => ({ title: s.name, subtitle: `${s.plan} plan`, value: money(s.price_monthly, cur, 0), onClick: () => focus(s.id) }))} />
            <KpiTile label="Active subscribers" value={active.length} hint={`${subs.filter((s) => s.status === 'trial').length} on trial · ${subs.filter((s) => s.status === 'suspended').length} suspended`} open={openKpi === 'subs'} onToggle={() => toggleKpi('subs')}
              items={subs.map((s) => ({ title: s.name, subtitle: s.kind, value: s.status[0].toUpperCase() + s.status.slice(1), status: s.status, onClick: () => focus(s.id) }))} />
            <KpiTile label="Requests this month" value={number(usage.data!.requests_this_month)} hint="across all subscribers" open={openKpi === 'req'} onToggle={() => toggleKpi('req')}
              items={[...subs].sort((a, b) => b.used - a.used).map((s) => ({ title: s.name, subtitle: `${s.used_pct}% of ${number(s.quota)} quota`, value: number(s.used), onClick: () => focus(s.id) }))} />
            <KpiTile label="API keys in use" value={liveKeys.length} hint={`${subs.reduce((n, s) => n + s.keys.filter((k) => k.revoked).length, 0)} revoked`} open={openKpi === 'keys'} onToggle={() => toggleKpi('keys')}
              items={liveKeys.map((k) => ({ title: `${k.prefix}…`, subtitle: `${k.subscriber.name} · ${k.label}`, value: k.last_used_at ? dateTime(k.last_used_at) : 'Never used', onClick: () => focus(k.subscriber.id) }))} />
          </div>

          <div>
            <div className="section-label" style={{ marginBottom: 10 }}>Subscription plans · click a plan to see who is on it</div>
            <div className="grid c3">
              {(plans.data ?? []).map((p, i) => {
                const members = subs.filter((s) => s.plan === p.name)
                const isOpen = openPlan === p.id
                return (
                  <div key={p.id} className={`plan ${i === 1 ? 'featured' : ''} ${isOpen ? 'open' : ''}`}>
                    <button type="button" className="plan-face" onClick={() => setOpenPlan(isOpen ? null : p.id)}>
                      <span className="row between">
                        <span className="plan-name">{p.name}</span>
                        {i === 1 && <span className="pill plain bad">Most popular</span>}
                      </span>
                      <span className="plan-price"><span className="num">{money(p.price_monthly, cur, 0)}</span><span className="small muted"> / month</span></span>
                      <span className="small muted">{p.audience}</span>
                      <span className="plan-stats">
                        <span><span className="num strong">{number(p.monthly_quota)}</span><span className="small muted"> requests / month</span></span>
                        <span><span className="num strong">{number(p.rate_per_minute)}</span><span className="small muted"> requests / minute</span></span>
                      </span>
                      <span className="plan-features">
                        {(p.features ?? []).map((f: string) => <span key={f} className="row top" style={{ gap: 8 }}><Check size={15} className="tick" /> {f}</span>)}
                      </span>
                      <span className="row between small">
                        <span className="muted">{members.length} subscriber{members.length === 1 ? '' : 's'}</span>
                        <span className="link">{isOpen ? 'Hide' : 'Show'} subscribers</span>
                      </span>
                    </button>
                    {isOpen && (
                      <div className="plan-members">
                        {!members.length && <span className="small muted">Nobody is on this plan yet.</span>}
                        {members.map((s) => (
                          <button key={s.id} type="button" className="kpi-row" onClick={() => focus(s.id)}>
                            <span className="grow truncate"><span className="strong">{s.name}</span><span className="small muted" style={{ display: 'block' }}>{number(s.used)} of {number(s.quota)} requests</span></span>
                            <StatusPill status={s.status} />
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </div>

          <div className="card">
            <div className="card-head"><div><h3>Subscribers</h3><span className="small muted">Click a subscriber for usage, keys and account controls</span></div></div>
            {!subs.length ? <Empty title="No subscribers yet" action={<button className="btn primary sm" onClick={() => setCreating(true)}>Add the first subscriber</button>} /> : (
              <div className="table-wrap">
                <table className="table">
                  <thead><tr><th style={{ width: 36 }} /><th>Subscriber</th><th>Type</th><th>Plan</th><th style={{ minWidth: 220 }}>Usage this month</th><th className="right">Keys</th><th className="right">Bookings</th><th>Status</th></tr></thead>
                  <tbody>
                    {subs.map((s) => {
                      const isOpen = openId === s.id
                      const level = s.used_pct >= 90 ? 'bad' : s.used_pct >= 70 ? 'warn' : ''
                      return (
                        <Fragment key={s.id}>
                          <tr id={`sub-${s.id}`} className={`clickable ${isOpen ? 'open' : ''}`} onClick={() => setOpenId(isOpen ? null : s.id)}>
                            <td><Chevron open={isOpen} /></td>
                            <td><span className="strong">{s.name}</span><span className="small muted" style={{ display: 'block' }}>{s.contact} · {s.email}</span></td>
                            <td>{s.kind}</td>
                            <td><span className="pill plain navy">{s.plan}</span><span className="small muted num" style={{ display: 'block' }}>{money(s.price_monthly, cur, 0)}/mo</span></td>
                            <td>
                              <div className="row between small"><span className="num">{number(s.used)} / {number(s.quota)}</span><span className="num muted">{s.used_pct}%</span></div>
                              <div className="meter"><span className={level} style={{ width: `${Math.min(100, s.used_pct)}%` }} /></div>
                            </td>
                            <td className="right num">{s.keys.filter((k) => !k.revoked).length}</td>
                            <td className="right num">{number(s.bookings)}</td>
                            <td><StatusPill status={s.status} /></td>
                          </tr>
                          {isOpen && (
                            <tr className="detail">
                              <td colSpan={8}>
                                <div className="sub-detail">
                                  <div className="stack">
                                    <div className="row between">
                                      <span className="section-label">Requests per day · last 14 days</span>
                                      <span className="small muted">{number(s.remaining)} requests left this month · limit {number(s.rate_per_minute)}/min</span>
                                    </div>
                                    <BarChart height={170} data={s.daily.map((d) => ({ label: new Date(d.date + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }), title: date(d.date), value: d.requests }))} />
                                    <div className="row wrap detail-actions">
                                      <span className="section-label">Account</span>
                                      {s.status !== 'active' && <button className="btn sm navy" disabled={busy} onClick={() => setStatus(s, 'active')}>Activate</button>}
                                      {s.status !== 'suspended' && <button className="btn sm danger" disabled={busy} onClick={() => setStatus(s, 'suspended')}>Suspend</button>}
                                      <span className="grow" />
                                      <label className="small muted" htmlFor={`plan-${s.id}`}>Plan</label>
                                      <select id={`plan-${s.id}`} className="select sm" style={{ width: 170 }} disabled={busy} value={plans.data?.find((p) => p.name === s.plan)?.id ?? ''} onChange={(e) => setPlan(s, Number(e.target.value))}>
                                        {(plans.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.name} · {money(p.price_monthly, cur, 0)}</option>)}
                                      </select>
                                    </div>
                                  </div>
                                  <div className="stack">
                                    <div className="row between">
                                      <span className="section-label">API keys</span>
                                      <button className="btn sm" onClick={() => setKeyFor(s)}><KeyRound size={14} /> Create key</button>
                                    </div>
                                    {!s.keys.length && <div className="small muted">No keys yet. Create one to let this subscriber call the API.</div>}
                                    {s.keys.map((k) => (
                                      <div key={k.id} className={`key-row ${k.revoked ? 'revoked' : ''}`}>
                                        <div className="grow">
                                          <div className="row" style={{ gap: 8 }}><span className="mono strong">{k.prefix}…</span>{k.revoked ? <span className="pill bad">Revoked</span> : <span className="pill ok">Live</span>}</div>
                                          <div className="small muted">{k.label} · created {date(k.created_at)} · {k.last_used_at ? `last used ${dateTime(k.last_used_at)}` : 'never used'}</div>
                                        </div>
                                        {!k.revoked && <button className="btn sm danger" onClick={() => setRevoking({ sub: s, key: k })}>Revoke</button>}
                                      </div>
                                    ))}
                                    <div className="small muted">Only a SHA-256 hash of each key is stored. A key is shown once, when it is created.</div>
                                  </div>
                                </div>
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
        </>
      )}

      <div className="card">
        <div className="card-head">
          <div><h3>Developer quick start</h3><span className="small muted">Every request carries the subscriber's key in the <code className="mono">X-API-Key</code> header. Responses include <code className="mono">X-RateLimit-*</code> and <code className="mono">X-Quota-*</code> headers.</span></div>
          <div className="row wrap">
            <a className="btn sm" href={backendUrl('/api/docs/')} target="_blank" rel="noreferrer">Swagger UI <ExternalLink size={13} /></a>
            <a className="btn sm" href={backendUrl('/api/redoc/')} target="_blank" rel="noreferrer">ReDoc <ExternalLink size={13} /></a>
            <a className="btn sm" href={backendUrl('/api/schema/')} target="_blank" rel="noreferrer">OpenAPI schema <ExternalLink size={13} /></a>
          </div>
        </div>
        <div className="card-body quickstart">
          <div className="stack">
            <div className="row wrap" style={{ gap: 6 }}>
              {EXAMPLES.map((ex, i) => <button key={ex.title} className={`chip ${example === i ? 'on' : ''}`} onClick={() => setExample(i)}>{i + 1}. {ex.title}</button>)}
            </div>
            <div className="code">
              <div className="row between code-head"><span>{EXAMPLES[example].note}</span><CopyButton text={EXAMPLES[example].code} className="btn sm ghost code-copy" /></div>
              <pre>{EXAMPLES[example].code}</pre>
            </div>
          </div>
          <div>
            <div className="section-label" style={{ marginBottom: 8 }}>Endpoints</div>
            <div className="endpoints">
              {ENDPOINTS.map(([method, path, what]) => (
                <a key={method + path} className="endpoint" href={backendUrl('/api/docs/')} target="_blank" rel="noreferrer" title="Open in the API documentation">
                  <span className={`method ${method.toLowerCase()}`}>{method}</span>
                  <span className="mono truncate">{path}</span>
                  <span className="small muted truncate">{what}</span>
                </a>
              ))}
            </div>
          </div>
        </div>
      </div>

      {creating && (
        <FormModal url="/api/dispatch/r/partners/" noun="subscriber" row={null}
          fields={[
            { key: 'name', label: 'Company name', required: true },
            { key: 'kind', label: 'Type', type: 'select', choices: [['operator', 'Chauffeur operator'], ['software_vendor', 'Dispatch software vendor']], required: true, default: 'operator' },
            { key: 'contact_name', label: 'Contact name', required: true },
            { key: 'email', label: 'Contact email', type: 'email', required: true },
            { key: 'plan', label: 'Plan', type: 'fk', resource: 'plans', required: true, optionLabel: (p) => `${p.name} · ${money(p.price_monthly, cur, 0)}/month` },
            { key: 'status', label: 'Status', type: 'select', choices: [['trial', 'Trial'], ['active', 'Active'], ['suspended', 'Suspended']], required: true, default: 'trial' },
          ]}
          onClose={() => setCreating(false)}
          onSaved={(saved) => {
            setCreating(false)
            toast('Subscriber added. Create an API key to get them started.', 'ok')
            usage.reload()
            if (saved?.id) focus(saved.id)
          }} />
      )}

      {keyFor && <PromptModal title={`Create API key for ${keyFor.name}`} label="Key label" placeholder="e.g. Production, Staging, Mobile app" onClose={() => setKeyFor(null)} onSubmit={createKey} />}

      {secret && (
        <Modal title="API key created" onClose={() => setSecret(null)} footer={<button className="btn primary" onClick={() => setSecret(null)}>I have copied the key</button>}>
          <div className="stack">
            <p>New key for <span className="strong">{secret.subscriber}</span>:</p>
            <div className="secret"><code className="mono">{secret.key}</code><CopyButton text={secret.key} label="Copy key" className="btn sm navy" /></div>
            <div className="alert warn row top"><ShieldAlert size={18} style={{ flexShrink: 0 }} /><span>{secret.note}</span></div>
          </div>
        </Modal>
      )}

      {revoking && (
        <Modal title="Revoke API key?" onClose={() => setRevoking(null)}
          footer={<>
            <button className="btn" onClick={() => setRevoking(null)}>Keep key</button>
            <button className="btn primary" disabled={busy} onClick={async () => {
              const ok = await run(() => api(`/api/dispatch/open-api/keys/${revoking.key.id}/revoke/`, { method: 'POST' }), 'API key revoked')
              if (ok) setRevoking(null)
            }}>Revoke key</button>
          </>}>
          <p>Key <span className="mono strong">{revoking.key.prefix}…</span> ({revoking.key.label}) for <span className="strong">{revoking.sub.name}</span> will stop working within a minute. Anything still using it will receive “401 Invalid or revoked API key”. This cannot be undone.</p>
        </Modal>
      )}
    </div>
  )
}
