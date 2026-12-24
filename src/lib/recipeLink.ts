import { api } from './api'
import { toItems } from './ingredients'
import { siteName } from './meals'

/** Gets a shopping list from a recipe's website. Throws with something kind to say when it can't. */
export async function ingredientsFromLink(url: string): Promise<string[]> {
  const site = siteName(url)
  const res = await api<{ ingredients?: string[]; problem?: 'address' | 'blocked' | 'none' }>('/api/recipe', { url }).catch((e: { status?: number }) => {
    if (e.status === 401) throw new Error('Log in from Household first, then try again.')
    if (e.status === 429) throw new Error('That’s a lot of recipes at once. Try again in a minute.')
    throw new Error('Couldn’t get online to look. Try again in a bit.')
  })
  const items = toItems(res.ingredients ?? [])
  if (items.length) return items
  throw new Error(
    res.problem === 'none'
      ? `We couldn’t find an ingredient list on ${site}.`
      : res.problem === 'address'
        ? 'That link doesn’t look right.'
        : `${site} wouldn’t let us read the recipe.`,
  )
}
