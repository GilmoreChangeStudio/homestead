import { beforeEach, describe, expect, it } from 'vitest'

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
const { forgetSignIn, keepSignedIn, restoreSignIn } = await import('../src/lib/session')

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
