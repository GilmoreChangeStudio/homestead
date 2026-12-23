/**
 * Stay signed in between opens.
 *
 * Netlify Identity keeps the login (with its refresh token) in localStorage,
 * but it also writes two cookies, nf_jwt and nf_refresh, with no expiry. Those
 * are "session" cookies: a phone drops them when the home-screen app is fully
 * closed, and the next time the app opens Identity sees no cookie, wipes the
 * saved login and asks for the password again. That's why people had to log
 * in every time.
 *
 * Fix: whenever the login changes, write the same two cookies again with a
 * long expiry, and keep a spare copy of the saved login so a token refresh that
 * fails only because the phone is offline doesn't sign anyone out. Nothing new
 * leaves the phone: these are the same tokens Identity already keeps here.
 * Encryption keys are separate and untouched (they never leave this device).
 */

const GOTRUE = 'gotrue.user'
const SPARE = 'hs:login'
const DAYS = 90

interface Saved {
  url?: string
  token?: { access_token?: string; refresh_token?: string; expires_at?: number }
}

function read(key: string): object | null {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as object) : null
  } catch {
    return null
  }
}

function cookie(name: string, value: string) {
  const secure = location.protocol === 'https:' ? '; secure' : ''
  document.cookie = `${name}=${encodeURIComponent(value)}; path=/; max-age=${DAYS * 86400}; samesite=lax${secure}`
}

/** Re-write the login cookies so they outlive closing the app, and keep a spare copy. */
export function keepSignedIn() {
  const saved = read(GOTRUE) as Saved | null
  const t = saved?.token
  if (!saved?.url || !t?.access_token) return
  cookie('nf_jwt', t.access_token)
  if (t.refresh_token) cookie('nf_refresh', t.refresh_token)
  try {
    localStorage.setItem(SPARE, JSON.stringify(saved))
  } catch {
    /* storage full or blocked: the cookies alone still help */
  }
}

/** The current login token, for the app's server calls (a browser sends it as a cookie instead). */
export const loginToken = () => (read(GOTRUE) as Saved | null)?.token?.access_token ?? null

/**
 * If Identity dropped the saved login (closed app, or a refresh that failed
 * offline) but we still have the spare, put it back. Call before Identity reads it.
 */
export function restoreSignIn() {
  try {
    if (localStorage.getItem(GOTRUE)) return keepSignedIn()
    const spare = localStorage.getItem(SPARE)
    if (!spare) return
    localStorage.setItem(GOTRUE, spare)
    keepSignedIn()
  } catch {
    /* ignore */
  }
}

/** The server said this login is no good (signed out elsewhere, password changed): stop restoring it. */
export function forgetSignIn() {
  try {
    localStorage.removeItem(SPARE)
  } catch {
    /* ignore */
  }
}

// ---- Logged in with Face ID ---------------------------------------------------
// Our own login (netlify/lib/face-login.ts), used instead of Identity's.

const FACE = 'hs:face'
export interface FaceLogin {
  token: string
  user: { id: string; email?: string }
}
export const faceLogin = (): FaceLogin | null => {
  const f = read(FACE) as FaceLogin | null
  return f?.token && f.user?.id ? f : null
}
export const keepFaceLogin = (f: FaceLogin) => localStorage.setItem(FACE, JSON.stringify(f))
export const forgetFaceLogin = () => {
  try {
    localStorage.removeItem(FACE)
  } catch {
    /* ignore */
  }
}

/** Remember the email for the log-in form, so a rare re-login is one field. */
const EMAIL = 'hs:email'
export const lastEmail = () => {
  try {
    return localStorage.getItem(EMAIL) || ''
  } catch {
    return ''
  }
}
export const rememberEmail = (email: string) => {
  try {
    localStorage.setItem(EMAIL, email.trim())
  } catch {
    /* ignore */
  }
}
