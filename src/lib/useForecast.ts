import { useEffect, useState } from 'react'
import type { Place } from '../shared/model'
import { fetchForecast, type Forecast } from './weather'
import { REFRESH_EVENT } from './refresh'

const CACHE = 'homestead:weather'
const BEFORE_APPLE = 'homestead:forecast' // the last copy from the weather service we used until December 2026
const FRESH = 30 * 60 * 1000

function cached(place?: Place): Forecast | null {
  if (!place) return null
  try {
    const f = JSON.parse(localStorage.getItem(CACHE) || 'null') as Forecast | null
    // Yesterday's copy would call yesterday "today", and Apple allows only a short-lived copy anyway.
    const today = f && new Date(f.fetchedAt).toDateString() === new Date().toDateString()
    if (f && today && f.place.lat === place.lat && f.place.lon === place.lon) return f
  } catch {
    /* ignore */
  }
  return null
}

export function useForecast(place?: Place) {
  const [forecast, setForecast] = useState<Forecast | null>(() => cached(place))
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!place) return
    let cancelled = false
    const load = async (force = false) => {
      const c = cached(place)
      setForecast(c)
      const stale = !c || Date.now() - c.fetchedAt > FRESH
      if (!force && !stale) return
      try {
        const f = await fetchForecast(place)
        if (cancelled) return
        setForecast(f)
        setError(null)
        try {
          localStorage.setItem(CACHE, JSON.stringify(f))
        } catch {
          /* ignore */
        }
      } catch (e) {
        if (!cancelled) setError((e as Error).message)
      }
    }
    try {
      localStorage.removeItem(BEFORE_APPLE)
    } catch {
      /* ignore */
    }
    void load()
    const onVis = () => document.visibilityState === 'visible' && void load()
    document.addEventListener('visibilitychange', onVis)
    const onRefresh = () => void load(true)
    window.addEventListener(REFRESH_EVENT, onRefresh)
    return () => {
      cancelled = true
      document.removeEventListener('visibilitychange', onVis)
      window.removeEventListener(REFRESH_EVENT, onRefresh)
    }
  }, [place?.lat, place?.lon]) // eslint-disable-line react-hooks/exhaustive-deps

  return { forecast, error }
}
