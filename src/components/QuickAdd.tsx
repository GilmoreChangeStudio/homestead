import { useEffect, useMemo, useRef, useState } from 'react'
import { store, uid, live, useStore } from '../lib/store'
import { addGrocery } from '../lib/groceries'
import { useAccess } from '../lib/access'
import { formatTime, scheduleOf } from '../lib/day'
import { dinnerLabel, nextDays } from '../lib/meals'
import { BreakSheet } from './Breaks'
import { EventEditor } from './ComingUp'
import { planDinner } from './Dinners'
import { RemindSwitch } from './Remind'
import { todayStr, tomorrowStr } from './ui'

export type Kind = 'todo' | 'grocery' | 'dinner' | 'event' | 'break' | 'note'

const CHOICES: { id: Kind; emoji: string; title: string; what: string }[] = [
  { id: 'todo', emoji: '✅', title: 'To-do', what: 'Something to get done' },
  { id: 'grocery', emoji: '🛒', title: 'Groceries', what: 'Add to the shopping list' },
  { id: 'dinner', emoji: '🍽️', title: 'Dinner', what: 'Plan a night this week' },
  { id: 'event', emoji: '📅', title: 'Coming up', what: 'An appointment, practice or trip' },
  { id: 'break', emoji: '🎒', title: 'School break', what: 'Days the kids are off school' },
  { id: 'note', emoji: '📝', title: 'Note', what: 'Anything you want to remember' },
]

const HEADING: Record<Kind, string> = {
  todo: 'Add a to-do',
  grocery: 'Add groceries',
  dinner: 'Plan a dinner',
  event: 'Add to Coming up',
  break: 'Add a school break',
  note: 'Write a note',
}

/** The + button: a full page that says plainly what you can add, then a simple form for it. */
export function QuickAdd({ onClose, initial }: { onClose: () => void; initial?: Kind }) {
  const access = useAccess()
  const schoolOn = useStore((s) => scheduleOf(s.settings.schedule).enabled)
  const allowed = (k: Kind) =>
    k === 'todo' ? access.todos : k === 'grocery' ? access.groceries : k === 'dinner' ? access.meals && access.manage : k === 'event' ? access.events && access.manage : k === 'break' ? schoolOn && access.manage : access.notes
  const choices = CHOICES.filter((c) => allowed(c.id))
  const [kind, setKind] = useState<Kind | null>(initial && allowed(initial) ? initial : null)
  const [text, setText] = useState('')
  const [saved, setSaved] = useState<string | null>(null)
  const [when, setWhen] = useState<'today' | 'tomorrow' | 'anytime'>('today')
  const [remindAt, setRemindAt] = useState<string | undefined>()
  const today = todayStr()
  const due = when === 'today' ? today : when === 'tomorrow' ? tomorrowStr() : undefined
  const week = useMemo(() => nextDays(new Date(`${today}T12:00:00`), 7), [today])
  const plan = useStore((s) => s.plan)
  const mealsMap = useStore((s) => s.meals)
  const meals = useMemo(() => live(mealsMap).sort((a, b) => Number(!!b.favorite) - Number(!!a.favorite) || a.name.localeCompare(b.name)).slice(0, 8), [mealsMap])
  // Dinner goes on the first night with nothing planned, unless you pick another.
  const [night, setNight] = useState<string | null>(null)
  const firstOpen = week.find((d) => !dinnerLabel(d, plan, mealsMap)) ?? week[0]
  const day = night ?? firstOpen

  // The page lock runs once per open, so a new onClose from the parent mustn't redo it.
  const close = useRef(onClose)
  useEffect(() => {
    close.current = onClose
  }, [onClose])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close.current()
    window.addEventListener('keydown', onKey)
    // Open at the top however far down the page you were, and pin the page behind it so
    // iPhone's keyboard can't scroll the form out of view. Put the page back on close.
    const y = window.scrollY
    const body = document.body.style
    const prev = { overflow: body.overflow, position: body.position, top: body.top, width: body.width }
    window.scrollTo(0, 0)
    Object.assign(body, { overflow: 'hidden', position: 'fixed', top: `-${y}px`, width: '100%' })
    return () => {
      window.removeEventListener('keydown', onKey)
      Object.assign(body, prev)
      window.scrollTo(0, y)
    }
  }, [])

  // Focus the box without letting the browser scroll to it.
  const input = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    if (kind) input.current?.focus({ preventScroll: true })
  }, [kind])

  const pick = (k: Kind) => {
    setKind(k)
    setText('')
    setSaved(null)
  }

  const save = () => {
    const t = text.trim()
    if (!t || !kind) return
    if (kind === 'todo')
      store.upsert('todos', { id: uid(), updatedAt: 0, title: t, done: false, due, remindAt: due && remindAt })
    if (kind === 'grocery')
      for (const name of t.split(/[,\n]/).map((s) => s.trim()).filter(Boolean))
        addGrocery(name)
    if (kind === 'note') store.upsert('notes', { id: uid(), updatedAt: 0, text: t, createdAt: Date.now(), forHelpers: access.helper || undefined })
    if (kind === 'dinner') planDinner(day, { text: t })
    setText('')
    setRemindAt(undefined)
    setSaved(
      kind === 'todo'
        ? `Added for ${when}${due && remindAt ? `, reminder at ${formatTime(remindAt)}` : ''}`
        : kind === 'grocery'
          ? 'On the grocery list'
          : kind === 'dinner'
            ? `${t} on ${nightName(day, week)}`
            : 'Note saved',
    )
  }

  if (kind === 'event') return <EventEditor event={null} onClose={onClose} />

  if (kind === 'break') return <BreakSheet onClose={onClose} />

  return (
    <div className="qa-page" role="dialog" aria-modal="true" aria-label="Quick add">
      <div className="qa-top">
        {kind && choices.length > 1 ? (
          <button className="link" onClick={() => setKind(null)}>
            ‹ All
          </button>
        ) : (
          <span />
        )}
        <button className="qa-close" aria-label="Close" onClick={onClose}>
          ×
        </button>
      </div>

      {!kind ? (
        <>
          <h1 className="page-title">Quick add</h1>
          <p className="muted qa-lead">What do you want to add?</p>
          <ul className="qa-choices">
            {choices.map((c) => (
              <li key={c.id}>
                <button onClick={() => pick(c.id)}>
                  <span className="qa-emoji" aria-hidden>
                    {c.emoji}
                  </span>
                  <span className="qa-txt">
                    <b>{c.title}</b>
                    <span>{c.what}</span>
                  </span>
                  <span className="qa-go" aria-hidden>
                    ›
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <>
          <h1 className="page-title">{HEADING[kind]}</h1>
          {kind === 'todo' && (
            <div className="pills" role="group" aria-label="For when">
              {(['today', 'tomorrow', 'anytime'] as const).map((w) => (
                <button key={w} aria-pressed={when === w} onClick={() => setWhen(w)}>
                  {w[0].toUpperCase() + w.slice(1)}
                </button>
              ))}
            </div>
          )}
          {kind === 'dinner' && (
            <div className="pills scroll-x" role="group" aria-label="Which night">
              {week.map((d) => (
                <button key={d} aria-pressed={day === d} onClick={() => setNight(d)}>
                  {nightName(d, week)}
                  {dinnerLabel(d, plan, mealsMap) && <span aria-label=" (planned)"> ✓</span>}
                </button>
              ))}
            </div>
          )}
          <textarea
            className="input qa-input"
            rows={kind === 'note' ? 6 : 2}
            ref={input}
            value={text}
            onChange={(e) => {
              setText(e.target.value)
              setSaved(null)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && kind !== 'note') {
                e.preventDefault()
                save()
              }
            }}
            placeholder={
              kind === 'todo' ? 'Call the dentist' : kind === 'grocery' ? 'Milk, bananas, diapers' : kind === 'dinner' ? 'Tacos' : 'Anything you want to remember'
            }
            aria-label="What to add"
          />
          {kind === 'todo' && due && <RemindSwitch value={remindAt} onChange={setRemindAt} todo={{ due }} />}
          <div className="qa-actions">
            {saved && <span className="ok">✓ {saved}</span>}
            <button className="btn" style={{ marginLeft: 'auto' }} disabled={!text.trim()} onClick={save}>
              Add
            </button>
          </div>
          {kind === 'grocery' && <p className="muted hint">Add several at once with commas.</p>}
          {kind === 'dinner' && meals.length > 0 && (
            <>
              <div className="eyebrow aisle">Or one of yours</div>
              <div className="chips">
                {meals.map((m) => (
                  <button
                    key={m.id}
                    className="chip"
                    onClick={() => {
                      planDinner(day, { mealId: m.id })
                      setSaved(`${m.name} on ${nightName(day, week)}`)
                    }}
                  >
                    {m.emoji || '🍽️'} {m.name}
                  </button>
                ))}
              </div>
            </>
          )}
          {saved && (
            <button className="btn ghost block" onClick={onClose}>
              Done
            </button>
          )}
        </>
      )}
    </div>
  )
}

const nightName = (d: string, week: string[]) => {
  const i = week.indexOf(d)
  return i === 0 ? 'Tonight' : i === 1 ? 'Tomorrow' : new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { weekday: 'long' })
}
