// Turns recipe lines ("1 1/2 pounds ground beef, browned") into what you'd put
// on a shopping list ("Ground beef · 1 1/2 lb"). It all happens on the phone.
//
// The amount rides along in the item's name after a " · ", so nothing about how
// groceries are stored has to change. `splitItem` takes the two apart again.

const SEP = ' · '

export interface Item {
  name: string
  amount?: string
}

export function splitItem(text: string): Item {
  const at = text.indexOf(SEP)
  return at < 0 ? { name: text.trim() } : { name: text.slice(0, at).trim(), amount: text.slice(at + SEP.length).trim() || undefined }
}

export const joinItem = (name: string, amounts: string[] = []) => (amounts.length ? name + SEP + amounts.join(' + ') : name)

/** Same thing to buy, whatever the amount, capitals or plural: "Eggs" and "Egg · 2" match. */
export function itemKey(text: string): string {
  const n = splitItem(text).name.toLowerCase().replace(/\s+/g, ' ')
  if (/(ss|us|is)$/.test(n)) return n
  return n
    .replace(/ies$/, 'y')
    .replace(/oes$/, 'o')
    .replace(/(ch|sh|x)es$/, '$1')
    .replace(/s$/, '')
}

const FRACTIONS = '¼½¾⅐⅑⅒⅓⅔⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞'
const NUM = `(?:\\d+\\s*[${FRACTIONS}]|\\d+(?:\\s+|-)\\d+\\s*[/⁄]\\s*\\d+|\\d+\\s*[/⁄]\\s*\\d+|\\d+(?:\\.\\d+)?|[${FRACTIONS}])`
const QTY = new RegExp(`^(?:(?:about|approximately|approx\\.?|around|roughly|~)\\s*)?(${NUM}(?:\\s*(?:-|–|—|to|or)\\s*${NUM})?|(?:an?|one|two|three|four|five|six|half an?)(?=\\s))\\s*`, 'i')

/** Units worth taking to the store, and how to write them. An empty label means the amount isn't (you buy a bottle, not a teaspoon). */
const UNITS: [RegExp, string][] = [
  [/^(?:pounds?|lbs?)\b\.?/i, 'lb'],
  [/^(?:fluid ounces?|fl\.? ?oz)\b\.?/i, 'fl oz'],
  [/^(?:ounces?|oz)\b\.?/i, 'oz'],
  [/^(?:kilograms?|kilos?|kgs?)\b\.?/i, 'kg'],
  [/^(?:grams?|gr?|gms?)\b\.?/i, 'g'],
  [/^(?:millilit(?:er|re)s?|mls?)\b\.?/i, 'ml'],
  [/^(?:lit(?:er|re)s?|l)\b\.?/i, 'l'],
  [/^(?:quarts?|qts?)\b\.?/i, 'qt'],
  [/^(?:pints?|pts?)\b\.?/i, 'pt'],
  [/^(?:gallons?|gal)\b\.?/i, 'gal'],
  [/^cups?\b\.?/i, 'cup'],
  [/^(?:tablespoons?|tbsps?|tbs|tbls?p?)\b\.?/i, ''],
  [/^(?:teaspoons?|tsps?)\b\.?/i, ''],
  [/^c\.?(?=\s)/i, 'cup'],
  [/^t\.?(?=\s)/i, ''],
  [/^(?:pinch(?:es)?|dash(?:es)?|drops?|splash|drizzle|handfuls?|knobs?|sprigs?|cloves?|leaves|slices?|inch(?:es)?|pieces?)\b/i, ''],
  [/^(?:tins?|cans?)\b/i, 'can'],
  [/^(?:packages?|packets?|pkgs?|packs?)\b\.?/i, 'pack'],
  [/^jars?\b/i, 'jar'],
  [/^bottles?\b/i, 'bottle'],
  [/^bags?\b/i, 'bag'],
  [/^box(?:es)?\b/i, 'box'],
  [/^containers?\b/i, 'container'],
  [/^bunch(?:es)?\b/i, 'bunch'],
  [/^heads?\b/i, 'head'],
  [/^(?:stalks?|ribs?)\b/i, 'stalk'],
  [/^sticks?\b/i, 'stick'],
  [/^loa(?:f|ves)\b/i, 'loaf'],
  [/^(?:sheets?|fillets?|filets?)\b/i, ''],
]
const PLURAL: Record<string, string> = { box: 'boxes', bunch: 'bunches', loaf: 'loaves' }
const COUNTED = new Set(['cup', 'can', 'pack', 'jar', 'bottle', 'bag', 'box', 'container', 'bunch', 'head', 'stalk', 'stick', 'loaf'])

const SIZE = /^(?:(?:extra[- ])?(?:large|small)|medium|(?:small|medium)[- ]to[- ](?:medium|large)|big|heaping|level|scant|generous|good)(?:[- ]sized?)?\s+/i
/** How it's prepared at home, which the store doesn't care about. "Diced tomatoes" and "shredded cheese" are products, so those stay. */
const PREP =
  /^(?:(?:finely|freshly|thinly|roughly|coarsely|lightly|firmly|loosely|well|very)[- ]*|(?:chopped|minced|sliced|peeled|cubed|julienned|melted|softened|beaten|cooked|uncooked|packed|washed|rinsed|drained|trimmed|halved|quartered|deveined|pitted|cold|warm|hot|ripe|cracked|grated|toasted|room[- ]temperature|optional)\s+|(?:diced|crushed)\s+(?!tomato|pineapple|green chil|chil|red pepper)|(?:(?:thin|thick)\s+)?slices?\s+of\s+|each\s+|and\s+|of\s+|the\s+)/i
/** On their own before a comma these are the start of a name: "boneless, skinless chicken breasts". */
const HALF_NAME = /^(?:(?:bone[- ]in|skin[- ]on|boneless|skinless|lean|extra[- ]lean|fresh|frozen|dried|unsalted|salted|low[- ]sodium|reduced[- ]sodium|plain|full[- ]fat|low[- ]fat|day[- ]old|sweet|thick[- ]cut|raw|large|small|medium|ripe|firm)\s*)+$/i
const TAIL =
  /\s+(?:to taste|as needed|if (?:needed|desired|using)|for (?:serving|garnish\w*|topping|frying|greasing|dusting|drizzling|the)\b.*|at room temperature|plus (?:more|extra)\b.*|or (?:more|to taste|as needed|\d)\b.*|such as\b.*|like\b.*|cut (?:into|in)\b.*|(?:finely |roughly |thinly |freshly )?(?:chopped|minced|diced|sliced|grated|melted|softened|peeled|beaten|divided|drained|optional|cubed|halved|quartered))$/i

function quantity(s: string): { qty: string; unit: string; label: string; rest: string } | null {
  const m = QTY.exec(s)
  if (!m) return null
  let rest = s.slice(m[0].length).replace(SIZE, '')
  // "2 x 400g tins": the 2 is what matters.
  rest = rest.replace(/^[x×]\s*\d+(?:\.\d+)?\s*(?:g|kg|ml|l|oz)\b\s*/i, '')
  // "1 14.5-ounce can": the size of the can.
  rest = rest.replace(/^\d+(?:\.\d+)?\s*-?\s*(?:ounces?|oz|g|ml)\.?\s+(?=(?:cans?|tins?|jars?|packages?|pkgs?|packs?|bags?|box(?:es)?|bottles?|containers?)\b)/i, '')
  const words: Record<string, string> = { a: '1', an: '1', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', 'half a': '½', 'half an': '½' }
  const qty = (words[m[1].toLowerCase()] ?? m[1])
    .replace(/\s+/g, ' ')
    .replace(/⁄/g, '/')
    .replace(/(\d+)\.(\d+)/g, (all, whole: string, part: string) => {
      const f = DECIMALS[part.slice(0, 2).padEnd(2, '0')]
      return !f ? all : whole === '0' ? f : f[0] === '0' ? whole : `${whole} ${f}`
    })
    .trim()
  for (const [re, unit] of UNITS) {
    const u = re.exec(rest)
    if (!u) continue
    const many = COUNTED.has(unit) && !/^(?:1|0?\.\d+|\d+\/\d+|[^\d\s])$/.test(qty)
    return { qty, unit, label: unit && `${qty} ${many ? (PLURAL[unit] ?? `${unit}s`) : unit}`, rest: rest.slice(u[0].length).trim() }
  }
  return { qty, unit: 'count', label: qty, rest }
}

/** Many sites publish "0.333 cup". Nobody shops like that. */
const DECIMALS: Record<string, string> = { '00': '0', '25': '1/4', '33': '1/3', '50': '1/2', '66': '2/3', '67': '2/3', '75': '3/4' }

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

/** One line of a recipe as a shopping list item, or null for headings, water and blanks. */
export function toItem(line: string): string | null {
  let s = line
    .replace(/\[([^\]|]*)\|[^\]]*\]/g, '$1')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/[\u00a0\u2000-\u200b\u202f]/g, ' ')
    .replace(/^[\s•·▢☐□◻▪●*–—-]+/, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!s || /:$/.test(s)) return null
  // Notes in brackets, inner ones first.
  for (let i = 0; i < 4 && /\([^()]*\)/.test(s); i++) s = s.replace(/\s*\([^()]*\)/g, ' ')
  s = s.replace(/[()*]/g, ' ').replace(/\s+/g, ' ').replace(/\s+,/g, ',').trim()
  const juice = /^(?:(?:the )?(?:juice|zest)(?: and (?:juice|zest))? (?:of|from) )/i
  s = s.replace(juice, '').replace(/^(?:scant|heaping|generous)\s+(?=[\d¼-¾⅐-⅞])/i, '')

  let label = ''
  const first = quantity(s)
  if (first) {
    s = first.rest
    label = first.label
    // "500g / 1 lb beef", "1 cup plus 2 tablespoons flour"
    for (let i = 0; i < 3; i++) {
      const more = /^(?:\/|plus|\+|and|or)\s*(.+)$/i.exec(s)
      const q = more && quantity(more[1])
      if (!q) break
      s = q.rest
    }
    s = s.replace(juice, '')
  }

  const parts = s.split(/,|;|\s[–—-]\s/).map((p) => p.trim()).filter(Boolean)
  let name = ''
  for (const part of parts) {
    let p = part
    for (let i = 0; i < 8; i++) {
      const next = p.replace(SIZE, '').replace(PREP, '')
      if (next === p) break
      p = next
    }
    for (let i = 0; i < 4; i++) p = p.replace(TAIL, '')
    p = p.trim()
    if (!p) continue
    name = name ? `${name} ${p}` : p
    if (!HALF_NAME.test(name)) break
  }
  name = name
    .replace(/\b(?:fresh(?:ly)? )?(?:ground|cracked) (?=black pepper|white pepper)/gi, '')
    .replace(/^garlic cloves?$/i, 'garlic')
    .replace(/\.$/, '')
    .trim()
  if (!name || !/\p{L}/u.test(name) || /^(?:(?:tap|ice|boiling|pasta) )?water$|^ice(?: cubes?)?$/i.test(name)) return null
  // Garlic is bought by the head, whatever the recipe counts in.
  if (/^garlic$/i.test(name)) label = ''
  return joinItem(cap(name.slice(0, 60).trim()), label ? [label] : [])
}

/** Tidy lines from a recipe into a shopping list, each thing once with its amounts together. */
export function toItems(lines: string[], max = 40): string[] {
  const out = new Map<string, { name: string; amounts: string[] }>()
  for (const line of lines) {
    const text = toItem(line)
    if (!text) continue
    const { name, amount } = splitItem(text)
    const key = itemKey(name)
    const cur = out.get(key) ?? { name, amounts: [] }
    if (amount) cur.amounts.push(amount)
    out.set(key, cur)
  }
  return [...out.values()].slice(0, max).map((i) => joinItem(i.name, i.amounts))
}

const STEP = /^\s*(?:step\s*)?\d+\s*[.):]\s+\D/i
const startsWithAmount = (line: string) => !STEP.test(line) && /^[\s•·▢☐□◻▪●*–—-]*(?:\d|[¼½¾⅐-⅞])/.test(line)

/**
 * What someone typed or pasted under "What you buy". Plain words can be split
 * by commas ("milk, eggs"). A line that starts with an amount came from a
 * recipe, where a comma starts the prep ("1 onion, diced").
 */
export function parseIngredients(text: string): string[] {
  const out: string[] = []
  for (const line of text.split('\n')) {
    if (splitItem(line).amount) out.push(line.trim())
    else if (startsWithAmount(line)) out.push(...toItems(line.split(/,\s*(?=\d|[¼½¾⅐-⅞])/)))
    else out.push(...line.split(',').map((s) => s.trim()).filter(Boolean))
  }
  return out.slice(0, 40)
}

/** The ingredients inside a recipe somebody typed in: the "Ingredients" part, or else the lines that start with an amount. */
export function fromRecipeText(text = ''): string[] {
  const lines = text.split('\n').map((l) => l.trim())
  const start = lines.findIndex((l) => /^\W*ingredients?\b.{0,20}$/i.test(l))
  if (start >= 0) {
    const rest = lines.slice(start + 1)
    const end = rest.findIndex((l) => STEP.test(l) || /^\W*(?:instructions?|directions?|method|steps?|preparation|how to\b.*|notes?|nutrition\b.*)\W*$/i.test(l))
    const found = toItems(end >= 0 ? rest.slice(0, end) : rest.filter((l) => l.length < 90 && !/[.!]$/.test(l)))
    if (found.length) return found
  }
  // A step like "2 minutes on each side" starts with a number too.
  return toItems(lines.filter((l) => startsWithAmount(l) && l.length < 90 && !/^\W*[\d\s–-]+(?:minutes?|mins?|hours?|hrs?|servings?|people|°|degrees)/i.test(l)))
}

const PANTRY = new Set(
  (
    'salt,kosher salt,sea salt,table salt,pepper,black pepper,white pepper,salt and pepper,salt and black pepper,salt & pepper,kosher salt and black pepper,' +
    'oil,olive oil,extra virgin olive oil,extra-virgin olive oil,vegetable oil,canola oil,cooking oil,cooking spray,nonstick cooking spray,' +
    'sugar,white sugar,granulated sugar,brown sugar,light brown sugar,flour,all-purpose flour,all purpose flour,plain flour,cornstarch,baking powder,baking soda,vanilla,vanilla extract,pure vanilla extract,neutral oil,flaky salt,fine sea salt,coarse salt,kosher salt and pepper,' +
    'cumin,ground cumin,cinnamon,ground cinnamon,nutmeg,ground nutmeg,paprika,smoked paprika,chili powder,garlic powder,onion powder,oregano,dried oregano,dried basil,dried thyme,dried parsley,' +
    'italian seasoning,cayenne,cayenne pepper,red pepper flakes,crushed red pepper flakes,crushed red pepper,turmeric,ground turmeric,ground ginger,ground coriander,bay leaf,bay leave'
  )
    .split(',')
    .map(itemKey),
)
/** Things most kitchens already have: offered, but not ticked. */
export const isPantry = (text: string) => PANTRY.has(itemKey(text))
