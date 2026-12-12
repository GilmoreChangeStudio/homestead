import { Capacitor, registerPlugin } from '@capacitor/core'
import type { Ring } from './crypto'
import { isNative } from './native'

/**
 * Notifications in the iPhone app.
 *
 * Apple delivers them (APNs). For a locked household the words arrive sealed,
 * and a small piece of the app (ios/App/NotificationService) opens them on the
 * phone before they show, using the household keys. That piece can't see this
 * web view's storage, so the keys it needs are also kept in the iPhone's
 * Keychain, shared only with that piece of this app (HomesteadKeys).
 */

interface HomesteadKeysPlugin {
  saveRing(options: { fid: string; ring: string }): Promise<void>
  clearRings(): Promise<void>
}
const HomesteadKeys = registerPlugin<HomesteadKeysPlugin>('HomesteadKeys')

/** Native notifications work here (iPhone for now; Android comes with Google Play). */
export const nativePushHere = () => isNative() && Capacitor.getPlatform() === 'ios'

export async function saveRingForNotifications(fid: string, ring: Ring) {
  if (!nativePushHere()) return
  await HomesteadKeys.saveRing({ fid, ring: JSON.stringify(ring) }).catch(() => undefined)
}

export async function clearRingsForNotifications() {
  if (!nativePushHere()) return
  await HomesteadKeys.clearRings().catch(() => undefined)
}

const TOKEN = 'hs:apns'
/** This iPhone's Apple notification address, once it has one. */
export const savedDeviceToken = () => {
  try {
    return localStorage.getItem(TOKEN)
  } catch {
    return null
  }
}
const remember = (token: string | null) => {
  try {
    if (token) localStorage.setItem(TOKEN, token)
    else localStorage.removeItem(TOKEN)
  } catch {
    /* ignore */
  }
}

export type NativePermission = 'granted' | 'denied' | 'prompt'
export async function nativePermission(): Promise<NativePermission> {
  const { PushNotifications } = await import('@capacitor/push-notifications')
  const { receive } = await PushNotifications.checkPermissions()
  return receive === 'granted' ? 'granted' : receive === 'denied' ? 'denied' : 'prompt'
}

/** Ask to show notifications, then get this iPhone's address from Apple. Null if the person says no. */
export async function registerDevice(): Promise<string | null> {
  const { PushNotifications } = await import('@capacitor/push-notifications')
  const { receive } = await PushNotifications.requestPermissions()
  if (receive !== 'granted') return null
  const token = await new Promise<string>((resolve, reject) => {
    const subs: Promise<{ remove: () => Promise<void> }>[] = []
    const done = () => subs.forEach((s) => void s.then((h) => h.remove()))
    const timer = setTimeout(() => (done(), reject(new Error('Apple didn’t answer. Try again in a minute.'))), 20_000)
    subs.push(
      PushNotifications.addListener('registration', (t) => {
        clearTimeout(timer)
        done()
        resolve(t.value)
      }),
      PushNotifications.addListener('registrationError', (e) => {
        clearTimeout(timer)
        done()
        reject(new Error(e.error || 'Couldn’t turn on notifications'))
      }),
    )
    void PushNotifications.register()
  })
  remember(token)
  return token
}

export function forgetDevice() {
  remember(null)
}

/** Tapping a notification opens the app; bring the household up to date straight away. */
export async function onNotificationTap(fn: () => void) {
  if (!nativePushHere()) return
  const { PushNotifications } = await import('@capacitor/push-notifications')
  await PushNotifications.addListener('pushNotificationActionPerformed', () => fn())
}
