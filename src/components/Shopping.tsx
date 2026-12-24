import { useState, type ReactNode } from 'react'
import { useAccess } from '../lib/access'
import { addGrocery } from '../lib/groceries'
import { parseIngredients, splitItem } from '../lib/ingredients'
import { ingredientsOf, mealFits, recipeOf, shoppingLines, siteName, type ShoppingLine } from '../lib/meals'
import { ingredientsFromLink } from '../lib/recipeLink'
import { store, useStore } from '../lib/store'
import { useAuth } from '../lib/sync'
import type { Meal } from '../shared/model'
import { Check, Sheet } from './ui'

/** Checklist of ingredients; the ones already on the list are shown but not re-added. */
export function ShopSheet({ title, lead, lines, onClose, top }: { title: string; lead?: string; lines: ShoppingLine[]; onClose: () => void; top?: ReactNode }) {
  // Only what someone tapped. Everything else follows the default: on, unless it's a pantry basic.
  const [tapped, setTapped] = useState<Record<string, boolean>>({})
  const need = lines.filter((l) => !l.onList)
  const wanted = (l: ShoppingLine) => tapped[l.name] ?? !l.pantry
  const chosen = need.filter(wanted)
  const row = (l: ShoppingLine) => {
    const { name, amount } = splitItem(l.name)
    return (
      <li key={l.name} className={`row${wanted(l) || l.pantry ? '' : ' done'}`}>
        <Check on={wanted(l)} label={l.name} onToggle={() => setTapped((t) => ({ ...t, [l.name]: !wanted(l) }))} />
        <span className="txt">
          {name}
          {amount && <span className="muted amount"> {amount}</span>}
          {l.meals.length > 1 && <span className="sub">{l.meals.join(', ')}</span>}
        </span>
      </li>
    )
  }
  const basics = need.filter((l) => l.pantry)
  return (
    <Sheet title={title} onClose={onClose}>
      {top}
      <p className="muted" style={{ marginTop: 0 }}>
        {lead ? `${lead} ` : ''}Uncheck anything you already have.
      </p>
      <ul className="rows">
        {need.filter((l) => !l.pantry).map(row)}
        {lines
          .filter((l) => l.onList)
          .map((l) => (
            <li key={l.name} className="row done">
              <span className="dot" aria-hidden>
                ✓
              </span>
              <span className="txt">
                {splitItem(l.name).name} <span className="sub">already on the list</span>
              </span>
            </li>
          ))}
      </ul>
      {basics.length > 0 && (
        <>
          <div className="eyebrow" style={{ marginTop: 14 }}>
            Probably in your pantry · check if you’re out
          </div>
          <ul className="rows">{basics.map(row)}</ul>
        </>
      )}
      <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
        <button className="btn ghost" onClick={onClose}>
          Not now
        </button>
        <button
          className="btn block"
          disabled={!chosen.length}
          onClick={() => {
            chosen.forEach((l) => addGrocery(l.name))
            onClose()
          }}
        >
          Add {chosen.length} to groceries
        </button>
      </div>
    </Sheet>
  )
}

/**
 * One recipe onto the grocery list. When nobody has said what to buy for it
 * yet, gets that from the written recipe, its website, or a paste, and saves
 * it with the recipe so it's there next time.
 */
export function RecipeShop({ meal, title, top, onClose }: { meal: Meal; title?: string; top?: ReactNode; onClose: () => void }) {
  const access = useAccess()
  const { user } = useAuth()
  const groceries = useStore((s) => s.groceries)
  const [got, setGot] = useState<string[]>(() => ingredientsOf(meal))
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const [text, setText] = useState('')
  const { url } = recipeOf(meal)
  const heading = title ?? `${meal.emoji || '🍽️'} ${meal.name}`

  if (got.length) return <ShopSheet title={heading} top={top} lead="Need any of these?" lines={shoppingLines([{ name: meal.name, ingredients: got }], groceries)} onClose={onClose} />

  const keep = (ingredients: string[]) => {
    // Use the recipe as it is now: someone may have changed it while the page loaded.
    const now = store.get().meals[meal.id]
    if (access.manage && now && !now.deleted && !now.ingredients.length && mealFits({ ...now, ingredients })) store.update('meals', meal.id, { ingredients })
    setGot(ingredients)
  }
  const read = async () => {
    setBusy(true)
    setProblem('')
    try {
      keep(await ingredientsFromLink(url!))
    } catch (e) {
      setProblem((e as Error).message)
    }
    setBusy(false)
  }
  const pasted = parseIngredients(text)
  return (
    <Sheet title={heading} onClose={onClose}>
      {top}
      {url && user && !problem && (
        <>
          <p style={{ marginTop: 0 }}>This recipe doesn’t have a shopping list yet. You only do this once.</p>
          <button className="btn block" disabled={busy} onClick={read}>
            {busy ? 'Reading the recipe…' : `Get them from ${siteName(url)}`}
          </button>
          <p className="muted" style={{ fontSize: 13 }}>
            Our server opens this one link for you and doesn’t save it. Some sites don’t allow it.
          </p>
        </>
      )}
      {problem && (
        <p role="status" style={{ marginTop: 0 }}>
          {problem} Copy the ingredients there and paste them here instead. You only do it once per recipe.
        </p>
      )}
      {url && (problem || !user) && (
        <a className="recipe-link" href={url} target="_blank" rel="noopener noreferrer">
          Open on {siteName(url)} ↗
        </a>
      )}
      <div className="field" style={{ marginTop: 12 }}>
        <label htmlFor="rs">{url && user && !problem ? 'Or paste them' : 'Paste or type the ingredients'}</label>
        <textarea id="rs" className="input" rows={5} value={text} onChange={(e) => setText(e.target.value)} placeholder={'1 lb ground beef\n1 onion, diced\n2 cans kidney beans'} />
      </div>
      <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
        <button className="btn ghost" onClick={onClose}>
          Not now
        </button>
        <button className="btn block" disabled={!pasted.length} onClick={() => keep(pasted)}>
          Make my list
        </button>
      </div>
    </Sheet>
  )
}
