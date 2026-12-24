import { getUser } from '@netlify/identity'
import type { Context } from '@netlify/functions'
import { faceCaller } from './face-login.ts'

/**
 * Who is calling. A browser on the site sends its login as a cookie, which
 * Netlify reads for us. The apps send it as "Authorization: Bearer"; if Netlify
 * hasn't already read that, ask Identity itself whether the token is good.
 */
export type CallUser = { id: string; email?: string; name?: string; faceKey?: string }
export async function callerOf(req: Request, context: Context): Promise<CallUser | null> {
  // Logged in with Face ID: our own login, which wins over any leftover cookie.
  const face = req.headers.get('x-homestead-login')
  if (face) {
    const who = await faceCaller(face)
    return who && { id: who.id, email: who.email, faceKey: who.key }
  }
  const user = await getUser()
  if (user) return user
  const token = /^Bearer ([A-Za-z0-9._-]{20,4096})$/.exec(req.headers.get('authorization') ?? '')?.[1]
  if (!token) return null
  try {
    const site = context.site?.url || process.env.URL || new URL(req.url).origin
    const res = await fetch(new URL('/.netlify/identity/user', site), { headers: { authorization: `Bearer ${token}` } })
    if (!res.ok) return null
    const u = (await res.json()) as { id?: string; email?: string; user_metadata?: { full_name?: string; name?: string } }
    if (typeof u.id !== 'string' || !u.id) return null
    const name = u.user_metadata?.full_name ?? u.user_metadata?.name
    return { id: u.id, email: u.email, name: typeof name === 'string' ? name : undefined }
  } catch {
    return null
  }
}
