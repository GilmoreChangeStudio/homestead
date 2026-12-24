import { isNative, isTestCopy } from './native'

/** Homestead: Family Hub in the App Store. The number is Apple's own for the app and never changes. */
export const APP_STORE_URL = 'https://apps.apple.com/app/id6846582343'

/** Flip to true once the App Store page is public. Until then only test copies show the offer. */
export const ON_APP_STORE = false

export type AppOffer = 'phone' | 'computer' | null

interface Device {
  userAgent: string
  platform: string
  maxTouchPoints: number
}

/**
 * How to offer the iPhone app here: a button on an iPhone or iPad, a code to
 * scan on a computer. Nothing on Android, which has no app yet.
 */
export function offerFor(d: Device): AppOffer {
  // iPads call themselves Macs, but Macs have no touch screen.
  if (/iPhone|iPad|iPod/.test(d.userAgent) || (d.platform === 'MacIntel' && d.maxTouchPoints > 1)) return 'phone'
  if (/Android|Mobile/i.test(d.userAgent)) return null
  return 'computer'
}

/** Never inside the app itself. */
export const appOffer = (): AppOffer => (!isNative() && (ON_APP_STORE || isTestCopy()) ? offerFor(navigator) : null)
