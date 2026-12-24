import { beforeEach, describe, expect, it, vi } from 'vitest'

// Minimal browser stand-ins: localStorage, document.cookie (records each write) and location.
const ls = new Map<string, string>()
const writes: string[] = []
Object.assign(globalThis, {
  localStorage: {
    getItem: (k: string) => ls.get(k) ?? null,
    setItem: (k: string, v: string) => void ls.set(k, v),
    removeItem: (k: string) => void ls.delete(k),
  },
  location: { protocol: 'https:' },
  document: {
    set cookie(v: string) {
      writes.push(v)
    },
  },
})
const { forgetSignIn, keepSignedIn, restoreSignIn, shareRefreshes } = await import('../src/lib/session')

const login = JSON.stringify({ url: 'https://x/.netlify/identity', token: { access_token: 'AAA', refresh_token: 'RRR' } })

describe('stay signed in', () => {
  beforeEach(() => {
    ls.clear()
    writes.length = 0
  })

  it('writes the login cookies with a long expiry, so closing the app keeps them', () => {
    ls.set('gotrue.user', login)
    keepSignedIn()
    expect(writes).toHaveLength(2)
    expect(writes[0]).toMatch(/^nf_jwt=AAA; path=\/; max-age=\d+; samesite=lax; secure$/)
    expect(writes[1]).toMatch(/^nf_refresh=RRR; .*max-age=7776000/)
  })

  it('puts back a login that was dropped (closed app, or a refresh that failed offline)', () => {
    ls.set('gotrue.user', login)
    keepSignedIn()
    ls.delete('gotrue.user')
    restoreSignIn()
    expect(ls.get('gotrue.user')).toBe(login)
  })

  it('does nothing when nobody is signed in', () => {
    keepSignedIn()
    restoreSignIn()
    expect(writes).toHaveLength(0)
    expect(ls.has('gotrue.user')).toBe(false)
  })

  it('stops restoring once signed out, or once the server says the login is over', () => {
    ls.set('gotrue.user', login)
    keepSignedIn()
    ls.delete('gotrue.user')
    forgetSignIn()
    restoreSignIn()
    expect(ls.has('gotrue.user')).toBe(false)
  })
})

describe('two tabs open when the login needs renewing', () => {
  const ask = (tab: { fetch: typeof fetch }, token: string) =>
    tab.fetch('https://x/.netlify/identity/token', { method: 'POST', body: `grant_type=refresh_token&refresh_token=${token}` })
  /** Like Identity: each refresh token works once. */
  const server = () => {
    const spent = new Set<string>()
    return vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const used = String(init?.body).split('refresh_token=').at(-1)!
      if (spent.has(used)) return Response.json({ error: 'invalid_grant' }, { status: 400 })
      spent.add(used)
      await new Promise((r) => setTimeout(r, 5))
      return Response.json({ access_token: `${used}-a`, refresh_token: `${used}2`, expires_in: 3600 })
    })
  }
  beforeEach(() => {
    ls.clear()
    ls.set('gotrue.user', login)
    keepSignedIn()
    let turn: Promise<unknown> = Promise.resolve()
    const locks = { request: (_: string, fn: () => Promise<unknown>) => (turn = turn.then(fn, fn)) }
    Object.defineProperty(globalThis, 'navigator', { value: { locks }, configurable: true })
  })

  it('renews once and gives both tabs the new login', async () => {
    const real = server()
    const tabs = [{ fetch: real as typeof fetch }, { fetch: real as typeof fetch }]
    tabs.forEach((t) => shareRefreshes(t))
    const answers = await Promise.all(tabs.map((t) => ask(t, 'RRR')))
    expect(answers.map((r) => r.status)).toEqual([200, 200])
    for (const r of answers) expect(await r.json()).toMatchObject({ access_token: 'RRR-a', refresh_token: 'RRR2' })
    expect(real).toHaveBeenCalledTimes(1)
    expect(JSON.parse(ls.get('gotrue.user')!).token.refresh_token).toBe('RRR2')
    expect((await ask(tabs[0], 'RRR2')).status).toBe(200) // and the next one still works
    expect(real).toHaveBeenCalledTimes(2)
  })

  it('doesn’t bring back a login they signed out of meanwhile, and leaves other calls alone', async () => {
    const tab = { fetch: server() as typeof fetch }
    shareRefreshes(tab)
    const going = ask(tab, 'RRR')
    await new Promise((r) => setTimeout(r, 1))
    forgetSignIn()
    ls.delete('gotrue.user')
    await going
    expect(ls.size).toBe(0)
    expect((await tab.fetch('https://x/.netlify/identity/token', { method: 'POST', body: 'grant_type=password&username=a' })).status).toBe(200)
  })
})
