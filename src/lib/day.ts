import { defaultSchedule, type Repeat, type Schedule, type SchoolBreak, type Todo } from '../shared/model'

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
  if (s.offDates?.includes(ymd(date)) || breakOn(s, ymd(date))) return false
  return s.days.includes(date.getDay())
}

/** The school break a day falls in, if any. */
export function breakOn(schedule: Schedule | undefined, day: string): SchoolBreak | undefined {
  const s = scheduleOf(schedule)
  return s.enabled ? s.breaks?.find((b) => b.from <= day && day <= b.to) : undefined
}

/** The first school day after a given day, looking up to a year ahead. */
export function nextSchoolDay(schedule: Schedule | undefined, after: string): string | undefined {
  const d = new Date(`${after}T12:00:00`)
  for (let i = 1; i <= 366; i++) {
    const n = addDays(d, i)
    if (isSchoolDay(schedule, n)) return ymd(n)
  }
}

/** True on the first school day after a break, weekends in between included. */
export function isFirstDayBack(schedule: Schedule | undefined, date: Date) {
  if (!isSchoolDay(schedule, date)) return false
  for (let i = 1; i <= 366; i++) {
    const d = addDays(date, -i)
    if (isSchoolDay(schedule, d)) return false
    if (breakOn(schedule, ymd(d))) return true
  }
  return false
}

/** A schedule with a break added or changed. Breaks that ended over a month ago are dropped. */
export function withBreak(schedule: Schedule | undefined, b: SchoolBreak, today: string): Schedule {
  const s = scheduleOf(schedule)
  const cutoff = ymd(addDays(new Date(`${today}T12:00:00`), -30))
  const rest = (s.breaks ?? []).filter((x) => x.id !== b.id && x.to >= cutoff)
  return { ...s, breaks: [...rest, b].sort((x, y) => x.from.localeCompare(y.from)) }
}

export function withoutBreak(schedule: Schedule | undefined, id: string): Schedule {
  const s = scheduleOf(schedule)
  return { ...s, breaks: (s.breaks ?? []).filter((b) => b.id !== id) }
}

/** What this time of year's break is usually called. */
export function breakNameFor(day: string) {
  const m = Number(day.slice(5, 7))
  if (m === 12 || m === 1) return 'Winter break'
  if (m === 3 || m === 4) return 'Spring break'
  if (m >= 6 && m <= 8) return 'Summer break'
  if (m === 11) return 'Thanksgiving break'
  return 'School break'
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

/**
 * The word for the time of day, as in "Good morning". Phases follow the school
 * day, so midday can start at 9 AM; the words shown must follow the clock.
 */
export function partOfDay(date: Date, schedule?: Schedule): 'morning' | 'afternoon' | 'evening' {
  if (phaseAt(date, schedule) === 'evening') return 'evening'
  return date.getHours() < 12 ? 'morning' : 'afternoon'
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

/** The lists a to-do can be moved between. "later" is any day after tomorrow. */
export type TodoListName = 'anytime' | 'today' | 'tomorrow' | 'repeats' | 'later'

export const TODO_LISTS: { id: TodoListName; label: string; emoji: string }[] = [
  { id: 'anytime', label: 'Anytime', emoji: '🗂️' },
  { id: 'today', label: 'Today', emoji: '☀️' },
  { id: 'tomorrow', label: 'Tomorrow', emoji: '🌙' },
  { id: 'repeats', label: 'Repeats', emoji: '↻' },
]

/** Which list a to-do is on now. */
export function listOf(t: Todo, today: string, tomorrow: string): TodoListName | undefined {
  if (t.repeat) return 'repeats'
  if (!t.due) return 'anytime'
  if (t.due <= today) return 'today'
  if (t.due === tomorrow) return 'tomorrow'
  return 'later'
}

/**
 * The change that moves a to-do to another list. Moving into Repeats makes it
 * repeat (every day unless it already had a schedule), starting today; moving
 * out of Repeats makes it a one-off again. A done to-do comes back undone.
 */
export function moveTo(t: Todo, to: TodoListName, today: string, tomorrow: string, day?: string): Partial<Todo> {
  const fresh = { done: false, doneAt: undefined }
  switch (to) {
    case 'anytime':
      // No day, so nothing to remind on.
      return { ...fresh, due: undefined, repeat: undefined, remindAt: undefined }
    case 'today':
      return { ...fresh, due: today, repeat: undefined }
    case 'tomorrow':
      return { ...fresh, due: tomorrow, repeat: undefined }
    case 'repeats':
      return { ...fresh, repeat: t.repeat ?? 'daily', due: t.due && t.due >= today ? t.due : today }
    case 'later':
      return { ...fresh, due: day ?? laterDays(today)[0], repeat: undefined }
  }
}

// ---- a specific day ---------------------------------------------------------

const atNoon = (s: string) => new Date(`${s}T12:00:00`)

/**
 * The seven days after tomorrow, so every day of the week shows up once
 * (today Monday: Wed, Thu, Fri, Sat, Sun, Mon, Tue).
 */
export function laterDays(today: string): string[] {
  const d = atNoon(today)
  return Array.from({ length: 7 }, (_, i) => ymd(addDays(d, i + 2)))
}

/** "Thu 18" for a day pill. */
export function dayPill(s: string) {
  const d = atNoon(s)
  return { weekday: d.toLocaleDateString(undefined, { weekday: 'short' }), date: d.getDate() }
}

/** "Thursday" for a placeholder or a heading. */
export const weekdayName = (s: string) => atNoon(s).toLocaleDateString(undefined, { weekday: 'long' })

export const WEEKDAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

/** The first date on or after `today` that falls on `dow` (0 = Sunday). */
export function nextWeekday(today: string, dow: number): string {
  const d = atNoon(today)
  return ymd(addDays(d, (dow - d.getDay() + 7) % 7))
}

/** "Every Thu" instead of "Every week", when the day is known. */
export function repeatLabel(t: Pick<Todo, 'repeat' | 'due'>): string {
  if (!t.repeat) return ''
  if ((t.repeat === 'weekly' || t.repeat === 'biweekly') && t.due) {
    const day = WEEKDAYS_SHORT[atNoon(t.due).getDay()]
    return t.repeat === 'weekly' ? `Every ${day}` : `Every other ${day}`
  }
  return REPEAT_LABELS[t.repeat]
}
