import { beforeEach, describe, expect, it } from 'vitest'

// Minimal browser stand-ins for the iPhone/Android app helpers.
const ls = new Map<string, string>()
Object.assign(globalThis, {
  localStorage: {
    getItem: (k: string) => ls.get(k) ?? null,
    setItem: (k: string, v: string) => void ls.set(k, v),
    removeItem: (k: string) => void ls.delete(k),
  },
  document: {},
})
const { inAppPath, installCookieJar, SERVER } = await import('../src/lib/native')
const { readFileSync } = await import('node:fs')

describe('links that open the app', () => {
  it('keeps the invite code and the keys after #', () => {
    expect(inAppPath(`${SERVER}/?join=ABCD2345#k=secret`)).toBe('/?join=ABCD2345#k=secret')
  })
  it('keeps a password-reset token', () => {
    expect(inAppPath(`${SERVER}/#recovery_token=abc`)).toBe('/#recovery_token=abc')
  })
  it('still opens links sent before the move to gethomestead.app', () => {
    expect(SERVER).toBe('https://gethomestead.app')
    expect(inAppPath('https://myhomestead.netlify.app/?join=ABCD2345#k=secret')).toBe('/?join=ABCD2345#k=secret')
  })
  it('ignores links to any other site', () => {
    expect(inAppPath('https://evil.example/?join=ABCD2345')).toBeNull()
    expect(inAppPath('not a url')).toBeNull()
  })
})

describe('cookies inside the app', () => {
  beforeEach(() => {
    ls.clear()
    installCookieJar()
  })
  it('remembers what Identity writes and reads it back', () => {
    document.cookie = 'nf_jwt=a%2Eb; path=/; secure; samesite=lax'
    document.cookie = 'nf_refresh=r1; path=/; max-age=7776000'
    expect(document.cookie).toBe('nf_jwt=a%2Eb; nf_refresh=r1')
  })
  it('forgets a cookie that is cleared on sign-out', () => {
    document.cookie = 'nf_jwt=a; path=/'
    document.cookie = 'nf_jwt=; path=/; secure; samesite=lax; expires=Thu, 01 Jan 1970 00:00:00 GMT'
    expect(document.cookie).toBe('')
  })
  it('survives the app being closed (kept in local storage)', () => {
    document.cookie = 'nf_jwt=a; path=/'
    installCookieJar()
    expect(document.cookie).toBe('nf_jwt=a')
  })
})

describe('Identity points at the real server inside the app', () => {
  it('the library still has the line the build rewrites', () => {
    const lib = readFileSync('node_modules/@netlify/identity/dist/main.js', 'utf8')
    expect(lib.split('${window.location.origin}${IDENTITY_PATH}').length).toBeGreaterThanOrEqual(3)
  })
})
