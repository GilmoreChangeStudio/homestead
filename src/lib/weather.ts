import { registerPlugin } from '@capacitor/core'
import type { Place } from '../shared/model'
import type { AppleWeather } from '../shared/weather'
import { serverUrl } from './native'
import { nativePushHere as iPhoneApp } from './nativePush'

// Forecasts come from Apple Weather. The iPhone app asks Apple itself. A web
// page can't (Apple wants our signed key), so the website asks through
// netlify/functions/weather.mts, which passes the question on and keeps nothing.

export interface Hour {
  time: string // local ISO "2026-12-03T07:00"
  hour: number
  temp: number // °F
  feels: number // °F
  precipProb: number // %
  code: number
  uv: number
  wind: number // mph
}

export interface DayForecast {
  date: string
  hi: number
  lo: number
  code: number
  precipProb: number
  uvMax: number
  sunrise?: string
  sunset?: string
}

export interface Forecast {
  fetchedAt: number
  place: Place
  current: { temp: number; feels: number; code: number; isDay: boolean; wind: number }
  today: DayForecast
  tomorrow?: DayForecast
  hours: Hour[] // today's hours (local)
  tomorrowHours: Hour[]
}

export async function searchPlaces(query: string): Promise<Place[]> {
  const q = query.trim()
  if (q.length < 2) return []
  // Apple Weather has no town search. Open-Meteo's matches names and postal codes.
  // Its free service is for non-commercial use: replace or pay for it before the app earns money.
  const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=6&language=en&format=json`
  const res = await fetch(url)
  if (!res.ok) throw new Error('Place search failed')
  const data = await res.json()
  return (data.results ?? []).map((r: Record<string, unknown>) => ({
    name: [r.name, r.admin1, r.country_code === 'US' ? undefined : r.country].filter(Boolean).join(', '),
    lat: r.latitude as number,
    lon: r.longitude as number,
    timezone: r.timezone as string | undefined,
  }))
}

interface HomesteadWeatherPlugin {
  forecast(o: { lat: number; lon: number }): Promise<AppleWeather>
}
const Native = registerPlugin<HomesteadWeatherPlugin>('HomesteadWeather')

const deviceZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
const round = (n: number) => Math.round(n * 100) / 100 // about 1 km: plenty for a forecast

export async function fetchForecast(place: Place): Promise<Forecast> {
  const spot = { lat: round(place.lat), lon: round(place.lon) }
  const timezone = place.timezone || deviceZone()
  let data: AppleWeather
  try {
    if (iPhoneApp()) data = await Native.forecast(spot)
    else {
      const res = await fetch(serverUrl('/api/weather'), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...spot, timezone }),
        // No login goes with it, so the server can't tell whose town this is.
        credentials: 'omit',
      })
      if (!res.ok) throw new Error()
      data = await res.json()
    }
  } catch {
    throw new Error('Weather is unavailable right now')
  }
  return toForecast(data, place, timezone)
}

/** Apple's conditions as the weather codes the rest of the app reads (WMO's, plus negative ones for what WMO has no word for). */
const CODES: Record<string, number> = {
  clear: 0,
  mostlyClear: 1,
  partlyCloudy: 2,
  mostlyCloudy: 3,
  cloudy: 3,
  foggy: 45,
  haze: -5,
  smoky: -6,
  blowingDust: -7,
  breezy: -1,
  windy: -2,
  hot: -3,
  frigid: -4,
  drizzle: 51,
  freezingDrizzle: 56,
  rain: 63,
  heavyRain: 65,
  freezingRain: 66,
  sunShowers: 80,
  flurries: 71,
  sunFlurries: 71,
  snow: 73,
  heavySnow: 75,
  blowingSnow: 75,
  blizzard: 75,
  sleet: 77,
  wintryMix: 77,
  isolatedThunderstorms: 95,
  scatteredThunderstorms: 95,
  thunderstorms: 95,
  strongStorms: 95,
  hail: 96,
  tropicalStorm: 98,
  hurricane: 99,
}
const UNKNOWN = -99
/** The website's answer starts with a capital ("MostlyClear"), the iPhone's doesn't. */
export const codeFor = (condition: string) => CODES[condition.charAt(0).toLowerCase() + condition.slice(1)] ?? UNKNOWN

const toF = (c: number) => (c * 9) / 5 + 32
const toMph = (kmh: number) => kmh * 0.621371
const toPercent = (chance: number) => Math.round(chance * 100)

export function toForecast(data: AppleWeather, place: Place, timezone: string, now = Date.now()): Forecast {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
  /** The clock where the household lives: "2026-12-03T07:00". */
  const local = (at: number) => {
    const p = Object.fromEntries(parts.formatToParts(at).map((x) => [x.type, x.value]))
    return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`
  }
  const hours = data.hours.map((h): Hour => {
    const time = local(h.at)
    return { time, hour: Number(time.slice(11, 13)), temp: toF(h.temp), feels: toF(h.feels), precipProb: toPercent(h.chance), code: codeFor(h.condition), uv: h.uv, wind: toMph(h.wind) }
  })
  // Named by its middle, so a day that starts an hour off (clock changes) still gets the right date.
  const days = data.days.map((d): DayForecast => ({
    date: local(d.at + 12 * 3600_000).slice(0, 10),
    hi: toF(d.hi),
    lo: toF(d.lo),
    code: codeFor(d.condition),
    precipProb: toPercent(d.chance),
    uvMax: d.uv,
    sunrise: d.sunrise === undefined ? undefined : local(d.sunrise),
    sunset: d.sunset === undefined ? undefined : local(d.sunset),
  }))
  const date = local(now).slice(0, 10)
  const at = days.findIndex((d) => d.date === date)
  if (at < 0) throw new Error('Weather is unavailable right now')
  const today = days[at]
  const tomorrow: DayForecast | undefined = days[at + 1]
  return {
    fetchedAt: now,
    place,
    current: { temp: toF(data.now.temp), feels: toF(data.now.feels), code: codeFor(data.now.condition), isDay: data.now.isDay, wind: toMph(data.now.wind) },
    today,
    tomorrow,
    hours: hours.filter((h) => h.time.startsWith(date)),
    tomorrowHours: tomorrow ? hours.filter((h) => h.time.startsWith(tomorrow.date)) : [],
  }
}

export function isSnowCode(code: number) {
  return (code >= 71 && code <= 77) || code === 85 || code === 86
}
export function isRainCode(code: number) {
  return (code >= 51 && code <= 67) || (code >= 80 && code <= 82) || code >= 95
}

const NO_WMO_CODE: Record<number, [word: string, emoji: string]> = {
  [-1]: ['Breezy', '🍃'],
  [-2]: ['Windy', '💨'],
  [-3]: ['Hot', '🥵'],
  [-4]: ['Bitterly cold', '🥶'],
  [-5]: ['Hazy', '🌫️'],
  [-6]: ['Smoky', '🌫️'],
  [-7]: ['Dusty', '🌫️'],
  [UNKNOWN]: ['Mixed', '🌤️'],
}

export function describe(code: number): string {
  if (code < 0) return NO_WMO_CODE[code]?.[0] ?? 'Mixed'
  if (code === 0) return 'Clear'
  if (code === 1) return 'Mostly clear'
  if (code <= 2) return 'Partly cloudy'
  if (code === 3) return 'Cloudy'
  if (code === 45 || code === 48) return 'Foggy'
  if (code >= 51 && code <= 57) return 'Drizzle'
  if (code >= 61 && code <= 67) return 'Rain'
  if (code === 77) return 'Wintry mix'
  if (code >= 71 && code <= 77) return 'Snow'
  if (code >= 80 && code <= 82) return 'Showers'
  if (code === 85 || code === 86) return 'Snow showers'
  if (code === 96) return 'Hail'
  if (code === 98) return 'Tropical storm'
  if (code === 99) return 'Hurricane'
  if (code >= 95) return 'Thunderstorms'
  return 'Mixed'
}

export function weatherEmoji(code: number, isDay = true): string {
  if (code < 0) return NO_WMO_CODE[code]?.[1] ?? '🌤️'
  if (code <= 1) return isDay ? '☀️' : '🌙'
  if (code <= 2) return isDay ? '⛅' : '☁️'
  if (code === 3) return '☁️'
  if (code === 45 || code === 48) return '🌫️'
  if (isSnowCode(code)) return '❄️'
  if (code >= 95) return '⛈️'
  if (isRainCode(code)) return '🌧️'
  return '🌤️'
}

export const toUnit = (f: number, units: 'F' | 'C') => Math.round(units === 'F' ? f : ((f - 32) * 5) / 9)

export function hourLabel(h: number) {
  if (h === 0) return '12 AM'
  if (h === 12) return 'Noon'
  return h < 12 ? `${h} AM` : `${h - 12} PM`
}
