import webpush from 'web-push'
import { db } from './db.ts'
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
export interface PushRecord {
  subs: Sub[]
  prefs: NotifyPrefs
}
export interface Pending {
  entries: ActivityEntry[]
  firstAt: number
  lastAt: number
}

export const pushKey = (userId: string) => `push/${userId}`

export async function getPush(userId: string): Promise<PushRecord> {
  const rec = (await db().get(pushKey(userId), { type: 'json' })) as PushRecord | null
  return { subs: rec?.subs ?? [], prefs: { ...defaultPrefs(), ...(rec?.prefs ?? {}) } }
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
    webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'https://myhomestead.netlify.app', pub, priv)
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

/** Send to every phone this person turned notifications on for. Drops phones that have gone away. */
export async function sendTo(userId: string, msg: Message, only?: string) {
  if (!vapidReady()) return 0
  const rec = await getPush(userId)
  const targets = only ? rec.subs.filter((s) => s.endpoint === only) : rec.subs
  const dead = new Set<string>()
  let sent = 0
  await Promise.all(
    targets.map(async (s) => {
      try {
        await webpush.sendNotification(s, JSON.stringify({ ...msg, url: msg.url ?? '/' }), { TTL: 6 * 3600, urgency: 'normal', topic: 'household' })
        sent++
      } catch (e) {
        const code = (e as { statusCode?: number }).statusCode
        if (code === 404 || code === 410) dead.add(s.endpoint)
      }
    }),
  )
  if (dead.size) {
    const fresh = await getPush(userId)
    await savePush(userId, { ...fresh, subs: fresh.subs.filter((s) => !dead.has(s.endpoint)) })
  }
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
