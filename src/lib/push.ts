import { useEffect, useSyncExternalStore } from 'react'
import { defaultPrefs, type NotifyPrefs } from '../shared/activity'
import { isNative } from './native'
import { forgetDevice, nativePermission, nativePushHere, registerDevice, savedDeviceToken } from './nativePush'
import { api } from './sync'

// Phone notifications when someone else in the household changes something.

export type PushSupport = 'ok' | 'unsupported' | 'install-first' | 'blocked'

const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
const standalone = () => matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true

export function pushSupport(): PushSupport {
  if (typeof window === 'undefined') return 'unsupported'
  // The iPhone app gets notifications from Apple, not web push. Android waits for Google Play.
  if (isNative()) return nativePushHere() ? (nativeBlocked ? 'blocked' : 'ok') : 'unsupported'
  const capable = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
  // iPhone and iPad only allow notifications for apps added to the Home Screen.
  if (isIOS() && !standalone()) return 'install-first'
  if (!capable) return 'unsupported'
  if (Notification.permission === 'denied') return 'blocked'
  return 'ok'
}

interface PushState {
  loaded: boolean
  on: boolean // this device is subscribed
  prefs: NotifyPrefs
  busy: boolean
  error?: string
}

let nativeBlocked = false

let state: PushState = { loaded: false, on: false, prefs: defaultPrefs(), busy: false }
const listeners = new Set<() => void>()
const set = (patch: Partial<PushState>) => {
  state = { ...state, ...patch }
  listeners.forEach((l) => l())
}

async function registration() {
  const reg = (await navigator.serviceWorker.getRegistration()) ?? (await navigator.serviceWorker.register('/sw.js'))
  await navigator.serviceWorker.ready
  return reg
}

async function currentSub() {
  if (pushSupport() !== 'ok') return null
  const reg = await navigator.serviceWorker.getRegistration()
  return (await reg?.pushManager.getSubscription()) ?? null
}

let loading: Promise<void> | null = null
export function loadPush(force = false) {
  if (loading && !force) return loading
  loading = (async () => {
    try {
      if (nativePushHere()) {
        const permission = await nativePermission()
        nativeBlocked = permission === 'denied'
        const saved = savedDeviceToken()
        // Apple gives the phone a new address now and then (a TestFlight build after an Xcode one, a restored
        // phone). The old one can still look fine to Apple while nothing arrives, so ask for today's each time.
        const token = saved && permission === 'granted' ? ((await registerDevice().catch(() => null)) ?? saved) : saved
        let r = await api<{ prefs: NotifyPrefs; thisDevice: boolean }>('/api/family/push-status', { deviceToken: token ?? undefined })
        if (token && permission === 'granted' && !r.thisDevice)
          r = await api('/api/family/push-subscribe', { device: { platform: 'ios', token, replaces: saved }, refresh: true, prefs: r.prefs })
        set({ loaded: true, prefs: r.prefs, on: !!token && r.thisDevice && permission === 'granted' })
        return
      }
      const sub = await currentSub()
      const r = await api<{ prefs: NotifyPrefs; thisDevice: boolean }>('/api/family/push-status', { endpoint: sub?.endpoint })
      set({ loaded: true, prefs: r.prefs, on: !!sub && r.thisDevice && Notification.permission === 'granted' })
    } catch (e) {
      // Still let the button work, and say what went wrong instead of doing nothing.
      set({ loaded: true, error: nativePushHere() ? (e as Error).message : undefined })
    }
  })()
  return loading
}

const b64ToBytes = (b64: string) => {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4)
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'))
  return Uint8Array.from(raw, (c) => c.charCodeAt(0))
}

async function enableNative(): Promise<boolean> {
  const token = await registerDevice()
  if (!token) {
    nativeBlocked = (await nativePermission()) === 'denied'
    set({ busy: false, error: nativeBlocked ? 'blocked' : undefined })
    return false
  }
  const r = await api<{ prefs: NotifyPrefs }>('/api/family/push-subscribe', { device: { platform: 'ios', token }, prefs: state.prefs })
  set({ on: true, prefs: r.prefs, busy: false })
  return true
}

export async function enablePush(): Promise<boolean> {
  set({ busy: true, error: undefined })
  try {
    if (nativePushHere()) return await enableNative()
    const permission = await Notification.requestPermission()
    if (permission !== 'granted') {
      set({ busy: false, error: permission === 'denied' ? 'blocked' : undefined })
      return false
    }
    const { publicKey } = await api<{ publicKey: string | null }>('/api/family/push-status', {})
    if (!publicKey) throw new Error('Notifications aren’t set up yet')
    const reg = await registration()
    const sub =
      (await reg.pushManager.getSubscription()) ??
      (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(publicKey) }))
    const r = await api<{ prefs: NotifyPrefs }>('/api/family/push-subscribe', { subscription: sub.toJSON(), prefs: state.prefs })
    set({ on: true, prefs: r.prefs, busy: false })
    return true
  } catch (e) {
    set({ busy: false, error: (e as Error).message || 'Couldn’t turn on notifications' })
    return false
  }
}

export async function disablePush() {
  set({ busy: true, error: undefined })
  try {
    if (nativePushHere()) {
      const token = savedDeviceToken()
      if (token) await api('/api/family/push-unsubscribe', { deviceToken: token })
      forgetDevice()
      set({ on: false, busy: false })
      return
    }
    const sub = await currentSub()
    if (sub) {
      await api('/api/family/push-unsubscribe', { endpoint: sub.endpoint })
      await sub.unsubscribe().catch(() => undefined)
    }
    set({ on: false, busy: false })
  } catch (e) {
    set({ busy: false, error: (e as Error).message })
  }
}

export async function setPref(patch: Partial<NotifyPrefs>) {
  const prefs = { ...state.prefs, ...patch }
  set({ prefs })
  try {
    const r = await api<{ prefs: NotifyPrefs }>('/api/family/push-prefs', { prefs })
    set({ prefs: r.prefs })
  } catch {
    /* keep the local choice; it's sent again next time */
  }
}

/** When the app opens: if notifications are on here, make sure the server has this phone's current address. */
export const refreshDevice = () => {
  if (nativePushHere() && savedDeviceToken()) void loadPush(true)
}

export function usePush(load = true) {
  const s = useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => state,
  )
  useEffect(() => {
    if (load) void loadPush()
  }, [load])
  return s
}
