// Reminders on to-dos ("Call the dentist" at 4:30 PM).
//
// The server has to know when to send one, so the times travel readable. What
// the reminder says doesn't: in a locked household it's a sealed note, opened
// on the phone, like every other notification.

export interface Reminder {
  /** When to remind, in minutes since 1970, soonest first. A repeating to-do lists its next few. */
  at: number[]
  /** Whose phones. Missing means every grown-up in the household. */
  to?: string
  /** Locked households: the key the words are sealed with ("house.2"), and the sealed words. */
  k?: string
  e?: string
}

/** How many times ahead a repeating to-do lists. Checking it off (or editing it) starts the list again. */
export const MAX_TIMES = 30

/** Server side: keep only the shape we expect. */
export function cleanReminder(v: unknown): Reminder | undefined {
  if (!v || typeof v !== 'object') return undefined
  const r = v as Record<string, unknown>
  if (!Array.isArray(r.at)) return undefined
  const at = r.at.filter((n): n is number => Number.isInteger(n) && n > 0 && n < 1e9).slice(0, MAX_TIMES)
  if (!at.length) return undefined
  const out: Reminder = { at: at.sort((a, b) => a - b) }
  if (typeof r.to === 'string' && r.to.length <= 64) out.to = r.to
  if (typeof r.k === 'string' && /^[a-zA-Z]+\.\d+$/.test(r.k) && typeof r.e === 'string' && r.e.length <= 1400 && /^[A-Za-z0-9+/=]+$/.test(r.e)) {
    out.k = r.k
    out.e = r.e
  }
  return out
}
