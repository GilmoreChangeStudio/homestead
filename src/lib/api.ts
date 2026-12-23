import * as identity from '@netlify/identity'
import { isNative, serverUrl } from './native'
import { faceLogin, forgetFaceLogin, forgetSignIn, keepSignedIn, loginToken, restoreSignIn } from './session'

/** Tells the server this app understands locked (end-to-end encrypted) households. */
export const CLIENT_VERSION = '2'

export async function api<T>(path: string, body?: unknown): Promise<T> {
  const face = faceLogin()
  if (!face) {
    // A refresh that fails offline makes Identity drop the login; put it back first.
    restoreSignIn()
    await identity.refreshSession().catch(() => null)
    keepSignedIn()
  }
  const headers: Record<string, string> = { 'x-homestead-client': CLIENT_VERSION }
  if (body !== undefined) headers['content-type'] = 'application/json'
  // The app lives at a different address from the server, so its login goes in a header, not a cookie.
  const native = isNative()
  const token = native && !face ? loginToken() : null
  if (face) headers['x-homestead-login'] = face.token
  if (token) headers.authorization = `Bearer ${token}`
  const res = await fetch(serverUrl(path), {
    method: body === undefined ? 'GET' : 'POST',
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: native ? 'omit' : 'same-origin',
  })
  const data = await res.json().catch(() => ({}))
  // Only the server can say a login is truly over (signed out elsewhere, password changed).
  if (res.status === 401) (face ? forgetFaceLogin : forgetSignIn)()
  if (!res.ok) throw Object.assign(new Error(data.error || `Request failed (${res.status})`), { status: res.status })
  return data as T
}
