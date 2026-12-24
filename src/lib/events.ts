import type { EventKind, HomeEvent, Schedule } from '../shared/model'
import { formatTime, minutes, scheduleOf } from './day'

export const KINDS: { id: EventKind; emoji: string; label: string }[] = [
  { id: 'appointment', emoji: '🩺', label: 'Appointment' },
  { id: 'meeting', emoji: '💼', label: 'Meeting' },
  { id: 'school', emoji: '🎒', label: 'School' },
  { id: 'trip', emoji: '✈️', label: 'Trip' },
  { id: 'birthday', emoji: '🎂', label: 'Birthday' },
  { id: 'other', emoji: '📌', label: 'Other' },
]
export const kindEmoji = (k: EventKind) => KINDS.find((x) => x.id === k)?.emoji ?? '📌'

const BREAK = 'break:'

/** The break behind an item made by withBreaks, if that's what it is. */
export const breakIdOf = (e: Pick<HomeEvent, 'id'>) => (e.id.startsWith(BREAK) ? e.id.slice(BREAK.length) : undefined)

/**
 * School breaks live with the school days, so everything that asks "is there
 * school?" agrees. This lists them beside the household's own items for Plan
 * and Coming up. They are never saved as items.
 */
export function withBreaks(events: Record<string, HomeEvent>, schedule?: Schedule): Record<string, HomeEvent> {
  const s = scheduleOf(schedule)
  if (!s.enabled || !s.breaks?.length) return events
  const out = { ...events }
  for (const b of s.breaks) out[BREAK + b.id] = { id: BREAK + b.id, updatedAt: 0, title: b.name, kind: 'school', date: b.from, endDate: b.to }
  return out
}

const day = (s: string) => new Date(`${s}T12:00:00`)
export const daysBetween = (a: string, b: string) => Math.round((day(b).getTime() - day(a).getTime()) / 864e5)
export const lastDay = (e: HomeEvent) => (e.endDate && e.endDate > e.date ? e.endDate : e.date)

/**
 * What belongs in "Coming up": anything happening now or in the next `days`
 * days, plus trips up to 90 days out (the countdown is half the fun).
 */
export function upcoming(events: Record<string, HomeEvent>, today: string, days = 14, nowHM?: string): HomeEvent[] {
  return Object.values(events)
    .filter((e) => !e.deleted && lastDay(e) >= today)
    // A timed item from earlier today is over: drop it an hour after it starts.
    .filter((e) => !(nowHM && e.date === today && !e.endDate && e.time && minutes(e.time) + 60 < minutes(nowHM)))
    .filter((e) => {
      const until = daysBetween(today, e.date)
      return until <= days || (e.kind === 'trip' && until <= 90)
    })
    .sort((a, b) => a.date.localeCompare(b.date) || (a.time ?? '99').localeCompare(b.time ?? '99'))
}

/** All future items, for the full list. */
export function allAhead(events: Record<string, HomeEvent>, today: string): HomeEvent[] {
  return Object.values(events)
    .filter((e) => !e.deleted && lastDay(e) >= today)
    .sort((a, b) => a.date.localeCompare(b.date) || (a.time ?? '99').localeCompare(b.time ?? '99'))
}

/** "Today · 9:30 AM", "Tomorrow", "Sat, Dec 12", "In 23 days", "Day 2 of 5". */
export function whenLabel(e: HomeEvent, today: string): { text: string; soon: boolean } {
  const until = daysBetween(today, e.date)
  const time = e.time ? ` · ${formatTime(e.time)}` : ''
  if (until < 0) {
    const total = daysBetween(e.date, lastDay(e)) + 1
    return { text: `Day ${1 - until} of ${total}`, soon: true }
  }
  if (until === 0) return { text: `Today${time}`, soon: true }
  if (until === 1) return { text: `Tomorrow${time}`, soon: true }
  const d = day(e.date).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })
  return { text: `${d}${time}`, soon: false }
}

/** The line under a row that already shows its date: "Tomorrow · 3:30 PM", "Saturday · in 9 days", "Day 2 of 5 · until Fri". */
export function whenDetail(e: HomeEvent, today: string): { text: string; soon: boolean } {
  const until = daysBetween(today, e.date)
  const time = e.time ? ` · ${formatTime(e.time)}` : ''
  const end = lastDay(e)
  const span = end !== e.date ? ` · until ${day(end).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}` : ''
  if (until < 0) return { text: `Day ${1 - until} of ${daysBetween(e.date, end) + 1}${span}`, soon: true }
  if (until === 0) return { text: `Today${time}${span}`, soon: true }
  if (until === 1) return { text: `Tomorrow${time}${span}`, soon: true }
  const weekday = day(e.date).toLocaleDateString(undefined, { weekday: 'long' })
  return { text: `${weekday}${time} · in ${until} days${span}`, soon: false }
}

/** Every item happening on a given day (multi-day items count on each of their days). */
export function onDay(events: HomeEvent[], ymd: string): HomeEvent[] {
  return events.filter((e) => e.date <= ymd && lastDay(e) >= ymd)
}

export const monthParts = (ymd: string) => {
  const d = day(ymd)
  return { month: d.toLocaleDateString(undefined, { month: 'short' }).toUpperCase(), day: d.getDate() }
}

export const eventLine = (e: HomeEvent) => `${e.title}${e.time ? ` at ${formatTime(e.time)}` : ''}`
