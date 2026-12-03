import { guessAisle } from './aisles'
import { live, store, uid } from './store'

/** Adds a grocery, reviving a matching usual or existing item instead of duplicating it. */
export function addGrocery(name: string) {
  const existing = live(store.get().groceries).find((g) => g.name.toLowerCase() === name.toLowerCase())
  if (existing) store.update('groceries', existing.id, { checked: false, stocked: false })
  else store.upsert('groceries', { id: uid(), updatedAt: 0, name, aisle: guessAisle(name), checked: false })
}
