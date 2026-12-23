import { Capacitor } from '@capacitor/core'
import { HOME, OLD_HOME } from './address'

/**
 * Running inside the iPhone or Android app (Capacitor), not a browser.
 *
 * In the app the page's own address is capacitor://localhost (iPhone) or
 * https://localhost (Android), so the server and Netlify Identity live at a
 * different address and every call to them names it in full.
 */
export const isNative = () => Capacitor.isNativePlatform()

/** A preview link (deploy-preview-5--myhomestead…). It keeps its own accounts, keys and data, apart from the real app. */
export const isTestCopy = () => /--/.test(location.hostname) && location.hostname.endsWith('.netlify.app')

/** Where the server is. The apps use the live site unless a build says otherwise. */
export const SERVER = (import.meta.env.VITE_SERVER_ORIGIN as string | undefined)?.replace(/\/$/, '') || HOME

/** The address to call for a server path such as /api/sync. Same-site in a browser, the full address in the app. */
export const serverUrl = (path: string) => (isNative() ? SERVER + path : path)

declare global {
  // Read by the patched @netlify/identity (see vite.config.ts) to find /.netlify/identity.
  var __HS_SERVER__: string | undefined
}

const JAR = 'hs:cookies'

/**
 * The app's own address has no cookie support, but Netlify Identity keeps its
 * login in two cookies (nf_jwt, nf_refresh) and signs you out when it can't
 * read them back. So in the app, document.cookie is backed by this phone's
 * local storage instead. These cookies are never sent anywhere: the app sends
 * the login to the server in a header (see api.ts).
 */
export function installCookieJar() {
  const read = (): Record<string, string> => {
    try {
      return JSON.parse(localStorage.getItem(JAR) || '{}')
    } catch {
      return {}
    }
  }
  Object.defineProperty(document, 'cookie', {
    configurable: true,
    get: () =>
      Object.entries(read())
        .map(([k, v]) => `${k}=${v}`)
        .join('; '),
    set: (line: string) => {
      const [pair, ...attrs] = String(line).split(';')
      const eq = pair.indexOf('=')
      if (eq < 1) return
      const name = pair.slice(0, eq).trim()
      const value = pair.slice(eq + 1).trim()
      const gone = attrs.some((a) => {
        const [k, v = ''] = a.split('=').map((s) => s.trim().toLowerCase())
        return (k === 'max-age' && Number(v) <= 0) || (k === 'expires' && Date.parse(v) <= Date.now())
      })
      const jar = read()
      if (gone || value === '') delete jar[name]
      else jar[name] = value
      try {
        localStorage.setItem(JAR, JSON.stringify(jar))
      } catch {
        /* storage full: Identity falls back to asking for the password */
      }
    },
  })
}

/**
 * Links that open the app (an invite, a password reset) arrive as
 * https://gethomestead.app/?join=…#k=… (or the old address). Load the same path inside the
 * app so the normal start-up code handles them, exactly as on the web.
 */
export function inAppPath(url: string): string | null {
  try {
    const u = new URL(url)
    if (![new URL(SERVER).origin, HOME, OLD_HOME].includes(u.origin)) return null
    return u.pathname + u.search + u.hash
  } catch {
    return null
  }
}

async function listenForLinks() {
  const { App } = await import('@capacitor/app')
  const go = (url?: string) => {
    const path = url && inAppPath(url)
    if (!path) return
    const here = location.pathname + location.search + location.hash
    if (path !== here) location.replace(path)
  }
  App.addListener('appUrlOpen', (e) => go(e.url))
  // Back button on Android: close a sheet if one is open, otherwise leave the app as usual.
  App.addListener('backButton', ({ canGoBack }) => {
    if (canGoBack) history.back()
    else void App.minimizeApp()
  })
}

/** Run before anything else touches Identity or cookies. */
export function setUpNative() {
  if (!isNative()) return
  globalThis.__HS_SERVER__ = SERVER
  document.documentElement.classList.add('native', `native-${Capacitor.getPlatform()}`)
  installCookieJar()
  void listenForLinks()
}

/** The site's public address, for links other people open (invites). Never the app's own address. */
export const siteOrigin = () => (isNative() ? SERVER : location.origin === OLD_HOME ? HOME : location.origin)

/** Can this device show its share sheet? The apps always can. */
export const canShareSheet = () => isNative() || typeof navigator.share === 'function'

/** Open the phone's share sheet. Resolves false if it couldn't open or the person cancelled. */
export async function shareSheet(data: { title: string; text: string; url?: string }): Promise<boolean> {
  try {
    if (isNative()) {
      const { Share } = await import('@capacitor/share')
      await Share.share({ title: data.title, text: data.text, url: data.url, dialogTitle: data.title })
      return true
    }
    if (typeof navigator.share !== 'function') return false
    await navigator.share(data)
    return true
  } catch {
    return false
  }
}
