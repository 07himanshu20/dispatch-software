/* Shared building blocks for every dispatch-dashboard screen. Styles live in kit.css. */
import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ArrowUpRight, ChevronDown, X } from 'lucide-react'
import { StatusPill } from '../components/ui'
import './kit.css'

/** Title block at the top of a screen. */
export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="page-head">
      <div className="grow">
        <h1>{title}</h1>
        {subtitle && <p className="muted" style={{ marginTop: 4 }}>{subtitle}</p>}
      </div>
      {actions && <div className="row wrap">{actions}</div>}
    </div>
  )
}

/**
 * The pop-up card every list row opens: it slides up over a dimmed page, scrolls inside itself,
 * and closes with the X, the Esc key or a click outside.
 */
export function PopCard({ title, subtitle, badge, onClose, children, footer, size = '' }: { title: ReactNode; subtitle?: ReactNode; badge?: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; size?: '' | 'wide' }) {
  useEffect(() => {
    // Esc closes the card, unless a smaller dialog is open on top of it (that one closes first).
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !document.querySelector('.overlay .modal') && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div className="overlay pop-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`pop ${size}`} role="dialog" aria-modal="true">
        <div className="pop-top">
          <div className="grow" style={{ minWidth: 0 }}>
            <div className="pop-title"><h2 className="truncate">{title}</h2>{badge}</div>
            {subtitle && <div className="small muted truncate">{subtitle}</div>}
          </div>
          <button className="btn ghost icon" onClick={onClose} aria-label="Close"><X size={18} /></button>
        </div>
        <div className="pop-body">{children}</div>
        {footer && <div className="pop-foot">{footer}</div>}
      </div>
    </div>
  )
}

export interface KpiItem {
  title: string
  subtitle?: string
  value?: string
  status?: string
  onClick?: () => void
}

interface KpiProps {
  label: string
  value: ReactNode
  hint?: string
  tone?: 'ok' | 'warn' | 'bad' | ''
  /** Rows shown in the dropdown when the tile is clicked. */
  items?: KpiItem[]
  /** "View all" link at the foot of the dropdown. */
  link?: string
  linkLabel?: string
  /** Custom dropdown content instead of `items`. */
  children?: ReactNode
  /** Controlled open state, so only one tile in a row is open at a time. */
  open?: boolean
  onToggle?: () => void
  /** Make the whole tile a link to the screen that holds the records (no dropdown). */
  to?: string
}

/** A headline number. Clicking it opens a dropdown that breaks the number down. */
export function KpiTile({ label, value, hint, tone = '', items, link, linkLabel = 'View all', children, open, onToggle, to }: KpiProps) {
  const [inner, setInner] = useState(false)
  if (to) {
    return (
      <div className={`kpi go ${tone}`}>
        <Link to={to} className="kpi-face" aria-label={`${label}: open the list`}>
          <span className="section-label">{label}</span>
          <span className="kpi-value num">{value}</span>
          <span className="kpi-hint">{hint}<ArrowUpRight size={15} className="kpi-chev" /></span>
        </Link>
      </div>
    )
  }
  const isOpen = open ?? inner
  const toggle = onToggle ?? (() => setInner((v) => !v))
  const expandable = !!(items || children || link)
  return (
    <div className={`kpi ${isOpen ? 'open' : ''} ${tone}`}>
      <button type="button" className="kpi-face" onClick={expandable ? toggle : undefined} aria-expanded={isOpen}>
        <span className="section-label">{label}</span>
        <span className="kpi-value num">{value}</span>
        <span className="kpi-hint">
          {hint}
          {expandable && <ChevronDown size={15} className="kpi-chev" />}
        </span>
      </button>
      {isOpen && expandable && (
        <div className="kpi-drop">
          {children}
          {items && items.length === 0 && <div className="small muted" style={{ padding: '10px 4px' }}>Nothing to show right now.</div>}
          {items?.map((it, i) => (
            <button type="button" key={i} className="kpi-row" onClick={it.onClick} disabled={!it.onClick}>
              <span className="grow truncate">
                <span className="strong">{it.title}</span>
                {it.subtitle && <span className="small muted truncate" style={{ display: 'block' }}>{it.subtitle}</span>}
              </span>
              {it.value && (it.status ? <StatusPill status={it.status} label={it.value} /> : <span className="num strong">{it.value}</span>)}
            </button>
          ))}
          {link && (
            <Link to={link} className="kpi-link">
              {linkLabel} <ArrowUpRight size={14} />
            </Link>
          )}
        </div>
      )}
    </div>
  )
}

export interface Bar {
  label: string
  value: number
  /** Longer label for the tooltip (defaults to `label`). */
  title?: string
}

/**
 * Single-series vertical bar chart with a hover tooltip. One measure, one hue, one axis.
 * `format` renders values in the tooltip and on the axis.
 */
export function BarChart({ data, format = (n) => n.toLocaleString('en-GB'), height = 190, onSelect, depth = false }: { data: Bar[]; format?: (n: number) => string; height?: number; onSelect?: (bar: Bar, index: number) => void; depth?: boolean }) {
  const [hover, setHover] = useState<number | null>(null)
  const max = Math.max(1, ...data.map((d) => d.value))
  const top = niceCeil(max)
  const every = Math.max(1, Math.ceil(data.length / 8))
  return (
    <div className={depth ? 'bars d3' : 'bars'} style={{ height }} onMouseLeave={() => setHover(null)}>
      <div className="bars-grid" aria-hidden>
        {[1, 0.5, 0].map((f) => (
          <div key={f} className="bars-line"><span className="num">{format(top * f)}</span></div>
        ))}
      </div>
      <div className="bars-plot" role="img" aria-label="Bar chart">
        {data.map((d, i) => (
          <div key={i} className={`bars-col ${hover === i ? 'on' : ''} ${onSelect ? 'clickable' : ''}`} onMouseEnter={() => setHover(i)} onClick={() => onSelect?.(d, i)}>
            <div className="bars-bar" style={{ height: `${(d.value / top) * 100}%` }} />
            <span className="bars-x">{i % every === 0 ? d.label : ''}</span>
            {hover === i && (
              <div className={`bars-tip ${i > data.length / 2 ? 'left' : ''}`}>
                <span className="muted small">{d.title ?? d.label}</span>
                <span className="strong num">{format(d.value)}</span>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}

function niceCeil(n: number): number {
  const pow = Math.pow(10, Math.floor(Math.log10(n)))
  const f = n / pow
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * pow
}

/** Ranked horizontal bars for a breakdown (e.g. revenue by vehicle class). Rows are clickable when `onSelect` is given. */
export function BarList({ data, format = (n) => n.toLocaleString('en-GB'), onSelect, depth = false }: { data: { label: string; value: number; note?: string }[]; format?: (n: number) => string; onSelect?: (index: number) => void; depth?: boolean }) {
  const max = Math.max(1, ...data.map((d) => d.value))
  if (!data.length) return <div className="small muted">No data for this period.</div>
  return (
    <div className={depth ? 'barlist d3' : 'barlist'}>
      {data.map((d, i) => (
        <button type="button" key={i} className="barlist-row" onClick={() => onSelect?.(i)} disabled={!onSelect}>
          <span className="row between">
            <span className="truncate">{d.label}</span>
            <span className="num strong nowrap">{format(d.value)}{d.note && <span className="muted small" style={{ fontWeight: 400 }}> · {d.note}</span>}</span>
          </span>
          <span className="barlist-track"><span className="barlist-fill" style={{ width: `${(d.value / max) * 100}%` }} /></span>
        </button>
      ))}
    </div>
  )
}
