import { afterEach, describe, expect, it, vi } from 'vitest'
import { alertParts, fetchAlerts, isNew, maybeUS, parseAlerts, popsUp, stillOn, whenLine } from '../src/lib/alerts'

const feature = (p: Record<string, unknown> = {}) => ({
  type: 'Feature',
  properties: {
    id: 'urn:oid:1',
    status: 'Actual',
    messageType: 'Alert',
    event: 'Winter Storm Warning',
    severity: 'Severe',
    sent: '2026-12-23T03:00:00-05:00',
    onset: '2026-12-23T19:00:00-05:00',
    expires: '2026-12-23T11:00:00-05:00',
    ends: '2026-12-24T13:00:00-05:00',
    senderName: 'NWS Detroit/Pontiac MI',
    description: '',
    instruction: '',
    parameters: { VTEC: ['/O.NEW.KDTX.WS.W.0012.261224T0000Z-261224T1800Z/'] },
    ...p,
  },
})
const parse = (...f: unknown[]) => parseAlerts({ type: 'FeatureCollection', features: f })

describe('reading alerts', () => {
  it('ignores tests, cancellations and broken entries', () => {
    expect(parse(feature({ status: 'Test' }), feature({ messageType: 'Cancel' }), {}, null)).toEqual([])
  })
  it('refuses a reply that is not a list of alerts, rather than reading it as "all clear"', () => {
    expect(() => parseAlerts({ title: 'Service unavailable' })).toThrow()
  })
  it('puts the most serious first', () => {
    const got = parse(
      feature({ id: 'a', event: 'Wind Advisory', parameters: {} }),
      feature({ id: 'b' }),
      feature({ id: 'c', event: 'Tornado Watch', severity: 'Extreme', parameters: {} }),
    )
    expect(got.map((a) => a.event)).toEqual(['Tornado Watch', 'Winter Storm Warning', 'Wind Advisory'])
  })
  it('advisories pop up, statements do not', () => {
    const [adv, st] = parse(feature({ id: 'a', event: 'Wind Advisory', parameters: {} }), feature({ id: 'b', event: 'Special Weather Statement', parameters: {} }))
    expect([popsUp(adv), popsUp(st)]).toEqual([true, false])
  })
})

it('keeps the newest message about an alert, whatever order they come in', () => {
  const older = feature({ id: 'old' })
  const newer = feature({ id: 'new', sent: '2026-12-23T09:00:00-05:00' })
  expect(parse(newer, older).map((a) => a.id)).toEqual(['new'])
  expect(parse(older, newer).map((a) => a.id)).toEqual(['new'])
})

describe('popping up once', () => {
  const [first] = parse(feature())
  const seen = [first.key, first.id]
  it('stays quiet when the same alert is updated', () => {
    const [update] = parse(feature({ id: 'urn:oid:2', messageType: 'Update', parameters: { VTEC: ['/O.CON.KDTX.WS.W.0012.261224T0000Z-261224T1800Z/'] } }))
    expect(isNew(first, [])).toBe(true)
    expect(isNew(update, seen)).toBe(false)
  })
  it('speaks up again if it becomes extreme, or for a different alert', () => {
    expect(isNew(parse(feature({ id: 'x', severity: 'Extreme' }))[0], seen)).toBe(true)
    expect(isNew(parse(feature({ id: 'y', parameters: { VTEC: ['/O.NEW.KDTX.WS.W.0013.261224T0000Z-261224T1800Z/'] } }))[0], seen)).toBe(true)
  })
  it('follows references when there is no alert number', () => {
    const [u] = parse(feature({ id: 'z', parameters: {}, references: [{ identifier: 'urn:oid:1' }] }))
    expect(isNew(u, ['urn:oid:1'])).toBe(false)
  })
})

describe('when', () => {
  const tz = 'America/Detroit'
  const [a] = parse(feature())
  it('says when it starts and ends, in the town’s time', () => {
    expect(whenLine(a, new Date('2026-12-23T08:00:00-05:00'), tz)).toBe('Starts 7 PM, until Thu 1 PM')
    expect(whenLine(a, new Date('2026-12-24T08:00:00-05:00'), tz)).toBe('Until 1 PM')
  })
  it('never passes off the message’s expiry as the end of the weather', () => {
    const [flood] = parse(feature({ event: 'Flood Warning', ends: null }))
    expect(whenLine(flood, new Date('2026-12-24T08:00:00-05:00'), tz)).toBe('In effect now')
  })
  it('drops an alert when its time is up', () => {
    expect(stillOn([a], Date.parse('2026-12-24T12:59:00-05:00'))).toHaveLength(1)
    expect(stillOn([a], Date.parse('2026-12-24T13:01:00-05:00'))).toHaveLength(0)
  })
})

it('splits the official wording into labelled parts', () => {
  expect(alertParts('* WHAT...Heavy snow expected. Total\nsnow 6 to 9 inches.\n\n* WHERE...Washtenaw County.\n\nSnow\nmay drift.')).toEqual([
    { label: 'What', text: 'Heavy snow expected. Total snow 6 to 9 inches.' },
    { label: 'Where', text: 'Washtenaw County.' },
    { text: 'Snow may drift.' },
  ])
  expect(alertParts('TORTSA\n\nHAZARD...Tornado.\n\nSOURCE...Radar indicated rotation.')[0]).toEqual({ label: 'Hazard', text: 'Tornado.' })
})

describe('asking for alerts', () => {
  afterEach(() => vi.unstubAllGlobals())
  it('sends only a rounded place, and nothing at all outside the US', async () => {
    const f = vi.fn(async () => new Response('{"features":[]}'))
    vi.stubGlobal('fetch', f)
    await fetchAlerts({ name: 'London', lat: 51.5, lon: -0.12 })
    expect(f).not.toHaveBeenCalled()
    await fetchAlerts({ name: 'Ann Arbor', lat: 42.27756, lon: -83.74088 })
    expect(f.mock.calls).toEqual([['https://api.weather.gov/alerts/active?point=42.28,-83.74']])
    expect(maybeUS({ lat: 61.2, lon: -149.9 }) && maybeUS({ lat: 21.3, lon: -157.9 })).toBe(true)
  })
  it('an outage is an error, not "no alerts"', async () => {
    vi.stubGlobal('fetch', async () => new Response('', { status: 503 }))
    await expect(fetchAlerts({ name: '', lat: 42, lon: -83 })).rejects.toThrow()
  })
})
