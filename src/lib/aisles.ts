export const AISLES = [
  'Produce',
  'Dairy & eggs',
  'Meat & seafood',
  'Bakery',
  'Pantry',
  'Snacks',
  'Frozen',
  'Drinks',
  'Baby & kids',
  'Household',
  'Personal care',
  'Other',
] as const

const WORDS: Record<string, string[]> = {
  Produce: ['apple', 'banana', 'berr', 'grape', 'orange', 'lemon', 'lime', 'avocado', 'tomato', 'potato', 'onion', 'garlic', 'lettuce', 'spinach', 'kale', 'carrot', 'celery', 'pepper', 'cucumber', 'broccoli', 'cauliflower', 'zucchini', 'squash', 'mushroom', 'herb', 'cilantro', 'parsley', 'basil', 'fruit', 'veg', 'salad', 'pear', 'peach', 'plum', 'melon', 'mango', 'pineapple', 'corn', 'bean sprout', 'ginger', 'clementine', 'cherr'],
  'Dairy & eggs': ['milk', 'egg', 'cheese', 'yogurt', 'yoghurt', 'butter', 'cream', 'sour cream', 'cottage', 'creamer', 'oat milk', 'almond milk', 'parmesan', 'mozzarella', 'ricotta', 'feta', 'cheddar', 'half and half'],
  'Meat & seafood': ['chicken', 'beef', 'pork', 'turkey', 'bacon', 'sausage', 'ham', 'steak', 'ground', 'salmon', 'shrimp', 'fish', 'tuna steak', 'lamb', 'hot dog', 'deli'],
  Bakery: ['bread', 'bagel', 'bun', 'roll', 'tortilla', 'muffin', 'croissant', 'pita', 'cake', 'english muffin'],
  Pantry: ['pasta', 'rice', 'flour', 'sugar', 'oil', 'vinegar', 'sauce', 'soup', 'can', 'beans', 'cereal', 'oat', 'peanut butter', 'jelly', 'jam', 'honey', 'spice', 'salt', 'pepper flakes', 'broth', 'stock', 'syrup', 'ketchup', 'mustard', 'mayo', 'dressing', 'tuna', 'baking', 'noodle', 'quinoa', 'coconut milk', 'black pepper', 'spaghetti', 'ziti', 'penne', 'lentil', 'chickpea', 'cornstarch', 'ground cumin', 'ground cinnamon', 'chili powder', 'garlic powder', 'onion powder', 'chicken broth', 'chicken stock', 'beef broth', 'beef stock', 'tomato sauce', 'tomato paste', 'diced tomato', 'crushed tomato', 'vegetable oil', 'vegetable broth'],
  Snacks: ['chip', 'cracker', 'cookie', 'pretzel', 'popcorn', 'granola', 'bar', 'snack', 'goldfish', 'candy', 'chocolate', 'nuts', 'fruit snack', 'applesauce pouch'],
  Frozen: ['frozen', 'ice cream', 'pizza', 'waffle', 'nugget', 'popsicle', 'ice'],
  Drinks: ['juice', 'soda', 'water', 'coffee', 'tea', 'sparkling', 'gatorade', 'lemonade', 'wine', 'beer'],
  'Baby & kids': ['diaper', 'wipe', 'formula', 'baby', 'pull-up', 'pullup', 'pouch', 'sippy'],
  Household: ['paper towel', 'toilet paper', 'tp', 'detergent', 'dish', 'soap', 'trash bag', 'garbage bag', 'foil', 'plastic wrap', 'ziploc', 'sponge', 'cleaner', 'bleach', 'battery', 'batteries', 'light bulb', 'napkin', 'laundry', 'dryer sheet'],
  'Personal care': ['shampoo', 'conditioner', 'toothpaste', 'toothbrush', 'floss', 'deodorant', 'lotion', 'sunscreen', 'razor', 'bandaid', 'band-aid', 'tylenol', 'ibuprofen', 'medicine', 'vitamin', 'tissue', 'kleenex'],
}

export function guessAisle(name: string): string {
  const n = ` ${name.toLowerCase()} `
  // Longer keywords first so "peanut butter" beats "butter".
  let best: { aisle: string; len: number } | null = null
  for (const [aisle, words] of Object.entries(WORDS)) {
    for (const w of words) {
      if (n.includes(w) && (!best || w.length > best.len)) best = { aisle, len: w.length }
    }
  }
  return best?.aisle ?? 'Other'
}
