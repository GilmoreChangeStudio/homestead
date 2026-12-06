import { useEffect, useRef, useState } from 'react'
import { syncNow } from './sync'

export const REFRESH_EVENT = 'hs:refresh'

/** Is a newer version of the app deployed? Compares the page's script with the live page's. */
async function newVersionAvailable(): Promise<boolean> {
  try {
    const html = await (await fetch('/', { cache: 'no-store' })).text()
    const live = html.match(/<script[^>]+type="module"[^>]+src="([^"]+)"/)?.[1]
    const mine = document.querySelector<HTMLScriptElement>('script[type="module"][src]')?.getAttribute('src')
    return !!live && !!mine && live !== mine
  } catch {
    return false
  }
}

/** Everything a pull-down does: fresh household data, fresh weather, newest app. */
export async function refreshAll() {
  window.dispatchEvent(new Event(REFRESH_EVENT))
  const [, update] = await Promise.all([syncNow({ full: false }), newVersionAvailable(), new Promise((r) => setTimeout(r, 600))])
  if (update) location.reload()
}

const TRIGGER = 70
const MAX = 110

/** Pull down from the top of the page to refresh. Touch only, and never while a sheet is open. */
export function usePullToRefresh() {
  const [pull, setPull] = useState(0)
  const [busy, setBusy] = useState(false)
  const start = useRef<number | null>(null)
  const dist = useRef(0)

  useEffect(() => {
    const onStart = (e: TouchEvent) => {
      if (busy || window.scrollY > 0 || document.body.style.overflow === 'hidden') return
      start.current = e.touches[0].clientY
      dist.current = 0
    }
    const onMove = (e: TouchEvent) => {
      if (start.current === null) return
      if (document.body.dataset.dragging) {
        // Someone is dragging something (a dinner to another day), not pulling the page.
        start.current = null
        setPull(0)
        return
      }
      const dy = e.touches[0].clientY - start.current
      if (dy <= 0 || window.scrollY > 0) {
        start.current = dy < 0 ? null : start.current
        setPull(0)
        return
      }
      // Resistance, so it feels like a pull rather than a drag.
      dist.current = Math.min(MAX, dy * 0.5)
      setPull(dist.current)
    }
    const onEnd = () => {
      if (start.current === null) return
      start.current = null
      if (dist.current >= TRIGGER) {
        setBusy(true)
        setPull(TRIGGER)
        void refreshAll().finally(() => {
          setBusy(false)
          setPull(0)
        })
      } else setPull(0)
    }
    window.addEventListener('touchstart', onStart, { passive: true })
    window.addEventListener('touchmove', onMove, { passive: true })
    window.addEventListener('touchend', onEnd)
    window.addEventListener('touchcancel', onEnd)
    return () => {
      window.removeEventListener('touchstart', onStart)
      window.removeEventListener('touchmove', onMove)
      window.removeEventListener('touchend', onEnd)
      window.removeEventListener('touchcancel', onEnd)
    }
  }, [busy])

  return { pull, busy, ready: pull >= TRIGGER }
}
