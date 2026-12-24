import { roleOf } from '../../src/shared/access.ts'
import type { Base, FamilyDoc, Todo } from '../../src/shared/model.ts'
import { cleanReminder, type Reminder } from '../../src/shared/remind.ts'
import { db } from './db.ts'
import { sendTo, type Message } from './push.ts'

// Sending to-do reminders on time.
//
// The household document is the truth: each to-do carries its own coming times
// (see src/shared/remind.ts). For the next one, a marker is kept under
// remind/<minute>/<familyId>, so the every-minute run finds what's due without
// opening every household. A marker left over from a to-do that was checked
// off, moved or deleted finds nothing to send, and is just removed.

type WithReminder = Base & { rem?: Reminder }

/** A reminder this late (the server was down, say) isn't worth sending. */
const TOO_LATE = 6 * 60

export const minuteNow = () => Math.floor(Date.now() / 60_000)
const markerKey = (minute: number, familyId: string) => `remind/${String(minute).padStart(9, '0')}/${familyId}`

/** Leave a marker for the next reminder of each of these to-dos. */
export async function markReminders(familyId: string, todos: Record<string, Base> | undefined, after = minuteNow() - 60) {
  const minutes = new Set<number>()
  for (const item of Object.values(todos ?? {}) as WithReminder[]) {
    if (item.deleted) continue
    const next = cleanReminder(item.rem)?.at.find((m) => m > after)
    if (next) minutes.add(next)
  }
  await Promise.all([...minutes].map((m) => db().setJSON(markerKey(m, familyId), {}, { onlyIfNew: true })))
}

function messageFor(family: FamilyDoc, item: WithReminder, rem: Reminder): Message {
  const tag = `todo-${item.id}`
  if (!family.encrypted) return { title: 'Reminder', body: (item as Todo).title.slice(0, 160), tag }
  // The words shown if the phone can't open the note.
  const plain = { title: 'Reminder', body: 'Open The Homestead to see your to-do.', tag }
  return rem.k && rem.e ? { ...plain, fid: family.id, notes: [{ t: 'todos', kind: 'due', k: rem.k, e: rem.e }], more: 0 } : plain
}

/** Whose phones a reminder goes to, checked against who's in the household now. Helpers never see to-dos. */
function recipients(family: FamilyDoc, item: WithReminder, rem: Reminder): string[] {
  const grownUps = family.members.filter((m) => roleOf(m) === 'household').map((m) => m.userId)
  if (item.ownerOnly) return grownUps.filter((id) => id === item.ownerOnly)
  return rem.to && grownUps.includes(rem.to) ? [rem.to] : grownUps
}

/** Send everything due by now. Runs every minute. */
export async function sendDueReminders(now = minuteNow()) {
  // Markers sort by minute, so this block of 1,000 minutes and the one before cover the last 16 hours or more.
  const blocks = [now - 1000, now].map((m) => `remind/${String(m).padStart(9, '0').slice(0, 6)}`)
  const lists = await Promise.all(blocks.map((prefix) => db().list({ prefix })))
  const due = lists
    .flatMap((l) => l.blobs.map((b) => b.key))
    .map((key) => ({ key, minute: Number(key.split('/')[1]), familyId: key.split('/')[2] }))
    .filter((d) => d.minute <= now)
  await Promise.all(
    due.map(async ({ key, minute, familyId }) => {
      const marker = await db().getWithMetadata(key, { type: 'json' })
      if (!marker) return
      // Claim it first, so two runs never send the same reminder.
      const claimed = !(marker.data as { sent?: boolean }).sent && (await db().setJSON(key, { sent: true }, { onlyIfMatch: marker.etag })).modified
      if (claimed) {
        const family = (await db().get(`families/${familyId}`, { type: 'json' })) as FamilyDoc | null
        if (family) await remind(family, minute, now - minute <= TOO_LATE)
      }
      await db().delete(key)
    }),
  )
}

async function remind(family: FamilyDoc, minute: number, send: boolean) {
  const ready: { item: WithReminder; rem: Reminder }[] = []
  for (const item of Object.values(family.todos) as WithReminder[]) {
    const rem = item.deleted || (item as unknown as Todo).done ? undefined : cleanReminder(item.rem)
    if (rem?.at.includes(minute)) ready.push({ item, rem })
  }
  // A repeating to-do's next time, before sending, so a failed send can't stop the later ones.
  await markReminders(family.id, Object.fromEntries(ready.map((r) => [r.item.id, r.item])), minute)
  if (!send) return
  const people = new Map<string, Message[]>()
  for (const { item, rem } of ready) for (const id of recipients(family, item, rem)) people.set(id, [...(people.get(id) ?? []), messageFor(family, item, rem)])
  await Promise.all(
    [...people].map(async ([userId, messages]) => {
      for (const m of messages) await sendTo(userId, m).catch(() => 0)
    }),
  )
}
