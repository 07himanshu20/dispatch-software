/* One config-driven list screen: KPI tiles with drill-down, filter chips, search, sortable
   table with expandable rows, row actions, create / edit / delete and CSV export. */
import { Fragment, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { ArrowDown, ArrowUp, Download, Pencil, Plus, Search, Trash2 } from 'lucide-react'
import { Chevron, Empty, Field, Loading, Modal, useLoad, useToast } from '../../../components/ui'
import { api, ApiError } from '../../../lib/api'
import { humanize } from '../../../lib/format'
import type { Row } from '../../../lib/types'
import { KpiTile, PageHeader } from '../../kit'
import type { ColType } from './shared'
import { DetailGrid, downloadCsv, formatValue, plain, scrollToRow, useDebounced } from './shared'

export interface Column {
  key: string
  label: string
  type?: ColType
  align?: 'right'
  /** Custom cell. */
  render?: (row: Row) => ReactNode
  /** Value used for sorting and CSV when it differs from row[key]. */
  value?: (row: Row) => unknown
}

export interface KpiDef {
  label: string
  value: (rows: Row[]) => ReactNode
  hint?: (rows: Row[]) => string
  tone?: (rows: Row[]) => 'ok' | 'warn' | 'bad' | ''
  /** Records behind the number, listed in the tile's dropdown. */
  rows?: (rows: Row[]) => Row[]
  itemValue?: (row: Row) => string
  itemStatus?: (row: Row) => string
  link?: string
  linkLabel?: string
}

export interface FormField {
  key: string
  label: string
  type?: 'text' | 'email' | 'number' | 'date' | 'select' | 'textarea' | 'checkbox' | 'fk'
  choices?: [string, string][]
  /** fk: resource to load options from, and how to label each option. */
  resource?: string
  optionLabel?: (row: Row) => string
  required?: boolean
  hint?: string
  default?: unknown | (() => unknown)
  /** Only offered when creating. */
  createOnly?: boolean
  /** Left out of the short "new" form; offered when editing. */
  editOnly?: boolean
}

export interface Action {
  label: string
  when?: (row: Row) => boolean
  patch: (row: Row) => Record<string, unknown>
  /** Ask for a line of text first and send it under this key. */
  prompt?: { key: string; label: string; placeholder?: string }
  kind?: 'primary' | 'danger' | 'navy'
  done?: string
}

export interface Ctx {
  rows: Row[]
  reload: () => void
  patch: (row: Row, body: Record<string, unknown>, done?: string) => Promise<boolean>
  focus: (id: number) => void
}

/** What a pop-up card gets, on top of the usual list helpers. */
export interface PopupCtx extends Ctx {
  close: () => void
  /** Open the usual edit form / delete question for this row (undefined on read-only screens). */
  edit?: () => void
  remove?: () => void
  actions: Action[]
  run: (action: Action) => void
  busy: boolean
}

export interface ResourceConfig {
  title: string
  subtitle?: ReactNode
  /** Name under /api/dispatch/r/. */
  resource?: string
  /** Use a different read endpoint (returns {results}). Makes the screen read-only unless `resource` is also set. */
  endpoint?: string
  /** Load rows some other way (search then happens in the browser). */
  load?: () => Promise<Row[]>
  filters?: Record<string, string>
  noun: string
  titleOf: (row: Row) => string
  subtitleOf?: (row: Row) => string
  columns: Column[]
  kpis?: KpiDef[]
  /** Fields offered as filter chips. */
  chips?: { field: string; label?: string; values?: string[] }[]
  /** Extra content at the top of the expanded panel. */
  detail?: (row: Row, ctx: Ctx) => ReactNode
  /** Open the row as a pop-up card instead of expanding it in place. */
  popup?: (row: Row, ctx: PopupCtx) => ReactNode
  hideGrid?: boolean
  hideKeys?: string[]
  detailTypes?: Record<string, ColType>
  detailLabels?: Record<string, string>
  form?: FormField[]
  actions?: Action[]
  canDelete?: boolean
  defaultSort?: { key: string; dir: 1 | -1 }
  rowTone?: (row: Row) => 'warn' | 'bad' | ''
  note?: ReactNode
  /** Extra content between the KPI tiles and the table. */
  above?: (ctx: Ctx) => ReactNode
  searchPlaceholder?: string
  /** A short "add" form for screens whose rows come from `endpoint` (which is otherwise read-only). */
  create?: { url: string; fields: FormField[]; hint?: string }
}

export default function ResourcePage({ config }: { config: ResourceConfig }) {
  const toast = useToast()
  const [search, setSearch] = useState('')
  const q = useDebounced(search.trim(), 300)
  const writeUrl = config.resource ? `/api/dispatch/r/${config.resource}/` : null
  const readUrl = config.endpoint ?? writeUrl
  const { data, loading, error, reload } = useLoad<Row[]>(async () => {
    if (config.load) return config.load()
    const res = await api<{ results: Row[] }>(readUrl!, { params: { ...config.filters, q } })
    return res.results
  }, [readUrl, config.load ? '' : q])

  const [chips, setChips] = useState<Record<string, string>>({})
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 } | null>(config.defaultSort ?? null)
  const [openId, setOpenId] = useState<number | null>(null)
  const [openKpi, setOpenKpi] = useState<number | null>(null)
  const [editing, setEditing] = useState<Row | 'new' | null>(null)
  const [asking, setAsking] = useState<{ row: Row; action: Action } | null>(null)
  const [removing, setRemoving] = useState<Row | null>(null)
  const [busy, setBusy] = useState(false)
  const [adding, setAdding] = useState(false)

  const all = useMemo(() => {
    const rows = data ?? []
    if (!config.load || !q) return rows
    const term = q.toLowerCase()
    return rows.filter((r) => JSON.stringify(r).toLowerCase().includes(term))
  }, [data, q, config.load])

  const columnByKey = useMemo(() => Object.fromEntries(config.columns.map((c) => [c.key, c])), [config.columns])
  const chipFields = useMemo(() => new Set((config.chips ?? []).map((c) => c.field)), [config.chips])

  const visible = useMemo(() => {
    let rows = all.filter((r) => Object.entries(chips).every(([field, value]) => String(r[field]) === value))
    if (sort) {
      const col = columnByKey[sort.key]
      const numeric = col && ['money', 'number', 'rating'].includes(col.type ?? '')
      const pick = (r: Row) => (col?.value ? col.value(r) : r[sort.key])
      rows = [...rows].sort((a, b) => {
        const x = pick(a), y = pick(b)
        const empty = (v: unknown) => v === null || v === undefined || v === ''
        if (empty(x) || empty(y)) return empty(x) === empty(y) ? 0 : empty(x) ? 1 : -1 // blanks last
        const cmp = numeric || (typeof x === 'number' && typeof y === 'number') ? Number(x) - Number(y) : String(x).localeCompare(String(y), 'en', { numeric: true })
        return cmp * sort.dir
      })
    }
    return rows
  }, [all, chips, sort, columnByKey])

  const patch = async (row: Row, body: Record<string, unknown>, done?: string) => {
    if (!writeUrl) return false
    setBusy(true)
    try {
      await api(`${writeUrl}${row.id}/`, { method: 'PATCH', body })
      toast(done ?? `${config.titleOf(row)} updated`, 'ok')
      reload()
      return true
    } catch (err) {
      toast((err as Error).message, 'bad')
      return false
    } finally {
      setBusy(false)
    }
  }

  const focus = (id: number) => {
    setChips({})
    setOpenKpi(null)
    setOpenId(id)
    scrollToRow(`row-${id}`)
  }

  const ctx: Ctx = { rows: all, reload, patch, focus }

  const remove = async () => {
    if (!removing || !writeUrl) return
    setBusy(true)
    try {
      await api(`${writeUrl}${removing.id}/`, { method: 'DELETE' })
      toast(`${config.titleOf(removing)} deleted`, 'ok')
      setRemoving(null)
      setOpenId(null)
      reload()
    } catch (err) {
      toast((err as Error).message, 'bad')
    } finally {
      setBusy(false)
    }
  }

  const exportCsv = () => {
    const cols = config.columns
    downloadCsv(`${config.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.csv`, cols.map((c) => c.label),
      visible.map((r) => cols.map((c) => {
        const v = c.value ? c.value(r) : r[c.key]
        return c.type === 'status' || c.type === 'bool' ? plain(v, c.type) : (r[`${c.key}_label`] ?? plain(v))
      })))
  }

  const toggleSort = (key: string) => setSort((s) => (s?.key === key ? (s.dir === 1 ? { key, dir: -1 } : null) : { key, dir: 1 }))

  const cell = (row: Row, col: Column) => {
    if (col.render) return col.render(row)
    const value = row[col.key]
    const label = row[`${col.key}_label`]
    if ((col.type === 'status' || label) && chipFields.has(col.key) && value !== null && value !== '') {
      return (
        <button type="button" className="cell-btn" title={`Show only ${humanize(String(value)).toLowerCase()}`}
          onClick={(e) => {
            e.stopPropagation()
            setChips((c) => ({ ...c, [col.key]: String(value) }))
          }}>
          {formatValue(value, col.type ?? 'status', label)}
        </button>
      )
    }
    return formatValue(value, col.type, label)
  }

  const kpis = config.kpis ?? []
  const editable = !!writeUrl && !!config.form
  const actionsFor = (row: Row) => (config.actions ?? []).filter((a) => !a.when || a.when(row))
  const popupRow = config.popup && openId !== null ? all.find((r) => r.id === openId) ?? null : null

  return (
    <div className="stack loose">
      <PageHeader title={config.title} subtitle={config.subtitle}
        actions={<>
          <button className="btn" onClick={exportCsv} disabled={!visible.length}><Download size={15} /> Export CSV</button>
          {editable && <button className="btn primary" onClick={() => setEditing('new')}><Plus size={16} /> New {config.noun}</button>}
          {!editable && config.create && <button className="btn primary" onClick={() => setAdding(true)}><Plus size={16} /> New {config.noun}</button>}
        </>} />

      {config.note && <div className="alert info">{config.note}</div>}

      {kpis.length > 0 && (
        <div className={`grid ${kpis.length === 3 ? 'c3' : 'c4'}`}>
          {kpis.map((k, i) => (
            <KpiTile key={k.label} label={k.label} value={k.value(all)} hint={k.hint?.(all)} tone={k.tone?.(all) ?? ''}
              open={openKpi === i} onToggle={() => setOpenKpi(openKpi === i ? null : i)} link={k.link} linkLabel={k.linkLabel}
              items={k.rows ? k.rows(all).slice(0, 8).map((r) => ({
                title: config.titleOf(r), subtitle: config.subtitleOf?.(r), value: k.itemValue?.(r), status: k.itemStatus?.(r),
                onClick: () => focus(r.id),
              })) : undefined} />
          ))}
        </div>
      )}

      {config.above?.(ctx)}

      <div className="card">
        <div className="toolbar">
          <div className="search">
            <Search size={15} />
            <input className="input sm" placeholder={config.searchPlaceholder ?? `Search ${config.title.toLowerCase()}…`} value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          <div className="chip-rows grow">
            {(config.chips ?? []).map((def) => {
              const present = [...new Set(all.map((r) => String(r[def.field] ?? '')).filter(Boolean))]
              const values = def.values ? def.values.filter((v) => present.includes(v)).concat(present.filter((v) => !def.values!.includes(v))) : present.sort()
              if (!values.length) return null
              return (
                <div key={def.field} className="row wrap" style={{ gap: 6 }}>
                  {def.label && <span className="section-label">{def.label}</span>}
                  <button className={`chip ${!chips[def.field] ? 'on' : ''}`} onClick={() => setChips(({ [def.field]: _drop, ...rest }) => rest)}>All <span className="num">{all.length}</span></button>
                  {values.map((v) => (
                    <button key={v} className={`chip ${chips[def.field] === v ? 'on' : ''}`}
                      onClick={() => setChips((c) => (c[def.field] === v ? (({ [def.field]: _drop, ...rest }) => rest)(c) : { ...c, [def.field]: v }))}>
                      {humanize(v)} <span className="num">{all.filter((r) => String(r[def.field]) === v).length}</span>
                    </button>
                  ))}
                </div>
              )
            })}
          </div>
          <span className="small muted nowrap">{visible.length} of {all.length}</span>
        </div>

        {loading ? <Loading /> : error ? <div className="card-body"><div className="alert bad">{error}</div></div> : !visible.length ? (
          <Empty title={`No ${config.noun}s to show`} hint={q || Object.keys(chips).length ? 'Try clearing the search or filters.' : undefined}
            action={Object.keys(chips).length || search ? <button className="btn sm" onClick={() => { setChips({}); setSearch('') }}>Clear filters</button> : undefined} />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th style={{ width: 36 }} />
                  {config.columns.map((c) => (
                    <th key={c.key} className={`sortable ${c.align === 'right' || c.type === 'money' || c.type === 'number' ? 'right' : ''}`} onClick={() => toggleSort(c.key)}
                      aria-sort={sort?.key === c.key ? (sort.dir === 1 ? 'ascending' : 'descending') : undefined}>
                      {c.label}
                      {sort?.key === c.key && (sort.dir === 1 ? <ArrowUp size={12} /> : <ArrowDown size={12} />)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {visible.map((row) => {
                  const open = openId === row.id
                  return (
                    <Fragment key={row.id}>
                      <tr id={`row-${row.id}`} className={`clickable ${open ? 'open' : ''} ${config.rowTone?.(row) ? 'tone-' + config.rowTone(row) : ''}`} onClick={() => setOpenId(open ? null : row.id)}>
                        <td><Chevron open={open && !config.popup} /></td>
                        {config.columns.map((c) => (
                          <td key={c.key} className={c.align === 'right' || c.type === 'money' || c.type === 'number' ? 'right' : ''}>{cell(row, c)}</td>
                        ))}
                      </tr>
                      {open && !config.popup && (
                        <tr className="detail">
                          <td colSpan={config.columns.length + 1}>
                            <div className="stack loose">
                              {config.detail?.(row, ctx)}
                              {!config.hideGrid && <DetailGrid row={row} hide={config.hideKeys} types={config.detailTypes} labels={config.detailLabels} />}
                              {(actionsFor(row).length > 0 || editable) && (
                                <div className="row wrap detail-actions">
                                  {actionsFor(row).map((a) => (
                                    <button key={a.label} className={`btn sm ${a.kind ?? ''}`} disabled={busy}
                                      onClick={() => (a.prompt ? setAsking({ row, action: a }) : patch(row, a.patch(row), a.done))}>
                                      {a.label}
                                    </button>
                                  ))}
                                  <span className="grow" />
                                  {editable && <button className="btn sm" onClick={() => setEditing(row)}><Pencil size={14} /> Edit</button>}
                                  {editable && config.canDelete !== false && <button className="btn sm danger" onClick={() => setRemoving(row)}><Trash2 size={14} /> Delete</button>}
                                </div>
                              )}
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

      {config.popup && popupRow && !editing && !removing && !asking && config.popup(popupRow, {
        ...ctx,
        close: () => setOpenId(null),
        edit: editable ? () => setEditing(popupRow) : undefined,
        remove: editable && config.canDelete !== false ? () => setRemoving(popupRow) : undefined,
        actions: actionsFor(popupRow),
        run: (a) => (a.prompt ? setAsking({ row: popupRow, action: a }) : void patch(popupRow, a.patch(popupRow), a.done)),
        busy,
      })}

      {adding && config.create && (
        <FormModal url={config.create.url} noun={config.noun} fields={config.create.fields} row={null} hint={config.create.hint}
          onClose={() => setAdding(false)}
          onSaved={(saved) => {
            setAdding(false)
            toast(`${config.noun[0].toUpperCase()}${config.noun.slice(1)} added`, 'ok')
            reload()
            if (saved?.id) setOpenId(saved.id)
          }} />
      )}

      {editing && writeUrl && config.form && (
        <FormModal url={writeUrl} noun={config.noun} fields={config.form} row={editing === 'new' ? null : editing} fixed={config.filters}
          onClose={() => setEditing(null)}
          onSaved={(saved) => {
            setEditing(null)
            toast(`${config.noun[0].toUpperCase()}${config.noun.slice(1)} saved`, 'ok')
            reload()
            if (saved?.id) setOpenId(saved.id)
          }} />
      )}

      {asking && (
        <PromptModal title={asking.action.label} label={asking.action.prompt!.label} placeholder={asking.action.prompt!.placeholder}
          onClose={() => setAsking(null)}
          onSubmit={async (text) => {
            const ok = await patch(asking.row, { ...asking.action.patch(asking.row), [asking.action.prompt!.key]: text }, asking.action.done)
            if (ok) setAsking(null)
          }} />
      )}

      {removing && (
        <Modal title={`Delete ${config.noun}?`} onClose={() => setRemoving(null)}
          footer={<>
            <button className="btn" onClick={() => setRemoving(null)}>Keep</button>
            <button className="btn primary" onClick={remove} disabled={busy}>Delete</button>
          </>}>
          <p><span className="strong">{config.titleOf(removing)}</span> will be permanently removed. This cannot be undone.</p>
        </Modal>
      )}
    </div>
  )
}

export function PromptModal({ title, label, placeholder, onClose, onSubmit }: { title: string; label: string; placeholder?: string; onClose: () => void; onSubmit: (text: string) => void | Promise<void> }) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async () => {
    setBusy(true)
    await onSubmit(text.trim())
    setBusy(false)
  }
  return (
    <Modal title={title} onClose={onClose}
      footer={<>
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn primary" disabled={!text.trim() || busy} onClick={submit}>Confirm</button>
      </>}>
      <Field label={label}>
        <textarea className="textarea" autoFocus placeholder={placeholder} value={text} onChange={(e) => setText(e.target.value)} />
      </Field>
    </Modal>
  )
}

interface FormProps {
  url: string
  noun: string
  fields: FormField[]
  row: Row | null
  /** Fixed filter values of the screen, applied to new records (e.g. archived=false). */
  fixed?: Record<string, string>
  hint?: string
  onClose: () => void
  onSaved: (saved: Row | null) => void
}

export function FormModal({ url, noun, fields, row, fixed, hint, onClose, onSaved }: FormProps) {
  const shown = fields.filter((f) => !(f.createOnly && row) && !(f.editOnly && !row))
  const [values, setValues] = useState<Record<string, any>>(() => {
    const init: Record<string, any> = {}
    for (const f of shown) {
      const fallback = typeof f.default === 'function' ? (f.default as () => unknown)() : f.default
      const current = row ? row[f.key] : fallback
      init[f.key] = f.type === 'checkbox' ? !!current : current ?? ''
    }
    return init
  })
  const [options, setOptions] = useState<Record<string, Row[]>>({})
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let alive = true
    for (const f of fields) {
      if (f.type !== 'fk' || !f.resource) continue
      api<{ results: Row[] }>(`/api/dispatch/r/${f.resource}/`).then((res) => alive && setOptions((o) => ({ ...o, [f.key]: res.results }))).catch(() => {})
    }
    return () => {
      alive = false
    }
  }, [fields])

  const set = (key: string, value: unknown) => {
    setValues((v) => ({ ...v, [key]: value }))
    setErrors(({ [key]: _drop, ...rest }) => rest)
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    const missing: Record<string, string> = {}
    const body: Record<string, unknown> = {}
    for (const f of shown) {
      const v = values[f.key]
      if (f.required && (v === '' || v === null || v === undefined)) missing[f.key] = 'This field is required.'
      if (f.type === 'checkbox') body[f.key] = !!v
      else if (f.type === 'number') body[f.key] = v === '' ? null : Number(v)
      else if (f.type === 'date' || f.type === 'fk') body[f.key] = v === '' ? null : v
      else body[f.key] = v
    }
    if (Object.keys(missing).length) {
      setErrors(missing)
      return
    }
    if (!row && fixed) for (const [k, v] of Object.entries(fixed)) if (!(k in body)) body[k] = v === 'true' ? true : v === 'false' ? false : v
    setBusy(true)
    setMessage('')
    try {
      const saved = await api<Row>(row ? `${url}${row.id}/` : url, { method: row ? 'PATCH' : 'POST', body })
      onSaved(saved)
    } catch (err) {
      if (err instanceof ApiError) {
        const fieldErrors = err.fields
        setErrors(fieldErrors)
        const known = shown.some((f) => fieldErrors[f.key])
        setMessage(known ? 'Please correct the highlighted fields.' : err.message)
      } else setMessage((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal wide title={row ? `Edit ${noun}` : `New ${noun}`} onClose={onClose}
      footer={<>
        <button className="btn" type="button" onClick={onClose}>Cancel</button>
        <button className="btn primary" type="submit" form="resource-form" disabled={busy}>{busy ? 'Saving…' : row ? 'Save changes' : `Create ${noun}`}</button>
      </>}>
      <form id="resource-form" onSubmit={submit} className="stack">
        {message && <div className="alert bad">{message}</div>}
        {hint && <p className="muted">{hint}</p>}
        <div className="grid c2">
          {shown.map((f) => {
            const wide = f.type === 'textarea'
            const common = { className: `${f.type === 'select' || f.type === 'fk' ? 'select' : f.type === 'textarea' ? 'textarea' : 'input'} ${errors[f.key] ? 'invalid' : ''}` }
            return (
              <div key={f.key} style={wide ? { gridColumn: '1 / -1' } : undefined}>
                {f.type === 'checkbox' ? (
                  <div className="field">
                    <label>&nbsp;</label>
                    <label className="check" style={{ height: 40 }}>
                      <input type="checkbox" checked={!!values[f.key]} onChange={(e) => set(f.key, e.target.checked)} /> {f.label}
                    </label>
                    {errors[f.key] && <span className="error">{errors[f.key]}</span>}
                  </div>
                ) : (
                  <Field label={f.label + (f.required ? ' *' : '')} hint={f.hint} error={errors[f.key]}>
                    {f.type === 'select' ? (
                      <select {...common} value={values[f.key] ?? ''} onChange={(e) => set(f.key, e.target.value)}>
                        {!f.required && <option value="">—</option>}
                        {f.choices?.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                      </select>
                    ) : f.type === 'fk' ? (
                      <select {...common} value={values[f.key] ?? ''} onChange={(e) => set(f.key, e.target.value === '' ? '' : Number(e.target.value))}>
                        <option value="">{options[f.key] ? '— None —' : 'Loading…'}</option>
                        {options[f.key]?.map((o) => <option key={o.id} value={o.id}>{f.optionLabel ? f.optionLabel(o) : o.name ?? o.reference ?? `#${o.id}`}</option>)}
                      </select>
                    ) : f.type === 'textarea' ? (
                      <textarea {...common} value={values[f.key] ?? ''} onChange={(e) => set(f.key, e.target.value)} />
                    ) : (
                      <input {...common} type={f.type ?? 'text'} step={f.type === 'number' ? 'any' : undefined} value={values[f.key] ?? ''} onChange={(e) => set(f.key, e.target.value)} />
                    )}
                  </Field>
                )}
              </div>
            )
          })}
        </div>
      </form>
    </Modal>
  )
}
