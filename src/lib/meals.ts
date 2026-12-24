import type { Grocery, Meal, PlanDay } from '../shared/model'
import { ymd } from './day'
import { fromRecipeText, isPantry, itemKey, joinItem, splitItem } from './ingredients'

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
  /** What goes on the list: "Ground beef · 1 lb + 2 lb". */
  name: string
  meals: string[]
  onList: boolean
  /** Something most kitchens have already (salt, oil, spices). */
  pantry: boolean
}

/** Ingredients for the planned dinners on `dates`, merged by name, marked if already on the list. */
export function shoppingFor(
  dates: string[],
  plan: Record<string, PlanDay>,
  meals: Record<string, Meal>,
  groceries: Record<string, Grocery>,
): ShoppingLine[] {
  const planned = dates.map((d) => plannedMeal(d, plan, meals)).filter((m) => !!m)
  return shoppingLines(planned.map((m) => ({ name: m.name, ingredients: ingredientsOf(m) })), groceries)
}

/** Everything to buy for these dinners. One cooked twice counts twice. */
export function shoppingLines(dinners: Pick<Meal, 'name' | 'ingredients'>[], groceries: Record<string, Grocery>): ShoppingLine[] {
  const onList = new Set(
    Object.values(groceries)
      .filter((g) => !g.deleted && !g.checked && !g.stocked)
      .map((g) => itemKey(g.name)),
  )
  const lines = new Map<string, { name: string; amounts: string[]; meals: string[] }>()
  for (const meal of dinners) {
    for (const raw of meal.ingredients) {
      const { name, amount } = splitItem(raw)
      if (!name) continue
      const key = itemKey(name)
      const line = lines.get(key) ?? { name, amounts: [], meals: [] }
      if (amount) line.amounts.push(amount)
      if (!line.meals.includes(meal.name)) line.meals.push(meal.name)
      lines.set(key, line)
    }
  }
  return [...lines].map(([key, l]) => ({ name: joinItem(l.name, l.amounts), meals: l.meals, onList: onList.has(key), pantry: isPantry(l.name) }))
}

/** What to buy for a dinner: its saved list, or what its written recipe says. */
export const ingredientsOf = (meal: Pick<Meal, 'ingredients' | 'recipeText'>) =>
  meal.ingredients.length ? meal.ingredients : fromRecipeText(meal.recipeText)

/** The saved dinner with this name, whatever the capitals or spacing. */
export function mealNamed(name: string, meals: Record<string, Meal>): Meal | undefined {
  const key = name.trim().toLowerCase()
  return key ? Object.values(meals).find((m) => !m.deleted && m.name.trim().toLowerCase() === key) : undefined
}

/** The saved dinner planned for a date: picked from the list, or typed in with the same name. */
export function plannedMeal(date: string, plan: Record<string, PlanDay>, meals: Record<string, Meal>): Meal | undefined {
  const p = plan[date]
  if (!p || p.deleted) return undefined
  const picked = p.mealId ? meals[p.mealId] : undefined
  if (picked && !picked.deleted) return picked
  return p.text ? mealNamed(p.text, meals) : undefined
}

/**
 * Where a dinner's recipe is: "link" goes straight to the website, "here" is
 * written in the app (it may have a link as well), "none" hasn't been added.
 */
export function recipeOf(meal: Pick<Meal, 'recipeUrl' | 'recipeText'>): { kind: 'link' | 'here' | 'none'; url?: string } {
  const url = safeUrl(meal.recipeUrl)
  if (meal.recipeText?.trim()) return { kind: 'here', url }
  return url ? { kind: 'link', url } : { kind: 'none' }
}

/**
 * The server drops any item over its size limit (about 8,000 characters, or
 * 9,000 bytes once locked), so a dinner with a long recipe has to stay under
 * both. Counted in bytes, because accents and emoji take more than one.
 */
export const MEAL_MAX_BYTES = 7500
export const mealFits = (meal: Partial<Meal>) => new TextEncoder().encode(JSON.stringify(meal)).length <= MEAL_MAX_BYTES

/** What's planned for a date, as a display label. */
export function dinnerLabel(
  date: string,
  plan: Record<string, PlanDay>,
  meals: Record<string, Meal>,
): { emoji: string; name: string; recipeUrl?: string; cook?: string } | null {
  const p = plan[date]
  if (!p || p.deleted) return null
  const meal = plannedMeal(date, plan, meals)
  if (meal) return { emoji: meal.emoji || '🍽️', name: meal.name, recipeUrl: safeUrl(meal.recipeUrl), cook: p.cook }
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
