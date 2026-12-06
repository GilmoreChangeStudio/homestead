import { useEffect, useMemo, useRef, useState } from 'react'
import { useAccess } from '../lib/access'
import { addGrocery } from '../lib/groceries'
import { dinnerLabel, movedDinner, nextDays, parseIngredients, safeUrl, shoppingFor, siteName, STARTER_MEALS, type ShoppingLine } from '../lib/meals'
import { roleOf } from '../shared/access'
import type { PointerEvent as ReactPointerEvent, ReactNode } from 'react'
import { live, store, uid, useStore } from '../lib/store'
import type { Meal, PlanDay } from '../shared/model'
import { IDEA_TAGS, moodFor, notLately, suggestIdeas, type Idea, type IdeaTag } from '../lib/ideas'
import { useForecast } from '../lib/useForecast'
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

  const [moved, setMoved] = useState<{ text: string; undo: PlanDay[] } | null>(null)
  useEffect(() => {
    if (!moved) return
    const t = setTimeout(() => setMoved(null), 6000)
    return () => clearTimeout(t)
  }, [moved])
  const drag = useDayDrag((from, to) => {
    const before = store.get().plan
    const label = dinnerLabel(from, before, mealsMap)
    const swapWith = dinnerLabel(to, before, mealsMap)
    if (!moveDinner(from, to)) return
    const when = whenPhrase(dayName(to, week.indexOf(to)))
    setMoved({
      text: swapWith ? `Swapped ${label?.name} and ${swapWith.name}` : `Moved ${label?.name} to ${when}`,
      undo: [from, to].map((d) => (before[d] ? { ...before[d] } : { id: d, updatedAt: 0, deleted: true })),
    })
  })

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
                <button
                  className={`day-row${label ? ' set' : ''}${drag.from === d ? ' lifted' : ''}${drag.over === d && drag.from !== d ? ' drop' : ''}`}
                  data-day={d}
                  disabled={!access.manage}
                  onPointerDown={label && access.manage ? (e) => drag.start(e, d) : undefined}
                  onContextMenu={(e) => label && access.manage && e.preventDefault()}
                  onClick={() => !drag.justDropped() && setPlanning(d)}
                >
                  <span className="when">{dayName(d, i)}</span>
                  {label ? (
                    <span className="what">
                      <span aria-hidden>{label.emoji}</span> {label.name}
                    </span>
                  ) : (
                    <span className="what empty-what">{access.manage ? '+ Plan dinner' : 'Not planned'}</span>
                  )}
                  {plan[d]?.cook && !plan[d].deleted && <CookTag userId={plan[d].cook!} />}
                </button>
              </li>
            )
          })}
        </ul>
        {access.manage && planned > 0 && !moved && <p className="drag-hint">Hold a dinner and drag it to move it to another day.</p>}
        {moved && (
          <div className="moved-toast" role="status">
            <span>{moved.text}</span>
            <button
              className="link"
              onClick={() => {
                for (const p of moved.undo) store.upsert('plan', { ...p, updatedAt: store.get().plan[p.id]?.updatedAt ?? 0 })
                setMoved(null)
              }}
            >
              Undo
            </button>
          </div>
        )}
        {drag.from && drag.pos && (
          <div className="drag-ghost" style={{ left: drag.pos.x, top: drag.pos.y }} aria-hidden>
            {dinnerLabel(drag.from, plan, mealsMap)?.emoji} {dinnerLabel(drag.from, plan, mealsMap)?.name}
          </div>
        )}
        {access.manage && toBuy.length > 0 && (
          <button className="btn block" style={{ marginTop: 12 }} onClick={() => setShopping(true)}>
            🛒 Add {toBuy.length} ingredient{toBuy.length === 1 ? '' : 's'} to groceries
          </button>
        )}
      </section>

      {access.manage && <IdeasCard week={week} />}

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
                    {safeUrl(m.recipeUrl) && <span aria-label="has recipe link"> 📖</span>}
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
    planDinner(date, { mealId })
    setPicked(mealId)
  }
  const [seed] = useState(() => Date.now() % 1000)
  const ideas = useMemo(() => suggestIdeas({ mood: 'mild', saved: meals.map((m) => m.name), seed, count: 4 }), [meals, seed])
  const saveText = () => {
    if (text.trim()) planDinner(date, { text: text.trim().slice(0, 80) })
    onClose()
  }

  if (picked) {
    const lines = shoppingFor([date], { [date]: { id: date, updatedAt: 0, mealId: picked } }, mealsMap, groceries)
    const meal = mealsMap[picked]
    if (!lines.some((l) => !l.onList)) {
      return (
        <Sheet title={`${meal.emoji || '🍽️'} ${meal.name} ${whenPhrase(label)}`} onClose={onClose}>
          <CookPicker date={date} />
          <p>{lines.length ? 'Everything for it is already on the grocery list.' : 'Planned. Add ingredients to this dinner and next time they’ll go straight on the list.'}</p>
          <button className="btn block" onClick={onClose}>
            Done
          </button>
        </Sheet>
      )
    }
    return (
      <ShopSheet
        title={`${meal.emoji || '🍽️'} ${meal.name} ${whenPhrase(label)}`}
        top={<CookPicker date={date} />}
        lead="Need any of these?"
        lines={lines}
        onClose={onClose}
      />
    )
  }

  return (
    <Sheet title={`Dinner ${whenPhrase(label)}`} onClose={onClose}>
      <CookPicker date={date} />
      {cur?.mealId && safeUrl(mealsMap[cur.mealId]?.recipeUrl) && (
        <a className="recipe-link" href={safeUrl(mealsMap[cur.mealId].recipeUrl)} target="_blank" rel="noopener noreferrer">
          📖 Open the {mealsMap[cur.mealId].name} recipe <span className="muted">· {siteName(safeUrl(mealsMap[cur.mealId].recipeUrl)!)}</span>
        </a>
      )}
      {meals.length > 0 && (
        <div className="chips" style={{ marginTop: 0, marginBottom: 14 }}>
          {meals.map((m) => (
            <button key={m.id} className={`chip pick${cur?.mealId === m.id ? ' on' : ''}`} onClick={() => choose(m.id)}>
              {m.emoji || '🍽️'} {m.name}
            </button>
          ))}
        </div>
      )}
      {ideas.length > 0 && (
        <>
          <div className="eyebrow" style={{ marginBottom: 6 }}>
            Or try something new
          </div>
          <div className="chips" style={{ marginTop: 0, marginBottom: 14 }}>
            {ideas.map((i) => (
              <button key={i.name} className="chip pick idea-chip" onClick={() => choose(saveIdea(i))}>
                {i.emoji} {i.name}
              </button>
            ))}
          </div>
        </>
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
      {cur && (cur.mealId || cur.text) && <MoveTo date={date} onMoved={onClose} />}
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

/** The tap version of dragging: send this day's dinner to another night this week. */
function MoveTo({ date, onMoved }: { date: string; onMoved: () => void }) {
  const plan = useStore((s) => s.plan)
  const mealsMap = useStore((s) => s.meals)
  const today = todayStr()
  const week = useMemo(() => nextDays(new Date(`${today}T12:00:00`), 7), [today])
  if (!week.includes(date)) return null
  return (
    <div style={{ marginTop: 14 }}>
      <div className="eyebrow" style={{ marginBottom: 6 }}>
        Move to another day
      </div>
      <div className="pills scroll-x" role="group" aria-label="Move to">
        {week
          .filter((d) => d !== date)
          .map((d) => {
            const taken = dinnerLabel(d, plan, mealsMap)
            const name = dayName(d, week.indexOf(d))
            return (
              <button
                key={d}
                className="small"
                aria-label={taken ? `${name} (swap with ${taken.name})` : name}
                onClick={() => {
                  moveDinner(date, d)
                  onMoved()
                }}
              >
                {name === 'Tonight' || name === 'Tomorrow' ? name : name.slice(0, 3)}
                {taken && <span aria-hidden> ⇄</span>}
              </button>
            )
          })}
      </div>
    </div>
  )
}

/** Checklist of ingredients; the ones already on the list are shown but not re-added. */
function ShopSheet({ title, lead, lines, onClose, top }: { title: string; lead?: string; lines: ShoppingLine[]; onClose: () => void; top?: ReactNode }) {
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
      {top}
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
  const [recipe, setRecipe] = useState(meal?.recipeUrl ?? '')
  const recipeOk = !recipe.trim() || !!safeUrl(recipe)
  const save = () => {
    if (!name.trim() || !recipeOk) return
    const rec = { name: name.trim().slice(0, 60), emoji, ingredients: parseIngredients(ingredients), favorite, recipeUrl: safeUrl(recipe)?.slice(0, 600) }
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
      <div className="field">
        <label htmlFor="mr">Recipe link (optional)</label>
        <input
          id="mr"
          className="input"
          type="url"
          inputMode="url"
          value={recipe}
          onChange={(e) => setRecipe(e.target.value)}
          placeholder="Paste from Pinterest or any recipe site"
        />
        {!recipeOk && <div className="error" style={{ fontSize: 13, marginTop: 4 }}>That doesn’t look like a web link.</div>}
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
        <button className="btn block" disabled={!name.trim() || !recipeOk} onClick={save}>
          Save
        </button>
      </div>
    </Sheet>
  )
}

/** Save an idea as one of the family's dinners (or reuse it if already saved). Returns its id. */
function saveIdea(i: Idea): string {
  const existing = live(store.get().meals).find((m) => m.name.toLowerCase() === i.name.toLowerCase())
  if (existing) return existing.id
  const id = uid()
  store.upsert('meals', { id, updatedAt: 0, name: i.name, emoji: i.emoji, ingredients: i.ingredients })
  return id
}

const nightLabel = (d: string, week: string[]) => dayName(d, week.indexOf(d))

/** Brainstorming help: weather-aware ideas, plus favorites you haven't had lately. */
function IdeasCard({ week }: { week: string[] }) {
  const mealsMap = useStore((s) => s.meals)
  const plan = useStore((s) => s.plan)
  const place = useStore((s) => s.settings.place)
  const { forecast } = useForecast(place)
  const [tag, setTag] = useState<IdeaTag | undefined>()
  const [seed, setSeed] = useState(() => Math.floor(Date.now() / 864e5))
  const [open, setOpen] = useState<Idea | Meal | null>(null)
  const today = week[0]
  const meals = useMemo(() => live(mealsMap), [mealsMap])
  const mood = moodFor(forecast ? Math.max(forecast.today.hi, forecast.tomorrow?.hi ?? forecast.today.hi) : undefined)
  const ideas = useMemo(() => suggestIdeas({ tag, mood, saved: meals.map((m) => m.name), seed }), [tag, mood, meals, seed])
  const lately = useMemo(() => notLately(meals, plan, today).slice(0, 6), [meals, plan, today])
  const hint = mood === 'cold' ? 'Chilly out, so cozy picks come first.' : mood === 'hot' ? 'Hot out, so lighter picks come first.' : 'Tap one to plan it.'

  return (
    <section className="card" aria-label="Dinner ideas">
      <div className="card-head">
        <h2>Need ideas?</h2>
        <button className="link" onClick={() => setSeed((s) => s + 1)}>
          ↻ Shuffle
        </button>
      </div>
      <p className="muted" style={{ margin: '0 0 10px', fontSize: 14 }}>
        {hint}
      </p>
      <div className="pills scroll-x" role="group" aria-label="Kind of dinner">
        <button className="small" aria-pressed={!tag} onClick={() => setTag(undefined)}>
          All
        </button>
        {IDEA_TAGS.map((t) => (
          <button key={t.id} className="small" aria-pressed={tag === t.id} onClick={() => setTag(tag === t.id ? undefined : t.id)}>
            {t.label}
          </button>
        ))}
      </div>
      {!tag && lately.length > 0 && (
        <>
          <div className="eyebrow" style={{ margin: '14px 0 6px' }}>
            Haven’t had in a while
          </div>
          <div className="chips" style={{ marginTop: 0 }}>
            {lately.map((m) => (
              <button key={m.id} className="chip pick" onClick={() => setOpen(m)}>
                {m.emoji || '🍽️'} {m.name}
              </button>
            ))}
          </div>
        </>
      )}
      <div className="eyebrow" style={{ margin: '14px 0 6px' }}>
        {tag ? IDEA_TAGS.find((t) => t.id === tag)!.label.replace(/^\S+\s/, '') : 'Something new'}
      </div>
      {ideas.length ? (
        <div className="idea-grid">
          {ideas.map((i) => (
            <button key={i.name} className="idea" onClick={() => setOpen(i)}>
              <span className="idea-emoji" aria-hidden>
                {i.emoji}
              </span>
              <span className="idea-name">{i.name}</span>
              <span className="idea-tags">{i.tags.map((t) => IDEA_TAGS.find((x) => x.id === t)!.label.split(' ')[0]).join(' ')}</span>
            </button>
          ))}
        </div>
      ) : (
        <div className="empty">You’ve saved every idea in this group. Nice.</div>
      )}
      {open && <IdeaSheet item={open} week={week} onClose={() => setOpen(null)} />}
    </section>
  )
}

function IdeaSheet({ item, week, onClose }: { item: Idea | Meal; week: string[]; onClose: () => void }) {
  const plan = useStore((s) => s.plan)
  const mealsMap = useStore((s) => s.meals)
  const [planned, setPlanned] = useState<{ date: string; mealId: string } | null>(null)
  const isIdea = !('id' in item)
  const openNights = week.filter((d) => !dinnerLabel(d, plan, mealsMap))
  const planFor = (date: string) => {
    const mealId = isIdea ? saveIdea(item as Idea) : (item as Meal).id
    planDinner(date, { mealId })
    setPlanned({ date, mealId })
  }
  if (planned)
    return (
      <PlanSheet
        date={planned.date}
        label={nightLabel(planned.date, week)}
        meals={live(mealsMap)}
        initialPick={planned.mealId}
        onClose={onClose}
      />
    )
  return (
    <Sheet title={`${item.emoji || '🍽️'} ${item.name}`} onClose={onClose}>
      {item.ingredients.length > 0 && (
        <p className="muted" style={{ marginTop: 0 }}>
          You’d buy: {item.ingredients.join(', ')}
        </p>
      )}
      <div className="label" style={{ marginBottom: 6 }}>
        Plan it for
      </div>
      {openNights.length ? (
        <div className="pills" role="group" aria-label="Night">
          {openNights.map((d) => (
            <button key={d} onClick={() => planFor(d)}>
              {nightLabel(d, week)}
            </button>
          ))}
        </div>
      ) : (
        <p className="muted">Every night this week is planned. Tap a night in the week to swap it.</p>
      )}
      {isIdea && (
        <button
          className="btn ghost block"
          style={{ marginTop: 14 }}
          onClick={() => {
            saveIdea(item as Idea)
            onClose()
          }}
        >
          Just save it to our dinners
        </button>
      )}
    </Sheet>
  )
}

/** Move a day's dinner to another day (swapping if that day is taken). Returns false if nothing moved. */
export function moveDinner(from: string, to: string): boolean {
  const recs = movedDinner(store.get().plan, from, to)
  if (!recs) return false
  for (const r of recs) store.upsert('plan', r)
  return true
}

const HOLD_MS = 350

/**
 * Press and hold a day (or click and drag with a mouse), then drop it on another day.
 * Rows carry `data-day`; whatever row is under the finger when it lifts is the target.
 */
function useDayDrag(onDrop: (from: string, to: string) => void) {
  const [from, setFrom] = useState<string | null>(null)
  const [over, setOver] = useState<string | null>(null)
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null)
  const dropRef = useRef(onDrop)
  const stopRef = useRef<(() => void) | null>(null)
  const droppedAt = useRef(0)
  useEffect(() => {
    dropRef.current = onDrop
  })
  useEffect(() => () => stopRef.current?.(), [])

  const start = (e: ReactPointerEvent, day: string) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    stopRef.current?.()
    const mouse = e.pointerType === 'mouse'
    const s = { x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, active: false, over: day as string | null }
    const dayAt = (x: number, y: number) => document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-day]')?.dataset.day ?? null
    const activate = () => {
      s.active = true
      document.body.dataset.dragging = '1'
      setFrom(day)
      setOver(day)
      setPos({ x: s.x, y: s.y })
      navigator.vibrate?.(12)
    }
    const timer = mouse ? undefined : window.setTimeout(activate, HOLD_MS)
    const move = (ev: PointerEvent) => {
      s.x = ev.clientX
      s.y = ev.clientY
      if (!s.active) {
        const dist = Math.hypot(ev.clientX - s.x0, ev.clientY - s.y0)
        if (mouse && dist > 6) activate()
        else if (!mouse && dist > 10) stop() // they're scrolling, not holding
        if (!s.active) return
      }
      s.over = dayAt(ev.clientX, ev.clientY)
      setOver(s.over)
      setPos({ x: ev.clientX, y: ev.clientY })
    }
    const up = () => {
      const target = s.active ? s.over : null
      if (s.active) droppedAt.current = Date.now()
      stop()
      if (target && target !== day) dropRef.current(day, target)
    }
    // Once a dinner is lifted, the finger moves it instead of scrolling the page.
    const touchmove = (ev: TouchEvent) => {
      if (s.active) ev.preventDefault()
    }
    const stop = () => {
      clearTimeout(timer)
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', stop)
      document.removeEventListener('touchmove', touchmove)
      delete document.body.dataset.dragging
      stopRef.current = null
      setFrom(null)
      setOver(null)
      setPos(null)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', stop)
    document.addEventListener('touchmove', touchmove, { passive: false })
    stopRef.current = stop
  }

  /** A drop ends with a click on the row it started on; that click shouldn't open the planner. */
  const justDropped = () => Date.now() - droppedAt.current < 350

  return { from, over, pos, start, justDropped }
}

/** Plan a dinner for a date, keeping whoever was already down to cook it. */
export function planDinner(date: string, what: { mealId: string } | { text: string }) {
  const cur = store.get().plan[date]
  const cook = cur && !cur.deleted ? cur.cook : undefined
  store.upsert('plan', { id: date, updatedAt: cur?.updatedAt ?? 0, cook, ...what })
}

/** First names of the grown-ups in the household (helpers don't cook here). */
function useCooks() {
  const family = useStore((s) => s.family)
  return (family?.members ?? []).filter((m) => roleOf(m) === 'household')
}

export function CookTag({ userId }: { userId: string }) {
  const cooks = useCooks()
  const who = cooks.find((m) => m.userId === userId)
  if (!who) return null
  return <span className="cook-tag">👩‍🍳 {who.name.split(' ')[0]}</span>
}

/** "Who's cooking?" Only shown when there's more than one grown-up to choose from. */
function CookPicker({ date }: { date: string }) {
  const cooks = useCooks()
  const access = useAccess()
  const p = useStore((s) => s.plan[date])
  const cur = p && !p.deleted ? p : undefined
  if (!access.inFamily || cooks.length < 2) return null
  const setCook = (cook?: string) => store.upsert('plan', { ...(cur ?? { id: date, updatedAt: 0 }), cook })
  return (
    <div style={{ marginBottom: 14 }}>
      <div className="eyebrow" style={{ marginBottom: 6 }}>
        Who’s cooking?
      </div>
      <div className="pills" role="group" aria-label="Who's cooking">
        {cooks.map((m) => (
          <button key={m.userId} aria-pressed={cur?.cook === m.userId} onClick={() => setCook(cur?.cook === m.userId ? undefined : m.userId)}>
            {m.userId === access.userId ? 'Me' : m.name.split(' ')[0]}
          </button>
        ))}
      </div>
    </div>
  )
}
