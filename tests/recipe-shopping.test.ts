import { describe, expect, it } from 'vitest'
import { fromRecipeText, isPantry, itemKey, parseIngredients, toItem, toItems } from '../src/lib/ingredients'
import { shoppingLines } from '../src/lib/meals'
import { ingredientsIn, isPublicAddress, publicLookup, readRecipe, webAddress, type Fetcher } from '../netlify/lib/recipe-page'

describe('a recipe line becomes something to buy', () => {
  const cases: [string, string | null][] = [
    ['1 1/2 pounds ground beef, browned', 'Ground beef · 1 1/2 lb'],
    ['1½ lbs. lean ground beef', 'Lean ground beef · 1½ lb'],
    ['2 (15 ounce) cans black beans, rinsed and drained', 'Black beans · 2 cans'],
    ['1 14.5-ounce can diced tomatoes', 'Diced tomatoes · 1 can'],
    ['2 x 400g tins chopped tomatoes', 'Tomatoes · 2 cans'],
    ['1 large yellow onion, finely chopped', 'Yellow onion · 1'],
    ['3 cloves garlic, minced', 'Garlic'],
    ['4 garlic cloves', 'Garlic'],
    ['2 tablespoons olive oil', 'Olive oil'],
    ['1 cup plus 2 tablespoons all-purpose flour', 'All-purpose flour · 1 cup'],
    ['500g / 1 lb beef mince', 'Beef mince · 500 g'],
    ['4 boneless, skinless chicken breasts', 'Boneless skinless chicken breasts · 4'],
    ['1/2 cup freshly grated Parmesan cheese, plus more for serving', 'Parmesan cheese · 1/2 cup'],
    ['Juice of 1 lemon', 'Lemon · 1'],
    ['Salt and freshly ground black pepper, to taste', 'Salt and black pepper'],
    ['1/2 teaspoon freshly ground black pepper', 'Black pepper'],
    ['2 cups shredded cheddar cheese', 'Shredded cheddar cheese · 2 cups'],
    ['1 bunch fresh cilantro, chopped', 'Fresh cilantro · 1 bunch'],
    ['▢ 8 ounces sour cream (room temperature)', 'Sour cream · 8 oz'],
    ['2-3 carrots, peeled', 'Carrots · 2-3'],
    ['1 cup butter or margarine', 'Butter or margarine · 1 cup'],
    ['2 1/2 cups chicken or vegetable broth', 'Chicken or vegetable broth · 2 1/2 cups'],
    ['1 bunch kale or 2 cups spinach', 'Kale · 1 bunch'],
    ['1 c. granulated sugar', 'Granulated sugar · 1 cup'],
    ['0.333 cup salsa', 'Salsa · 1/3 cup'],
    ['1 14- ounce can of coconut milk', 'Coconut milk · 1 can'],
    ['Scant 2 cups rice', 'Rice · 2 cups'],
    ['1.5 pounds chicken thighs', 'Chicken thighs · 1 1/2 lb'],
    ['For the sauce:', null],
    ['1/4 cup warm water', null],
    ['', null],
  ]
  it.each(cases)('%s', (line, want) => expect(toItem(line)).toBe(want))

  it('puts the same thing together', () => {
    expect(toItems(['1 egg', '2 large eggs', '1 tsp salt'])).toEqual(['Egg · 1 + 2', 'Salt'])
  })
  it('knows pantry basics, but not fresh things', () => {
    expect(['Kosher salt', 'Olive oil', 'Bay leaves', 'Flour · 2 cups'].every(isPantry)).toBe(true)
    expect(['Butter', 'Fresh basil', 'Chili seasoning', 'Bell pepper'].some(isPantry)).toBe(false)
  })
  it('matches plurals and ignores amounts', () => {
    expect(itemKey('Tomatoes · 3')).toBe(itemKey('tomato'))
    expect(itemKey('Berries')).toBe(itemKey('berry'))
    expect(itemKey('Hummus')).toBe('hummus')
  })
})

describe('typed ingredients', () => {
  it('still splits plain words by commas', () => expect(parseIngredients('Ground beef, taco shells\nSalsa')).toEqual(['Ground beef', 'taco shells', 'Salsa']))
  it('reads recipe lines, commas and all', () =>
    expect(parseIngredients('1 onion, diced\n2 carrots, 1 lb beef\nMilk')).toEqual(['Onion · 1', 'Carrots · 2', 'Beef · 1 lb', 'Milk']))
  it('keeps its own amounts when edited again', () => expect(parseIngredients('Ground beef · 1 lb + 2 lb\nEggs')).toEqual(['Ground beef · 1 lb + 2 lb', 'Eggs']))
})

describe('a recipe typed into the app', () => {
  it('uses the ingredients part and stops at the steps', () =>
    expect(fromRecipeText('Nana’s chili\nIngredients\n1 lb ground beef\nChili seasoning\n\nDirections\n1. Brown 1 lb beef.\n2. Simmer.')).toEqual(['Ground beef · 1 lb', 'Chili seasoning']))
  it('finds amounts without a heading, and skips steps', () =>
    expect(fromRecipeText('1 lb ground beef\n2 cans kidney beans\n1. Brown the beef\n2) Add beans\n20 minutes on low')).toEqual(['Ground beef · 1 lb', 'Kidney beans · 2 cans']))
  it('finds nothing in plain steps', () => expect(fromRecipeText('Brown the beef. Add beans.')).toEqual([]))
})

it('adds up a shopping list across dinners', () => {
  const lines = shoppingLines(
    [{ name: 'Tacos', ingredients: ['Ground beef · 1 lb', 'Tomato'] }, { name: 'Chili', ingredients: ['ground beef · 2 lb', 'Salt'] }],
    { g: { id: 'g', updatedAt: 1, name: 'Tomatoes', aisle: 'Produce', checked: false } },
  )
  expect(lines).toEqual([
    { name: 'Ground beef · 1 lb + 2 lb', meals: ['Tacos', 'Chili'], onList: false, pantry: false },
    { name: 'Tomato', meals: ['Tacos'], onList: true, pantry: false },
    { name: 'Salt', meals: ['Chili'], onList: false, pantry: true },
  ])
})

const ld = (o: unknown) => `<html><script type="application/ld+json">${JSON.stringify(o)}</script></html>`
const recipe = { '@type': ['Recipe', 'NewsArticle'], recipeIngredient: ['1 lb beef', '1 &frac12; cups <b>rice</b>', 'Salt &amp;amp; pepper'] }

describe('reading a recipe page', () => {
  it('finds the recipe inside a graph', () =>
    expect(ingredientsIn(ld({ '@graph': [{ '@type': 'WebPage' }, recipe] }))).toEqual(['1 lb beef', '1 ½ cups rice', 'Salt & pepper']))
  it('gets past a broken block and raw line breaks', () =>
    expect(ingredientsIn(`<script type='application/ld+json'>{oops</script><script type="application/ld+json">{"@type":"Recipe","description":"a\nb","recipeIngredient":["2 eggs"]}</script>`)).toEqual(['2 eggs']))
  it('reads older marked-up pages', () => expect(ingredientsIn('<li itemprop="recipeIngredient"><span>2</span> eggs</li>')).toEqual(['2 eggs']))
  it('finds nothing on other pages', () => expect(ingredientsIn(ld({ '@type': 'Article' }))).toEqual([]))

  it('isn’t slowed down by a hostile page', () => {
    const t = Date.now()
    for (const bit of ['<script application/ld+json>', '<a itemprop=ingredients>', '<a ', '<meta og:see_also '])
      ingredientsIn(bit.repeat(Math.ceil(4_000_000 / bit.length)))
    expect(Date.now() - t).toBeLessThan(6000)
  }, 20000)

  it('follows redirects, and a pin to its site', async () => {
    const pages: Record<string, Awaited<ReturnType<Fetcher>>> = {
      'https://pin.it/x': { status: 302, location: 'https://www.pinterest.com/pin/1/', html: '' },
      'https://www.pinterest.com/pin/1/': { status: 200, html: '<meta property="og:see_also" name="og:see_also" content="https://food.example/chili?a=1&amp;b=2" data-app="true"/>' },
      'https://food.example/chili?a=1&b=2': { status: 200, html: ld(recipe) },
    }
    expect(await readRecipe('https://pin.it/x', async (u) => pages[u.href])).toMatchObject({ ingredients: expect.arrayContaining(['1 lb beef']) })
  })
  it('says why it couldn’t', async () => {
    expect(await readRecipe('https://a.example/', async () => ({ status: 403, html: '' }))).toEqual({ problem: 'blocked' })
    expect(await readRecipe('https://a.example/', async () => ({ status: 200, html: 'hi' }))).toEqual({ problem: 'none' })
    expect(await readRecipe('https://a.example/', async () => Promise.reject(new Error('slow')))).toEqual({ problem: 'blocked' })
    expect(await readRecipe('https://a.example/', async () => ({ status: 302, location: 'http://127.0.0.1/', html: '' }))).toEqual({ problem: 'blocked' })
  })
  it('never opens private addresses', async () => {
    for (const bad of ['http://localhost/', 'http://127.0.0.1/', 'http://169.254.169.254/latest', 'http://2130706433/', 'http://[::1]/', 'http://[::ffff:10.0.0.1]/', 'https://a.example:8080/', 'https://u:p@a.example/', 'file:///etc/passwd', 'ftp://a.example/', 7])
      expect(webAddress(bad), String(bad)).toBeNull()
    expect(['10.1.2.3', '172.20.0.1', '192.168.1.1', '100.64.0.1', 'fd00::1', 'fe80::1', '64:ff9b::a00:1', '2002:a00:1::'].some(isPublicAddress)).toBe(false)
    expect(['93.184.216.34', '2606:4700::1111'].every(isPublicAddress)).toBe(true)
    // A name that points at a private address is refused when connecting.
    const code = await new Promise((done) => publicLookup('localhost', { all: true }, (e) => done(e?.code)))
    expect(code).toBe('EPRIVATE')
  })
})
