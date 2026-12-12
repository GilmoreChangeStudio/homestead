import { connect, constants, type ClientHttp2Session } from 'node:http2'
import { createPrivateKey, sign, type KeyObject } from 'node:crypto'

/**
 * Sending notifications to the iPhone app through Apple (APNs).
 *
 * Needs, as Netlify environment variables:
 *   APNS_KEY_ID  the 10-character Key ID shown with the key in the Apple developer account
 *   APNS_KEY     the .p8 file's contents (the whole thing, BEGIN/END lines included)
 * Optional: APNS_TEAM_ID (default 6T5D527N6C), APNS_BUNDLE_ID (default com.gilmorechangestudio.homestead).
 *
 * For a locked household the notes are sealed; Apple carries them but can't
 * read them, and the phone opens them (ios/App/NotificationService).
 */

export type ApnsEnv = 'production' | 'sandbox'
const HOSTS: Record<ApnsEnv, string> = {
  production: 'https://api.push.apple.com',
  sandbox: 'https://api.sandbox.push.apple.com',
}

const teamId = () => (process.env.APNS_TEAM_ID || '6T5D527N6C').trim()
const keyId = () => (process.env.APNS_KEY_ID || '').trim()
const bundleId = () => (process.env.APNS_BUNDLE_ID || 'com.gilmorechangestudio.homestead').trim()

export const apnsReady = () => !!keyId() && !!process.env.APNS_KEY?.trim()

let key: KeyObject | null = null
let jwt: { token: string; at: number } | null = null

function readKey(): KeyObject {
  if (key) return key
  let pem = (process.env.APNS_KEY || '').trim().replace(/\\n/g, '\n')
  // Accept the file's text, or the same text pasted on one line.
  if (!pem.includes('BEGIN')) pem = `-----BEGIN PRIVATE KEY-----\n${pem}\n-----END PRIVATE KEY-----`
  pem = pem.replace(/-----BEGIN PRIVATE KEY-----\s*/, '-----BEGIN PRIVATE KEY-----\n').replace(/\s*-----END PRIVATE KEY-----/, '\n-----END PRIVATE KEY-----')
  key = createPrivateKey(pem)
  return key
}

const b64url = (b: Buffer | string) => Buffer.from(b).toString('base64url')

/** Apple's sign-in token for sending, made with our key. Reused for up to 50 minutes, as Apple asks. */
export function providerToken(now = Date.now()): string {
  if (jwt && now - jwt.at < 50 * 60_000) return jwt.token
  const header = b64url(JSON.stringify({ alg: 'ES256', kid: keyId() }))
  const claims = b64url(JSON.stringify({ iss: teamId(), iat: Math.floor(now / 1000) }))
  const sig = sign('sha256', Buffer.from(`${header}.${claims}`), { key: readKey(), dsaEncoding: 'ieee-p1363' })
  jwt = { token: `${header}.${claims}.${b64url(sig)}`, at: now }
  return jwt.token
}

export interface ApnsAlert {
  title: string
  body: string
  /** Replaces an earlier notification with the same id. */
  collapseId?: string
  /** Extra fields for the phone (sealed notes, link). */
  data?: Record<string, unknown>
}

export interface ApnsResult {
  status: number
  reason?: string
}

/** Apple says this address is wrong for this server (try the other one) or gone for good (forget it). */
export const wrongServer = (r: ApnsResult) => r.status === 400 && r.reason === 'BadDeviceToken'
/** Apple turned down our sign-in token (403): a key problem, not the phone's. A key can be limited to one server, so the other may still take it. */
export const keyTrouble = (r: ApnsResult) => r.status === 403
export const gone = (r: ApnsResult) => r.status === 410 || (r.status === 400 && r.reason === 'DeviceTokenNotForTopic')

export function payloadFor(alert: ApnsAlert) {
  return {
    aps: {
      alert: { title: alert.title, body: alert.body },
      sound: 'default',
      'thread-id': 'household',
      // Lets the phone open sealed notes before showing the notification.
      'mutable-content': 1,
    },
    ...(alert.data ?? {}),
  }
}

function request(session: ClientHttp2Session, token: string, alert: ApnsAlert): Promise<ApnsResult> {
  return new Promise((resolve) => {
    const headers: Record<string, string> = {
      [constants.HTTP2_HEADER_METHOD]: 'POST',
      [constants.HTTP2_HEADER_PATH]: `/3/device/${token}`,
      authorization: `bearer ${providerToken()}`,
      'apns-topic': bundleId(),
      'apns-push-type': 'alert',
      'apns-priority': '10',
      'apns-expiration': String(Math.floor(Date.now() / 1000) + 6 * 3600),
    }
    if (alert.collapseId) headers['apns-collapse-id'] = alert.collapseId.slice(0, 64)
    const req = session.request(headers)
    let status = 0
    let body = ''
    req.setTimeout(10_000, () => req.close(constants.NGHTTP2_CANCEL))
    req.on('response', (h) => (status = Number(h[constants.HTTP2_HEADER_STATUS]) || 0))
    req.on('data', (c) => (body += c))
    req.on('end', () => {
      let reason: string | undefined
      try {
        reason = body ? (JSON.parse(body) as { reason?: string }).reason : undefined
      } catch {
        /* not JSON */
      }
      resolve({ status, reason })
    })
    req.on('error', () => resolve({ status: 0, reason: 'NetworkError' }))
    req.end(JSON.stringify(payloadFor(alert)))
  })
}

/** Send one notification to each device address on one Apple server. */
export async function sendApns(env: ApnsEnv, tokens: string[], alert: ApnsAlert): Promise<Map<string, ApnsResult>> {
  const out = new Map<string, ApnsResult>()
  if (!tokens.length) return out
  const session = connect(HOSTS[env])
  session.on('error', () => undefined)
  try {
    await Promise.all(tokens.map(async (t) => out.set(t, await request(session, t, alert))))
  } finally {
    session.close()
  }
  return out
}

/** An iPhone's notification address from Apple: hex, 64 characters today, up to 200 allowed. */
export const cleanDeviceToken = (v: unknown): string | null => (typeof v === 'string' && /^[0-9a-f]{64,200}$/i.test(v) ? v.toLowerCase() : null)
