import { useEffect, useRef, type ReactNode } from 'react'
import { useSwipeAway } from '../lib/swipeAway'

const stroke = { fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' } as const

export const Icon = {
  sun: () => (
    <svg viewBox="0 0 24 24" {...stroke}>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
    </svg>
  ),
  list: () => (
    <svg viewBox="0 0 24 24" {...stroke}>
      <path d="M9 6h11M9 12h11M9 18h11" />
      <path d="M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2" />
    </svg>
  ),
  note: () => (
    <svg viewBox="0 0 24 24" {...stroke}>
      <path d="M5 3h10l4 4v14H5z" />
      <path d="M15 3v4h4M9 12h6M9 16h4" />
    </svg>
  ),
  calendar: () => (
    <svg viewBox="0 0 24 24" {...stroke}>
      <rect x="4" y="5" width="16" height="16" rx="2" />
      <path d="M4 10h16M9 3v4M15 3v4M8 14h2M14 14h2M8 17h2" />
    </svg>
  ),
  home: () => (
    <svg viewBox="0 0 24 24" {...stroke}>
      <path d="M3 11l9-7 9 7" />
      <path d="M5 10v10h14V10" />
      <path d="M10 20v-5h4v5" />
    </svg>
  ),
  back: () => (
    <svg viewBox="0 0 24 24" {...stroke}>
      <path d="M15 5l-7 7 7 7" />
    </svg>
  ),
  gear: () => (
    <svg viewBox="0 0 24 24" {...stroke}>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-2.8 1.17V21a2 2 0 0 1-4 0v-.09a1.65 1.65 0 0 0-2.9-1.17l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 3.1 14H3a2 2 0 0 1 0-4h.09a1.65 1.65 0 0 0 1.17-2.9l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 2.8 1.17l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
    </svg>
  ),
  pin: ({ on }: { on?: boolean }) => (
    <svg viewBox="0 0 24 24" {...stroke} fill={on ? 'currentColor' : 'none'}>
      <path d="M9 4h6l-1 6 3 3H7l3-3z" />
      <path d="M12 16v5" />
    </svg>
  ),
  trash: () => (
    <svg viewBox="0 0 24 24" {...stroke}>
      <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6" />
    </svg>
  ),
  check: () => (
    <svg viewBox="0 0 24 24" {...stroke} strokeWidth={3.5}>
      <path d="M5 12l5 5 9-10" />
    </svg>
  ),
}

/**
 * A pop-up from the bottom of the screen. Close it with the × (always in view),
 * a swipe down, a tap outside, or Escape. `noSwipe` is for the few where a
 * stray swipe would undo something.
 */
export function Sheet({ title, onClose, noSwipe, children }: { title?: string; onClose: () => void; noSwipe?: boolean; children: ReactNode }) {
  const sheet = useRef<HTMLDivElement>(null)
  useSwipeAway(sheet, onClose, !noSwipe)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = prev
    }
  }, [onClose])
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div ref={sheet} className="sheet" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="sheet-top">
          {!noSwipe && <div className="grabber" />}
          {title && <h3>{title}</h3>}
          <button className="sheet-close" aria-label="Close" onClick={onClose}>
            <svg viewBox="0 0 24 24" {...stroke} aria-hidden>
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
        {children}
      </div>
    </div>
  )
}

export function Check({ on, onToggle, label }: { on: boolean; onToggle: () => void; label: string }) {
  return (
    <button className="check" role="checkbox" aria-checked={on} aria-label={label} onClick={onToggle}>
      {on && <Icon.check />}
    </button>
  )
}

export const Lock = () => (
  <svg className="lock" viewBox="0 0 24 24" aria-label="Private" role="img" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round">
    <rect x="5" y="11" width="14" height="9" rx="2" />
    <path d="M8 11V8a4 4 0 0 1 8 0v3" />
  </svg>
)

export function Switch({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return <button className="switch" role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)} />
}

// ---- dates ----
export const ymd = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
export const todayStr = () => ymd(new Date())
export const tomorrowStr = () => ymd(new Date(Date.now() + 864e5))

export function dueLabel(due?: string): { text: string; late: boolean } | null {
  if (!due) return null
  const t = todayStr()
  if (due < t) return { text: 'Overdue', late: true }
  if (due === t) return { text: 'Today', late: false }
  if (due === tomorrowStr()) return { text: 'Tomorrow', late: false }
  const d = new Date(`${due}T12:00:00`)
  return { text: d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }), late: false }
}

export function timeAgo(ms: number) {
  const s = (Date.now() - ms) / 1000
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)}m ago`
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`
  return new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

export const KID_COLORS = ['#d4623a', '#4f8fbf', '#5f8a6a', '#8a5a8c', '#e8a33d', '#c2577a']
