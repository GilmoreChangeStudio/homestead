import { beforeEach, describe, expect, it, vi } from 'vitest'

// The iPhone app must keep the server's address for it current: Apple changes
// it (an Xcode build replaced by a TestFlight one), and the old one goes nowhere.

const phone = vi.hoisted(() => ({ saved: null as string | null, apple: 'new', permission: 'granted', known: [] as string[], calls: [] as [string, Record<string, unknown>][] }))
vi.mock('../src/lib/native', () => ({ isNative: () => true }))
vi.mock('../src/lib/nativePush', () => ({
  nativePushHere: () => true,
  nativePermission: async () => phone.permission,
  savedDeviceToken: () => phone.saved,
  forgetDevice: () => (phone.saved = null),
  registerDevice: async () => {
    if (!phone.apple) throw new Error('Apple didn’t answer')
    return (phone.saved = phone.apple)
  },
}))
vi.mock('../src/lib/sync', () => ({
  api: async (path: string, body: Record<string, unknown>) => {
    phone.calls.push([path.split('/').pop()!, body])
    return { prefs: {}, thisDevice: path.endsWith('push-subscribe') || phone.known.includes(body.deviceToken as string) }
  },
}))

const open = async () => {
  vi.resetModules()
  const { refreshDevice } = await import('../src/lib/push')
  refreshDevice()
  await new Promise((r) => setTimeout(r, 5))
  return phone.calls
}

describe('this iPhone’s notification address', () => {
  beforeEach(() => Object.assign(phone, { saved: 'old', apple: 'new', permission: 'granted', known: ['old'], calls: [] }))
  it('is replaced on opening the app when Apple has given a new one', async () => {
    expect(await open()).toEqual([
      ['push-status', { deviceToken: 'new' }],
      ['push-subscribe', { device: { platform: 'ios', token: 'new', replaces: 'old' }, refresh: true, prefs: {} }],
    ])
  })
  it('is left alone when it hasn’t changed, or Apple doesn’t answer', async () => {
    phone.apple = 'old'
    expect((await open()).map((c) => c[0])).toEqual(['push-status'])
    phone.calls = []
    phone.apple = ''
    expect(await open()).toEqual([['push-status', { deviceToken: 'old' }]])
  })
  it('is never sent for a phone that has notifications off', async () => {
    phone.saved = null
    expect(await open()).toEqual([])
    phone.saved = 'old'
    phone.known = []
    phone.permission = 'denied'
    expect((await open()).map((c) => c[0])).toEqual(['push-status'])
  })
})
