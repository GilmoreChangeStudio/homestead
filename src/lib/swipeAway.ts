import { useEffect, useRef, type RefObject } from 'react'

const CLOSE_AFTER = 90 // px
const FLICK = 0.5 // px per ms
const LEAVE_MS = 180

/** Is the touch inside something that scrolls sideways or takes its own drags? */
function takesDrags(el: Element | null, stop: Element) {
  for (; el && el !== stop; el = el.parentElement) {
    if (el.matches('input, textarea, select')) return true
    if (el.scrollHeight > el.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(el).overflowY)) return true
  }
  return false
}

/**
 * Swipe a sheet down to close it. The top bar always works. The rest of the
 * sheet works once it's scrolled to its top, until something has been typed:
 * then only the top bar closes it, so a stray swipe can't lose the words.
 */
export function useSwipeAway(sheet: RefObject<HTMLElement | null>, onClose: () => void, on = true) {
  const close = useRef(onClose)
  useEffect(() => {
    close.current = onClose
  }, [onClose])

  useEffect(() => {
    const el = sheet.current
    if (!el || !on) return
    let from: { x: number; y: number; at: number } | null = null
    let dragging = false
    let dy = 0
    let typed = false
    let leaving: ReturnType<typeof setTimeout> | undefined

    const move = (y: number, animate: boolean) => {
      el.style.transition = animate ? `transform ${LEAVE_MS}ms ease-out` : 'none'
      el.style.transform = y ? `translateY(${y}px)` : ''
    }
    const onStart = (e: TouchEvent) => {
      from = null
      dragging = false
      const target = e.target as Element
      // A sheet opened from inside this one handles its own swipes.
      if (leaving || e.touches.length > 1 || target.closest('.sheet') !== el) return
      if (!target.closest('.sheet-top') && (typed || el.scrollTop > 0 || takesDrags(target, el))) return
      from = { x: e.touches[0].clientX, y: e.touches[0].clientY, at: e.timeStamp }
    }
    const onMove = (e: TouchEvent) => {
      if (!from) return
      const t = e.touches[0]
      dy = t.clientY - from.y
      if (!dragging) {
        const dx = Math.abs(t.clientX - from.x)
        if (Math.abs(dy) < 6 && dx < 6) return
        // Up or sideways: that's scrolling, so leave this touch alone.
        if (dy <= dx) return void (from = null)
        dragging = true
      }
      if (e.cancelable) e.preventDefault()
      move(Math.max(0, dy), false)
    }
    const onEnd = (e: TouchEvent) => {
      if (!from || !dragging) return
      const speed = dy / Math.max(1, e.timeStamp - from.at)
      from = null
      dragging = false
      if (e.type === 'touchcancel' || (dy < CLOSE_AFTER && !(dy > 30 && speed > FLICK))) return move(0, true)
      move(el.offsetHeight, true)
      leaving = setTimeout(() => {
        leaving = undefined
        close.current()
        // Still here when closing isn't allowed yet (it's saving), or when the next one takes its place.
        requestAnimationFrame(() => el.isConnected && move(0, true))
      }, LEAVE_MS)
    }
    const onInput = () => {
      typed = true
    }
    el.addEventListener('touchstart', onStart, { passive: true })
    el.addEventListener('touchmove', onMove, { passive: false })
    el.addEventListener('touchend', onEnd)
    el.addEventListener('touchcancel', onEnd)
    el.addEventListener('input', onInput)
    return () => {
      clearTimeout(leaving)
      el.removeEventListener('touchstart', onStart)
      el.removeEventListener('touchmove', onMove)
      el.removeEventListener('touchend', onEnd)
      el.removeEventListener('touchcancel', onEnd)
      el.removeEventListener('input', onInput)
    }
  }, [sheet, on])
}
