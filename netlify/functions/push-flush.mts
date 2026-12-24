import type { Config } from '@netlify/functions'
import { notifyTypeOf, summarize, type ActivityEntry, type NotifyPrefs } from '../../src/shared/activity.ts'
import type { FamilyDoc, Member } from '../../src/shared/model.ts'
import { roleOf, visibleCollections } from '../../src/shared/access.ts'
import { keyNamesFor } from '../../src/shared/envelope.ts'
import { db, getPush, hasDevices, sendTo, vapidReady, type Pending } from '../lib/push.ts'
import { apnsReady } from '../lib/apns.ts'
import { sendDueReminders } from '../lib/reminders.ts'

/**
 * For a locked household this server can't read the notes, so it picks the
 * ones this person may open (right section, right key, a type they want, not
 * their own) and sends them sealed. Their phone opens and words them.
 */
export function sealedFor(entries: ActivityEntry[], m: Member, prefs: NotifyPrefs) {
  const cols = visibleCollections(m)
  const keys = keyNamesFor(roleOf(m), m.sections)
  const latest = new Map<string, ActivityEntry>()
  for (const e of entries) {
    if (e.by === m.userId || !e.k || !e.e) continue
    const type = notifyTypeOf(e.c)
    if (!type || !prefs[type] || !cols.has(e.c) || !keys.includes(e.k.split('.')[0] as never)) continue
    latest.set(`${e.c}:${e.id}`, e)
  }
  // A push message holds about 4 KB, so send the newest notes that fit and count the rest.
  const all = [...latest.values()].reverse()
  const notes: { t: string; kind: string; k: string; e: string }[] = []
  let size = 0
  for (const e of all) {
    const n = { t: notifyTypeOf(e.c)!, kind: e.kind, k: e.k!, e: e.e! }
    size += JSON.stringify(n).length
    if (size > 2600) break
    notes.push(n)
  }
  return notes.length ? { notes: notes.reverse(), more: all.length - notes.length } : null
}

// Runs every minute. A household's changes are sent once things have been
// quiet for a little while (or after 10 minutes of steady edits), so a run of
// grocery adds becomes one notification instead of six.

const QUIET = 90_000
const MAX_WAIT = 10 * 60_000

function todayIn(tz?: string) {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
  } catch {
    return ''
  }
}

export default async () => {
  if (!vapidReady() && !apnsReady()) return
  // To-do reminders are due at a set minute, so they go first. A problem with them mustn't hold up the rest.
  await sendDueReminders().catch((e) => console.error('[reminders]', e))
  const { blobs } = await db().list({ prefix: 'pending/' })
  const now = Date.now()
  for (const { key } of blobs) {
    const cur = await db().getWithMetadata(key, { type: 'json' })
    if (!cur) continue
    const p = cur.data as Pending
    if (!p.entries.length) {
      if (now - p.lastAt > 3600_000) await db().delete(key)
      continue
    }
    if (now - p.lastAt < QUIET && now - p.firstAt < MAX_WAIT) continue
    // Claim this batch first, so two runs never send it twice.
    const { modified } = await db().setJSON(key, { entries: [], firstAt: 0, lastAt: p.lastAt } satisfies Pending, { onlyIfMatch: cur.etag })
    if (!modified) continue

    const family = (await db().get(`families/${key.slice('pending/'.length)}`, { type: 'json' })) as FamilyDoc | null
    if (!family) {
      await db().delete(key)
      continue
    }
    if (family.encrypted) {
      await Promise.all(
        family.members.map(async (m) => {
          const rec = await getPush(m.userId)
          if (!hasDevices(rec)) return
          const sealed = sealedFor(p.entries, m, rec.prefs)
          // The words shown if the phone can't open the notes for some reason.
          if (sealed) await sendTo(m.userId, { title: 'The Homestead', body: 'Something changed in your household.', fid: family.id, ...sealed })
        }),
      )
      continue
    }
    const today = todayIn(family.settings.place?.timezone)
    await Promise.all(
      family.members.map(async (m) => {
        const rec = await getPush(m.userId)
        if (!hasDevices(rec)) return
        const s = summarize(p.entries, family, m, rec.prefs, today)
        if (s) await sendTo(m.userId, { title: s.title, body: s.body })
      }),
    )
  }
}

export const config: Config = {
  schedule: '* * * * *',
}
