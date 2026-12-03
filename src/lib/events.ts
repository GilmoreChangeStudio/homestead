import type { EventKind, HomeEvent } from '../shared/model'
import { formatTime, minutes } from './day'

export const KINDS: { id: EventKind; emoji: string; label: string }[] = [
  { id: 'appointment', emoji: '🩺', label: 'Appointment' },
  { id: 'meeting', emoji: '💼', label: 'Meeting' },
  { id: 'school', emoji: '🎒', label: 'School' },
  { id: 'trip', emoji: '✈️', label: 'Trip' },
  { id: 'birthday', emoji: '🎂', label: 'Birthday' },
  { id: 'other', emoji: '📌', label: 'Other' },
]
export const kindEmoji = (k: EventKind) => KINDS.find((x) => x.id === k)?.emoji ?? '📌'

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
  if (until > 14) return { text: `In ${until} days`, soon: false }
  const d = day(e.date).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })
  return { text: `${d}${time}`, soon: false }
}

export const eventLine = (e: HomeEvent) => `${e.title}${e.time ? ` at ${formatTime(e.time)}` : ''}`
