import webpush from 'web-push'
import { db } from './db.ts'
import { apnsReady, gone, keyTrouble, sendApns, wrongServer, type ApnsEnv } from './apns.ts'
import { defaultPrefs, NOTIFY_TYPES, type ActivityEntry, type NotifyPrefs } from '../../src/shared/activity.ts'

// Push notifications: each person's phones and choices are kept in Blobs under
// push/<userId>. Changes wait in pending/<familyId> so a burst of edits turns
// into one notification (see push-flush).

export { db }

export interface Sub {
  endpoint: string
  keys: { p256dh: string; auth: string }
  addedAt: number
}
/** An iPhone running the app, reached through Apple (see apns.ts). */
export interface Device {
  platform: 'ios'
  token: string
  /** Which Apple server knows it: Xcode test builds use the sandbox. Learned on first send. */
  env?: ApnsEnv
  addedAt: number
}
export interface PushRecord {
  subs: Sub[]
  devices?: Device[]
  prefs: NotifyPrefs
}

/** Does this person have notifications on anywhere (browser or app)? */
export const hasDevices = (rec: PushRecord) => rec.subs.length > 0 || (rec.devices?.length ?? 0) > 0
export interface Pending {
  entries: ActivityEntry[]
  firstAt: number
  lastAt: number
}

export const pushKey = (userId: string) => `push/${userId}`

export async function getPush(userId: string): Promise<PushRecord> {
  const rec = (await db().get(pushKey(userId), { type: 'json' })) as PushRecord | null
  return { subs: rec?.subs ?? [], devices: rec?.devices ?? [], prefs: { ...defaultPrefs(), ...(rec?.prefs ?? {}) } }
}

export const savePush = (userId: string, rec: PushRecord) => db().setJSON(pushKey(userId), rec)

export function cleanPrefs(v: unknown, base: NotifyPrefs): NotifyPrefs {
  const out = { ...base }
  if (v && typeof v === 'object') for (const t of NOTIFY_TYPES) if (typeof (v as Record<string, unknown>)[t.id] === 'boolean') out[t.id] = (v as Record<string, boolean>)[t.id]
  return out
}

// Only the browsers' own push services, so this can't be pointed anywhere else.
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^web\.push\.apple\.com$/, /\.push\.apple\.com$/, /^updates\.push\.services\.mozilla\.com$/, /\.notify\.windows\.com$/, /^push\.services\.mozilla\.com$/]

export function cleanSub(v: unknown): Sub | null {
  if (!v || typeof v !== 'object') return null
  const s = v as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } }
  if (typeof s.endpoint !== 'string' || s.endpoint.length > 1000) return null
  let url: URL
  try {
    url = new URL(s.endpoint)
  } catch {
    return null
  }
  if (url.protocol !== 'https:' || !PUSH_HOSTS.some((re) => re.test(url.hostname))) return null
  const { p256dh, auth } = s.keys ?? {}
  if (typeof p256dh !== 'string' || typeof auth !== 'string' || p256dh.length > 200 || auth.length > 100) return null
  return { endpoint: s.endpoint, keys: { p256dh, auth }, addedAt: Date.now() }
}

let configured = false
export function vapidReady() {
  const pub = process.env.VAPID_PUBLIC_KEY
  const priv = process.env.VAPID_PRIVATE_KEY
  if (!pub || !priv) return false
  if (!configured) {
    webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'https://gethomestead.app', pub, priv)
    configured = true
  }
  return true
}

export interface Message {
  title: string
  body: string
  url?: string
  /** Replaces an earlier notification with the same tag (default: household). */
  tag?: string
  /** Locked households: sealed notes for the phone to open (see public/sw.js). */
  fid?: string
  notes?: { t: string; kind: string; k: string; e: string }[]
  more?: number
}

/** Waiting notifications with the same topic replace each other: up to 32 URL-safe characters. */
const topicOf = (tag = 'household') => tag.replace(/[^\w-]/g, '').slice(0, 32) || 'household'

/** Send to every phone this person turned notifications on for. Drops phones that have gone away. */
export async function sendTo(userId: string, msg: Message, only?: string) {
  const rec = await getPush(userId)
  const subs = vapidReady() ? (only ? rec.subs.filter((s) => s.endpoint === only) : rec.subs) : []
  const devices = apnsReady() ? (only ? (rec.devices ?? []).filter((d) => d.token === only) : (rec.devices ?? [])) : []
  const dead = new Set<string>()
  const learned = new Map<string, ApnsEnv>()
  let sent = 0
  await Promise.all([
    ...subs.map(async (s) => {
      try {
        await webpush.sendNotification(s, JSON.stringify({ ...msg, url: msg.url ?? '/' }), { TTL: 6 * 3600, urgency: 'normal', topic: topicOf(msg.tag) })
        sent++
      } catch (e) {
        const code = (e as { statusCode?: number }).statusCode
        if (code === 404 || code === 410) dead.add(s.endpoint)
      }
    }),
    (async () => {
      if (!devices.length) return
      sent += await sendToDevices(devices, msg, dead, learned)
    })(),
  ])
  if (dead.size || learned.size) {
    const fresh = await getPush(userId)
    await savePush(userId, {
      ...fresh,
      subs: fresh.subs.filter((s) => !dead.has(s.endpoint)),
      devices: (fresh.devices ?? []).filter((d) => !dead.has(d.token)).map((d) => (learned.has(d.token) ? { ...d, env: learned.get(d.token) } : d)),
    })
  }
  return sent
}

/** Apple's last refusal in this run, to show the person why notifications didn't turn on. */
export let lastDeviceFailure = ''

/**
 * The iPhone app. A device's Apple server is learned the first time: try the
 * real one, and if Apple says the address belongs to the test server (a build
 * from Xcode), use that one from then on.
 */
async function sendToDevices(devices: Device[], msg: Message, dead: Set<string>, learned: Map<string, ApnsEnv>) {
  const { title, body, tag, ...rest } = msg
  const alert = { title, body, collapseId: tag || 'household', data: { ...rest, url: msg.url ?? '/' } }
  let sent = 0
  const failures: string[] = []
  // Phones Apple refused because of our key: tried on the other server if unplaced, never dropped for it.
  const keyRefused = new Set<string>()
  const tally = (results: Map<string, { status: number; reason?: string }>, env: ApnsEnv, retry: string[]) => {
    for (const [token, r] of results) {
      // Apple's answer, without the device address, so problems show in the function log.
      console.log(`[apns] ${env} ${r.status}${r.reason ? ' ' + r.reason : ''}`)
      if (r.status !== 200) failures.push(`${r.status}${r.reason ? ' ' + r.reason : ''} (${env})`)
      if (r.status === 200) {
        sent++
        learned.set(token, env)
      } else if (gone(r)) dead.add(token)
      else if (keyTrouble(r)) {
        if (!keyRefused.has(token)) retry.push(token)
        keyRefused.add(token)
      } else if (wrongServer(r)) retry.push(token)
    }
  }
  const prod = devices.filter((d) => d.env !== 'sandbox').map((d) => d.token)
  const sandbox = devices.filter((d) => d.env === 'sandbox').map((d) => d.token)
  const toSandbox: string[] = []
  const toProd: string[] = []
  const [a, b] = await Promise.all([sendApns('production', prod, alert), sendApns('sandbox', sandbox, alert)])
  tally(a, 'production', toSandbox)
  tally(b, 'sandbox', toProd)
  const known = new Map(devices.map((d) => [d.token, d.env]))
  // Only try the other server for addresses we haven't placed yet, so a bad address is dropped, not bounced forever.
  const retrySandbox = toSandbox.filter((t) => !known.get(t))
  const retryProd = toProd.filter((t) => !known.get(t))
  for (const t of [...toSandbox, ...toProd]) if (known.get(t) && !keyRefused.has(t)) dead.add(t)
  const [c, d] = await Promise.all([sendApns('sandbox', retrySandbox, alert), sendApns('production', retryProd, alert)])
  const stillWrong: string[] = []
  tally(c, 'sandbox', stillWrong)
  tally(d, 'production', stillWrong)
  for (const t of stillWrong) if (!keyRefused.has(t)) dead.add(t)
  lastDeviceFailure = failures.join(', then ')
  return sent
}

/** Queue changes for the next bundled notification. */
export async function recordActivity(familyId: string, entries: ActivityEntry[]) {
  const key = `pending/${familyId}`
  for (let attempt = 0; attempt < 5; attempt++) {
    const cur = await db().getWithMetadata(key, { type: 'json' })
    const now = Date.now()
    const prev = cur?.data as Pending | undefined
    const next: Pending = {
      entries: [...(prev?.entries ?? []), ...entries].slice(-200),
      firstAt: prev?.entries.length ? prev.firstAt : now,
      lastAt: now,
    }
    const { modified } = cur ? await db().setJSON(key, next, { onlyIfMatch: cur.etag }) : await db().setJSON(key, next, { onlyIfNew: true })
    if (modified) return
    await new Promise((r) => setTimeout(r, 30 + Math.random() * 80))
  }
}
