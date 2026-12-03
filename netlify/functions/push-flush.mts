import type { Config } from '@netlify/functions'
import { summarize } from '../../src/shared/activity.ts'
import type { FamilyDoc } from '../../src/shared/model.ts'
import { db, getPush, sendTo, vapidReady, type Pending } from '../lib/push.ts'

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
  if (!vapidReady()) return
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
    const today = todayIn(family.settings.place?.timezone)
    await Promise.all(
      family.members.map(async (m) => {
        const rec = await getPush(m.userId)
        if (!rec.subs.length) return
        const s = summarize(p.entries, family, m, rec.prefs, today)
        if (s) await sendTo(m.userId, { title: s.title, body: s.body })
      }),
    )
  }
}

export const config: Config = {
  schedule: '* * * * *',
}
