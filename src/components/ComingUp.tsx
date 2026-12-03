import { useMemo, useState } from 'react'
import { useAccess } from '../lib/access'
import { allAhead, kindEmoji, KINDS, upcoming, whenLabel } from '../lib/events'
import { store, uid, useStore } from '../lib/store'
import type { EventKind, HomeEvent } from '../shared/model'
import { PrivateSwitch } from './Lists'
import { Lock, Sheet, Switch, todayStr } from './ui'

/** The Today card: the next couple of weeks, at a glance. */
export function ComingUpCard({ emptyPrompt = false }: { emptyPrompt?: boolean }) {
  const map = useStore((s) => s.events)
  const access = useAccess()
  const today = todayStr()
  const d = new Date()
  const nowHM = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  const items = useMemo(() => upcoming(map, today, 14, nowHM), [map, today, nowHM])
  const [all, setAll] = useState(false)
  const [editing, setEditing] = useState<HomeEvent | 'new' | null>(null)
  if (!items.length && !(emptyPrompt && access.manage)) return null
  return (
    <section className="card" aria-label="Coming up">
      <div className="card-head">
        <h2>Coming up</h2>
        <div style={{ display: 'flex', gap: 14 }}>
          {access.manage && (
            <button className="link" onClick={() => setEditing('new')}>
              + Add
            </button>
          )}
          {items.length > 0 && (
            <button className="link" onClick={() => setAll(true)}>
              All
            </button>
          )}
        </div>
      </div>
      {items.length ? (
        <EventRows items={items.slice(0, 5)} today={today} onEdit={access.manage ? setEditing : undefined} />
      ) : (
        <div className="empty">Appointments, practices, a work trip, Grandma’s visit. Add what’s coming so nobody’s surprised.</div>
      )}
      {items.length > 5 && (
        <button className="textlink" style={{ paddingLeft: 0 }} onClick={() => setAll(true)}>
          {items.length - 5} more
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
        const when = whenLabel(e, today)
        return (
          <li key={e.id} className="row event" onClick={() => onEdit?.(e)} style={{ cursor: onEdit ? 'pointer' : undefined }}>
            <span className="meal-emoji" aria-hidden>
              {kindEmoji(e.kind)}
            </span>
            <span className="txt">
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

function AllSheet({ onClose }: { onClose: () => void }) {
  const map = useStore((s) => s.events)
  const access = useAccess()
  const today = todayStr()
  const items = useMemo(() => allAhead(map, today), [map, today])
  const [editing, setEditing] = useState<HomeEvent | 'new' | null>(null)
  // Group by month so a long list stays readable.
  const groups = useMemo(() => {
    const g = new Map<string, HomeEvent[]>()
    for (const e of items) {
      const k = new Date(`${e.date}T12:00:00`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
      g.set(k, [...(g.get(k) ?? []), e])
    }
    return [...g.entries()]
  }, [items])
  if (editing) return <EventEditor event={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />
  return (
    <Sheet title="Coming up" onClose={onClose}>
      {access.manage && (
        <button className="btn block" style={{ marginBottom: 8 }} onClick={() => setEditing('new')}>
          + Add something
        </button>
      )}
      {groups.map(([month, list]) => (
        <div key={month}>
          <div className="eyebrow aisle">{month}</div>
          <EventRows items={list} today={today} onEdit={access.manage ? setEditing : undefined} />
        </div>
      ))}
    </Sheet>
  )
}

function EventEditor({ event, onClose }: { event: HomeEvent | null; onClose: () => void }) {
  const access = useAccess()
  const [title, setTitle] = useState(event?.title ?? '')
  const [kind, setKind] = useState<EventKind>(event?.kind ?? 'appointment')
  const [date, setDate] = useState(event?.date ?? todayStr())
  const [endDate, setEndDate] = useState(event?.endDate ?? '')
  const [time, setTime] = useState(event?.time ?? '')
  const [mine, setMine] = useState(!!event?.ownerOnly)
  const [helpers, setHelpers] = useState(!!event?.forHelpers)
  const multiDay = kind === 'trip' || !!endDate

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
