/**
 * Weather as Apple gives it, trimmed to what the app uses. The website gets it
 * from netlify/functions/weather.mts and the iPhone app from
 * HomesteadWeatherPlugin.swift. Metric: °C and km/h. Times are milliseconds,
 * chances run from 0 to 1, and conditions are Apple's own words ("mostlyClear").
 */
export interface AppleWeather {
  now: { temp: number; feels: number; condition: string; isDay: boolean; wind: number }
  hours: { at: number; temp: number; feels: number; condition: string; chance: number; uv: number; wind: number }[]
  days: { at: number; hi: number; lo: number; condition: string; chance: number; uv: number; sunrise?: number; sunset?: number }[]
}
