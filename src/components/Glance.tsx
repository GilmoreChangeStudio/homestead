import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { live, useStore } from '../lib/store'
import { useAuth, useSyncStatus } from '../lib/sync'
import { useAccess } from '../lib/access'
import { dinnerLabel } from '../lib/meals'
import { upcoming, whenLabel, kindEmoji } from '../lib/events'
import { toUnit, weatherEmoji, type Forecast } from '../lib/weather'
import type { Base, CollectionName, Grocery, HomeEvent, Note, PlanDay, Todo } from '../shared/model'
import { todayStr } from './ui'
import type { Go } from './Today'

// The dashboard at the top of Today: one tile per part of the household,
// each a tap away from its list, and a live line saying what just changed.
// Tiles flash when someone else's change lands.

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

function Tile({ label, emoji, main, sub, onClick, wide, flashKey }: { label: string; emoji: string; main: ReactNode; sub?: ReactNode; onClick?: () => void; wide?: boolean; flashKey: string }) {
  const flash = useFlash(flashKey)
  const cls = `tile${wide ? ' wide' : ''}${flash ? ' flash' : ''}`
  const body = (
    <>
      <span className="tile-label">
        <span aria-hidden>{emoji}</span> {label}
      </span>
      <span className="tile-main">{main}</span>
      {sub && <span className="tile-sub">{sub}</span>}
    </>
  )
  return onClick ? (
    <button className={cls} onClick={onClick}>
      {body}
    </button>
  ) : (
    <div className={cls}>{body}</div>
  )
}

export function Glance({ go, forecast, units }: { go: Go; forecast: Forecast | null; units: 'F' | 'C' }) {
  const access = useAccess()
  const { user } = useAuth()
  const sync = useSyncStatus()
  const family = useStore((s) => s.family)
  const plan = useStore((s) => s.plan)
  const meals = useStore((s) => s.meals)
  const todosMap = useStore((s) => s.todos)
  const groceriesMap = useStore((s) => s.groceries)
  const eventsMap = useStore((s) => s.events)
  const latest = useLatestFromOthers()
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(t)
  }, [])

  const today = todayStr()
  const dinner = dinnerLabel(today, plan, meals)
  const cook = dinner?.cook ? family?.members.find((m) => m.userId === dinner.cook) : undefined
  const cookName = cook ? (cook.userId === user?.id ? 'You’re cooking' : `${cook.name.split(' ')[0]} is cooking`) : undefined
  const todos = live(todosMap).filter((t) => !t.done && (!t.due || t.due <= today))
  const list = live(groceriesMap).filter((g) => !g.checked && !g.stocked)
  const d = new Date(now)
  const nowHM = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  const next = upcoming(eventsMap, today, 14, nowHM)[0]
  const together = (family?.members.length ?? 0) > 1

  return (
    <section className="glance" aria-label="At a glance">
      {together && (
        <div className="live-line" aria-live="polite">
          <span className={`live-dot ${sync === 'offline' || sync === 'error' ? 'off' : ''}`} aria-hidden />
          {sync === 'offline' ? (
            <span>Offline. Changes will sync when you’re back.</span>
          ) : latest ? (
            <span>
              <b>{latest.who}</b> {latest.what} <span className="muted">· {ago(latest.at, now)}</span>
            </span>
          ) : (
            <span>Live with your household</span>
          )}
        </div>
      )}
      <div className="tiles">
        {forecast && (
          <Tile
            label="Now"
            emoji={weatherEmoji(forecast.current.code, forecast.current.isDay)}
            main={`${toUnit(forecast.current.temp, units)}°`}
            sub={`High ${toUnit(forecast.today.hi, units)}° · ${forecast.today.precipProb >= 40 ? `${forecast.today.precipProb}% rain` : `low ${toUnit(forecast.today.lo, units)}°`}`}
            flashKey={String(forecast.fetchedAt)}
          />
        )}
        {access.meals && (
          <Tile
            label="Dinner tonight"
            emoji={dinner?.emoji ?? '🍽️'}
            main={dinner ? dinner.name : 'Not planned'}
            sub={dinner ? (cookName ?? 'Nobody’s claimed it') : 'Tap to pick'}
            onClick={() => go('lists', 'dinners')}
            flashKey={`${dinner?.name}|${dinner?.cook}`}
          />
        )}
        {access.todos && (
          <Tile
            label="To-dos"
            emoji="✅"
            main={todos.length ? `${todos.length} left today` : 'All clear'}
            sub={todos[0]?.title}
            onClick={() => go('lists', 'todos')}
            flashKey={todos.map((t) => t.id).join()}
          />
        )}
        {access.groceries && (
          <Tile
            label="Groceries"
            emoji="🛒"
            main={list.length ? `${list.length} on the list` : 'List is empty'}
            sub={list.length ? list.slice(0, 3).map((g) => g.name).join(', ') : undefined}
            onClick={() => go('lists', 'groceries')}
            flashKey={list.map((g) => g.id).join()}
          />
        )}
        {access.events && next && (
          <Tile
            wide
            label="Next up"
            emoji={kindEmoji(next.kind)}
            main={next.title}
            sub={whenLabel(next, today).text}
            flashKey={`${next.id}|${next.updatedAt}`}
          />
        )}
      </div>
    </section>
  )
}
