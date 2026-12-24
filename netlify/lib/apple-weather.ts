import type { KeyObject } from 'node:crypto'
import type { AppleWeather } from '../../src/shared/weather.ts'
import { appleToken, readAppleKey } from './apple-key.ts'

/**
 * Forecasts from Apple Weather (WeatherKit), for the website. The iPhone app
 * asks Apple itself and never comes here.
 *
 * Needs, as Netlify environment variables:
 *   WEATHERKIT_KEY_ID  the 10-character Key ID of a key with WeatherKit turned on
 *   WEATHERKIT_KEY     the .p8 file's contents (the whole thing, BEGIN/END lines included)
 * Optional: WEATHERKIT_SERVICE_ID (default com.gilmorechangestudio.homestead.weather), APNS_TEAM_ID (default QZX28QUNP9).
 */

const teamId = () => (process.env.APNS_TEAM_ID || 'QZX28QUNP9').trim()
const keyId = () => (process.env.WEATHERKIT_KEY_ID || '').trim()
const serviceId = () => (process.env.WEATHERKIT_SERVICE_ID || 'com.gilmorechangestudio.homestead.weather').trim()

export const weatherReady = () => !!keyId() && !!process.env.WEATHERKIT_KEY?.trim()

let key: KeyObject | null = null
let jwt: { token: string; at: number } | null = null

export function weatherToken(now = Date.now()): string {
  if (jwt && now - jwt.at < 50 * 60_000) return jwt.token
  key ??= readAppleKey(process.env.WEATHERKIT_KEY)
  const iat = Math.floor(now / 1000)
  const id = serviceId()
  jwt = { token: appleToken({ kid: keyId(), id: `${teamId()}.${id}` }, { iss: teamId(), iat, exp: iat + 3600, sub: id }, key), at: now }
  return jwt.token
}

export interface Spot {
  lat: number
  lon: number
  timezone: string
}

/** Only a place, rounded to about 1 km, and its time zone. Null if it isn't one. */
export function cleanSpot(v: unknown): Spot | null {
  const { lat, lon, timezone } = (v ?? {}) as Record<string, unknown>
  if (typeof lat !== 'number' || typeof lon !== 'number' || !(Math.abs(lat) <= 90) || !(Math.abs(lon) <= 180)) return null
  if (typeof timezone !== 'string' || timezone.length > 64) return null
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone })
  } catch {
    return null
  }
  return { lat: Math.round(lat * 100) / 100, lon: Math.round(lon * 100) / 100, timezone }
}

type Raw = Record<string, unknown>
const num = (v: unknown, or = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : or)
const str = (v: unknown) => (typeof v === 'string' ? v : '')
const time = (v: unknown) => {
  const t = Date.parse(str(v))
  return Number.isNaN(t) ? undefined : t
}

/** Keep only what the app shows. Throws if Apple left something out. */
export function trimWeather(data: unknown): AppleWeather {
  const d = (data ?? {}) as { currentWeather?: Raw; forecastHourly?: { hours?: Raw[] }; forecastDaily?: { days?: Raw[] } }
  const c = d.currentWeather
  const hours = d.forecastHourly?.hours
  const days = d.forecastDaily?.days
  if (!c || typeof c.temperature !== 'number' || !Array.isArray(hours) || !Array.isArray(days) || !days.length) throw new Error('Unexpected reply from Apple Weather')
  return {
    now: { temp: c.temperature, feels: num(c.temperatureApparent, c.temperature), condition: str(c.conditionCode), isDay: c.daylight !== false, wind: num(c.windSpeed) },
    hours: hours.map((h) => ({
      at: time(h.forecastStart) ?? 0,
      temp: num(h.temperature),
      feels: num(h.temperatureApparent, num(h.temperature)),
      condition: str(h.conditionCode),
      chance: num(h.precipitationChance),
      uv: num(h.uvIndex),
      wind: num(h.windSpeed),
    })),
    days: days.map((x) => ({
      at: time(x.forecastStart) ?? 0,
      hi: num(x.temperatureMax),
      lo: num(x.temperatureMin),
      condition: str(x.conditionCode),
      chance: num(x.precipitationChance),
      uv: num(x.maxUvIndex),
      sunrise: time(x.sunrise),
      sunset: time(x.sunset),
    })),
  }
}

export async function askApple(spot: Spot, now = Date.now()): Promise<AppleWeather> {
  const iso = (t: number) => new Date(t).toISOString().replace(/\.\d+Z$/, 'Z')
  const params = new URLSearchParams({
    dataSets: 'currentWeather,forecastHourly,forecastDaily',
    timezone: spot.timezone,
    // Today's earlier hours too: the outfit picks look at the whole day.
    hourlyStart: iso(now - 25 * 3600_000),
    hourlyEnd: iso(now + 49 * 3600_000),
  })
  const res = await fetch(`https://weatherkit.apple.com/api/v1/weather/en/${spot.lat}/${spot.lon}?${params}`, {
    headers: { authorization: `Bearer ${weatherToken(now)}` },
    signal: AbortSignal.timeout(8000),
  })
  if (!res.ok) {
    // The reason is about our key (such as NOT_ENABLED), never about the place.
    const reason = ((await res.json().catch(() => null)) as { reason?: unknown } | null)?.reason
    throw new Error(`Apple Weather said ${res.status}${typeof reason === 'string' ? ` ${reason.slice(0, 40)}` : ''} (key ID ${keyId()})`)
  }
  return trimWeather(await res.json())
}
