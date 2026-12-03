import type { Place } from '../shared/model'

// Open-Meteo: free, no key, CORS-enabled. Note: its free tier is for
// non-commercial use; a paid plan is needed once the app makes money.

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
  // Open-Meteo geocoding matches names and postal codes.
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

export async function fetchForecast(place: Place): Promise<Forecast> {
  const params = new URLSearchParams({
    latitude: String(place.lat),
    longitude: String(place.lon),
    current: 'temperature_2m,apparent_temperature,weather_code,is_day,wind_speed_10m',
    hourly: 'temperature_2m,apparent_temperature,precipitation_probability,weather_code,uv_index,wind_speed_10m',
    daily: 'temperature_2m_max,temperature_2m_min,weather_code,precipitation_probability_max,uv_index_max,sunrise,sunset',
    temperature_unit: 'fahrenheit',
    wind_speed_unit: 'mph',
    timezone: place.timezone || 'auto',
    forecast_days: '2',
  })
  const res = await fetch(`https://api.open-meteo.com/v1/forecast?${params}`)
  if (!res.ok) throw new Error('Weather is unavailable right now')
  const d = await res.json()
  const hours: Hour[] = d.hourly.time.map((t: string, i: number) => ({
    time: t,
    hour: Number(t.slice(11, 13)),
    temp: d.hourly.temperature_2m[i],
    feels: d.hourly.apparent_temperature[i],
    precipProb: d.hourly.precipitation_probability[i] ?? 0,
    code: d.hourly.weather_code[i],
    uv: d.hourly.uv_index[i] ?? 0,
    wind: d.hourly.wind_speed_10m[i] ?? 0,
  }))
  const day = (i: number): DayForecast | undefined =>
    d.daily.time[i]
      ? {
          date: d.daily.time[i],
          hi: d.daily.temperature_2m_max[i],
          lo: d.daily.temperature_2m_min[i],
          code: d.daily.weather_code[i],
          precipProb: d.daily.precipitation_probability_max[i] ?? 0,
          uvMax: d.daily.uv_index_max[i] ?? 0,
          sunrise: d.daily.sunrise?.[i],
          sunset: d.daily.sunset?.[i],
        }
      : undefined
  const today = day(0)!
  const tomorrow = day(1)
  return {
    fetchedAt: Date.now(),
    place,
    current: {
      temp: d.current.temperature_2m,
      feels: d.current.apparent_temperature,
      code: d.current.weather_code,
      isDay: !!d.current.is_day,
      wind: d.current.wind_speed_10m,
    },
    today,
    tomorrow,
    hours: hours.filter((h) => h.time.startsWith(today.date)),
    tomorrowHours: tomorrow ? hours.filter((h) => h.time.startsWith(tomorrow.date)) : [],
  }
}

export function isSnowCode(code: number) {
  return (code >= 71 && code <= 77) || code === 85 || code === 86
}
export function isRainCode(code: number) {
  return (code >= 51 && code <= 67) || (code >= 80 && code <= 82) || code >= 95
}

export function describe(code: number): string {
  if (code === 0) return 'Clear'
  if (code <= 2) return 'Partly cloudy'
  if (code === 3) return 'Cloudy'
  if (code === 45 || code === 48) return 'Foggy'
  if (code >= 51 && code <= 57) return 'Drizzle'
  if (code >= 61 && code <= 67) return 'Rain'
  if (code >= 71 && code <= 77) return 'Snow'
  if (code >= 80 && code <= 82) return 'Showers'
  if (code === 85 || code === 86) return 'Snow showers'
  if (code >= 95) return 'Thunderstorms'
  return 'Mixed'
}

export function weatherEmoji(code: number, isDay = true): string {
  if (code === 0) return isDay ? '☀️' : '🌙'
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
