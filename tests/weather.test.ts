import { createPublicKey, generateKeyPairSync, verify } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readAppleKey } from '../netlify/lib/apple-key'
import { cleanSpot } from '../netlify/lib/apple-weather'
import handler from '../netlify/functions/weather.mts'
import { summarize } from '../src/lib/outfit'
import { codeFor, describe as words, fetchForecast, isRainCode, isSnowCode, toForecast } from '../src/lib/weather'
import type { AppleWeather } from '../src/shared/weather'

const H = 3600_000
const NOW = Date.parse('2026-12-24T15:20:00Z') // 10:20 AM in Detroit
const DAY = Date.parse('2026-12-24T05:00:00Z') // midnight there
const place = { name: 'Ann Arbor', lat: 42.2808, lon: -83.743, timezone: 'America/Detroit' }

/** What Apple sends, from a day back to two days on. */
const reply = () => ({
  currentWeather: { temperature: 0, temperatureApparent: -5, conditionCode: 'MostlyClear', daylight: true, windSpeed: 16.09344 },
  forecastHourly: {
    hours: Array.from({ length: 74 }, (_, i) => ({
      forecastStart: new Date(DAY + (i - 14) * H).toISOString(),
      temperature: 0,
      temperatureApparent: -5,
      conditionCode: 'Snow',
      precipitationChance: 0.57,
      uvIndex: 1,
      windSpeed: 16.09344,
    })),
  },
  forecastDaily: {
    days: [0, 1, 2].map((i) => ({
      forecastStart: new Date(DAY + i * 24 * H).toISOString(),
      temperatureMax: 10,
      temperatureMin: -10,
      conditionCode: 'Snow',
      precipitationChance: 0.6,
      maxUvIndex: 2,
      sunrise: new Date(DAY + i * 24 * H + 8 * H).toISOString(),
    })),
  },
})

const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
const ask = (body: unknown) => handler(new Request('https://gethomestead.app/api/weather', { method: 'POST', body: JSON.stringify(body) }))
const asked = vi.fn()

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
  process.env.WEATHERKIT_KEY_ID = 'ABC123DEFG'
  process.env.WEATHERKIT_KEY = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
  asked.mockReset().mockImplementation(async () => Response.json(reply()))
  vi.stubGlobal('fetch', asked)
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('the server passing a question to Apple', () => {
  it('sends a rounded place and a token Apple accepts', async () => {
    const res = await ask(place)
    expect(res.status).toBe(200)
    const [url, init] = asked.mock.calls[0]
    expect(url).toMatch(/^https:\/\/weatherkit\.apple\.com\/api\/v1\/weather\/en\/42\.28\/-83\.74\?/)
    const [h, c, sig] = init.headers.authorization.replace('Bearer ', '').split('.')
    const read = (x: string) => JSON.parse(Buffer.from(x, 'base64url').toString())
    const service = 'com.gilmorechangestudio.homestead.weather'
    expect(read(h)).toEqual({ alg: 'ES256', kid: 'ABC123DEFG', id: `QZX28QUNP9.${service}` })
    expect(read(c)).toEqual({ iss: 'QZX28QUNP9', iat: NOW / 1000, exp: NOW / 1000 + 3600, sub: service })
    expect(verify('sha256', Buffer.from(`${h}.${c}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(sig, 'base64url'))).toBe(true)
  })

  it('never logs the place when Apple says no', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    asked.mockImplementation(async () => Response.json({ reason: 'NOT_ENABLED' }, { status: 401 }))
    expect((await ask(place)).status).toBe(502)
    expect(log.mock.calls).toEqual([['weather:', 'Apple Weather said 401 NOT_ENABLED (key ID ABC123DEFG)']])
  })

  it('turns away anything that is not a place, and says so when the key is missing', async () => {
    expect((await ask({ lat: 'x', lon: 1, timezone: 'UTC' })).status).toBe(400)
    expect(cleanSpot({ lat: 91, lon: 0, timezone: 'UTC' })).toBeNull()
    expect(cleanSpot({ lat: 1, lon: 0, timezone: 'Not/AZone' })).toBeNull()
    delete process.env.WEATHERKIT_KEY
    expect((await ask(place)).status).toBe(503)
    expect(asked).not.toHaveBeenCalled()
  })
})

describe('a key pasted into Netlify', () => {
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
  it.each([
    ['as it is', pem],
    ['with spaces for line breaks', pem.replace(/\n/g, ' ')],
    ['with \\n written out', pem.replace(/\n/g, '\\n')],
    ['with long dashes', pem.replace(/-----/g, '——-')],
    ['without its first and last lines', pem.split('\n').slice(1, -2).join('\n')],
  ])('works %s', (_, pasted) => {
    expect(createPublicKey(readAppleKey(pasted)).export({ type: 'spki', format: 'pem' })).toBe(publicKey.export({ type: 'spki', format: 'pem' }))
  })
  it('says how long a wrong one is, not what it is', () => {
    expect(() => readAppleKey('ABC123DEFG')).toThrow("can't be read (10 characters")
  })
})

describe('reading the forecast', () => {
  it('asks our server with only the rounded place, and converts what comes back', async () => {
    asked.mockImplementation(async (url: string, init: RequestInit) => (url === '/api/weather' ? handler(new Request('https://gethomestead.app/api/weather', init)) : Response.json(reply())))
    const f = await fetchForecast(place)
    expect(JSON.parse(asked.mock.calls[0][1].body)).toEqual({ lat: 42.28, lon: -83.74, timezone: 'America/Detroit' })
    expect(asked.mock.calls[0][1].credentials).toBe('omit')
    expect(f.current).toMatchObject({ temp: 32, feels: 23, code: 1, isDay: true })
    expect(f.current.wind).toBeCloseTo(10)
    expect(f.today).toMatchObject({ date: '2026-12-24', hi: 50, lo: 14, precipProb: 60, sunrise: '2026-12-24T08:00' })
    expect(f.tomorrow?.date).toBe('2026-12-25')
    expect(f.hours.map((h) => h.hour)).toEqual(Array.from({ length: 24 }, (_, i) => i))
    expect(f.tomorrowHours).toHaveLength(24)
    expect(summarize(f.hours)).toMatchObject({ morningFeels: 23, rainChance: 57, snow: true })
  })

  it('reads the iPhone app’s days, which start with yesterday', () => {
    const day = (i: number) => ({ at: DAY + i * 24 * H, hi: i, lo: i, condition: 'clear', chance: 0, uv: 0 })
    const data: AppleWeather = { now: { temp: 0, feels: 0, condition: 'clear', isDay: true, wind: 0 }, hours: [], days: [day(-1), day(0), day(1)] }
    const f = toForecast(data, place, 'America/Detroit', NOW)
    expect([f.today.date, f.today.hi, f.tomorrow?.date]).toEqual(['2026-12-24', 32, '2026-12-25'])
  })

  it('knows every condition Apple uses, however it is capitalised', () => {
    const all = 'BlowingDust Clear Cloudy Foggy Haze MostlyClear MostlyCloudy PartlyCloudy Smoky Breezy Windy Drizzle HeavyRain IsolatedThunderstorms Rain SunShowers ScatteredThunderstorms StrongStorms Thunderstorms Frigid Hail Hot Flurries Sleet Snow SunFlurries WintryMix Blizzard BlowingSnow FreezingDrizzle FreezingRain HeavySnow Hurricane TropicalStorm'.split(' ')
    expect(all).toHaveLength(34)
    for (const c of all) expect(words(codeFor(c)), c).not.toBe('Mixed')
    expect(codeFor('heavySnow')).toBe(codeFor('HeavySnow'))
    expect(['Sleet', 'WintryMix', 'Blizzard'].every((c) => isSnowCode(codeFor(c)))).toBe(true)
    expect(['Rain', 'Drizzle', 'Hurricane', 'Hail'].every((c) => isRainCode(codeFor(c)))).toBe(true)
    expect(['Windy', 'Hot', 'Haze', 'SomethingNew'].some((c) => isRainCode(codeFor(c)) || isSnowCode(codeFor(c)))).toBe(false)
  })
})
