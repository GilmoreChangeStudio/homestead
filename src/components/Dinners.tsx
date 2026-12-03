import { useMemo, useState } from 'react'
import { useAccess } from '../lib/access'
import { addGrocery } from '../lib/groceries'
import { dinnerLabel, nextDays, parseIngredients, shoppingFor, STARTER_MEALS, type ShoppingLine } from '../lib/meals'
import { live, store, uid, useStore } from '../lib/store'
import type { Meal } from '../shared/model'
import { Check, Sheet, Switch, todayStr } from './ui'

const EMOJIS = ['🍽️', '🌮', '🍝', '🍗', '🍕', '🥢', '🌶️', '🥪', '🥞', '🍔', '🐟', '🥗', '🍲', '🌯', '🍛', '🥩']

const whenPhrase = (label: string) => (label === 'Tonight' || label === 'Tomorrow' ? label.toLowerCase() : `on ${label}`)

const dayName = (d: string, i: number) =>
  i === 0 ? 'Tonight' : i === 1 ? 'Tomorrow' : new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { weekday: 'long' })

export function Dinners() {
  const plan = useStore((s) => s.plan)
  const mealsMap = useStore((s) => s.meals)
  const groceries = useStore((s) => s.groceries)
  const access = useAccess()
  const [planning, setPlanning] = useState<string | null>(null)
  const [editing, setEditing] = useState<Meal | 'new' | null>(null)
  const [shopping, setShopping] = useState(false)

  const today = todayStr()
  const week = useMemo(() => nextDays(new Date(`${today}T12:00:00`), 7), [today])
  const meals = useMemo(
    () => live(mealsMap).sort((a, b) => Number(!!b.favorite) - Number(!!a.favorite) || a.name.localeCompare(b.name)),
    [mealsMap],
  )
  const toBuy = useMemo(() => shoppingFor(week, plan, mealsMap, groceries).filter((l) => !l.onList), [week, plan, mealsMap, groceries])
  const planned = week.filter((d) => dinnerLabel(d, plan, mealsMap)).length

  const addStarters = () => {
    for (const m of STARTER_MEALS) store.upsert('meals', { ...m, id: uid(), updatedAt: 0 })
  }

  return (
    <>
      <section className="card" aria-label="This week's dinners">
        <div className="card-head">
          <h2>This week</h2>
          <span className="muted">{planned ? `${planned} of 7 planned` : 'Nothing planned yet'}</span>
        </div>
        <ul className="week">
          {week.map((d, i) => {
            const label = dinnerLabel(d, plan, mealsMap)
            return (
              <li key={d}>
                <button className={`day-row${label ? ' set' : ''}`} disabled={!access.manage} onClick={() => setPlanning(d)}>
                  <span className="when">{dayName(d, i)}</span>
                  {label ? (
                    <span className="what">
                      <span aria-hidden>{label.emoji}</span> {label.name}
                    </span>
                  ) : (
                    <span className="what empty-what">{access.manage ? '+ Plan dinner' : 'Not planned'}</span>
                  )}
                </button>
              </li>
            )
          })}
        </ul>
        {access.manage && toBuy.length > 0 && (
          <button className="btn block" style={{ marginTop: 12 }} onClick={() => setShopping(true)}>
            🛒 Add {toBuy.length} ingredient{toBuy.length === 1 ? '' : 's'} to groceries
          </button>
        )}
      </section>

      {access.manage && (
        <section className="card" aria-label="Your dinners">
          <div className="card-head">
            <h2>Your dinners</h2>
            <button className="link" onClick={() => setEditing('new')}>
              + New
            </button>
          </div>
          {meals.length === 0 ? (
            <div>
              <p className="muted" style={{ marginTop: 0 }}>
                Save the dinners your family actually eats, with what you buy for them. Then planning the week takes a minute and the
                grocery list fills itself.
              </p>
              <button className="btn ghost block" onClick={addStarters}>
                Start with 8 weeknight favorites
              </button>
            </div>
          ) : (
            <ul className="rows">
              {meals.map((m) => (
                <li key={m.id} className="row" onClick={() => setEditing(m)} style={{ cursor: 'pointer' }}>
                  <span className="meal-emoji" aria-hidden>
                    {m.emoji || '🍽️'}
                  </span>
                  <span className="txt">
                    {m.name}
                    {m.favorite && <span className="star" aria-label="favorite"> ★</span>}
                    <span className="sub">
                      {m.ingredients.length ? `${m.ingredients.length} ingredient${m.ingredients.length === 1 ? '' : 's'}` : 'No ingredients yet'}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {planning && <PlanSheet date={planning} label={dayName(planning, week.indexOf(planning))} meals={meals} onClose={() => setPlanning(null)} onNew={() => setEditing('new')} />}
      {editing && <MealEditor meal={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
      {shopping && <ShopSheet title="Shopping for this week" lines={toBuy} onClose={() => setShopping(false)} />}
    </>
  )
}

/** Pick dinner for one day, then offer to put its ingredients on the list. */
export function PlanSheet({ date, label, meals, onClose, onNew, initialPick }: { date: string; label: string; meals: Meal[]; onClose: () => void; onNew?: () => void; initialPick?: string }) {
  const plan = useStore((s) => s.plan)
  const mealsMap = useStore((s) => s.meals)
  const groceries = useStore((s) => s.groceries)
  const cur = plan[date] && !plan[date].deleted ? plan[date] : undefined
  const [text, setText] = useState(cur && !cur.mealId ? (cur.text ?? '') : '')
  const [picked, setPicked] = useState<string | null>(initialPick ?? null)

  const choose = (mealId: string) => {
    store.upsert('plan', { id: date, updatedAt: cur?.updatedAt ?? 0, mealId })
    setPicked(mealId)
  }
  const saveText = () => {
    if (text.trim()) store.upsert('plan', { id: date, updatedAt: cur?.updatedAt ?? 0, text: text.trim().slice(0, 80) })
    onClose()
  }

  if (picked) {
    const lines = shoppingFor([date], { [date]: { id: date, updatedAt: 0, mealId: picked } }, mealsMap, groceries)
    const meal = mealsMap[picked]
    if (!lines.some((l) => !l.onList)) {
      return (
        <Sheet title={`${meal.emoji || '🍽️'} ${meal.name} ${whenPhrase(label)}`} onClose={onClose}>
          <p>{lines.length ? 'Everything for it is already on the grocery list.' : 'Planned. Add ingredients to this dinner and next time they’ll go straight on the list.'}</p>
          <button className="btn block" onClick={onClose}>
            Done
          </button>
        </Sheet>
      )
    }
    return <ShopSheet title={`${meal.emoji || '🍽️'} ${meal.name} ${whenPhrase(label)}`} lead="Need any of these?" lines={lines} onClose={onClose} />
  }

  return (
    <Sheet title={`Dinner ${whenPhrase(label)}`} onClose={onClose}>
      {meals.length > 0 && (
        <div className="chips" style={{ marginTop: 0, marginBottom: 14 }}>
          {meals.map((m) => (
            <button key={m.id} className={`chip pick${cur?.mealId === m.id ? ' on' : ''}`} onClick={() => choose(m.id)}>
              {m.emoji || '🍽️'} {m.name}
            </button>
          ))}
        </div>
      )}
      <form
        className="add"
        onSubmit={(e) => {
          e.preventDefault()
          saveText()
        }}
      >
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Or: leftovers, eating out…" aria-label="Something else" />
        <button className="btn" disabled={!text.trim()}>
          Save
        </button>
      </form>
      <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 12 }}>
        {onNew && (
          <button
            className="textlink"
            style={{ paddingLeft: 0 }}
            onClick={() => {
              onClose()
              onNew()
            }}
          >
            + Save a new dinner
          </button>
        )}
        {cur && (
          <button
            className="textlink"
            style={{ color: 'var(--muted)' }}
            onClick={() => {
              store.remove('plan', date)
              onClose()
            }}
          >
            Clear this day
          </button>
        )}
      </div>
    </Sheet>
  )
}

/** Checklist of ingredients; the ones already on the list are shown but not re-added. */
function ShopSheet({ title, lead, lines, onClose }: { title: string; lead?: string; lines: ShoppingLine[]; onClose: () => void }) {
  const [skip, setSkip] = useState<Set<string>>(new Set())
  const need = lines.filter((l) => !l.onList)
  const count = need.filter((l) => !skip.has(l.name)).length
  const toggle = (name: string) =>
    setSkip((s) => {
      const n = new Set(s)
      if (n.has(name)) n.delete(name)
      else n.add(name)
      return n
    })
  return (
    <Sheet title={title} onClose={onClose}>
      <p className="muted" style={{ marginTop: 0 }}>
        {lead ? `${lead} ` : ''}Uncheck anything you already have.
      </p>
      <ul className="rows">
        {need.map((l) => (
          <li key={l.name} className={`row${skip.has(l.name) ? ' done' : ''}`}>
            <Check on={!skip.has(l.name)} label={l.name} onToggle={() => toggle(l.name)} />
            <span className="txt">
              {l.name}
              {l.meals.length > 1 && <span className="sub">{l.meals.join(', ')}</span>}
            </span>
          </li>
        ))}
        {lines
          .filter((l) => l.onList)
          .map((l) => (
            <li key={l.name} className="row done">
              <span className="dot" aria-hidden>
                ✓
              </span>
              <span className="txt">
                {l.name} <span className="sub">already on the list</span>
              </span>
            </li>
          ))}
      </ul>
      <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
        <button className="btn ghost" onClick={onClose}>
          Not now
        </button>
        <button
          className="btn block"
          disabled={!count}
          onClick={() => {
            need.filter((l) => !skip.has(l.name)).forEach((l) => addGrocery(l.name))
            onClose()
          }}
        >
          Add {count} to groceries
        </button>
      </div>
    </Sheet>
  )
}

function MealEditor({ meal, onClose }: { meal: Meal | null; onClose: () => void }) {
  const [name, setName] = useState(meal?.name ?? '')
  const [emoji, setEmoji] = useState(meal?.emoji ?? '🍽️')
  const [ingredients, setIngredients] = useState((meal?.ingredients ?? []).join('\n'))
  const [favorite, setFavorite] = useState(!!meal?.favorite)
  const save = () => {
    if (!name.trim()) return
    const rec = { name: name.trim().slice(0, 60), emoji, ingredients: parseIngredients(ingredients), favorite }
    if (meal) store.update('meals', meal.id, rec)
    else store.upsert('meals', { ...rec, id: uid(), updatedAt: 0 })
    onClose()
  }
  return (
    <Sheet title={meal ? 'Edit dinner' : 'New dinner'} onClose={onClose}>
      <div className="field">
        <label htmlFor="mn">Name</label>
        <input id="mn" className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Taco Tuesday" autoFocus={!meal} />
      </div>
      <div className="emoji-pick" role="group" aria-label="Icon">
        {EMOJIS.map((e) => (
          <button key={e} aria-pressed={emoji === e} onClick={() => setEmoji(e)}>
            {e}
          </button>
        ))}
      </div>
      <div className="field">
        <label htmlFor="mi">What you buy for it</label>
        <textarea
          id="mi"
          className="input"
          rows={5}
          value={ingredients}
          onChange={(e) => setIngredients(e.target.value)}
          placeholder={'Ground beef\nTaco shells\nShredded cheese'}
        />
        <div className="muted" style={{ fontSize: 13, marginTop: 4 }}>
          One per line. Skip pantry basics you always have.
        </div>
      </div>
      <div className="toggle">
        <b>Family favorite</b>
        <Switch on={favorite} onChange={setFavorite} label="Family favorite" />
      </div>
      <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
        {meal && (
          <button
            className="btn ghost"
            onClick={() => {
              store.remove('meals', meal.id)
              onClose()
            }}
          >
            Delete
          </button>
        )}
        <button className="btn block" disabled={!name.trim()} onClick={save}>
          Save
        </button>
      </div>
    </Sheet>
  )
}
