import { useEffect, useMemo, useState } from 'react'
import { AISLES } from '../lib/aisles'
import { completion, listOf, moveTo, REPEAT_LABELS, TODO_LISTS, type TodoListName } from '../lib/day'
import { live, store, uid, useStore } from '../lib/store'
import type { Grocery, Repeat, Todo } from '../shared/model'
import { addGrocery } from '../lib/groceries'
import { useAccess } from '../lib/access'
import { Dinners } from './Dinners'
import { AssigneePicker, AssigneeTag } from './Assign'
import { useAssignees } from '../lib/people'
import { Check, Lock, dueLabel, Sheet, Switch, todayStr, tomorrowStr, ymd } from './ui'

type ListTab = 'todos' | 'groceries' | 'dinners'

export function Lists({ initial }: { initial?: string }) {
  const access = useAccess()
  const tabs = (['todos', 'groceries', 'dinners'] as ListTab[]).filter((t) => (t === 'todos' ? access.todos : t === 'groceries' ? access.groceries : access.meals))
  const [picked, setTab] = useState<ListTab>((initial as ListTab) || 'todos')
  const tab = tabs.includes(picked) ? picked : tabs[0]
  const todos = useStore((s) => s.todos)
  const groceries = useStore((s) => s.groceries)
  const openTodos = useMemo(() => live(todos).filter((t) => !t.done).length, [todos])
  const openGroceries = useMemo(() => live(groceries).filter((g) => !g.checked && !g.stocked).length, [groceries])
  return (
    <div className="page">
      <h1 className="page-title">Lists</h1>
      {tabs.length > 1 && (
        <div className="tabs-inline" role="group" aria-label="List">
          {access.todos && (
            <button aria-pressed={tab === 'todos'} onClick={() => setTab('todos')}>
              To-do {openTodos > 0 && <span className="count">{openTodos}</span>}
            </button>
          )}
          {access.groceries && (
            <button aria-pressed={tab === 'groceries'} onClick={() => setTab('groceries')}>
              Groceries {openGroceries > 0 && <span className="count">{openGroceries}</span>}
            </button>
          )}
          {access.meals && (
            <button aria-pressed={tab === 'dinners'} onClick={() => setTab('dinners')}>
              Dinners
            </button>
          )}
        </div>
      )}
      {tab === 'todos' ? <TodoList /> : tab === 'groceries' ? <GroceryList /> : tab === 'dinners' ? <Dinners /> : <div className="empty">Nothing shared here yet.</div>}
    </div>
  )
}

type Bucket = 'anytime' | 'today' | 'tomorrow' | 'later' | 'repeats'

/** Which list a to-do belongs in. Overdue ones stay on Today until they're done. */
function bucketOf(t: Todo, today: string, tomorrow: string): Exclude<Bucket, 'repeats'> {
  if (!t.due) return 'anytime'
  if (t.due <= today) return 'today'
  if (t.due === tomorrow) return 'tomorrow'
  return 'later'
}

const BUCKET_LABEL: Record<Bucket, string> = { anytime: 'Anytime', today: 'Today', tomorrow: 'Tomorrow', later: 'Later', repeats: 'Repeats' }
const EMPTY: Record<Bucket, string> = {
  anytime: 'Nothing here. Add things that can happen whenever.',
  today: 'Nothing left for today. Enjoy it.',
  tomorrow: 'Nothing for tomorrow yet.',
  later: 'Nothing scheduled further out.',
  repeats: 'Nothing repeats yet. Add the things that come back, like feeding the fish or trash night.',
}

const MINE_KEY = 'homestead.todos.mine'

function TodoList() {
  const map = useStore((s) => s.todos)
  const access = useAccess()
  const people = useAssignees()
  const [text, setText] = useState('')
  const [bucket, setBucket] = useState<Bucket>('today')
  const [daily, setDaily] = useState(false)
  const [repeatKind, setRepeatKind] = useState<Repeat>('daily')
  const [forWho, setForWho] = useState<string | undefined>()
  const [picking, setPicking] = useState(false)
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
    const groups: Record<Bucket, Todo[]> = { anytime: [], today: [], tomorrow: [], later: [], repeats: [] }
    for (const t of all.filter((t) => !t.done)) {
      const b = bucketOf(t, today, tomorrow)
      // A repeat that's days away lives under Repeats, not Later.
      if (!(b === 'later' && t.repeat)) groups[b].push(t)
    }
    for (const list of Object.values(groups)) list.sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999') || a.updatedAt - b.updatedAt)
    // Every repeating to-do, in the order they next come up. They still show on Today when due.
    groups.repeats = all.filter((t) => t.repeat && !t.done).sort((a, b) => (a.due || '').localeCompare(b.due || '') || a.title.localeCompare(b.title))
    const done = all.filter((t) => t.done).sort((a, b) => (b.doneAt ?? 0) - (a.doneAt ?? 0))
    return { groups, done }
  }, [map, today, tomorrow, mine, access.userId])
  const open = groups[bucket]
  // "Later" only appears when something is actually scheduled past tomorrow.
  const buckets: Bucket[] = ['anytime', 'today', 'tomorrow', 'repeats', ...(groups.later.length || bucket === 'later' ? (['later'] as Bucket[]) : [])]
  // The Repeats badge counts what's still to do today, like the other tabs.
  // Repeats has no count: they already count on Today when they're due, and the room is tight.
  const countOf = (b: Bucket) => (b === 'repeats' ? 0 : groups[b].length)

  const add = () => {
    const title = text.trim()
    if (!title) return
    const repeatDaily = daily && bucket === 'today'
    store.upsert('todos', {
      id: uid(),
      updatedAt: 0,
      title,
      done: false,
      due: bucket === 'today' || bucket === 'repeats' ? today : bucket === 'tomorrow' ? tomorrow : undefined,
      repeat: bucket === 'repeats' ? repeatKind : repeatDaily ? 'daily' : undefined,
      // In "Mine", a new to-do is yours unless you picked someone, so it doesn't vanish.
      assignee: forWho ?? (mine ? access.userId : undefined),
    })
    setText('')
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
      {bucket !== 'later' && (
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
              bucket === 'anytime'
                ? 'Add a to-do for anytime'
                : bucket === 'today'
                  ? 'Add a to-do for today'
                  : bucket === 'repeats'
                    ? 'Add something that repeats'
                    : 'Add a to-do for tomorrow'
            }
            aria-label="New to-do"
          />
          <button className="btn" disabled={!text.trim()}>
            Add
          </button>
        </form>
      )}
      {bucket === 'repeats' && (
        <div className="pills scroll-x" role="group" aria-label="How often" style={{ margin: '4px 0 8px' }}>
          {(Object.keys(REPEAT_LABELS) as Repeat[]).map((r) => (
            <button key={r} aria-pressed={repeatKind === r} onClick={() => setRepeatKind(r)} className="small">
              {REPEAT_LABELS[r]}
            </button>
          ))}
        </div>
      )}
      {bucket !== 'later' && (bucket === 'today' || canAssign) && (
        <div className="pills" style={{ margin: '4px 0 8px' }}>
          {bucket === 'today' && (
            <button aria-pressed={daily} onClick={() => setDaily(!daily)} className="small">
              ↻ Every day
            </button>
          )}
          {canAssign && (
            <button aria-pressed={!!forWho} aria-expanded={picking} onClick={() => setPicking(!picking)} className="small">
              👤 {forLabel ? `For ${forLabel === 'Me' ? 'me' : forLabel}` : 'Assign'}
            </button>
          )}
        </div>
      )}
      {bucket !== 'later' && canAssign && picking && (
        <AssigneePicker
          title=""
          value={forWho}
          onChange={(v) => {
            setForWho(v)
            setPicking(false)
          }}
        />
      )}
      {bucket === 'today' && daily && (
        <p className="muted" style={{ fontSize: 13, margin: '0 0 8px' }}>
          Check it off and it comes back tomorrow. Tap any to-do later for weekdays, weekly or monthly.
        </p>
      )}
      {open.length === 0 && <div className="empty">{mine ? 'Nothing here is assigned to you.' : EMPTY[bucket]}</div>}
      <ul className="rows">
        {open.map((t) => (
          bucket === 'repeats' ? (
            <RepeatRow key={t.id} t={t} today={today} onEdit={() => setEditing(t)} />
          ) : (
            <TodoRow key={t.id} t={t} onEdit={() => setEditing(t)} inBucket={bucket === 'today' || bucket === 'tomorrow'} />
          )
        ))}
      </ul>
      {done.length > 0 && bucket !== 'repeats' && (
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
            setBucket(moved.to)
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
        <span className={`sub${next?.late && !doneToday ? ' late' : ''}`}>
          ↻ {REPEAT_LABELS[t.repeat!]} · {when}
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
        {(due || t.repeat) && !t.done && (
          <span className={`sub${due?.late ? ' late' : ''}`}>
            {[due?.text, t.repeat && `↻ ${REPEAT_LABELS[t.repeat]}`].filter(Boolean).join(' · ')}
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
  prev: Pick<Todo, 'due' | 'repeat' | 'done' | 'doneAt'>
  at: number
}

/** "Moved to Repeats · Show · Undo", for a few seconds after a move. */
function UndoMove({ moved, onDone, onShow }: { moved: Moved; onDone: () => void; onShow: () => void }) {
  const label = TODO_LISTS.find((l) => l.id === moved.to)?.label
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
function MoveTo({ todo, onMove }: { todo: Todo; onMove: (to: TodoListName) => void }) {
  const here = listOf(todo, todayStr(), tomorrowStr())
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
    </div>
  )
}

function EditTodo({ todo, onClose, onMoved }: { todo: Todo; onClose: () => void; onMoved?: (m: Moved) => void }) {
  const [title, setTitle] = useState(todo.title)
  const [due, setDue] = useState(todo.due ?? '')
  const [repeat, setRepeat] = useState<Repeat | undefined>(todo.repeat)
  const access = useAccess()
  const [mine, setMine] = useState(!!todo.ownerOnly)
  const [assignee, setAssignee] = useState<string | undefined>(todo.assignee)
  const save = () => {
    // A repeating to-do needs a date to repeat from.
    const d = due || (repeat ? todayStr() : '')
    // A "Just me" to-do never leaves this phone, so it can only be yours.
    const who = mine && assignee && assignee !== access.userId && !assignee.startsWith('kid:') ? undefined : assignee
    if (title.trim())
      store.update('todos', todo.id, { title: title.trim(), due: d || undefined, repeat, ownerOnly: mine ? access.userId : undefined, assignee: who })
    onClose()
  }
  const move = (to: TodoListName) => {
    const patch = moveTo(todo, to, todayStr(), tomorrowStr())
    store.update('todos', todo.id, { ...patch, ...(title.trim() && title.trim() !== todo.title ? { title: title.trim() } : {}) })
    onMoved?.({ id: todo.id, to, prev: { due: todo.due, repeat: todo.repeat, done: todo.done, doneAt: todo.doneAt }, at: Date.now() })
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
                    {g.name}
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
