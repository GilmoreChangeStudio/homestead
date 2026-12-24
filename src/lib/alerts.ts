import { useCallback, useEffect, useMemo, useState } from 'react'
import type { Place } from '../shared/model'
import { REFRESH_EVENT } from './refresh'

// Official alerts (winter storm, tornado, heat…) from the National Weather
// Service: free, no key, United States only. The phone asks for them directly,
// so our server never learns where a household is.

export type AlertLevel = 'warning' | 'watch' | 'advisory' | 'statement'

export interface WeatherAlert {
  id: string
  /** Stays the same while the Weather Service updates one alert, so an update doesn't pop up again. */
  key: string
  /** Ids of earlier messages this one updates. */
  refs: string[]
  event: string // "Winter Storm Warning"
  level: AlertLevel
  extreme: boolean
  description: string
  instruction: string
  sender: string // "NWS Detroit/Pontiac MI"
  starts?: number
  ends?: number // missing when it's in effect until further notice
  sent: number
  /** When to stop showing a saved copy that can't be refreshed. */
  dropAt?: number
}

const LEVELS: AlertLevel[] = ['warning', 'watch', 'advisory', 'statement']

function levelOf(event: string): AlertLevel {
  if (/\b(warning|emergency)$/i.test(event)) return 'warning'
  if (/\bwatch$/i.test(event)) return 'watch'
  if (/\badvisory$/i.test(event)) return 'advisory'
  return 'statement'
}

const ms = (v: unknown) => {
  const t = typeof v === 'string' ? Date.parse(v) : NaN
  return Number.isNaN(t) ? undefined : t
}
const str = (v: unknown) => (typeof v === 'string' ? v : '')

/** Turn the Weather Service's reply into alerts worth showing, most serious first. */
export function parseAlerts(data: unknown): WeatherAlert[] {
  const features = (data as { features?: unknown } | null)?.features
  if (!Array.isArray(features)) throw new Error('Unexpected reply from the National Weather Service')
  const out: WeatherAlert[] = []
  for (const f of features) {
    const p = (f as { properties?: Record<string, unknown> } | null)?.properties
    // "Test" and "Exercise" messages are not real alerts.
    if (!p || p.status !== 'Actual' || p.messageType === 'Cancel' || !str(p.event) || !str(p.id)) continue
    // e.g. /O.CON.KDTX.WS.W.0012.… : the office, the kind and its number identify one alert through all its updates.
    const vtec = str((p.parameters as { VTEC?: unknown[] } | undefined)?.VTEC?.[0]).match(/^\/\w\.\w{3}\.(\w{4}\.\w{2}\.\w\.\d{4})\./)?.[1]
    const extreme = p.severity === 'Extreme'
    const ends = ms(p.ends)
    const expires = ms(p.expires)
    out.push({
      id: str(p.id),
      // If one gets upgraded to extreme, it's news again. The year is there because the numbers restart each January.
      key: vtec ? `${vtec}.${str(p.sent).slice(0, 4)}${extreme ? '!' : ''}` : str(p.id),
      refs: vtec || !Array.isArray(p.references) ? [] : p.references.map((r) => str((r as { identifier?: unknown })?.identifier)).filter(Boolean),
      event: str(p.event),
      level: levelOf(str(p.event)),
      extreme,
      description: str(p.description),
      instruction: str(p.instruction),
      sender: str(p.senderName),
      starts: ms(p.onset) ?? ms(p.effective),
      // `expires` is when the message runs out, not the weather, so only use it for alerts that have no numbered life of their own.
      ends: ends ?? (vtec ? undefined : expires),
      sent: ms(p.sent) ?? 0,
      dropAt: ends ?? expires,
    })
  }
  // The newest message about each alert wins.
  const uniq = [...new Map(out.sort((a, b) => a.sent - b.sent).map((a) => [a.key, a])).values()]
  return uniq.sort((a, b) => Number(b.extreme) - Number(a.extreme) || LEVELS.indexOf(a.level) - LEVELS.indexOf(b.level) || (a.starts ?? 0) - (b.starts ?? 0))
}

export const stillOn = (alerts: WeatherAlert[], now = Date.now()) => alerts.filter((a) => !a.dropAt || a.dropAt > now)

/** Warnings, watches and advisories pop up. Softer statements only get the line on Today. */
export const popsUp = (a: WeatherAlert) => a.level !== 'statement' || a.extreme

export const isNew = (a: WeatherAlert, seen: string[]) => !seen.includes(a.key) && !a.refs.some((r) => seen.includes(r))

/** "Until 7 PM", "Starts Thu 1 AM, until Thu 7 PM". */
export function whenLine(a: Pick<WeatherAlert, 'starts' | 'ends'>, now = new Date(), timeZone?: string): string {
  const fmt = (t: number, o: Intl.DateTimeFormatOptions) => {
    try {
      return new Intl.DateTimeFormat('en-US', { ...o, timeZone }).format(t)
    } catch {
      return new Intl.DateTimeFormat('en-US', o).format(t)
    }
  }
  const day = (t: number) => fmt(t, { year: 'numeric', month: 'numeric', day: 'numeric' })
  const say = (t: number) => {
    const time = fmt(t, { hour: 'numeric', minute: '2-digit' }).replace(':00', '')
    return day(t) === day(now.getTime()) ? time : `${fmt(t, { weekday: 'short' })} ${time}`
  }
  const later = a.starts && a.starts > now.getTime()
  if (later) return `Starts ${say(a.starts!)}${a.ends ? `, until ${say(a.ends)}` : ''}`
  return a.ends ? `Until ${say(a.ends)}` : 'In effect now'
}

export interface AlertPart {
  label?: string
  text: string
}

/**
 * The Weather Service writes in hard-wrapped lines such as
 * "* WHAT...Heavy snow expected." Split those into labelled parts.
 */
export function alertParts(description: string): AlertPart[] {
  return description
    .replace(/\r/g, '')
    .split(/\n\s*\n|\n(?=\s*\*\s)|\n(?=[A-Z][A-Z /]{2,30}\.\.\.)/)
    .map((block) => block.replace(/\s+/g, ' ').trim())
    // Some open with a routing code such as "TORTSA".
    .filter((block) => block && !/^[A-Z]{6}$/.test(block))
    .map((block) => {
      const m = block.match(/^(?:\* )?([A-Z][A-Z /]{2,30})\.\.\.\s*(.+)$/)
      if (!m) return { text: block.replace(/^\* /, '') }
      return { label: m[1].charAt(0) + m[1].slice(1).toLowerCase(), text: m[2] }
    })
}

/** Rough boxes around the states and territories, so a town elsewhere is never sent. */
const US: [south: number, north: number, west: number, east: number][] = [
  [24, 50, -125.5, -66], // lower 48
  [51, 72, -180, -129], // Alaska
  [51, 54, 172, 180], // western Aleutians
  [18, 23, -161, -154], // Hawaii
  [17, 19, -68, -64], // Puerto Rico, US Virgin Islands
  [13, 21, 144, 147], // Guam, Northern Marianas
  [-15, -10, -172, -168], // American Samoa
]
export const maybeUS = (p: Pick<Place, 'lat' | 'lon'>) => US.some(([s, n, w, e]) => p.lat >= s && p.lat <= n && p.lon >= w && p.lon <= e)

export async function fetchAlerts(place: Place): Promise<WeatherAlert[]> {
  if (!maybeUS(place)) return []
  // Two decimals is about 1 km: plenty for an alert, and no closer to home than that.
  const res = await fetch(`https://api.weather.gov/alerts/active?point=${place.lat.toFixed(2)},${place.lon.toFixed(2)}`)
  // Just over the border: the Weather Service doesn't cover it.
  if (res.status === 400 || res.status === 404) return []
  if (!res.ok) throw new Error('Weather alerts are unavailable right now')
  return parseAlerts(await res.json())
}

const CACHE = 'homestead:alerts'
const SEEN = 'homestead:alertsSeen'
const FRESH = 2 * 60_000
const EVERY = 5 * 60_000

interface Saved {
  at: number
  lat: number
  lon: number
  alerts: WeatherAlert[]
}

function read<T>(key: string): T | null {
  try {
    return JSON.parse(localStorage.getItem(key) || 'null') as T | null
  } catch {
    return null
  }
}
function write(key: string, v: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(v))
  } catch {
    /* private mode or full */
  }
}
function saved(place?: Place): Saved | null {
  const c = place && read<Saved>(CACHE)
  return c && c.lat === place.lat && c.lon === place.lon && Array.isArray(c.alerts) ? c : null
}

/** Active alerts for the household's town, checked on open and every few minutes while the app is up. */
export function useAlerts(place?: Place) {
  const [got, setGot] = useState<Saved | null>(() => saved(place))
  const [seen, setSeen] = useState<string[]>(() => read<string[]>(SEEN) ?? [])
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (!place) return
    let cancelled = false
    const load = async (force = false) => {
      setNow(Date.now())
      const c = saved(place)
      if (c) setGot(c)
      if (!force && c && Date.now() - c.at < FRESH) return
      try {
        const next: Saved = { at: Date.now(), lat: place.lat, lon: place.lon, alerts: await fetchAlerts(place) }
        if (cancelled) return
        write(CACHE, next)
        setGot(next)
      } catch {
        /* Keep what we had. Each alert drops off by itself when its time is up. */
      }
    }
    void load()
    const whenUp = () => document.visibilityState === 'visible' && void load()
    const onRefresh = () => void load(true)
    const poll = setInterval(whenUp, EVERY)
    const tick = setInterval(() => setNow(Date.now()), 60_000)
    document.addEventListener('visibilitychange', whenUp)
    window.addEventListener(REFRESH_EVENT, onRefresh)
    return () => {
      cancelled = true
      clearInterval(poll)
      clearInterval(tick)
      document.removeEventListener('visibilitychange', whenUp)
      window.removeEventListener(REFRESH_EVENT, onRefresh)
    }
  }, [place?.lat, place?.lon]) // eslint-disable-line react-hooks/exhaustive-deps

  // A copy for another town (the household just moved it) is never shown.
  const mine = got && place && got.lat === place.lat && got.lon === place.lon ? got : null
  const alerts = useMemo(() => stillOn(mine?.alerts ?? [], now), [mine, now])
  const fresh = useMemo(() => alerts.filter((a) => popsUp(a) && isNew(a, seen)), [alerts, seen])

  const markSeen = useCallback((list: WeatherAlert[]) => {
    setSeen((prev) => {
      // Ids too, so a later update that only points back at this message counts as seen.
      const next = [...new Set([...prev, ...list.flatMap((a) => [a.key, a.id])])].slice(-100)
      write(SEEN, next)
      return next
    })
  }, [])

  /** Everything on right now has been opened or closed at least once. */
  const allSeen = alerts.every((a) => !isNew(a, seen))

  return { alerts, fresh, allSeen, markSeen }
}
