import { beforeEach, describe, expect, it, vi } from 'vitest'

process.env.TZ = 'America/Detroit'

// Minimal browser stand-ins.
const mkStorage = () => {
  const m = new Map<string, string>()
  return {
    m,
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    key: (i: number) => [...m.keys()][i] ?? null,
    get length() {
      return m.size
    },
  }
}
const ls = mkStorage()
const ss = mkStorage()
const loc = { origin: 'https://myhomestead.netlify.app', pathname: '/', hash: '', search: '', assign: vi.fn() }
Object.assign(globalThis, {
  localStorage: ls,
  sessionStorage: ss,
  location: loc,
  history: { replaceState: () => void (loc.hash = '') },
})
Object.defineProperty(globalThis, 'navigator', { value: { language: 'en-US', onLine: true }, configurable: true })

const cal = await import('../src/lib/calendars')
const { store } = await import('../src/lib/store')

const ME = 'user-1'
const pad = (n: number) => String(n).padStart(2, '0')
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const inDays = (n: number) => {
  const d = new Date()
  d.setDate(d.getDate() + n)
  return ymd(d)
}

let googleEvents: unknown[] = []
const calls: string[] = []
globalThis.fetch = vi.fn(async (url: string | URL) => {
  const u = String(url)
  calls.push(u)
  const json = (b: unknown, status = 200) => ({ ok: status < 300, status, json: async () => b })
  if (u.includes('/calendarList'))
    return json({
      items: [
        { id: 'me@example.com', summary: 'me@example.com', primary: true, backgroundColor: '#f00' },
        { id: 'work', summary: 'Work', backgroundColor: '#00f' },
        { id: 'hidden', summary: 'Hidden', hidden: true },
      ],
    })
  if (u.includes('/calendars/me%40example.com/events')) return json({ items: googleEvents })
  return json({}, 404)
}) as never

async function connectGoogle() {
  cal.setCalendarUser(ME)
  const flow = { state: 'cal.abc', provider: 'google', userId: ME }
  ss.setItem('hs:cal-flow', JSON.stringify(flow))
  loc.hash = `#state=cal.abc&access_token=TOKEN&expires_in=3599&scope=${encodeURIComponent('https://www.googleapis.com/auth/calendar.readonly')}`
  await cal.finishConnect()
}

const mine = () => Object.values(store.get().events).filter((e) => e.cal && !e.deleted)

describe('connected calendars', () => {
  beforeEach(() => {
    ls.m.clear()
    ss.m.clear()
    cal.forgetCalendars()
    store.reset()
    calls.length = 0
    googleEvents = []
  })

  it('finishing Google sign-in tidies the address, keeps the pass on this phone, and turns on only the main calendar', async () => {
    await connectGoogle()
    expect(loc.hash).toBe('')
    const saved = JSON.parse(ls.getItem(`homestead:calendars:${ME}`)!)
    expect(saved.google.token).toBe('TOKEN')
    expect(saved.google.account).toBe('me@example.com')
    expect(saved.google.calendars.map((c: { name: string; on: boolean }) => [c.name, c.on])).toEqual([
      ['me@example.com', true],
      ['Work', false],
    ])
    expect(ss.getItem(cal.OPEN_AFTER_CONNECT)).toBe('1')
  })

  it('ignores a return that does not match the sign-in this phone started', async () => {
    cal.setCalendarUser(ME)
    ss.setItem('hs:cal-flow', JSON.stringify({ state: 'cal.other', provider: 'google', userId: ME }))
    loc.hash = '#state=cal.abc&access_token=EVIL&expires_in=3599'
    await cal.finishConnect()
    expect(ls.getItem(`homestead:calendars:${ME}`)).toBeNull()
  })

  it('brings events into Coming up, skips declined and cancelled ones, and removes ones that go away', async () => {
    await connectGoogle()
    const t = inDays(2)
    googleEvents = [
      { id: 'a', summary: 'Dentist', start: { dateTime: `${t}T09:30:00-05:00` }, end: { dateTime: `${t}T10:30:00-05:00` } },
      { id: 'b', summary: 'Beach week', start: { date: inDays(5) }, end: { date: inDays(8) } },
      { id: 'c', summary: 'Said no', start: { date: t }, end: { date: inDays(3) }, attendees: [{ self: true, responseStatus: 'declined' }] },
      { id: 'd', status: 'cancelled', start: { date: t }, end: { date: inDays(3) } },
    ]
    await cal.syncCalendars({ force: true })
    const got = mine().sort((a, b) => a.date.localeCompare(b.date))
    expect(got.map((e) => [e.title, e.date, e.time, e.endDate])).toEqual([
      ['Dentist', t, '09:30', undefined],
      ['Beach week', inDays(5), undefined, inDays(7)],
    ])
    expect(got[0].cal).toEqual({ p: 'google', by: ME })
    expect(got[0].id).toMatch(/^cal-g-[A-Za-z0-9_-]{27}$/)
    expect(got[0].ownerOnly).toBeUndefined()

    // Synced again with nothing changed: nothing is marked to send.
    const dirtyBefore = Object.keys(store.get().dirty).length
    await cal.syncCalendars({ force: true })
    expect(Object.keys(store.get().dirty).length).toBe(dirtyBefore)

    // The dentist was cancelled in Google.
    googleEvents = googleEvents.slice(1, 2)
    await cal.syncCalendars({ force: true })
    expect(mine().map((e) => e.title)).toEqual(['Beach week'])
  })

  it('"Just me" makes the events private, and disconnecting takes them out', async () => {
    await connectGoogle()
    googleEvents = [{ id: 'a', summary: 'Therapy', start: { date: inDays(1) }, end: { date: inDays(2) } }]
    cal.setJustMe('google', true)
    await cal.syncCalendars({ force: true })
    expect(mine()[0].ownerOnly).toBe(ME)
    cal.disconnect('google')
    expect(mine()).toHaveLength(0)
    expect(JSON.parse(ls.getItem(`homestead:calendars:${ME}`)!).google).toBeUndefined()
  })

  it('an expired Google pass asks to reconnect instead of failing quietly, and keeps what is there', async () => {
    await connectGoogle()
    googleEvents = [{ id: 'a', summary: 'Practice', start: { date: inDays(1) }, end: { date: inDays(2) } }]
    await cal.syncCalendars({ force: true })
    const saved = JSON.parse(ls.getItem(`homestead:calendars:${ME}`)!)
    saved.google.expires = Date.now() - 1000
    ls.setItem(`homestead:calendars:${ME}`, JSON.stringify(saved))
    cal.setCalendarUser(undefined)
    cal.setCalendarUser(ME)
    await cal.syncCalendars({ force: true })
    expect(JSON.parse(ls.getItem(`homestead:calendars:${ME}`)!).google.needsSignIn).toBe(true)
    expect(mine()).toHaveLength(1)
  })

  it('signing out forgets every calendar sign-in on this phone', async () => {
    await connectGoogle()
    cal.forgetCalendars()
    expect([...ls.m.keys()].some((k) => k.startsWith('homestead:calendars:'))).toBe(false)
  })
})
