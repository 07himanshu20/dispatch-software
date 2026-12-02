import { useEffect, useRef } from 'react'
import L from 'leaflet'
import type { LatLng } from '../lib/types'

export interface MapRoute {
  id: string | number
  geometry: LatLng[]
  selected?: boolean
  /** Dashed, lighter line: e.g. the chauffeur's approach to the pickup point. */
  dashed?: boolean
  label?: string
}

export interface MapMarker {
  id: string | number
  lat: number
  lng: number
  kind: 'pickup' | 'dropoff' | 'via' | 'car'
  /** Tooltip text shown on hover (and permanently when `pinned`). */
  label?: string
  pinned?: boolean
  /** Car markers: heading in degrees, colour status (available / on_job / off_duty) and size. */
  bearing?: number
  status?: string
  small?: boolean
  pulse?: boolean
  onClick?: () => void
}

interface Props {
  routes?: MapRoute[]
  markers?: MapMarker[]
  onSelectRoute?: (id: string | number) => void
  /** Change this value to re-fit the view (e.g. the booking reference or selected route). */
  fitKey?: string | number
  /** Keep this marker in view as it moves (live tracking). */
  followId?: string | number
  className?: string
  style?: React.CSSProperties
  /** Set false where the map sits inside a scrolling page, so scrolling the page does not zoom the map. */
  wheelZoom?: boolean
}

// Keyless street tiles by default. Set VITE_MAP_TILE_URL (and VITE_MAP_TILE_ATTRIBUTION) in
// frontend/.env to use another provider, e.g. Mapbox or Google with your own key.
const TILE_URL: string = import.meta.env.VITE_MAP_TILE_URL
  ?? 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}'
const TILE_ATTRIBUTION: string = import.meta.env.VITE_MAP_TILE_ATTRIBUTION
  ?? 'Tiles &copy; Esri &mdash; Esri, HERE, Garmin, &copy; OpenStreetMap contributors'

const CAR_SVG =
  '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2 4.5 20.5 12 17l7.5 3.5z"/></svg>'

function icon(m: MapMarker): L.DivIcon {
  if (m.kind === 'car') {
    const size = m.small ? 28 : 38
    return L.divIcon({
      className: 'mk moving',
      iconSize: [size, size],
      iconAnchor: [size / 2, size / 2],
      html: `<div class="mk-car ${m.status ?? ''} ${m.small ? 'sm' : ''}" style="position:relative">${m.pulse ? '<span class="mk-pulse"></span>' : ''}<span style="display:inline-flex;transform:rotate(${Math.round(m.bearing ?? 0)}deg)">${CAR_SVG}</span></div>`,
    })
  }
  const letter = m.kind === 'pickup' ? 'A' : m.kind === 'dropoff' ? 'B' : ''
  const size = m.kind === 'via' ? 20 : 26
  return L.divIcon({
    className: 'mk',
    iconSize: [size, size],
    iconAnchor: [size / 2, size],
    html: `<div class="mk-pin ${m.kind}"><span>${letter}</span></div>`,
  })
}

/** Leaflet map with selectable routes and live-moving markers. */
export default function MapView({ routes = [], markers = [], onSelectRoute, fitKey, followId, className, style, wheelZoom = true }: Props) {
  const el = useRef<HTMLDivElement>(null)
  const map = useRef<L.Map | null>(null)
  const routeLayer = useRef<L.LayerGroup | null>(null)
  const markerRefs = useRef(new Map<string | number, { marker: L.Marker; sig: string }>())
  const lastFit = useRef<string>('')
  const select = useRef(onSelectRoute)
  select.current = onSelectRoute

  useEffect(() => {
    if (!el.current || map.current) return
    const m = L.map(el.current, { zoomControl: false, attributionControl: true, scrollWheelZoom: wheelZoom }).setView([51.5074, -0.1278], 11)
    L.control.zoom({ position: 'bottomright' }).addTo(m)
    L.tileLayer(TILE_URL, { maxZoom: 19, attribution: TILE_ATTRIBUTION }).addTo(m)
    routeLayer.current = L.layerGroup().addTo(m)
    map.current = m
    lastFit.current = '' // a new map starts at the default view, so it must be fitted again
    // With wheel zoom off, a plain two-finger scroll moves the page. A trackpad pinch (which the browser
    // reports as a wheel event with ctrlKey) or Ctrl/Cmd + scroll still zooms the map, one level at a time.
    let pinch = 0
    const onWheel = (e: WheelEvent) => {
      if (wheelZoom || !(e.ctrlKey || e.metaKey)) return
      e.preventDefault()
      pinch += -e.deltaY
      if (Math.abs(pinch) < 12) return
      const next = Math.max(m.getMinZoom(), Math.min(m.getMaxZoom(), m.getZoom() + Math.sign(pinch)))
      pinch = 0
      if (next !== m.getZoom()) m.setZoomAround(m.mouseEventToContainerPoint(e), next)
    }
    const host = el.current
    host.addEventListener('wheel', onWheel, { passive: false })
    const observer = new ResizeObserver(() => m.invalidateSize())
    observer.observe(el.current)
    const refs = markerRefs.current
    return () => {
      observer.disconnect()
      host.removeEventListener('wheel', onWheel)
      m.remove()
      map.current = null
      refs.clear()
    }
  }, [])

  // Routes: unselected ones underneath in grey, the selected one on top in the accent colour.
  useEffect(() => {
    const layer = routeLayer.current
    if (!layer) return
    layer.clearLayers()
    const ordered = [...routes].sort((a, b) => Number(!!a.selected) - Number(!!b.selected))
    for (const r of ordered) {
      if (r.geometry.length < 2) continue
      if (r.selected && !r.dashed) L.polyline(r.geometry, { color: '#ffffff', weight: 9, opacity: 0.9, interactive: false }).addTo(layer)
      const line = L.polyline(r.geometry, {
        color: r.dashed ? '#8a6a32' : r.selected ? '#0f1a33' : '#8a94a8',
        weight: r.dashed ? 4 : r.selected ? 5 : 4,
        opacity: r.selected || r.dashed ? 0.95 : 0.7,
        dashArray: r.dashed ? '6 8' : undefined,
      }).addTo(layer)
      if (r.label) line.bindTooltip(r.label, { sticky: true, className: 'map-tip' })
      if (!r.dashed) line.on('click', () => select.current?.(r.id))
    }
  }, [routes])

  // Markers: update positions in place so moving cars animate instead of flickering.
  useEffect(() => {
    const m = map.current
    if (!m) return
    const seen = new Set<string | number>()
    for (const mk of markers) {
      seen.add(mk.id)
      const sig = `${mk.kind}|${mk.status ?? ''}|${Math.round((mk.bearing ?? 0) / 5)}|${mk.small ? 1 : 0}|${mk.pulse ? 1 : 0}|${mk.label ?? ''}|${mk.pinned ? 1 : 0}`
      const existing = markerRefs.current.get(mk.id)
      if (existing) {
        existing.marker.setLatLng([mk.lat, mk.lng])
        if (existing.sig !== sig) {
          existing.marker.setIcon(icon(mk))
          existing.marker.unbindTooltip()
          if (mk.label) existing.marker.bindTooltip(mk.label, { permanent: !!mk.pinned, direction: 'top', offset: [0, -18], className: 'map-tip' })
          existing.sig = sig
        }
        existing.marker.off('click')
        if (mk.onClick) existing.marker.on('click', mk.onClick)
      } else {
        const marker = L.marker([mk.lat, mk.lng], { icon: icon(mk), zIndexOffset: mk.kind === 'car' ? 500 : 0 }).addTo(m)
        if (mk.label) marker.bindTooltip(mk.label, { permanent: !!mk.pinned, direction: 'top', offset: [0, -18], className: 'map-tip' })
        if (mk.onClick) marker.on('click', mk.onClick)
        markerRefs.current.set(mk.id, { marker, sig })
      }
    }
    for (const [id, ref] of markerRefs.current) {
      if (!seen.has(id)) {
        ref.marker.remove()
        markerRefs.current.delete(id)
      }
    }
    if (followId !== undefined) {
      const target = markers.find((x) => x.id === followId)
      if (target && !m.getBounds().pad(-0.15).contains([target.lat, target.lng])) m.panTo([target.lat, target.lng], { animate: true })
    }
  }, [markers, followId])

  // Fit the view when the content identity changes (not on every position tick).
  useEffect(() => {
    const m = map.current
    if (!m) return
    const key = `${fitKey ?? ''}|${routes.map((r) => `${r.id}:${r.geometry.length}`).join(',')}|${fitKey === undefined ? markers.length : ''}`
    if (key === lastFit.current) return
    const points: LatLng[] = [...routes.flatMap((r) => r.geometry), ...markers.map((x) => [x.lat, x.lng] as LatLng)]
    if (!points.length) return
    lastFit.current = key
    if (points.length === 1) m.setView(points[0], 14)
    else m.fitBounds(L.latLngBounds(points), { padding: [44, 44], maxZoom: 15 })
  }, [fitKey, routes, markers])

  return <div ref={el} className={`map ${className ?? ''}`} style={style} />
}
