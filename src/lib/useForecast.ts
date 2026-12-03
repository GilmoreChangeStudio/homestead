import { useEffect, useState } from 'react'
import type { Place } from '../shared/model'
import { fetchForecast, type Forecast } from './weather'
import { REFRESH_EVENT } from './refresh'

const CACHE = 'homestead:forecast'
const FRESH = 30 * 60 * 1000

function cached(place?: Place): Forecast | null {
  if (!place) return null
  try {
    const f = JSON.parse(localStorage.getItem(CACHE) || 'null') as Forecast | null
    if (f && f.place.lat === place.lat && f.place.lon === place.lon) return f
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
      if (c) setForecast(c)
      // Also refetch when the cached copy is from an earlier day.
      const stale = !c || Date.now() - c.fetchedAt > FRESH || new Date(c.fetchedAt).getDate() !== new Date().getDate()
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
