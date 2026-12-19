import { useEffect, useMemo, useRef, useState } from 'react'
import { useStore } from '../lib/store'
import { useAuth } from '../lib/sync'
import { dinnerLabel } from '../lib/meals'
import type { Base, CollectionName, Grocery, HomeEvent, Note, PlanDay, Todo } from '../shared/model'

// Live helpers for Today: who changed what last, and a flash when a number changes.

const WATCHED: CollectionName[] = ['groceries', 'todos', 'plan', 'events', 'notes']

export function ago(ms: number, now: number) {
  const m = Math.max(0, Math.round((now - ms) / 60000))
  if (m < 1) return 'just now'
  if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60)
  if (h < 24) return `${h} hr ago`
  return 'yesterday'
}

/** The most recent change someone else made, in a few words. */
export function useLatestFromOthers() {
  const s = useStore((x) => x)
  const { user } = useAuth()
  return useMemo(() => {
    let best: { c: CollectionName; item: Base } | null = null
    for (const c of WATCHED) {
      for (const item of Object.values(s[c] as Record<string, Base>)) {
        if (!item.by || item.by === user?.id || item.deleted) continue
        if (!best || item.updatedAt > best.item.updatedAt) best = { c, item }
      }
    }
    if (!best) return null
    const who = s.family?.members.find((m) => m.userId === best!.item.by)?.name.split(' ')[0]
    if (!who) return null
    const { c, item } = best
    let what = ''
    if (c === 'groceries') {
      const g = item as Grocery
      what = g.checked ? `picked up ${g.name}` : `added ${g.name} to groceries`
    } else if (c === 'todos') {
      const t = item as Todo
      what = t.done ? `finished “${t.title}”` : `added “${t.title}”`
    } else if (c === 'plan') {
      const d = dinnerLabel(item.id, s.plan as Record<string, PlanDay>, s.meals)
      what = d ? `planned ${d.name}` : 'changed the dinner plan'
    } else if (c === 'events') what = `added ${(item as HomeEvent).title} to Coming up`
    else what = `left a note: “${(item as Note).text.split('\n')[0].slice(0, 40)}”`
    return { who, what, at: item.updatedAt }
  }, [s, user])
}

// Changes in the first moments after opening are just the app catching up, not news.
const openedAt = Date.now()
const SETTLE = 4000

/** Adds a short flash when `value` changes while you're looking. */
export function useFlash(value: string) {
  const prev = useRef(value)
  const [on, setOn] = useState(false)
  useEffect(() => {
    if (prev.current === value) return
    prev.current = value
    if (Date.now() - openedAt < SETTLE || document.visibilityState !== 'visible') return
    setOn(true)
    const t = setTimeout(() => setOn(false), 1600)
    return () => clearTimeout(t)
  }, [value])
  return on
}
