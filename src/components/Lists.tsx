import { useEffect, useMemo, useState } from 'react'
import { AISLES } from '../lib/aisles'
import { completion, dayPill, formatTime, laterDays, listOf, moveTo, nextWeekday, REPEAT_LABELS, repeatLabel, TODO_LISTS, weekdayName, WEEKDAYS_SHORT, type TodoListName } from '../lib/day'
import { live, store, uid, useStore } from '../lib/store'
import type { Grocery, Repeat, Todo } from '../shared/model'
import { addGrocery } from '../lib/groceries'
import { splitItem } from '../lib/ingredients'
import { useAccess } from '../lib/access'
import { PageHead } from './PageHead'
import type { Go } from './Today'
import { defaultRemindAt, RemindDetails, RemindSwitch } from './Remind'
import { AssigneePicker, AssigneeTag } from './Assign'
import { useAssignees } from '../lib/people'
import { Check, Lock, dueLabel, Sheet, Switch, todayStr, tomorrowStr, ymd } from './ui'

type ListTab = 'todos' | 'groceries'

export function Lists({ initial, go }: { initial?: string; go: Go }) {
  const access = useAccess()
  const tabs = (['todos', 'groceries'] as ListTab[]).filter((t) => (t === 'todos' ? access.todos : access.groceries))
  // "todos:upcoming" opens To-do on its Upcoming list.
  const [first, firstSub] = (initial ?? '').split(':')
  const [picked, setTab] = useState<ListTab>((first as ListTab) || 'todos')
  const tab = tabs.includes(picked) ? picked : tabs[0]
  const todos = useStore((s) => s.todos)
  const groceries = useStore((s) => s.groceries)
  const today = todayStr()
  const nowTodos = useMemo(() => live(todos).filter((t) => !t.done && (!t.due || t.due <= today)).length, [todos, today])
  const openGroceries = useMemo(() => live(groceries).filter((g) => !g.checked && !g.stocked).length, [groceries])
  return (
    <div className="page">
      <PageHead title="Lists" go={go} />
      {tabs.length > 1 && (
        <div className="tabs-inline" role="group" aria-label="List">
          <button aria-pressed={tab === 'todos'} onClick={() => setTab('todos')}>
            To-do {nowTodos > 0 && <span className="count">{nowTodos}</span>}
          </button>
          <button aria-pressed={tab === 'groceries'} onClick={() => setTab('groceries')}>
            Groceries {openGroceries > 0 && <span className="count">{openGroceries}</span>}
          </button>
        </div>
      )}
      {tab === 'todos' ? (
        <TodoList initial={firstSub === 'upcoming' || firstSub === 'repeats' ? firstSub : undefined} />
      ) : tab === 'groceries' ? (
        <GroceryList />
      ) : (
        <div className="empty">Nothing shared here yet.</div>
      )}
    </div>
  )
}

/** Now: due today (repeats included) and anytime. Upcoming: dated to-dos after today. Repeats: every repeating to-do. */
type Bucket = 'now' | 'upcoming' | 'repeats'

const BUCKET_LABEL: Record<Bucket, string> = { now: 'Now', upcoming: 'Upcoming', repeats: 'Repeats' }
const EMPTY: Record<Bucket, string> = {
  now: 'Nothing left for today. Enjoy it.',
  upcoming: 'Nothing coming up yet. Pick a day above and add one.',
  repeats: 'Nothing repeats yet. Add the things that come back, like feeding the fish or trash night.',
}

/** Which tab a list from the edit sheet's "Move to" lives under. */
const TAB_OF: Record<TodoListName, Bucket> = { anytime: 'now', today: 'now', tomorrow: 'upcoming', later: 'upcoming', repeats: 'repeats' }

const longDay = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })

const MINE_KEY = 'homestead.todos.mine'

function TodoList({ initial }: { initial?: Bucket }) {
  const map = useStore((s) => s.todos)
  const access = useAccess()
  const people = useAssignees()
  const [text, setText] = useState('')
  const [bucket, setBucket] = useState<Bucket>(initial ?? 'now')
  // Under Now, whether a new to-do is for today or for whenever.
  const [nowWhen, setNowWhen] = useState<'today' | 'anytime'>('today')
  const [repeatKind, setRepeatKind] = useState<Repeat>('daily')
  // Which weekday a weekly repeat lands on (0 = Sunday). Starts on today's.
  const [repeatDow, setRepeatDow] = useState(() => new Date().getDay())
  // The day an Upcoming to-do is for. Empty means tomorrow.
  const [laterDay, setLaterDay] = useState('')
  const [forWho, setForWho] = useState<string | undefined>()
  const [picking, setPicking] = useState(false)
  const [remindAt, setRemindAt] = useState<string | undefined>()
  const [editing, setEditing] = useState<Todo | null>(null)
  const [moved, setMoved] = useState<Moved | null>(null)
  useEffect(() => {
    if (!moved) return
    const t = setTimeout(() => setMoved(null), 6000)
    return () => clearTimeout(t)
  }, [moved])
  const [mineOnly, setMineOnly] = useState(() => {
    try {
      return localStorage.getItem(MINE_KEY) === '1'
    } catch {
      return false
    }
  })
  const today = todayStr()
  const tomorrow = tomorrowStr()
  const canAssign = people.length > 1
  // "Mine" only matters once something is actually assigned to someone.
  const anyAssigned = useMemo(() => live(map).some((t) => t.assignee && !t.done), [map])
  const showMine = canAssign && !!access.userId && (anyAssigned || mineOnly)
  const mine = showMine && mineOnly
  const setMine = (v: boolean) => {
    setMineOnly(v)
    try {
      localStorage.setItem(MINE_KEY, v ? '1' : '0')
    } catch {
      /* private mode */
    }
  }
  const forLabel = people.find((p) => p.id === forWho)?.label

  const { groups, done } = useMemo(() => {
    const all = live(map).filter((t) => !mine || t.assignee === access.userId)
    const open = all.filter((t) => !t.done)
    const byDue = (a: Todo, b: Todo) => (a.due || '9999').localeCompare(b.due || '9999') || a.updatedAt - b.updatedAt
    // A repeat lives under Repeats, and also shows here on the day it's due. Checking it
    // moves it to its next date, so it drops back out of Now until then.
    const today_ = open.filter((t) => t.due && t.due <= today).sort(byDue)
    const anytime = open.filter((t) => !t.due && !t.repeat).sort(byDue)
    const upcoming = open.filter((t) => !t.repeat && t.due && t.due > today).sort(byDue)
    const repeats = open.filter((t) => t.repeat).sort((a, b) => (a.due || '').localeCompare(b.due || '') || a.title.localeCompare(b.title))
    const done = all.filter((t) => t.done).sort((a, b) => (b.doneAt ?? 0) - (a.doneAt ?? 0))
    return { groups: { today: today_, anytime, upcoming, repeats }, done }
  }, [map, today, mine, access.userId])
  const buckets: Bucket[] = ['now', 'upcoming', 'repeats']
  const days = [tomorrow, ...laterDays(today)]
  const pickedDay = laterDay && laterDay >= tomorrow ? laterDay : tomorrow
  const weeklyKind = repeatKind === 'weekly' || repeatKind === 'biweekly'
  // Only Now counts: it's what's on your plate (the same number Today shows).
  const countOf = (b: Bucket) => (b === 'now' ? groups.today.length + groups.anytime.length : 0)
  const shown = bucket === 'now' ? groups.today.length + groups.anytime.length : groups[bucket].length
  // Upcoming, grouped by day.
  const upcomingByDay = useMemo(() => {
    const g = new Map<string, Todo[]>()
    for (const t of groups.upcoming) g.set(t.due!, [...(g.get(t.due!) ?? []), t])
    return [...g.entries()]
  }, [groups.upcoming])

  // The day a new to-do lands on, if any.
  const newDue =
    bucket === 'repeats' ? (weeklyKind ? nextWeekday(today, repeatDow) : today) : bucket === 'upcoming' ? pickedDay : nowWhen === 'today' ? today : undefined
  const newRepeat = bucket === 'repeats' ? repeatKind : undefined
  const add = () => {
    const title = text.trim()
    if (!title) return
    store.upsert('todos', {
      id: uid(),
      updatedAt: 0,
      title,
      done: false,
      due: newDue,
      repeat: newRepeat,
      remindAt: newDue ? remindAt : undefined,
      // In "Mine", a new to-do is yours unless you picked someone, so it doesn't vanish.
      assignee: forWho ?? (mine ? access.userId : undefined),
    })
    setText('')
    setRemindAt(undefined)
  }

  return (
    <section className="card">
      {showMine && (
        <div className="who-filter" role="group" aria-label="Whose to-dos">
          <button aria-pressed={!mine} onClick={() => setMine(false)}>
            Everyone
          </button>
          <button aria-pressed={mine} onClick={() => setMine(true)}>
            👤 Mine
          </button>
        </div>
      )}
      <div className="todo-tabs" role="tablist" aria-label="Which list">
        {buckets.map((b) => (
          <button
            key={b}
            role="tab"
            aria-selected={bucket === b}
            onClick={(e) => {
              setBucket(b)
              e.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' })
            }}
          >
            {BUCKET_LABEL[b]}
            {countOf(b) > 0 && <span className="count">{countOf(b)}</span>}
          </button>
        ))}
      </div>
      {bucket === 'now' && (
        <div className="pills" role="group" aria-label="For when" style={{ margin: '4px 0 8px' }}>
          <button className="small" aria-pressed={nowWhen === 'today'} onClick={() => setNowWhen('today')}>
            Today
          </button>
          <button className="small" aria-pressed={nowWhen === 'anytime'} onClick={() => setNowWhen('anytime')}>
            Anytime
          </button>
        </div>
      )}
      {bucket === 'upcoming' && <DayPicker days={days} value={pickedDay} onChange={setLaterDay} tomorrow={today} />}
      <form
        className="add"
        onSubmit={(e) => {
          e.preventDefault()
          add()
        }}
      >
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={
            bucket === 'now'
              ? nowWhen === 'today'
                ? 'Add a to-do for today'
                : 'Add a to-do for anytime'
              : bucket === 'repeats'
                ? 'Add something that repeats'
                : `Add a to-do for ${pickedDay === tomorrow ? 'tomorrow' : days.includes(pickedDay) ? weekdayName(pickedDay) : dueLabel(pickedDay)?.text}`
          }
          aria-label="New to-do"
        />
        <button className="btn" disabled={!text.trim()}>
          Add
        </button>
      </form>
      {bucket === 'repeats' && (
        <div className="pills scroll-x" role="group" aria-label="How often" style={{ margin: '4px 0 8px' }}>
          {(Object.keys(REPEAT_LABELS) as Repeat[]).map((r) => (
            <button key={r} aria-pressed={repeatKind === r} onClick={() => setRepeatKind(r)} className="small">
              {REPEAT_LABELS[r]}
            </button>
          ))}
        </div>
      )}
      {bucket === 'repeats' && weeklyKind && (
        <div className="weekday-pick" role="group" aria-label="On which day">
          <span className="label">On</span>
          {WEEKDAYS_SHORT.map((d, i) => (
            <button key={d} aria-pressed={repeatDow === i} onClick={() => setRepeatDow(i)} aria-label={`On ${d}`}>
              {d.slice(0, 2)}
            </button>
          ))}
        </div>
      )}
      {(canAssign || newDue) && (
        <div className="pills" style={{ margin: '4px 0 8px' }}>
          {canAssign && (
            <button aria-pressed={!!forWho} aria-expanded={picking} onClick={() => setPicking(!picking)} className="small">
              👤 {forLabel ? `For ${forLabel === 'Me' ? 'me' : forLabel}` : 'Assign'}
            </button>
          )}
          {newDue && (
            <button aria-pressed={!!remindAt} onClick={() => setRemindAt(remindAt ? undefined : defaultRemindAt(newDue))} className="small">
              ⏰ {remindAt ? formatTime(remindAt) : 'Remind'}
            </button>
          )}
        </div>
      )}
      {newDue && remindAt && (
        <RemindDetails value={remindAt} onChange={setRemindAt} todo={{ due: newDue, repeat: newRepeat, assignee: forWho ?? (mine ? access.userId : undefined) }} />
      )}
      {canAssign && picking && (
        <AssigneePicker
          title=""
          value={forWho}
          onChange={(v) => {
            setForWho(v)
            setPicking(false)
          }}
        />
      )}
      {bucket === 'repeats' && groups.repeats.length > 0 && <p className="muted hint">Each one shows up under Now on the day it’s due.</p>}
      {shown === 0 && <div className="empty">{mine ? 'Nothing here is assigned to you.' : EMPTY[bucket]}</div>}
      {bucket === 'now' && (
        <>
          {groups.today.length > 0 && groups.anytime.length > 0 && <div className="eyebrow aisle">Today</div>}
          <ul className="rows">
            {groups.today.map((t) => (
              <TodoRow key={t.id} t={t} onEdit={() => setEditing(t)} inBucket />
            ))}
          </ul>
          {groups.anytime.length > 0 && <div className="eyebrow aisle">Anytime</div>}
          <ul className="rows">
            {groups.anytime.map((t) => (
              <TodoRow key={t.id} t={t} onEdit={() => setEditing(t)} />
            ))}
          </ul>
        </>
      )}
      {bucket === 'upcoming' &&
        upcomingByDay.map(([d, list]) => (
          <div key={d}>
            <div className="eyebrow aisle">{d === tomorrow ? 'Tomorrow' : longDay(d)}</div>
            <ul className="rows">
              {list.map((t) => (
                <TodoRow key={t.id} t={t} onEdit={() => setEditing(t)} inBucket />
              ))}
            </ul>
          </div>
        ))}
      {bucket === 'repeats' && (
        <ul className="rows">
          {groups.repeats.map((t) => (
            <RepeatRow key={t.id} t={t} today={today} onEdit={() => setEditing(t)} />
          ))}
        </ul>
      )}
      {done.length > 0 && bucket === 'now' && (
        <>
          <div className="card-head" style={{ marginTop: 18, marginBottom: 0 }}>
            <span className="eyebrow">Done</span>
            <button className="link" onClick={() => done.forEach((t) => store.remove('todos', t.id))}>
              Clear done
            </button>
          </div>
          <ul className="rows">
            {done.slice(0, 15).map((t) => (
              <TodoRow key={t.id} t={t} onEdit={() => setEditing(t)} />
            ))}
          </ul>
        </>
      )}
      {editing && <EditTodo todo={editing} onClose={() => setEditing(null)} onMoved={setMoved} />}
      {moved && (
        <UndoMove
          moved={moved}
          onDone={() => setMoved(null)}
          onShow={() => {
            setBucket(TAB_OF[moved.to])
            setMoved(null)
          }}
        />
      )}
    </section>
  )
}

/** A repeating to-do: how often, when it's next due, and whether it's done for today. */
function RepeatRow({ t, today, onEdit }: { t: Todo; today: string; onEdit: () => void }) {
  const doneToday = !!t.doneAt && t.due !== undefined && t.due > today && ymd(new Date(t.doneAt)) === today
  const next = dueLabel(t.due)
  const soon = next?.text === 'Today' ? 'Due today' : next?.text === 'Tomorrow' ? 'Tomorrow' : `Next ${next?.text ?? ''}`
  const when = doneToday ? (next?.text === 'Tomorrow' ? '✓ Done today' : `✓ Done today · next ${next?.text ?? ''}`) : next?.late ? 'Overdue' : soon
  return (
    <li className="row">
      <Check
        on={doneToday}
        label={doneToday ? `Done today: ${t.title}` : `Done: ${t.title}`}
        // Already done today: checking again would skip the next one, so it stays checked.
        onToggle={() => !doneToday && store.update('todos', t.id, completion(t, today))}
      />
      <span className="txt" onClick={onEdit} style={{ cursor: 'pointer' }}>
        {t.title}
        {t.ownerOnly && <Lock />}
        <span className={`sub${next?.late && !doneToday ? ' late' : !doneToday && next?.text === 'Today' ? ' soon' : ''}`}>
          ↻ {repeatLabel(t)} · {when}
          {t.remindAt && ` · ⏰ ${formatTime(t.remindAt)}`}
        </span>
      </span>
      <AssigneeTag id={t.assignee} />
      <button className="x" aria-label={`Delete ${t.title}`} onClick={() => store.remove('todos', t.id)}>
        ×
      </button>
    </li>
  )
}

function TodoRow({ t, onEdit, inBucket }: { t: Todo; onEdit: () => void; inBucket?: boolean }) {
  // Inside the Today or Tomorrow list, saying "Today" again is noise; overdue still shows.
  const label = dueLabel(t.due)
  const due = inBucket && !label?.late ? undefined : label
  const bell = t.due && t.remindAt ? `⏰ ${formatTime(t.remindAt)}` : ''
  return (
    <li className={`row${t.done ? ' done' : ''}`}>
      <Check
        on={t.done}
        label={`${t.done ? 'Not done' : 'Done'}: ${t.title}`}
        onToggle={() => store.update('todos', t.id, completion(t, todayStr()))}
      />
      <span className="txt" onClick={onEdit} style={{ cursor: 'pointer' }}>
        {t.title}
        {t.ownerOnly && <Lock />}
        {(due || t.repeat || bell) && !t.done && (
          <span className={`sub${due?.late ? ' late' : ''}`}>
            {[due?.text, bell, t.repeat && `↻ ${repeatLabel(t)}`].filter(Boolean).join(' · ')}
          </span>
        )}
      </span>
      {!t.done && <AssigneeTag id={t.assignee} />}
      <button className="x" aria-label={`Delete ${t.title}`} onClick={() => store.remove('todos', t.id)}>
        ×
      </button>
    </li>
  )
}

interface Moved {
  id: string
  to: TodoListName
  /** Shown instead of the list's name, e.g. "Thu, Dec 18". */
  label?: string
  prev: Pick<Todo, 'due' | 'repeat' | 'remindAt' | 'done' | 'doneAt'>
  at: number
}

/** "Moved to Repeats · Show · Undo", for a few seconds after a move. */
function UndoMove({ moved, onDone, onShow }: { moved: Moved; onDone: () => void; onShow: () => void }) {
  const label = moved.label ?? TODO_LISTS.find((l) => l.id === moved.to)?.label
  return (
    <div className="undo-bar" role="status">
      <span>Moved to {label}</span>
      <button className="link" onClick={onShow}>
        Show
      </button>
      <button
        className="link"
        onClick={() => {
          store.update('todos', moved.id, moved.prev)
          onDone()
        }}
      >
        Undo
      </button>
    </div>
  )
}

/** One tap to move a to-do to another list. */
function MoveTo({ todo, onMove }: { todo: Todo; onMove: (to: TodoListName, day?: string) => void }) {
  const here = listOf(todo, todayStr(), tomorrowStr())
  const days = laterDays(todayStr())
  return (
    <div style={{ marginBottom: 18 }}>
      <div className="label" style={{ marginBottom: 6 }}>
        Move to
      </div>
      <div className="move-to" role="group" aria-label="Move to">
        {TODO_LISTS.map((l) => (
          <button key={l.id} aria-pressed={here === l.id} disabled={here === l.id} onClick={() => onMove(l.id)}>
            <span aria-hidden className="move-emoji">
              {l.emoji}
            </span>
            {l.label}
          </button>
        ))}
      </div>
      <div className="label" style={{ margin: '12px 0 6px' }}>
        Or a later day
      </div>
      <DayPicker days={days} value={here === 'later' && !todo.repeat ? todo.due : undefined} onChange={(d) => onMove('later', d)} tomorrow={tomorrowStr()} />
    </div>
  )
}

/**
 * The next seven days after tomorrow as pills (each weekday once), plus
 * "Other date" for anything further out.
 */
function DayPicker({ days, value, onChange, tomorrow }: { days: string[]; value?: string; onChange: (day: string) => void; tomorrow: string }) {
  const other = !!value && !days.includes(value)
  const [showDate, setShowDate] = useState(other)
  return (
    <>
      <div className="day-pick scroll-x" role="group" aria-label="Which day">
        {days.map((d) => {
          const p = dayPill(d)
          return (
            <button key={d} aria-pressed={value === d} onClick={() => (setShowDate(false), onChange(d))} aria-label={weekdayName(d)}>
              <span className="dp-wd">{p.weekday}</span>
              <span className="dp-d">{p.date}</span>
            </button>
          )
        })}
        <button aria-pressed={other || showDate} onClick={() => setShowDate(!showDate)} aria-label="Other date">
          <span className="dp-wd">Other</span>
          <span className="dp-d" aria-hidden>+</span>
        </button>
      </div>
      {showDate && (
        <input
          className="input"
          type="date"
          aria-label="Pick a date"
          min={tomorrow}
          value={other ? value : ''}
          onChange={(e) => e.target.value && e.target.value > tomorrow && onChange(e.target.value)}
          style={{ marginBottom: 8 }}
        />
      )}
    </>
  )
}

function EditTodo({ todo, onClose, onMoved }: { todo: Todo; onClose: () => void; onMoved?: (m: Moved) => void }) {
  const [title, setTitle] = useState(todo.title)
  const [due, setDue] = useState(todo.due ?? '')
  const [repeat, setRepeat] = useState<Repeat | undefined>(todo.repeat)
  const access = useAccess()
  const [mine, setMine] = useState(!!todo.ownerOnly)
  const [assignee, setAssignee] = useState<string | undefined>(todo.assignee)
  const [remindAt, setRemindAt] = useState<string | undefined>(todo.remindAt)
  const save = () => {
    // A repeating to-do needs a date to repeat from, and a reminder needs a day to go off on.
    const d = due || (repeat || remindAt ? todayStr() : '')
    // A "Just me" to-do never leaves this phone, so it can only be yours.
    const who = mine && assignee && assignee !== access.userId && !assignee.startsWith('kid:') ? undefined : assignee
    if (title.trim())
      store.update('todos', todo.id, { title: title.trim(), due: d || undefined, repeat, remindAt, ownerOnly: mine ? access.userId : undefined, assignee: who })
    onClose()
  }
  const move = (to: TodoListName, day?: string) => {
    const patch = moveTo(todo, to, todayStr(), tomorrowStr(), day)
    store.update('todos', todo.id, { ...patch, ...(title.trim() && title.trim() !== todo.title ? { title: title.trim() } : {}) })
    const label = to === 'later' && patch.due ? new Date(`${patch.due}T12:00:00`).toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' }) : undefined
    onMoved?.({ id: todo.id, to, label, prev: { due: todo.due, repeat: todo.repeat, remindAt: todo.remindAt, done: todo.done, doneAt: todo.doneAt }, at: Date.now() })
    onClose()
  }
  return (
    <Sheet title="Edit to-do" onClose={onClose}>
      <MoveTo todo={todo} onMove={move} />
      <div className="field">
        <label htmlFor="et">To-do</label>
        <input id="et" className="input" value={title} onChange={(e) => setTitle(e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor="ed">Due</label>
        <input id="ed" className="input" type="date" value={due} onChange={(e) => setDue(e.target.value)} />
      </div>
      <div className="label" style={{ marginBottom: 6 }}>
        Repeat
      </div>
      <div className="pills" role="group" aria-label="Repeat" style={{ marginBottom: 16 }}>
        <button aria-pressed={!repeat} onClick={() => setRepeat(undefined)}>
          Never
        </button>
        {(Object.keys(REPEAT_LABELS) as Repeat[]).map((r) => (
          <button key={r} aria-pressed={repeat === r} onClick={() => setRepeat(r)}>
            {REPEAT_LABELS[r]}
          </button>
        ))}
      </div>
      <RemindSwitch
        value={remindAt}
        onChange={setRemindAt}
        todo={{ due: due || todayStr(), repeat, assignee, ownerOnly: mine ? access.userId : undefined }}
      />
      {!mine && <AssigneePicker value={assignee} onChange={setAssignee} />}
      {access.inFamily && (
        <PrivateSwitch on={mine} onChange={setMine} what="to-do" />
      )}
      <div style={{ display: 'flex', gap: 8 }}>
        <button className="btn ghost" onClick={() => (store.remove('todos', todo.id), onClose())}>
          Delete
        </button>
        <button className="btn block" onClick={save}>
          Save
        </button>
      </div>
    </Sheet>
  )
}

function GroceryList() {
  const map = useStore((s) => s.groceries)
  const [text, setText] = useState('')
  const [moving, setMoving] = useState<Grocery | null>(null)

  const { byAisle, checked, usuals } = useMemo(() => {
    const all = live(map).filter((g) => !g.stocked)
    const usuals = live(map)
      .filter((g) => g.staple && (g.stocked || g.checked))
      .sort((a, b) => a.name.localeCompare(b.name))
    const byAisle = new Map<string, Grocery[]>()
    for (const a of AISLES) byAisle.set(a, [])
    for (const g of all.filter((g) => !g.checked).sort((a, b) => a.name.localeCompare(b.name))) {
      ;(byAisle.get(g.aisle) ?? byAisle.get('Other')!).push(g)
    }
    return { byAisle, checked: all.filter((g) => g.checked).sort((a, b) => b.updatedAt - a.updatedAt), usuals }
  }, [map])

  const add = () => {
    // Allow "milk, eggs, bread" in one go.
    const names = text
      .split(/[,\n]/)
      .map((s) => s.trim())
      .filter(Boolean)
    for (const name of names) addGrocery(name)
    setText('')
  }

  const empty = [...byAisle.values()].every((l) => !l.length)

  return (
    <section className="card">
      <form
        className="add"
        onSubmit={(e) => {
          e.preventDefault()
          add()
        }}
      >
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Milk, eggs, bread…" aria-label="Add groceries" />
        <button className="btn" disabled={!text.trim()}>
          Add
        </button>
      </form>
      {usuals.length > 0 && (
        <div className="usuals">
          <div className="eyebrow">Your usuals · tap to add</div>
          <div className="chips">
            {usuals.map((g) => (
              <button key={g.id} className="chip" onClick={() => store.update('groceries', g.id, { stocked: false, checked: false })}>
                + {g.name}
              </button>
            ))}
          </div>
        </div>
      )}
      {empty && <div className="empty">The list is empty. Add a few things, separated by commas.</div>}
      {[...byAisle.entries()]
        .filter(([, items]) => items.length)
        .map(([aisle, items]) => (
          <div key={aisle}>
            <div className="eyebrow aisle">{aisle}</div>
            <ul className="rows">
              {items.map((g) => (
                <li key={g.id} className="row">
                  <Check on={false} label={`Got ${g.name}`} onToggle={() => store.update('groceries', g.id, { checked: true })} />
                  <span className="txt" onClick={() => setMoving(g)} style={{ cursor: 'pointer' }}>
                    {splitItem(g.name).name}
                    {splitItem(g.name).amount && <span className="muted amount"> {splitItem(g.name).amount}</span>}
                    {g.staple && <span className="star" aria-label="usual"> ★</span>}
                  </span>
                  <button className="x" aria-label={`Delete ${g.name}`} onClick={() => store.remove('groceries', g.id)}>
                    ×
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ))}
      {checked.length > 0 && (
        <>
          <div className="card-head" style={{ marginTop: 18, marginBottom: 0 }}>
            <span className="eyebrow">In the cart</span>
            <button
              className="link"
              onClick={() =>
                checked.forEach((g) => (g.staple ? store.update('groceries', g.id, { stocked: true, checked: false }) : store.remove('groceries', g.id)))
              }
            >
              Clear
            </button>
          </div>
          <ul className="rows">
            {checked.map((g) => (
              <li key={g.id} className="row done">
                <Check on label={`Put back ${g.name}`} onToggle={() => store.update('groceries', g.id, { checked: false })} />
                <span className="txt">{g.name}</span>
              </li>
            ))}
          </ul>
        </>
      )}
      {moving && (
        <Sheet title={moving.name} onClose={() => setMoving(null)}>
          <div className="toggle" style={{ paddingTop: 0 }}>
            <div>
              <b>One of our usuals</b>
              <div className="muted" style={{ fontSize: 14 }}>
                After you buy it, it waits under “Your usuals” for one-tap re-adding.
              </div>
            </div>
            <Switch
              on={!!moving.staple}
              label="One of our usuals"
              onChange={(v) => {
                store.update('groceries', moving.id, { staple: v })
                setMoving({ ...moving, staple: v })
              }}
            />
          </div>
          <div className="label" style={{ margin: '8px 0' }}>
            Move to aisle
          </div>
          <div className="pills">
            {AISLES.map((a) => (
              <button
                key={a}
                aria-pressed={moving.aisle === a}
                onClick={() => {
                  store.update('groceries', moving.id, { aisle: a })
                  setMoving(null)
                }}
              >
                {a}
              </button>
            ))}
          </div>
        </Sheet>
      )}
    </section>
  )
}

export function PrivateSwitch({ on, onChange, what }: { on: boolean; onChange: (v: boolean) => void; what: string }) {
  return (
    <div className="toggle" style={{ marginBottom: 12 }}>
      <div>
        <b>
          <Lock /> Just me
        </b>
        <div className="muted" style={{ fontSize: 14 }}>
          Only you see this {what}. It’s never sent to anyone else’s phone.
        </div>
      </div>
      <Switch on={on} onChange={onChange} label="Just me" />
    </div>
  )
}
