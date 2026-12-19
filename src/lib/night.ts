import { useEffect, useState } from 'react'
import { phaseAt } from './day'
import type { Schedule } from '../shared/model'

// In the evening the whole app turns deep teal, like the same paper at night.
// Phones set to dark mode get the teal page all day (see styles.css).

const DAY = '#f5f0e8'
const NIGHT = '#15303a'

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
  const night = phaseAt(now, schedule) === 'evening'
  useEffect(() => {
    const root = document.documentElement
    if (night) root.dataset.night = ''
    else delete root.dataset.night
    const dark = window.matchMedia?.('(prefers-color-scheme: dark)').matches
    document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute('content', night || dark ? NIGHT : DAY))
  }, [night])
  return night
}
