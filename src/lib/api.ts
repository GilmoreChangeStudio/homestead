import * as identity from '@netlify/identity'

/** Tells the server this app understands locked (end-to-end encrypted) households. */
export const CLIENT_VERSION = '2'

export async function api<T>(path: string, body?: unknown): Promise<T> {
  await identity.refreshSession().catch(() => null)
  const headers: Record<string, string> = { 'x-homestead-client': CLIENT_VERSION }
  if (body !== undefined) headers['content-type'] = 'application/json'
  const res = await fetch(path, {
    method: body === undefined ? 'GET' : 'POST',
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: 'same-origin',
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw Object.assign(new Error(data.error || `Request failed (${res.status})`), { status: res.status })
  return data as T
}
