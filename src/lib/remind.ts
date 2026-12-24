import type { Base, HouseholdData, Todo } from '../shared/model'
import { MAX_TIMES, type Reminder } from '../shared/remind'
import { sealWith, unb64, utf8, type Locks } from './crypto'
import { nextDue, ymd } from './day'

// Working out when a to-do's reminders go off. It's done on the phone, because
// only the phone can read the to-do and knows what "4:30" means where it is.

const minuteOf = (day: string, hhmm: string) => Math.floor(new Date(`${day}T${hhmm}:00`).getTime() / 60_000)

/** The coming times for a to-do's reminder. Empty when it's done, has none, or its time has passed. */
export function remindTimes(t: Todo, now = Date.now()): number[] {
  if (!t.remindAt || !/^\d\d:\d\d$/.test(t.remindAt) || !t.due || t.done || t.deleted) return []
  const from = Math.floor(now / 60_000)
  const one = minuteOf(t.due, t.remindAt)
  if (!t.repeat) return one > from ? [one] : []
  // A repeat nobody checked off still reminds on its next days.
  const out: number[] = []
  const today = ymd(new Date(now))
  let day = t.due < today ? nextDue(t.due, t.repeat, today) : t.due
  for (let i = 0; out.length < MAX_TIMES && i < MAX_TIMES + 2; i++) {
    const at = minuteOf(day, t.remindAt)
    if (at > from) out.push(at)
    day = nextDue(day, t.repeat, '')
  }
  return out
}

/** Whose phones: only yours for a "Just me" to-do, else the grown-up it's for, else every grown-up. */
export const remindWho = (t: Pick<Todo, 'ownerOnly' | 'assignee'>) => t.ownerOnly ?? (t.assignee && !t.assignee.startsWith('kid:') ? t.assignee : undefined)

export function reminderFor(t: Todo, now = Date.now()): Reminder | undefined {
  const at = remindTimes(t, now)
  return at.length ? { at, to: remindWho(t) } : undefined
}

/** The same with its words sealed. Uses the household key even for "Just me", as that's the one the notification can open; the server only ever sends it to its owner. */
export async function sealedReminderFor(t: Todo, locks: Locks, familyId: string): Promise<Reminder | undefined> {
  const rem = reminderFor(t)
  if (!rem || !locks.ring) return undefined
  const k = `house.${locks.ring.epoch}`
  const raw = locks.ring.keys[k]
  if (!raw) return undefined
  return { ...rem, k, e: await sealWith(unb64(raw), utf8(JSON.stringify({ name: t.title.slice(0, 160), who: '' })), `note:${familyId}:${k}`) }
}

/** Households from before encryption: put the times on the to-dos going out. */
export function withReminders(changes: Partial<HouseholdData>): Partial<HouseholdData> {
  if (!changes.todos) return changes
  const todos = Object.fromEntries(Object.entries(changes.todos).map(([id, t]) => [id, { ...t, rem: reminderFor(t) } as Todo]))
  return { ...changes, todos }
}

// To-dos already sent again this session, so one the server won't take can't loop.
const healed = new Set<string>()

/**
 * Should this phone send a to-do again so its reminder works? An older version of
 * the app drops the reminder when it saves a to-do, and new household keys leave
 * the words of a "Just me" one sealed with the old key.
 */
export function needsReminder(raw: Base & { rem?: Reminder }, item: Todo, locks: Locks): boolean {
  if (!locks.ring || !item.remindAt || healed.has(raw.id)) return false
  if (raw.ownerOnly && raw.ownerOnly !== locks.userId) return false
  if (raw.rem && raw.rem.k === `house.${locks.ring.epoch}`) return false
  if (!remindTimes(item).length) return false
  healed.add(raw.id)
  return true
}
