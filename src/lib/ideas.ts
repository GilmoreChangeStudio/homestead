import type { Meal, PlanDay } from '../shared/model'

export type IdeaTag = 'quick' | 'kids' | 'meatless' | 'cozy' | 'light' | 'slow' | 'budget'

export const IDEA_TAGS: { id: IdeaTag; label: string }[] = [
  { id: 'quick', label: '⚡ 30 minutes' },
  { id: 'kids', label: '🧒 Kid-friendly' },
  { id: 'meatless', label: '🥦 Meatless' },
  { id: 'cozy', label: '🧣 Cozy' },
  { id: 'light', label: '☀️ Light' },
  { id: 'slow', label: '⏲️ Slow cooker' },
  { id: 'budget', label: '💵 Budget' },
]

export interface Idea {
  name: string
  emoji: string
  tags: IdeaTag[]
  ingredients: string[]
}

// Plain, everyday dinners with generic shopping lists. Written for this app,
// not copied from any recipe source.
export const IDEAS: Idea[] = [
  { name: 'Tacos', emoji: '🌮', tags: ['quick', 'kids', 'budget'], ingredients: ['Ground beef', 'Taco shells', 'Shredded cheese', 'Lettuce', 'Salsa'] },
  { name: 'Spaghetti and meatballs', emoji: '🍝', tags: ['kids', 'cozy', 'budget'], ingredients: ['Spaghetti', 'Frozen meatballs', 'Pasta sauce', 'Parmesan'] },
  { name: 'Sheet-pan chicken and veggies', emoji: '🍗', tags: ['light'], ingredients: ['Chicken thighs', 'Potatoes', 'Broccoli', 'Lemon'] },
  { name: 'Breakfast for dinner', emoji: '🥞', tags: ['quick', 'kids', 'budget'], ingredients: ['Pancake mix', 'Eggs', 'Bacon', 'Berries'] },
  { name: 'Chicken stir-fry', emoji: '🥢', tags: ['quick', 'light'], ingredients: ['Chicken breast', 'Stir-fry vegetables', 'Rice', 'Teriyaki sauce'] },
  { name: 'Chili', emoji: '🌶️', tags: ['cozy', 'slow', 'budget'], ingredients: ['Ground beef', 'Kidney beans', 'Diced tomatoes', 'Onion', 'Chili seasoning'] },
  { name: 'Grilled cheese and tomato soup', emoji: '🥪', tags: ['quick', 'kids', 'meatless', 'cozy', 'budget'], ingredients: ['Bread', 'Cheese slices', 'Tomato soup'] },
  { name: 'Homemade pizza', emoji: '🍕', tags: ['kids'], ingredients: ['Pizza dough', 'Pizza sauce', 'Mozzarella', 'Pepperoni'] },
  { name: 'Burgers', emoji: '🍔', tags: ['quick', 'kids'], ingredients: ['Ground beef', 'Burger buns', 'Cheese slices', 'Lettuce', 'Tomatoes'] },
  { name: 'Baked salmon and rice', emoji: '🐟', tags: ['quick', 'light'], ingredients: ['Salmon fillets', 'Rice', 'Green beans', 'Lemon'] },
  { name: 'Chicken noodle soup', emoji: '🍲', tags: ['cozy', 'slow', 'kids'], ingredients: ['Chicken breast', 'Egg noodles', 'Carrots', 'Celery', 'Chicken broth'] },
  { name: 'Pulled pork sandwiches', emoji: '🥙', tags: ['slow', 'kids'], ingredients: ['Pork shoulder', 'BBQ sauce', 'Buns', 'Coleslaw mix'] },
  { name: 'Mac and cheese with broccoli', emoji: '🧀', tags: ['quick', 'kids', 'meatless', 'cozy', 'budget'], ingredients: ['Elbow macaroni', 'Cheddar', 'Milk', 'Broccoli'] },
  { name: 'Quesadillas', emoji: '🫓', tags: ['quick', 'kids', 'budget'], ingredients: ['Tortillas', 'Shredded cheese', 'Rotisserie chicken', 'Salsa'] },
  { name: 'Black bean burrito bowls', emoji: '🌯', tags: ['quick', 'meatless', 'budget', 'light'], ingredients: ['Black beans', 'Rice', 'Corn', 'Avocado', 'Salsa'] },
  { name: 'Beef stew', emoji: '🥘', tags: ['cozy', 'slow'], ingredients: ['Stew beef', 'Potatoes', 'Carrots', 'Onion', 'Beef broth'] },
  { name: 'Chicken Caesar wraps', emoji: '🥗', tags: ['quick', 'light'], ingredients: ['Rotisserie chicken', 'Romaine', 'Caesar dressing', 'Tortillas', 'Parmesan'] },
  { name: 'Baked potato bar', emoji: '🥔', tags: ['kids', 'budget', 'cozy'], ingredients: ['Russet potatoes', 'Shredded cheese', 'Sour cream', 'Bacon bits', 'Broccoli'] },
  { name: 'Chicken fajitas', emoji: '🫑', tags: ['quick'], ingredients: ['Chicken breast', 'Bell peppers', 'Onion', 'Tortillas', 'Fajita seasoning'] },
  { name: 'Shrimp and pasta', emoji: '🍤', tags: ['quick'], ingredients: ['Shrimp', 'Linguine', 'Garlic', 'Lemon', 'Spinach'] },
  { name: 'Veggie fried rice', emoji: '🍳', tags: ['quick', 'meatless', 'budget'], ingredients: ['Rice', 'Frozen peas and carrots', 'Eggs', 'Soy sauce', 'Green onions'] },
  { name: 'Lasagna', emoji: '🫕', tags: ['cozy', 'kids'], ingredients: ['Lasagna noodles', 'Ricotta', 'Mozzarella', 'Pasta sauce', 'Ground beef'] },
  { name: 'Slow cooker salsa chicken', emoji: '🐔', tags: ['slow', 'budget'], ingredients: ['Chicken breast', 'Salsa', 'Rice', 'Black beans'] },
  { name: 'Teriyaki meatballs', emoji: '🍡', tags: ['slow', 'kids'], ingredients: ['Frozen meatballs', 'Teriyaki sauce', 'Pineapple', 'Rice'] },
  { name: 'Greek chicken bowls', emoji: '🫒', tags: ['light'], ingredients: ['Chicken thighs', 'Cucumber', 'Tomatoes', 'Tzatziki', 'Pita'] },
  { name: 'BLTs and fruit', emoji: '🥓', tags: ['quick', 'light', 'kids'], ingredients: ['Bacon', 'Bread', 'Lettuce', 'Tomatoes', 'Grapes'] },
  { name: 'Hot dogs and corn', emoji: '🌭', tags: ['quick', 'kids', 'budget', 'light'], ingredients: ['Hot dogs', 'Hot dog buns', 'Corn on the cob'] },
  { name: 'Pesto pasta with chicken', emoji: '🌿', tags: ['quick'], ingredients: ['Penne', 'Pesto', 'Rotisserie chicken', 'Cherry tomatoes'] },
  { name: 'Sloppy joes', emoji: '🍔', tags: ['quick', 'kids', 'budget'], ingredients: ['Ground beef', 'Sloppy joe sauce', 'Buns', 'Pickles'] },
  { name: 'Potato soup', emoji: '🥣', tags: ['cozy', 'slow', 'meatless'], ingredients: ['Potatoes', 'Onion', 'Milk', 'Shredded cheese', 'Vegetable broth'] },
  { name: 'Chicken tenders and fries', emoji: '🍟', tags: ['quick', 'kids'], ingredients: ['Chicken tenders', 'Frozen fries', 'Honey mustard', 'Baby carrots'] },
  { name: 'Pot roast', emoji: '🍖', tags: ['cozy', 'slow'], ingredients: ['Chuck roast', 'Potatoes', 'Carrots', 'Onion', 'Beef broth'] },
  { name: 'Caprese salad and bread', emoji: '🍅', tags: ['quick', 'light', 'meatless'], ingredients: ['Tomatoes', 'Fresh mozzarella', 'Basil', 'Baguette'] },
  { name: 'Enchiladas', emoji: '🫔', tags: ['cozy', 'kids'], ingredients: ['Tortillas', 'Enchilada sauce', 'Shredded cheese', 'Rotisserie chicken'] },
  { name: 'Egg roll in a bowl', emoji: '🥬', tags: ['quick', 'budget', 'light'], ingredients: ['Ground pork', 'Coleslaw mix', 'Soy sauce', 'Green onions'] },
  { name: 'White bean and kale soup', emoji: '🥬', tags: ['cozy', 'meatless', 'budget'], ingredients: ['White beans', 'Kale', 'Vegetable broth', 'Onion', 'Parmesan'] },
  { name: 'Pancake sausage bake', emoji: '🧇', tags: ['kids'], ingredients: ['Pancake mix', 'Breakfast sausage', 'Eggs', 'Maple syrup'] },
  { name: 'Chicken and broccoli Alfredo', emoji: '🍜', tags: ['quick', 'kids', 'cozy'], ingredients: ['Fettuccine', 'Alfredo sauce', 'Chicken breast', 'Broccoli'] },
  { name: 'Grilled chicken salad', emoji: '🥗', tags: ['light'], ingredients: ['Chicken breast', 'Mixed greens', 'Cucumber', 'Cherry tomatoes', 'Ranch'] },
  { name: 'Pizza night out', emoji: '🍕', tags: ['quick', 'kids'], ingredients: [] },
]

/** Rough feel of the week ahead, so suggestions fit the weather. */
export type Mood = 'cold' | 'hot' | 'mild'
export function moodFor(highF?: number): Mood {
  if (highF === undefined) return 'mild'
  if (highF < 50) return 'cold'
  if (highF > 82) return 'hot'
  return 'mild'
}

/** Small seeded shuffle so "More ideas" gives a new set without jumping around on every render. */
function shuffle<T>(list: T[], seed: number): T[] {
  const a = [...list]
  let s = seed || 1
  for (let i = a.length - 1; i > 0; i--) {
    s = (s * 9301 + 49297) % 233280
    const j = Math.floor((s / 233280) * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

/**
 * Ideas the family hasn't saved yet. With a tag, only that kind. Otherwise
 * the weather leads: cozy food when it's cold, lighter food when it's hot.
 */
export function suggestIdeas(opts: { tag?: IdeaTag; mood: Mood; saved: string[]; seed: number; count?: number }): Idea[] {
  const have = new Set(opts.saved.map((n) => n.trim().toLowerCase()))
  const pool = IDEAS.filter((i) => !have.has(i.name.toLowerCase()) && i.ingredients.length > 0)
  const picked = opts.tag ? pool.filter((i) => i.tags.includes(opts.tag!)) : pool
  const lead: IdeaTag | null = opts.tag ? null : opts.mood === 'cold' ? 'cozy' : opts.mood === 'hot' ? 'light' : null
  const mixed = shuffle(picked, opts.seed)
  if (lead) mixed.sort((a, b) => Number(b.tags.includes(lead)) - Number(a.tags.includes(lead)))
  return mixed.slice(0, opts.count ?? 6)
}

/** Saved dinners nobody has planned in the last `days` days (or ever), favorites first. */
export function notLately(meals: Meal[], plan: Record<string, PlanDay>, today: string, days = 14): Meal[] {
  const cutoff = new Date(`${today}T12:00:00`)
  cutoff.setDate(cutoff.getDate() - days)
  const since = cutoff.toISOString().slice(0, 10)
  const recent = new Set(
    Object.values(plan)
      .filter((p) => !p.deleted && p.mealId && p.id >= since)
      .map((p) => p.mealId),
  )
  return meals
    .filter((m) => !m.deleted && !recent.has(m.id))
    .sort((a, b) => Number(!!b.favorite) - Number(!!a.favorite) || a.name.localeCompare(b.name))
}
