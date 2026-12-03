import { defaultSchedule, type Repeat, type Schedule, type Todo } from '../shared/model'

// The Today screen follows the household's day. On school days the phases
// hang off drop-off and pickup times; on other days it's simply
// morning, midday and evening.

export type Phase = 'morning' | 'midday' | 'pickup' | 'evening'

export const PHASES: { id: Phase; label: string; emoji: string }[] = [
  { id: 'morning', label: 'Morning', emoji: '🌅' },
  { id: 'midday', label: 'Midday', emoji: '☀️' },
  { id: 'pickup', label: 'Pickup', emoji: '🎒' },
  { id: 'evening', label: 'Evening', emoji: '🌙' },
]

export const minutes = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number)
  return (h || 0) * 60 + (m || 0)
}

export const ymd = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

export function scheduleOf(s?: Schedule): Schedule {
  return { ...defaultSchedule(), ...s }
}

export function isSchoolDay(schedule: Schedule | undefined, date: Date) {
  const s = scheduleOf(schedule)
  if (!s.enabled) return false
  if (s.offDates?.includes(ymd(date))) return false
  return s.days.includes(date.getDay())
}

export function phaseAt(date: Date, schedule?: Schedule): Phase {
  const s = scheduleOf(schedule)
  const t = date.getHours() * 60 + date.getMinutes()
  if (isSchoolDay(s, date)) {
    const drop = minutes(s.dropoff)
    const pick = minutes(s.pickup)
    if (t < 3 * 60) return 'evening' // after midnight still belongs to last night
    if (t < drop + 60) return 'morning'
    if (t < pick - 60) return 'midday'
    if (t < Math.max(pick + 90, 17 * 60)) return 'pickup'
    return 'evening'
  }
  if (t < 3 * 60) return 'evening'
  if (t < 11 * 60) return 'morning'
  if (t < 17 * 60) return 'midday'
  return 'evening'
}

/** Phases worth showing as tabs today (no Pickup on days off). */
export function phasesFor(date: Date, schedule?: Schedule) {
  const school = isSchoolDay(schedule, date)
  return PHASES.filter((p) => p.id !== 'pickup' || school)
}

export function formatTime(hhmm: string) {
  const m = minutes(hhmm)
  const h = Math.floor(m / 60)
  const mm = m % 60
  const suffix = h >= 12 ? 'PM' : 'AM'
  const h12 = h % 12 === 0 ? 12 : h % 12
  return mm ? `${h12}:${String(mm).padStart(2, '0')} ${suffix}` : `${h12} ${suffix}`
}

// ---- recurring to-dos -------------------------------------------------------

export const REPEAT_LABELS: Record<Repeat, string> = {
  daily: 'Every day',
  weekdays: 'Weekdays',
  weekly: 'Every week',
  biweekly: 'Every 2 weeks',
  monthly: 'Every month',
}

const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, 12)

export function nextDue(from: string, repeat: Repeat, today: string): string {
  let d = new Date(`${from}T12:00:00`)
  const step = () => {
    switch (repeat) {
      case 'daily':
        return addDays(d, 1)
      case 'weekdays': {
        let n = addDays(d, 1)
        while (n.getDay() === 0 || n.getDay() === 6) n = addDays(n, 1)
        return n
      }
      case 'weekly':
        return addDays(d, 7)
      case 'biweekly':
        return addDays(d, 14)
      case 'monthly': {
        const day = d.getDate()
        const n = new Date(d.getFullYear(), d.getMonth() + 1, 1, 12)
        const last = new Date(n.getFullYear(), n.getMonth() + 1, 0).getDate()
        n.setDate(Math.min(day, last))
        return n
      }
    }
  }
  d = step()
  // If it was long overdue, skip ahead so the next one lands today or later.
  while (ymd(d) <= today && ymd(d) !== today) d = step()
  return ymd(d)
}

/** What checking a to-do off should change. Recurring ones roll forward instead of finishing. */
export function completion(t: Todo, today: string): Partial<Todo> {
  if (t.repeat && !t.done) {
    const base = t.due && t.due > today ? t.due : today
    return { due: nextDue(base, t.repeat, ymd(new Date(`${today}T12:00:00`))), doneAt: Date.now() }
  }
  return t.done ? { done: false, doneAt: undefined } : { done: true, doneAt: Date.now() }
}
