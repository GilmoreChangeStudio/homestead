import { useMemo, useState } from 'react'
import { useAccess } from '../lib/access'
import { fromRecipeText, parseIngredients } from '../lib/ingredients'
import { ingredientsFromLink } from '../lib/recipeLink'
import { dinnerLabel, ingredientsOf, mealFits, mealNamed, nextDays, plannedMeal, recipeOf, safeUrl, shoppingFor, siteName, STARTER_MEALS } from '../lib/meals'
import { roleOf } from '../shared/access'
import type { ReactNode } from 'react'
import { live, store, uid, useStore } from '../lib/store'
import type { HomeEvent, Meal } from '../shared/model'
import { IDEA_TAGS, moodFor, notLately, suggestIdeas, type Idea, type IdeaTag } from '../lib/ideas'
import { useForecast } from '../lib/useForecast'
import { WeatherCredit } from './WeatherCredit'
import { allAhead, breakIdOf, kindEmoji, onDay } from '../lib/events'
import { formatTime } from '../lib/day'
import { RecipeShop, ShopSheet } from './Shopping'
import { BreakSheet, shortDay } from './Breaks'
import { useCalendar } from './ComingUp'
import { Sheet, Switch, todayStr } from './ui'

const EMOJIS = ['🍽️', '🌮', '🍝', '🍗', '🍕', '🥢', '🌶️', '🥪', '🥞', '🍔', '🐟', '🥗', '🍲', '🌯', '🍛', '🥩']

const whenPhrase = (label: string) => (label === 'Tonight' || label === 'Tomorrow' ? label.toLowerCase() : `on ${label}`)

const dayName = (d: string, i: number) =>
  i === 0 ? 'Tonight' : i === 1 ? 'Tomorrow' : new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { weekday: 'long' })

/** A dinner's name (or whatever is inside) that opens its recipe: the website itself, or the recipe page here. */
function RecipeTap({ meal, onOpen, className, children }: { meal: Meal; onOpen: () => void; className: string; children: ReactNode }) {
  const { kind, url } = recipeOf(meal)
  if (kind === 'link')
    return (
      <a className={className} href={url} target="_blank" rel="noopener noreferrer">
        {children}
      </a>
    )
  return (
    <button className={className} onClick={onOpen}>
      {children}
    </button>
  )
}

/** One quiet line saying what a tap will do. */
function RecipeHint({ meal, canAdd }: { meal: Meal; canAdd: boolean }) {
  const { kind, url } = recipeOf(meal)
  if (kind === 'none') return canAdd ? <span className="recipe-hint add">+ Add recipe</span> : null
  return <span className="recipe-hint">{kind === 'link' ? `Recipe · ${siteName(url!)} ↗` : 'Recipe'}</span>
}

/** A day's items in the week. A school break shows once, where it starts, instead of on every row. */
const onWeekDay = (items: HomeEvent[], d: string, first: boolean) => onDay(items, d).filter((e) => !breakIdOf(e) || first || e.date === d)

/**
 * The week's dinners (with what's on each day, on Plan), then dinner ideas.
 * `between` goes after the week, before ideas.
 */
export function Dinners({ withEvents = false, between }: { withEvents?: boolean; between?: ReactNode }) {
  const plan = useStore((s) => s.plan)
  const eventsMap = useCalendar()
  const mealsMap = useStore((s) => s.meals)
  const groceries = useStore((s) => s.groceries)
  const access = useAccess()
  const [planning, setPlanning] = useState<string | null>(null)
  const [editing, setEditing] = useState<EditTarget | null>(null)
  const [reading, setReading] = useState<Meal | null>(null)
  const [shopping, setShopping] = useState(false)
  const [shopFor, setShopFor] = useState<Meal | null>(null)
  const [breakId, setBreakId] = useState<string | null>(null)

  const today = todayStr()
  const week = useMemo(() => nextDays(new Date(`${today}T12:00:00`), 7), [today])
  const meals = useMemo(
    () => live(mealsMap).sort((a, b) => Number(!!b.favorite) - Number(!!a.favorite) || a.name.localeCompare(b.name)),
    [mealsMap],
  )
  const toBuy = useMemo(() => shoppingFor(week, plan, mealsMap, groceries).filter((l) => !l.onList), [week, plan, mealsMap, groceries])
  const needed = toBuy.filter((l) => !l.pantry).length
  // Planned, with a recipe, but nobody has said what to buy for it yet.
  const unlisted = useMemo(
    () => [...new Set(week.map((d) => plannedMeal(d, plan, mealsMap)))].filter((m) => !!m && !ingredientsOf(m).length && recipeOf(m).kind !== 'none') as Meal[],
    [week, plan, mealsMap],
  )
  const planned = week.filter((d) => dinnerLabel(d, plan, mealsMap)).length
  const ahead = useMemo(() => (withEvents ? allAhead(eventsMap, today) : []), [withEvents, eventsMap, today])

  return (
    <>
      <section className="card" aria-label="This week's dinners">
        <div className="card-head">
          <h2>Dinners</h2>
          <span className="muted">{planned ? `${planned} of 7 planned` : 'Nothing planned yet'}</span>
        </div>
        <ul className="week">
          {week.map((d, i) => {
            const label = dinnerLabel(d, plan, mealsMap)
            const meal = plannedMeal(d, plan, mealsMap)
            const cook = plan[d]?.cook && !plan[d].deleted ? <CookTag userId={plan[d].cook!} /> : null
            return (
              <li key={d}>
                {meal ? (
                  <div className="day-row set has-recipe">
                    <span className="when">{dayName(d, i)}</span>
                    <RecipeTapOrText meal={meal} canAdd={access.manage} onOpen={() => setReading(meal)}>
                      <span className="what">
                        <span aria-hidden>{meal.emoji || '🍽️'}</span> {meal.name}
                      </span>
                      <span className="day-sub">
                        <RecipeHint meal={meal} canAdd={access.manage} />
                        {cook}
                      </span>
                    </RecipeTapOrText>
                    {access.manage && (
                      <button className="row-action" aria-label={`Change dinner, ${dayName(d, i)}`} onClick={() => setPlanning(d)}>
                        Change
                      </button>
                    )}
                  </div>
                ) : (
                <button className={`day-row${label ? ' set' : ''}`} disabled={!access.manage} onClick={() => setPlanning(d)}>
                  <span className="when">{dayName(d, i)}</span>
                  {label ? (
                    <span className="what">
                      <span aria-hidden>{label.emoji}</span> {label.name}
                    </span>
                  ) : (
                    <span className="what empty-what">{access.manage ? '+ Plan dinner' : 'Not planned'}</span>
                  )}
                  {cook}
                </button>
                )}
                {withEvents && onWeekDay(ahead, d, i === 0).length > 0 && (
                  <ul className="day-events">
                    {onWeekDay(ahead, d, i === 0).map((e) => (
                      <li key={e.id}>
                        <span aria-hidden>{kindEmoji(e.kind)}</span>{' '}
                        {breakIdOf(e) && access.manage ? (
                          <button className="day-break" onClick={() => setBreakId(breakIdOf(e)!)}>
                            {e.title}
                          </button>
                        ) : (
                          e.title
                        )}
                        {breakIdOf(e) && e.endDate! > d && <span className="muted"> · until {shortDay(e.endDate!)}</span>}
                        {e.time && e.date === d && <span className="muted"> · {formatTime(e.time)}</span>}
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            )
          })}
        </ul>
        {access.manage && needed > 0 && (
          <button className="btn block" style={{ marginTop: 12 }} onClick={() => setShopping(true)}>
            🛒 Add {needed} ingredient{needed === 1 ? '' : 's'} to groceries
          </button>
        )}
        {access.manage &&
          unlisted.map((m) => (
            <button key={m.id} className="btn ghost block" style={{ marginTop: 8 }} onClick={() => setShopFor(m)}>
              🛒 Get the ingredients for {m.name}
            </button>
          ))}
      </section>

      {between}

      {access.manage && <IdeasCard week={week} />}

      {breakId && <BreakSheet id={breakId} onClose={() => setBreakId(null)} />}
      {planning && <PlanSheet date={planning} label={dayName(planning, week.indexOf(planning))} meals={meals} onClose={() => setPlanning(null)} onNew={(name) => setEditing({ name, planFor: name ? planning : undefined })} />}
      {reading && <RecipeSheet meal={reading} onClose={() => setReading(null)} onEdit={() => setEditing({ meal: reading })} onShop={() => setShopFor(reading)} />}
      {editing && <MealEditor {...editing} onClose={() => setEditing(null)} />}
      {shopping && <ShopSheet title="Shopping for this week" lines={toBuy} onClose={() => setShopping(false)} />}
      {shopFor && <RecipeShop meal={shopFor} onClose={() => setShopFor(null)} />}
    </>
  )
}

/** Opens the recipe. Plain text for a helper when there's no recipe to open. */
function RecipeTapOrText({ meal, canAdd, onOpen, children }: { meal: Meal; canAdd: boolean; onOpen: () => void; children: ReactNode }) {
  if (!canAdd && recipeOf(meal).kind === 'none') return <span className="day-main">{children}</span>
  return (
    <RecipeTap meal={meal} onOpen={onOpen} className="day-main">
      {children}
    </RecipeTap>
  )
}

/** Every dinner the household has saved, each one a tap from its recipe. */
export function RecipeBox() {
  const mealsMap = useStore((s) => s.meals)
  const [editing, setEditing] = useState<EditTarget | null>(null)
  const [reading, setReading] = useState<Meal | null>(null)
  const [shopFor, setShopFor] = useState<Meal | null>(null)
  const [find, setFind] = useState('')
  const meals = useMemo(
    () => live(mealsMap).sort((a, b) => Number(!!b.favorite) - Number(!!a.favorite) || a.name.localeCompare(b.name)),
    [mealsMap],
  )
  const q = find.trim().toLowerCase()
  const shown = q ? meals.filter((m) => m.name.toLowerCase().includes(q) || m.ingredients.some((i) => i.toLowerCase().includes(q))) : meals

  const addStarters = () => {
    for (const m of STARTER_MEALS) store.upsert('meals', { ...m, id: uid(), updatedAt: 0 })
  }

  return (
    <section className="card" aria-label="Recipes">
      <div className="card-head">
        <h2>Your recipes</h2>
        <button className="link" onClick={() => setEditing({})}>
          + New
        </button>
      </div>
      {meals.length === 0 ? (
        <div>
          <p className="muted" style={{ marginTop: 0 }}>
            Keep the dinners your family actually eats here, each with its recipe and what you buy for it. Paste a link, or type the
            recipe in.
          </p>
          <button className="btn block" onClick={() => setEditing({})}>
            Add a recipe
          </button>
          <button className="btn ghost block" style={{ marginTop: 8 }} onClick={addStarters}>
            Start with 8 weeknight favorites
          </button>
        </div>
      ) : (
        <>
          {meals.length > 8 && (
            <input className="input" type="search" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find a recipe or ingredient" aria-label="Find a recipe" />
          )}
          {shown.length === 0 && <div className="empty">Nothing saved matches that.</div>}
          <ul className="rows">
            {shown.map((m) => (
              <li key={m.id} className="row recipe-row">
                <RecipeTap meal={m} onOpen={() => setReading(m)} className="recipe-main">
                  <span className="meal-emoji" aria-hidden>
                    {m.emoji || '🍽️'}
                  </span>
                  <span className="txt">
                    {m.name}
                    {m.favorite && <span className="star" aria-label="favorite"> ★</span>}
                    <span className="day-sub">
                      <RecipeHint meal={m} canAdd />
                    </span>
                  </span>
                </RecipeTap>
                {(m.ingredients.length > 0 || recipeOf(m).kind !== 'none') && (
                  <button className="row-action" aria-label={`Add ${m.name} to groceries`} onClick={() => setShopFor(m)}>
                    🛒
                  </button>
                )}
                <button className="row-action" aria-label={`Edit ${m.name}`} onClick={() => setEditing({ meal: m })}>
                  Edit
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {reading && <RecipeSheet meal={reading} onClose={() => setReading(null)} onEdit={() => setEditing({ meal: reading })} onShop={() => setShopFor(reading)} />}
      {editing && <MealEditor {...editing} onClose={() => setEditing(null)} />}
      {shopFor && <RecipeShop meal={shopFor} onClose={() => setShopFor(null)} />}
    </section>
  )
}

/** A dinner's recipe, readable at the stove. */
function RecipeSheet({ meal, onClose, onEdit, onShop }: { meal: Meal; onClose: () => void; onEdit: () => void; onShop: () => void }) {
  const access = useAccess()
  const { kind, url } = recipeOf(meal)
  const buy = ingredientsOf(meal)
  const canShop = access.groceries && (buy.length > 0 || (access.manage && kind !== 'none'))
  const edit = () => {
    onClose()
    onEdit()
  }
  return (
    <Sheet title={`${meal.emoji || '🍽️'} ${meal.name}`} onClose={onClose}>
      {kind === 'none' && (
        <p className="muted" style={{ marginTop: 0 }}>
          No recipe saved yet. Paste a link or type it in once, and it opens from here every time.
        </p>
      )}
      {url && (
        <a className="recipe-link" href={url} target="_blank" rel="noopener noreferrer">
          Open on {siteName(url)} ↗
        </a>
      )}
      {meal.ingredients.length > 0 && (
        <>
          <div className="eyebrow">What you buy</div>
          <p className="recipe-buy">{meal.ingredients.join(', ')}</p>
        </>
      )}
      {kind === 'here' && (
        <>
          <div className="eyebrow">Recipe</div>
          <div className="recipe-text">{meal.recipeText}</div>
        </>
      )}
      {canShop && (
        <button
          className="btn block"
          style={{ marginTop: 16 }}
          onClick={() => {
            onClose()
            onShop()
          }}
        >
          🛒 Add to groceries
        </button>
      )}
      <div style={{ display: 'flex', gap: 8, marginTop: canShop ? 8 : 16 }}>
        {access.manage && (
          <button className={`btn${kind === 'none' ? ' block' : ' ghost'}`} onClick={edit}>
            {kind === 'none' ? 'Add the recipe' : 'Edit'}
          </button>
        )}
        <button className={`btn${kind === 'none' || canShop ? ' ghost' : ''}${kind === 'none' ? '' : ' block'}`} onClick={onClose}>
          Done
        </button>
      </div>
    </Sheet>
  )
}

/** Pick dinner for one day, then offer to put its ingredients on the list. */
export function PlanSheet({ date, label, meals, onClose, onNew, initialPick }: { date: string; label: string; meals: Meal[]; onClose: () => void; onNew?: (name?: string) => void; initialPick?: string }) {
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
  const typed = cur?.text && !mealNamed(cur.text, mealsMap) ? cur.text : undefined
  const saveText = () => {
    // Typing the name of a saved dinner is the same as picking it.
    const saved = mealNamed(text, mealsMap)
    if (saved) return choose(saved.id)
    if (text.trim()) planDinner(date, { text: text.trim().slice(0, 80) })
    onClose()
  }

  if (picked) {
    const lines = shoppingFor([date], { [date]: { id: date, updatedAt: 0, mealId: picked } }, mealsMap, groceries)
    const meal = mealsMap[picked]
    if (!lines.length && recipeOf(meal).kind !== 'none')
      return <RecipeShop meal={meal} title={`${meal.emoji || '🍽️'} ${meal.name} ${whenPhrase(label)}`} top={<CookPicker date={date} />} onClose={onClose} />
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
      {meals.length > 0 && (
        <div className="chips" style={{ marginTop: 0, marginBottom: 14 }}>
          {meals.map((m) => (
            <button key={m.id} className={`chip pick${plannedMeal(date, plan, mealsMap)?.id === m.id ? ' on' : ''}`} onClick={() => choose(m.id)}>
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
      {onNew && typed && (
        <button
          className="btn ghost block"
          style={{ marginTop: 12 }}
          onClick={() => {
            onClose()
            onNew(typed)
          }}
        >
          Add a recipe for “{typed}”
        </button>
      )}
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

interface EditTarget {
  meal?: Meal
  /** Starting name for a new one. */
  name?: string
  /** The night it was typed in for, which should end up pointing at it. */
  planFor?: string
}

function MealEditor({ meal, name: startName, planFor, onClose }: EditTarget & { onClose: () => void }) {
  const [name, setName] = useState(meal?.name ?? startName ?? '')
  const [emoji, setEmoji] = useState(meal?.emoji ?? '🍽️')
  const [ingredients, setIngredients] = useState((meal?.ingredients ?? []).join('\n'))
  const [favorite, setFavorite] = useState(!!meal?.favorite)
  const [recipe, setRecipe] = useState(meal?.recipeUrl ?? '')
  const [written, setWritten] = useState(meal?.recipeText ?? '')
  const [filling, setFilling] = useState(false)
  const [fillProblem, setFillProblem] = useState('')
  const recipeOk = !recipe.trim() || !!safeUrl(recipe)
  const rec = { name: name.trim().slice(0, 60), emoji, ingredients: ingredients.trim() ? parseIngredients(ingredients) : fromRecipeText(written), favorite, recipeUrl: safeUrl(recipe)?.slice(0, 600), recipeText: written.trim() || undefined }
  const fits = mealFits(rec)
  const ok = !!name.trim() && recipeOk && fits
  const typed = fromRecipeText(written)
  const link = safeUrl(recipe)
  const fill = async () => {
    setFillProblem('')
    if (typed.length) return setIngredients(typed.join('\n'))
    setFilling(true)
    try {
      setIngredients((await ingredientsFromLink(link!)).join('\n'))
    } catch (e) {
      setFillProblem(`${(e as Error).message} You can copy its ingredients and paste them here.`)
    }
    setFilling(false)
  }
  const save = () => {
    if (!ok) return
    if (meal) store.update('meals', meal.id, rec)
    else {
      const id = uid()
      store.upsert('meals', { ...rec, id, updatedAt: 0 })
      // Same name: the night already finds it. Renamed: point the night at it.
      if (planFor && !plannedMeal(planFor, store.get().plan, store.get().meals)) planDinner(planFor, { mealId: id })
    }
    onClose()
  }
  return (
    <Sheet title={meal ? 'Edit recipe' : 'New recipe'} onClose={onClose}>
      <div className="field">
        <label htmlFor="mn">Name</label>
        <input id="mn" className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Taco Tuesday" autoFocus={!meal && !startName} />
      </div>
      <div className="emoji-pick" role="group" aria-label="Icon">
        {EMOJIS.map((e) => (
          <button key={e} aria-pressed={emoji === e} onClick={() => setEmoji(e)}>
            {e}
          </button>
        ))}
      </div>
      <div className="field">
        <label htmlFor="mr">Link to the recipe</label>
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
      <div className="field">
        <label htmlFor="mw">Or write it here</label>
        <textarea
          id="mw"
          className="input"
          rows={5}
          value={written}
          onChange={(e) => setWritten(e.target.value)}
          placeholder="Type it in, or paste the steps from anywhere"
        />
        {!fits && <div className="error" style={{ fontSize: 13, marginTop: 4 }}>That’s too long to save. Trim it to the ingredients and steps.</div>}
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
          One per line. Pasting a recipe’s ingredients works too.
        </div>
        {!ingredients.trim() && (typed.length > 0 || link) && (
          <button className="btn ghost block" style={{ marginTop: 8 }} disabled={filling} onClick={fill}>
            {filling ? 'Reading the recipe…' : typed.length ? 'Fill in from the recipe above' : `Get them from ${siteName(link!)}`}
          </button>
        )}
        {fillProblem && (
          <div className="error" role="status" style={{ fontSize: 13, marginTop: 4 }}>
            {fillProblem}
          </div>
        )}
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
        <button className="btn block" disabled={!ok} onClick={save}>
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
      {mood !== 'mild' && <WeatherCredit note="The order is ours, based on it." />}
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
