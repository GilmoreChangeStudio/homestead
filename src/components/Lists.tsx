import { useMemo, useState } from 'react'
import { AISLES } from '../lib/aisles'
import { completion, REPEAT_LABELS } from '../lib/day'
import { live, store, uid, useStore } from '../lib/store'
import type { Grocery, Repeat, Todo } from '../shared/model'
import { addGrocery } from '../lib/groceries'
import { useAccess } from '../lib/access'
import { Dinners } from './Dinners'
import { Check, Lock,  dueLabel, Sheet, Switch, todayStr, tomorrowStr } from './ui'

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

type DueChoice = 'none' | 'today' | 'tomorrow' | 'daily'

function TodoList() {
  const map = useStore((s) => s.todos)
  const [text, setText] = useState('')
  const [due, setDue] = useState<DueChoice>('none')
  const [editing, setEditing] = useState<Todo | null>(null)

  const { open, done } = useMemo(() => {
    const all = live(map)
    const open = all
      .filter((t) => !t.done)
      .sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999') || a.updatedAt - b.updatedAt)
    const done = all.filter((t) => t.done).sort((a, b) => (b.doneAt ?? 0) - (a.doneAt ?? 0))
    return { open, done }
  }, [map])

  const add = () => {
    const title = text.trim()
    if (!title) return
    store.upsert('todos', {
      id: uid(),
      updatedAt: 0,
      title,
      done: false,
      due: due === 'today' || due === 'daily' ? todayStr() : due === 'tomorrow' ? tomorrowStr() : undefined,
      repeat: due === 'daily' ? 'daily' : undefined,
    })
    setText('')
  }

  return (
    <section className="card">
      <form
        className="add"
        onSubmit={(e) => {
          e.preventDefault()
          add()
        }}
      >
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Add a to-do" aria-label="New to-do" />
        <button className="btn" disabled={!text.trim()}>
          Add
        </button>
      </form>
      <div className="pills" role="group" aria-label="When" style={{ margin: '4px 0 8px' }}>
        {(['none', 'today', 'tomorrow', 'daily'] as DueChoice[]).map((d) => (
          <button key={d} aria-pressed={due === d} onClick={() => setDue(d)} className="small">
            {d === 'none' ? 'Anytime' : d === 'today' ? 'Today' : d === 'tomorrow' ? 'Tomorrow' : '↻ Every day'}
          </button>
        ))}
      </div>
      {due === 'daily' && (
        <p className="muted" style={{ fontSize: 13, margin: '0 0 8px' }}>
          Check it off and it comes back tomorrow. Tap any to-do later for weekdays, weekly or monthly.
        </p>
      )}
      {open.length === 0 && <div className="empty">Nothing to do. Enjoy it.</div>}
      <ul className="rows">
        {open.map((t) => (
          <TodoRow key={t.id} t={t} onEdit={() => setEditing(t)} />
        ))}
      </ul>
      {done.length > 0 && (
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
      {editing && <EditTodo todo={editing} onClose={() => setEditing(null)} />}
    </section>
  )
}

function TodoRow({ t, onEdit }: { t: Todo; onEdit: () => void }) {
  const due = dueLabel(t.due)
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
      <button className="x" aria-label={`Delete ${t.title}`} onClick={() => store.remove('todos', t.id)}>
        ×
      </button>
    </li>
  )
}

function EditTodo({ todo, onClose }: { todo: Todo; onClose: () => void }) {
  const [title, setTitle] = useState(todo.title)
  const [due, setDue] = useState(todo.due ?? '')
  const [repeat, setRepeat] = useState<Repeat | undefined>(todo.repeat)
  const access = useAccess()
  const [mine, setMine] = useState(!!todo.ownerOnly)
  const save = () => {
    // A repeating to-do needs a date to repeat from.
    const d = due || (repeat ? todayStr() : '')
    if (title.trim())
      store.update('todos', todo.id, { title: title.trim(), due: d || undefined, repeat, ownerOnly: mine ? access.userId : undefined })
    onClose()
  }
  return (
    <Sheet title="Edit to-do" onClose={onClose}>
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
