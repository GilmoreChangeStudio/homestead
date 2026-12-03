import {
  COLLECTIONS,
  type Base,
  type CollectionName,
  type FamilyDoc,
  type HelperSection,
  type HouseholdData,
  type Member,
  type Note,
  type HomeEvent,
} from './model.ts'

// Who can see and change what. This runs on the server, so a helper's phone
// never even receives the parts of the household they aren't shown.

export const roleOf = (m?: Member) => m?.role ?? 'household'

const HELPER_COLLECTIONS: Record<HelperSection, CollectionName[]> = {
  outfits: ['kids'],
  groceries: ['groceries'],
  meals: ['meals', 'plan'],
  notes: ['notes'],
  events: ['events'],
}

export function visibleCollections(m: Member): Set<CollectionName> {
  if (roleOf(m) === 'household') return new Set(COLLECTIONS)
  const out = new Set<CollectionName>()
  for (const s of m.sections ?? []) for (const c of HELPER_COLLECTIONS[s] ?? []) out.add(c)
  return out
}

export function canSeeItem(m: Member, c: CollectionName, item: Base): boolean {
  if (item.ownerOnly && item.ownerOnly !== m.userId) return false
  if (roleOf(m) === 'helper' && c === 'notes' && !(item as Note).forHelpers && item.ownerOnly !== m.userId) return false
  if (roleOf(m) === 'helper' && c === 'events' && !(item as HomeEvent).forHelpers) return false
  return true
}

/** The slice of the household this member is allowed to see. */
export function viewFor(doc: FamilyDoc, m: Member): FamilyDoc {
  const cols = visibleCollections(m)
  const out = { ...doc }
  for (const c of COLLECTIONS) {
    const map: Record<string, Base> = {}
    if (cols.has(c)) for (const [id, item] of Object.entries(doc[c] as Record<string, Base>)) if (canSeeItem(m, c, item)) map[id] = item
    ;(out as Record<string, unknown>)[c] = map
  }
  if (roleOf(m) === 'helper') {
    // Helpers see names only, not other people's email addresses.
    out.members = doc.members.map(({ email: _e, ...rest }) => (rest.userId === m.userId ? { ...rest, email: _e } : rest))
  }
  return out
}

// Helpers can change only what they can use: groceries, and notes they write.
const HELPER_WRITABLE: Partial<Record<CollectionName, HelperSection>> = { groceries: 'groceries', notes: 'notes' }

/** Drop any incoming change this member isn't allowed to make. */
export function allowedChanges(doc: FamilyDoc, m: Member, changes: Partial<HouseholdData>): Partial<HouseholdData> {
  const helper = roleOf(m) === 'helper'
  const out: Partial<HouseholdData> = {}
  for (const c of COLLECTIONS) {
    const incoming = changes[c] as Record<string, Base> | undefined
    if (!incoming) continue
    if (helper) {
      const section = HELPER_WRITABLE[c]
      if (!section || !(m.sections ?? []).includes(section)) continue
    }
    const map: Record<string, Base> = {}
    for (const [id, item] of Object.entries(incoming)) {
      const existing = (doc[c] as Record<string, Base>)[id]
      // Nobody can touch someone else's private item, or make an item private to someone else.
      if (existing?.ownerOnly && existing.ownerOnly !== m.userId) continue
      if (item.ownerOnly && item.ownerOnly !== m.userId) continue
      if (helper && c === 'notes') {
        // A helper may only write shared notes, and only edit ones they can see.
        if (existing && !(existing as Note).forHelpers) continue
        map[id] = { ...item, forHelpers: true } as Base
        continue
      }
      map[id] = item
    }
    ;(out as Record<string, unknown>)[c] = map
  }
  if (changes.settings && !helper) out.settings = changes.settings
  return out
}

export const canManage = (m?: Member) => !!m && roleOf(m) === 'household'
