import { admin } from '@netlify/identity'
import { b64, b64url, sealTo } from '../../src/lib/crypto.ts'
import { db } from './db.ts'

// Logging in with Face ID (a passkey), next to Netlify Identity's email and
// password. Identity can only give out its own logins for a password, so these
// are ours.
//
// How it proves who's there: only a person's passkey opens the box holding
// their account secret, and only that secret opens their private key. We seal a
// random number to the public half we already hold and ask for it back. We
// never see the passkey, the secret or the private key.

export interface FaceLogin {
  email?: string
  at: number // last used, to the day
  passkey: string // the passkey it was made with
  /** Account keys this login goes with. Starting over with a new one ends the rest. */
  fps: string[]
  /** The person removed or replaced that passkey from this very device, so this device stays in. */
  keep?: boolean
}
interface Ask {
  hash: string
  passkey: string
  fp: string
  at: number
}
/** What these logins need from the vault record. */
interface Keys {
  pub: JsonWebKey
  fp: string
  privEnc: string
  loginPaused?: true
  passkeys?: { id: string; box: string; box2?: string; more?: { box: string; box2?: string }[] }[]
}

const ASK_TTL = 2 * 60_000
const DAY = 86_400_000
const LOGIN_TTL = 90 * DAY
const TOKEN = /^hs1\.([\w-]{1,64})\.([\w-]{43})$/
const USER_ID = /^[\w-]{1,64}$/

const askKey = (userId: string) => `face-ask/${userId}`
const prefix = (userId: string) => `login/${userId}/`
const rand = () => crypto.getRandomValues(new Uint8Array(32))
const sha = async (s: string) => b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))))
const vaultOf = async (userId: string) => (await db().get(`vault/${userId}`, { type: 'json' })) as Keys | null

/** Their account at Netlify Identity, or null if it's gone. */
const accountOf = (userId: string) =>
  admin.getUser(userId).catch((e: { status?: number }) => {
    if (e.status === 404) return null
    throw e
  })

/** Step 1: hand over the sealed boxes for this passkey, and a sealed number to open. */
export async function startFaceLogin(userId: unknown, id: unknown) {
  if (typeof userId !== 'string' || !USER_ID.test(userId) || typeof id !== 'string') return null
  const vault = await vaultOf(userId)
  const p = vault?.passkeys?.find((k) => k.id === id)
  if (!vault || !p) return null
  if (vault.loginPaused) return 'paused' as const
  const nonce = rand()
  const ask: Ask = { hash: await sha(b64(nonce)), passkey: p.id, fp: vault.fp, at: Date.now() }
  await db().setJSON(askKey(userId), ask)
  return { box: p.box, box2: p.box2, more: p.more, privEnc: vault.privEnc, ask: await sealTo(vault.pub, nonce, `login:${userId}`) }
}

/** Step 2: the right number back means they hold the account key. Give them a login. */
export async function finishFaceLogin(userId: unknown, nonce: unknown) {
  if (typeof userId !== 'string' || !USER_ID.test(userId) || typeof nonce !== 'string' || nonce.length > 100) return null
  const ask = (await db().get(askKey(userId), { type: 'json' })) as Ask | null
  if (!ask || Date.now() - ask.at > ASK_TTL || ask.hash !== (await sha(nonce))) return null
  await db().delete(askKey(userId)) // works once
  const user = await accountOf(userId)
  if (!user) return null
  const secret = b64url(rand())
  const login: FaceLogin = { email: user.email, at: Date.now(), passkey: ask.passkey, fps: [ask.fp] }
  await db().setJSON(prefix(userId) + (await sha(secret)), login)
  return { token: `hs1.${userId}.${secret}`, user: { id: userId, email: user.email } }
}

/** Who a login belongs to, if it's still good. */
export async function faceCaller(token: string) {
  const m = TOKEN.exec(token)
  if (!m) return null
  const key = prefix(m[1]) + (await sha(m[2]))
  const [cur, vault] = await Promise.all([db().getWithMetadata(key, { type: 'json' }), vaultOf(m[1])])
  if (!cur) return null
  const login = cur.data as FaceLogin
  const good =
    Date.now() - login.at < LOGIN_TTL && !!vault && login.fps.includes(vault.fp) && (login.keep || !!vault.passkeys?.some((p) => p.id === login.passkey))
  if (!good) {
    await db().delete(key)
    return null
  }
  if (Date.now() - login.at > DAY) {
    // Once a day, check the account is still there. Only if nobody ended this login meanwhile.
    const user = await accountOf(m[1]).catch(() => undefined)
    if (user === null) {
      await db().delete(key)
      return null
    }
    if (user) {
      login.at = Date.now()
      login.email = user.email
      await db().setJSON(key, login, { onlyIfMatch: cur.etag })
    }
  }
  return { id: m[1], email: login.email, key }
}

/** Keep this device logged in while its person swaps the passkey or account key it came in with. */
export async function keepFaceLogin(key: string | undefined, change: { fp?: string; passkey?: string }) {
  if (!key) return
  const cur = await db().getWithMetadata(key, { type: 'json' })
  const login = cur?.data as FaceLogin | undefined
  if (!cur || !login || (change.passkey && change.passkey !== login.passkey)) return
  await db().setJSON(key, { ...login, keep: true, fps: change.fp ? [...login.fps, change.fp] : login.fps }, { onlyIfMatch: cur.etag })
}

/** End one login, or all of someone's (but maybe one). */
export const endFaceLogin = (key: string) => db().delete(key)
export async function endFaceLogins(userId: string, except?: string) {
  await db().delete(askKey(userId)) // and any that are halfway
  const { blobs } = await db().list({ prefix: prefix(userId) })
  await Promise.all(blobs.filter((b) => b.key !== except).map((b) => db().delete(b.key)))
}
