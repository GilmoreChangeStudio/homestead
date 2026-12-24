import { useMemo, useState } from 'react'
import { useAccess } from '../lib/access'
import { allAhead, breakIdOf, kindEmoji, KINDS, monthParts, onDay, upcoming, whenDetail, withBreaks } from '../lib/events'
import { scheduleOf } from '../lib/day'
import { store, uid, useStore } from '../lib/store'
import type { EventKind, HomeEvent } from '../shared/model'
import { BreakSheet } from './Breaks'
import { PrivateSwitch } from './Lists'
import { Lock, Sheet, Switch, todayStr } from './ui'

/** Everything on the calendar: the household's items and its school breaks. */
export function useCalendar() {
  const events = useStore((s) => s.events)
  const schedule = useStore((s) => s.settings.schedule)
  return useMemo(() => withBreaks(events, schedule), [events, schedule])
}

/** The Today card: the next couple of weeks, at a glance. */
export function ComingUpCard({
  emptyPrompt = false,
  limit = 5,
  after,
  title = 'Coming up',
}: {
  emptyPrompt?: boolean
  limit?: number
  /** Only what starts after this day (Plan already shows the week above it). */
  after?: string
  title?: string
}) {
  const map = useCalendar()
  const access = useAccess()
  const today = todayStr()
  const d = new Date()
  const nowHM = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  // Today already names a break while it's on, so it doesn't hold a spot here for two weeks.
  const items = useMemo(
    () => (after ? allAhead(map, today).filter((e) => e.date > after) : upcoming(map, today, 14, nowHM).filter((e) => !(breakIdOf(e) && e.date <= today))),
    [map, today, nowHM, after],
  )
  const [all, setAll] = useState(false)
  const [editing, setEditing] = useState<HomeEvent | 'new' | null>(null)
  if (!items.length && !(emptyPrompt && access.manage)) return null
  return (
    <section className="card" aria-label={title}>
      <div className="card-head">
        <h2>{title}</h2>
        <div style={{ display: 'flex', gap: 14 }}>
          {access.manage && (
            <button className="link" onClick={() => setEditing('new')}>
              + Add
            </button>
          )}
          {(items.length > 0 || after) && (
            <button className="link" onClick={() => setAll(true)}>
              See all
            </button>
          )}
        </div>
      </div>
      {items.length ? (
        <EventRows items={items.slice(0, limit)} today={today} onEdit={access.manage ? setEditing : undefined} />
      ) : (
        <div className="empty">
          {after ? 'Nothing on the calendar past this week yet.' : 'Appointments, practices, a work trip, Grandma’s visit. Add what’s coming so nobody’s surprised.'}
        </div>
      )}
      {items.length > limit && (
        <button className="more" onClick={() => setAll(true)}>
          {items.length - limit} more coming up
        </button>
      )}
      {all && <AllSheet onClose={() => setAll(false)} />}
      {editing && <EventEditor event={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </section>
  )
}

function EventRows({ items, today, onEdit }: { items: HomeEvent[]; today: string; onEdit?: (e: HomeEvent) => void }) {
  return (
    <ul className="rows">
      {items.map((e) => {
        const when = whenDetail(e, today)
        const { month, day } = monthParts(e.date)
        return (
          <li key={e.id} className="row event" onClick={() => onEdit?.(e)} style={{ cursor: onEdit ? 'pointer' : undefined }}>
            <span className={`date-block${when.soon ? ' soon' : ''}`} aria-hidden>
              <b>{month}</b>
              <span>{day}</span>
            </span>
            <span className="txt">
              <span aria-hidden>{kindEmoji(e.kind)} </span>
              {e.title}
              {e.ownerOnly && <Lock />}
              <span className={`sub${when.soon ? ' soon' : ''}`}>{when.text}</span>
            </span>
          </li>
        )
      })}
    </ul>
  )
}

const WEEKDAYS = ['S', 'M', 'T', 'W', 'T', 'F', 'S']
const pad = (n: number) => String(n).padStart(2, '0')
const ymdOf = (y: number, m: number, d: number) => `${y}-${pad(m + 1)}-${pad(d)}`

/** A month at a glance: dots on days with something on, tap a day to see it. */
function MonthCalendar({ events, today, selected, onSelect }: { events: HomeEvent[]; today: string; selected: string | null; onSelect: (d: string | null) => void }) {
  const [y0, m0] = today.split('-').map(Number)
  const [view, setView] = useState({ y: y0, m: m0 - 1 })
  const first = new Date(view.y, view.m, 1)
  const daysIn = new Date(view.y, view.m + 1, 0).getDate()
  const cells: (number | null)[] = [...Array(first.getDay()).fill(null), ...Array.from({ length: daysIn }, (_, i) => i + 1)]
  const shift = (n: number) => {
    const d = new Date(view.y, view.m + n, 1)
    setView({ y: d.getFullYear(), m: d.getMonth() })
  }
  const title = first.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
  const atStart = view.y === y0 && view.m === m0 - 1
  return (
    <div className="cal">
      <div className="cal-head">
        <button className="cal-nav" aria-label="Previous month" disabled={atStart} onClick={() => shift(-1)}>
          ‹
        </button>
        <b>{title}</b>
        <button className="cal-nav" aria-label="Next month" onClick={() => shift(1)}>
          ›
        </button>
      </div>
      <div className="cal-grid" role="grid" aria-label={title}>
        {WEEKDAYS.map((w, i) => (
          <span key={`w${i}`} className="cal-wd" aria-hidden>
            {w}
          </span>
        ))}
        {cells.map((d, i) => {
          if (!d) return <span key={`e${i}`} />
          const ymd = ymdOf(view.y, view.m, d)
          const n = onDay(events, ymd).length
          const past = ymd < today
          const label = `${new Date(view.y, view.m, d).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}${n ? `, ${n} thing${n > 1 ? 's' : ''}` : ''}`
          return (
            <button
              key={ymd}
              className={`cal-day${ymd === today ? ' today' : ''}${ymd === selected ? ' sel' : ''}${past ? ' past' : ''}`}
              aria-label={label}
              aria-pressed={ymd === selected}
              disabled={past}
              onClick={() => onSelect(ymd === selected ? null : ymd)}
            >
              {d}
              {n > 0 && <i className="cal-dot" aria-hidden />}
            </button>
          )
        })}
      </div>
    </div>
  )
}

function AllSheet({ onClose }: { onClose: () => void }) {
  const map = useCalendar()
  const access = useAccess()
  const today = todayStr()
  const items = useMemo(() => allAhead(map, today), [map, today])
  const [editing, setEditing] = useState<HomeEvent | 'new' | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const shown = selected ? onDay(items, selected) : items
  // Group by month so a long list stays readable.
  const groups = useMemo(() => {
    const g = new Map<string, HomeEvent[]>()
    for (const e of shown) {
      const k = new Date(`${e.date}T12:00:00`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
      g.set(k, [...(g.get(k) ?? []), e])
    }
    return [...g.entries()]
  }, [shown])
  if (editing) return <EventEditor event={editing === 'new' ? null : editing} initialDate={selected ?? undefined} onClose={() => setEditing(null)} />
  const selectedLabel = selected && new Date(`${selected}T12:00:00`).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })
  return (
    <Sheet title="Coming up" onClose={onClose}>
      <MonthCalendar events={items} today={today} selected={selected} onSelect={setSelected} />
      {access.manage && (
        <button className="btn block" style={{ margin: '12px 0 8px' }} onClick={() => setEditing('new')}>
          {selected ? `+ Add on ${new Date(`${selected}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}` : '+ Add something'}
        </button>
      )}
      {selected && (
        <div className="card-head" style={{ marginBottom: 0 }}>
          <span className="eyebrow">{selectedLabel}</span>
          <button className="link" onClick={() => setSelected(null)}>
            Show all
          </button>
        </div>
      )}
      {selected && !shown.length && <div className="empty">Nothing on this day.</div>}
      {groups.map(([month, list]) => (
        <div key={month}>
          {!selected && <div className="eyebrow aisle">{month}</div>}
          <EventRows items={list} today={today} onEdit={access.manage ? setEditing : undefined} />
        </div>
      ))}
    </Sheet>
  )
}

export function EventEditor({ event, onClose, initialDate }: { event: HomeEvent | null; onClose: () => void; initialDate?: string }) {
  const access = useAccess()
  const [title, setTitle] = useState(event?.title ?? '')
  const [kind, setKind] = useState<EventKind>(event?.kind ?? 'appointment')
  const [date, setDate] = useState(event?.date ?? initialDate ?? todayStr())
  const [endDate, setEndDate] = useState(event?.endDate ?? '')
  const [time, setTime] = useState(event?.time ?? '')
  const [mine, setMine] = useState(!!event?.ownerOnly)
  const [helpers, setHelpers] = useState(!!event?.forHelpers)
  const multiDay = kind === 'trip' || !!endDate
  const schoolOn = useStore((s) => scheduleOf(s.settings.schedule).enabled)
  const [asBreak, setAsBreak] = useState(false)

  const save = () => {
    if (!title.trim() || !date) return
    const rec = {
      title: title.trim().slice(0, 80),
      kind,
      date,
      endDate: multiDay && endDate > date ? endDate : undefined,
      time: kind === 'trip' ? undefined : time || undefined,
      ownerOnly: access.inFamily && mine ? access.userId : undefined,
      forHelpers: !mine && helpers ? true : undefined,
    }
    if (event) store.update('events', event.id, rec)
    else store.upsert('events', { ...rec, id: uid(), updatedAt: 0 })
    onClose()
  }

  if (event && breakIdOf(event)) return <BreakSheet id={breakIdOf(event)} onClose={onClose} />
  if (asBreak)
    return (
      <BreakSheet
        start={{ name: title.trim(), from: date, to: endDate > date ? endDate : undefined }}
        onSaved={event ? () => store.remove('events', event.id) : undefined}
        onClose={onClose}
      />
    )

  return (
    <Sheet title={event ? 'Edit' : 'What’s coming up?'} onClose={onClose}>
      <div className="field">
        <label htmlFor="ev-t">What</label>
        <input
          id="ev-t"
          className="input"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder={kind === 'trip' ? 'Beach trip' : kind === 'meeting' ? 'Parent-teacher conference' : 'Dentist for Mia'}
          autoFocus={!event}
        />
      </div>
      <div className="pills" role="group" aria-label="Kind" style={{ marginBottom: 14 }}>
        {KINDS.map((k) => (
          <button key={k.id} aria-pressed={kind === k.id} onClick={() => setKind(k.id)}>
            {k.emoji} {k.label}
          </button>
        ))}
      </div>
      <div className="times">
        <div className="field">
          <label htmlFor="ev-d">{multiDay ? 'From' : 'Date'}</label>
          <input id="ev-d" className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
        {kind === 'trip' ? (
          <div className="field">
            <label htmlFor="ev-e">Until</label>
            <input id="ev-e" className="input" type="date" min={date} value={endDate} onChange={(e) => setEndDate(e.target.value)} />
          </div>
        ) : (
          <div className="field">
            <label htmlFor="ev-h">Time (optional)</label>
            <input id="ev-h" className="input" type="time" value={time} onChange={(e) => setTime(e.target.value)} />
          </div>
        )}
      </div>
      {kind === 'school' && schoolOn && !mine && (
        <button className="textlink" style={{ display: 'block', margin: '0 0 14px' }} onClick={() => setAsBreak(true)}>
          Kids off school? Make it a school break ›
        </button>
      )}
      {access.inFamily && (
        <>
          <PrivateSwitch
            on={mine}
            onChange={(v) => {
              setMine(v)
              if (v) setHelpers(false)
            }}
            what="item"
          />
          {access.hasHelpers && !mine && (
            <div className="toggle" style={{ marginBottom: 12 }}>
              <div>
                <b>Share with helpers</b>
                <div className="muted" style={{ fontSize: 14 }}>
                  Handy for “Gran has pickup Thursday” or a trip the sitter should know about.
                </div>
              </div>
              <Switch on={helpers} onChange={setHelpers} label="Share with helpers" />
            </div>
          )}
        </>
      )}
      <div style={{ display: 'flex', gap: 8 }}>
        {event && (
          <button
            className="btn ghost"
            onClick={() => {
              store.remove('events', event.id)
              onClose()
            }}
          >
            Delete
          </button>
        )}
        <button className="btn block" disabled={!title.trim() || !date} onClick={save}>
          Save
        </button>
      </div>
    </Sheet>
  )
}
