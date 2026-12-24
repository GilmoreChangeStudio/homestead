import { guessAisle } from './aisles'
import { itemKey, splitItem } from './ingredients'
import { live, store, uid } from './store'

/** Adds a grocery, reviving a matching usual or existing item instead of duplicating it. */
export function addGrocery(name: string) {
  const same = live(store.get().groceries).filter((g) => itemKey(g.name) === itemKey(name))
  const existing = same.find((g) => !g.checked && !g.stocked) ?? same[0]
  if (!existing) {
    store.upsert('groceries', { id: uid(), updatedAt: 0, name, aisle: guessAisle(splitItem(name).name), checked: false })
    return
  }
  // An amount from last time's recipe is out of date. A usual keeps its own name.
  const bought = existing.checked && !existing.staple
  store.update('groceries', existing.id, { checked: false, stocked: false, ...(bought ? { name } : {}) })
}
