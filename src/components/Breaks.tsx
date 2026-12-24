import { useState } from 'react'
import { breakNameFor, nextSchoolDay, withBreak, withoutBreak } from '../lib/day'
import { store, uid, useStore } from '../lib/store'
import type { Schedule, SchoolBreak } from '../shared/model'
import { Sheet, todayStr } from './ui'

export const shortDay = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })

/** Add a school break, or change or remove one. Pass `id` to edit. */
export function BreakSheet({ id, start, onSaved, onClose }: { id?: string; start?: Partial<Omit<SchoolBreak, 'id'>>; onSaved?: () => void; onClose: () => void }) {
  const schedule = useStore((s) => s.settings.schedule)
  const [was] = useState(() => schedule?.breaks?.find((b) => b.id === id))
  const [newId] = useState(uid)
  const [from, setFrom] = useState(was?.from ?? start?.from ?? todayStr())
  const [to, setTo] = useState(was?.to ?? start?.to ?? '')
  // Until someone types a name, it follows the time of year.
  const [typed, setTyped] = useState<string | null>(was?.name ?? (start?.name || null))
  const name = typed ?? breakNameFor(from || todayStr())
  const ok = !!from && !!to && to >= from

  const draft: SchoolBreak = { id: was?.id ?? newId, name: name.trim().slice(0, 40) || breakNameFor(from), from, to }
  const back = ok ? nextSchoolDay(withBreak(schedule, draft, todayStr()), to) : undefined

  const save = () => {
    if (!ok) return
    store.updateSettings({ schedule: withBreak(schedule, draft, todayStr()) })
    onSaved?.()
    onClose()
  }

  return (
    <Sheet title={was ? 'Change this break' : 'When are the kids off?'} onClose={onClose}>
      <div className="times">
        <div className="field">
          <label htmlFor="br-f">First day off</label>
          <input id="br-f" className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="br-t">Last day off</label>
          <input id="br-t" className="input" type="date" min={from} value={to} onChange={(e) => setTo(e.target.value)} />
        </div>
      </div>
      <div className="field">
        <label htmlFor="br-n">What to call it</label>
        <input id="br-n" className="input" value={name} onChange={(e) => setTyped(e.target.value)} />
      </div>
      <p className={to && !ok ? 'error' : 'muted'} style={{ margin: '0 0 14px' }} aria-live="polite">
        {to && !ok
          ? 'The last day off has to be on or after the first.'
          : back
            ? `Back to school ${shortDay(back)}. Until then, no drop-off or pickup on Today.`
            : 'Drop-off and pickup leave Today while they’re off, then come back by themselves.'}
      </p>
      <div style={{ display: 'flex', gap: 8 }}>
        {was && (
          <button
            className="btn ghost"
            onClick={() => {
              store.updateSettings({ schedule: withoutBreak(schedule, was.id) })
              onClose()
            }}
          >
            Delete
          </button>
        )}
        <button className="btn block" disabled={!ok} onClick={save}>
          Save
        </button>
      </div>
    </Sheet>
  )
}

/** Breaks still ahead (or on now), under School days in Household. */
export function BreakList({ schedule }: { schedule: Schedule }) {
  const [open, setOpen] = useState<string | 'new' | null>(null)
  const today = todayStr()
  const ahead = (schedule.breaks ?? []).filter((b) => b.to >= today)
  return (
    <>
    <div className="breaks">
      <div className="card-head">
        <h3>School breaks</h3>
        <button className="link" onClick={() => setOpen('new')}>
          + Add
        </button>
      </div>
      {ahead.length ? (
        <ul className="rows">
          {ahead.map((b) => (
            <li key={b.id} className="row">
              <span className="txt">
                {b.name}
                <span className="sub">{b.from === b.to ? shortDay(b.from) : `${shortDay(b.from)} to ${shortDay(b.to)}`}</span>
              </span>
              <button className="row-action" aria-label={`Change ${b.name}`} onClick={() => setOpen(b.id)}>
                Change
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted" style={{ margin: 0, fontSize: 14 }}>
          Winter break, spring break, a long weekend. Add the dates once and the app stops expecting school.
        </p>
      )}
    </div>
    {open && <BreakSheet id={open === 'new' ? undefined : open} onClose={() => setOpen(null)} />}
    </>
  )
}
