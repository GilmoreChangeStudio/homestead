import { useEffect, useState, useSyncExternalStore } from 'react'
import { SystemBars, SystemBarsStyle } from '@capacitor/core'
import { phaseAt } from './day'
import { isNative } from './native'
import type { Schedule } from '../shared/model'

// The page is light by day and turns deep teal in the evening, like the same
// paper at night. Someone can also keep it light or dark all the time. The
// choice belongs to this phone, not the household, and it wins over the phone's
// own dark mode, so a phone that is always dark still gets a light page by day.

export type Look = 'auto' | 'light' | 'dark'

/** Also read by the small script in index.html, which colors the page before the app loads. */
export const LOOK_KEY = 'homestead.look'

const DAY = '#f5f0e8'
const NIGHT = '#15303a'
const LIGHT_FROM = 5 // before 5 AM still looks like night, though the day's plan has already turned over

export function isNight(now: Date, schedule?: Schedule, look: Look = 'auto') {
  if (look !== 'auto') return look === 'dark'
  return now.getHours() < LIGHT_FROM || phaseAt(now, schedule) === 'evening'
}

function saved(): Look {
  try {
    const v = localStorage.getItem(LOOK_KEY)
    return v === 'light' || v === 'dark' ? v : 'auto'
  } catch {
    return 'auto'
  }
}

let look = saved()
const listeners = new Set<() => void>()

export const getLook = () => look

export function setLook(next: Look) {
  look = next
  try {
    localStorage.setItem(LOOK_KEY, next)
  } catch {
    /* private mode: lasts until the app closes */
  }
  listeners.forEach((l) => l())
}

export const useLook = () =>
  useSyncExternalStore((l) => {
    listeners.add(l)
    return () => listeners.delete(l)
  }, getLook)

export function applyNight(night: boolean) {
  document.documentElement.toggleAttribute('data-night', night)
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', night ? NIGHT : DAY)
  // In the apps, the phone's clock and battery sit on our page, so they have to stand out against it.
  if (isNative()) void SystemBars.setStyle({ style: night ? SystemBarsStyle.Dark : SystemBarsStyle.Light }).catch(() => {})
}

export function useNightMode(schedule?: Schedule) {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 60_000)
    const wake = () => document.visibilityState === 'visible' && setNow(new Date())
    document.addEventListener('visibilitychange', wake)
    return () => {
      clearInterval(t)
      document.removeEventListener('visibilitychange', wake)
    }
  }, [])
  const night = isNight(now, schedule, useLook())
  useEffect(() => applyNight(night), [night])
  return night
}
