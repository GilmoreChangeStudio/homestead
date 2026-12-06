import type { Grocery, Meal, PlanDay } from '../shared/model'
import { ymd } from './day'

/** A few weeknight standbys so the planner isn't empty on day one. Plain, generic ingredient lists. */
export const STARTER_MEALS: Omit<Meal, 'id' | 'updatedAt'>[] = [
  { name: 'Tacos', emoji: '🌮', ingredients: ['Ground beef', 'Taco shells', 'Shredded cheese', 'Lettuce', 'Tomatoes', 'Salsa', 'Sour cream'] },
  { name: 'Spaghetti', emoji: '🍝', ingredients: ['Spaghetti', 'Pasta sauce', 'Ground beef', 'Parmesan', 'Garlic bread'] },
  { name: 'Sheet-pan chicken', emoji: '🍗', ingredients: ['Chicken thighs', 'Potatoes', 'Broccoli', 'Lemon'] },
  { name: 'Breakfast for dinner', emoji: '🥞', ingredients: ['Pancake mix', 'Eggs', 'Bacon', 'Berries', 'Maple syrup'] },
  { name: 'Stir-fry', emoji: '🥢', ingredients: ['Chicken breast', 'Stir-fry vegetables', 'Rice', 'Teriyaki sauce'] },
  { name: 'Chili', emoji: '🌶️', ingredients: ['Ground beef', 'Kidney beans', 'Diced tomatoes', 'Onion', 'Chili seasoning', 'Shredded cheese'] },
  { name: 'Grilled cheese & soup', emoji: '🥪', ingredients: ['Bread', 'Cheese slices', 'Butter', 'Tomato soup'] },
  { name: 'Homemade pizza', emoji: '🍕', ingredients: ['Pizza dough', 'Pizza sauce', 'Mozzarella', 'Pepperoni'] },
]

/** The next `n` dates starting at `from` (YYYY-MM-DD). */
export function nextDays(from: Date, n = 7): string[] {
  return Array.from({ length: n }, (_, i) => ymd(new Date(from.getFullYear(), from.getMonth(), from.getDate() + i)))
}

export interface ShoppingLine {
  name: string
  meals: string[]
  onList: boolean
}

/** Ingredients for the planned dinners on `dates`, merged by name, marked if already on the list. */
export function shoppingFor(
  dates: string[],
  plan: Record<string, PlanDay>,
  meals: Record<string, Meal>,
  groceries: Record<string, Grocery>,
): ShoppingLine[] {
  const onList = new Set(
    Object.values(groceries)
      .filter((g) => !g.deleted && !g.checked && !g.stocked)
      .map((g) => g.name.trim().toLowerCase()),
  )
  const lines = new Map<string, ShoppingLine>()
  for (const d of dates) {
    const p = plan[d]
    const meal = p && !p.deleted && p.mealId ? meals[p.mealId] : undefined
    if (!meal || meal.deleted) continue
    for (const raw of meal.ingredients) {
      const name = raw.trim()
      if (!name) continue
      const key = name.toLowerCase()
      const line = lines.get(key) ?? { name, meals: [], onList: onList.has(key) }
      if (!line.meals.includes(meal.name)) line.meals.push(meal.name)
      lines.set(key, line)
    }
  }
  return [...lines.values()]
}

export const parseIngredients = (text: string) =>
  text
    .split(/[,\n]/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 40)

/** What's planned for a date, as a display label. */
export function dinnerLabel(
  date: string,
  plan: Record<string, PlanDay>,
  meals: Record<string, Meal>,
): { emoji: string; name: string; recipeUrl?: string; cook?: string } | null {
  const p = plan[date]
  if (!p || p.deleted) return null
  const meal = p.mealId ? meals[p.mealId] : undefined
  if (meal && !meal.deleted) return { emoji: meal.emoji || '🍽️', name: meal.name, recipeUrl: safeUrl(meal.recipeUrl), cook: p.cook }
  if (p.text) return { emoji: '🍽️', name: p.text, cook: p.cook }
  return null
}

/** Only real web links; anything else is ignored rather than rendered. */
export function safeUrl(raw?: string): string | undefined {
  const s = raw?.trim()
  if (!s) return undefined
  const withScheme = /^https?:\/\//i.test(s) ? s : /^[\w-]+(\.[\w-]+)+(\/|$)/.test(s) ? `https://${s}` : ''
  try {
    const u = new URL(withScheme)
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : undefined
  } catch {
    return undefined
  }
}

/** "pinterest.com" from a recipe link, for a friendly label. */
export const siteName = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^(www|m|pin)\./, '')
  } catch {
    return 'recipe'
  }
}

/**
 * Move the dinner planned on `from` to `to`. If `to` already has a dinner, the two swap.
 * The whole plan moves with it (the dinner, a free-text note, and who's cooking).
 * Returns the plan records to save, or null if there's nothing to move.
 */
export function movedDinner(plan: Record<string, PlanDay>, from: string, to: string): PlanDay[] | null {
  const src = plan[from]
  if (from === to || !src || src.deleted || (!src.mealId && !src.text)) return null
  const dst = plan[to] && !plan[to].deleted ? plan[to] : undefined
  const body = (p: PlanDay) => ({ mealId: p.mealId, text: p.text, cook: p.cook })
  return [
    { id: to, updatedAt: plan[to]?.updatedAt ?? 0, ...body(src) },
    dst ? { id: from, updatedAt: src.updatedAt, ...body(dst) } : { id: from, updatedAt: src.updatedAt, deleted: true },
  ]
}
