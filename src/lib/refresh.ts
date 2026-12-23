import { useEffect, useRef, useState } from 'react'
import { isNative } from './native'
import { syncNow } from './sync'

export const REFRESH_EVENT = 'hs:refresh'

/** Is a newer version of the app deployed? Compares the page's script with the live page's. */
async function newVersionAvailable(): Promise<boolean> {
  // The iPhone/Android apps update through the store, not by reloading.
  if (isNative()) return false
  try {
    // The service worker answers a plain '/' with its saved copy, which is always this same version.
    // An address it hasn't seen goes to the network.
    const html = await (await fetch(`/?fresh=${Date.now()}`, { cache: 'no-store' })).text()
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

/**
 * Coming back to a tab left open on a locked screen loads the newest app, so
 * nobody is stuck looking for a way in that their old page doesn't have. Only
 * while `idle`: never in the middle of typing a code or approving a device.
 */
export function useNewestOnReturn(idle: boolean) {
  useEffect(() => {
    if (!idle) return
    let on = true
    const check = () => {
      if (document.visibilityState !== 'visible') return
      void newVersionAvailable().then((yes) => yes && on && location.reload())
    }
    document.addEventListener('visibilitychange', check)
    return () => {
      on = false
      document.removeEventListener('visibilitychange', check)
    }
  }, [idle])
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
