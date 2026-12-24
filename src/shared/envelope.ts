import { COLLECTIONS, HELPER_SECTIONS, type Base, type CollectionName, type HelperSection, type HouseholdData, type Member, type Note, type HomeEvent, type Role } from './model.ts'
import { cleanReminder, type Reminder } from './remind.ts'

// End-to-end encryption: what the server stores for a locked household.
//
// Every item becomes an "envelope". The server can read only what it needs to
// merge edits and route them (id, time, deleted, whose private item, shared
// with helpers). Everything else is sealed on the phone with a household key
// the server never sees.

export interface Envelope extends Base {
  rem?: Reminder // when to send a to-do's reminder, with its words sealed
  k?: string // which key sealed it, e.g. "groceries.1", or "me" for a "Just me" item
  e?: string // base64 of iv + ciphertext; absent only on a delete
  by?: string
  forHelpers?: boolean
}

/** The keys a household holds. Helpers get only the ones for sections they were given. */
export type KeyName = 'house' | 'common' | 'kids' | 'groceries' | 'meals' | 'notesShared' | 'eventsShared'
export const KEY_NAMES: KeyName[] = ['house', 'common', 'kids', 'groceries', 'meals', 'notesShared', 'eventsShared']

const SECTION_KEYS: Record<HelperSection, KeyName> = {
  outfits: 'kids',
  groceries: 'groceries',
  meals: 'meals',
  notes: 'notesShared',
  events: 'eventsShared',
}

/** Which key names a member of this role may hold. */
export function keyNamesFor(role: Role, sections: HelperSection[] = []): KeyName[] {
  if (role === 'household') return [...KEY_NAMES]
  const out = new Set<KeyName>(['common'])
  for (const s of sections) if (SECTION_KEYS[s]) out.add(SECTION_KEYS[s])
  return KEY_NAMES.filter((k) => out.has(k))
}

/** A short label for what a member was given, so a household phone can tell when it changed. */
export const scopeOf = (role: Role, sections: HelperSection[] = []) =>
  role === 'household' ? 'household' : `helper:${HELPER_SECTIONS.map((s) => s.id).filter((s) => sections.includes(s)).join(',')}`

/** The key an item is sealed with. */
export function keyNameFor(c: CollectionName | 'settings', item: Partial<Note & HomeEvent>): KeyName {
  switch (c) {
    case 'settings':
      return 'common'
    case 'groceries':
      return 'groceries'
    case 'kids':
      return 'kids'
    case 'meals':
    case 'plan':
      return 'meals'
    case 'notes':
      return item.forHelpers ? 'notesShared' : 'house'
    case 'events':
      return item.forHelpers ? 'eventsShared' : 'house'
    default:
      return 'house'
  }
}

/** Fields the server may read. Everything else is inside `e`. */
export const OPEN_FIELDS = ['id', 'updatedAt', 'deleted', 'ownerOnly', 'forHelpers', 'by', 'k', 'e', 'rem'] as const

const MAX_SEALED = 12_000

function cleanEnvelope(id: string, v: unknown): Envelope | null {
  if (!v || typeof v !== 'object') return null
  const r = v as Record<string, unknown>
  if (r.id !== id || typeof r.updatedAt !== 'number') return null
  const out: Envelope = { id, updatedAt: r.updatedAt }
  if (r.deleted === true) out.deleted = true
  if (typeof r.ownerOnly === 'string' && r.ownerOnly.length <= 64) out.ownerOnly = r.ownerOnly
  if (r.forHelpers === true) out.forHelpers = true
  if (typeof r.k === 'string' && r.k.length <= 32) out.k = r.k
  if (typeof r.e === 'string' && r.e.length <= MAX_SEALED && /^[A-Za-z0-9+/=]*$/.test(r.e)) out.e = r.e
  const rem = out.deleted ? undefined : cleanReminder(r.rem)
  if (rem) out.rem = rem
  // A live item must be sealed. Only a delete may travel without contents.
  if (!out.deleted && !(out.k && out.e)) return null
  return out
}

/** Server side: accept only sealed items from a locked household, and nothing readable. */
export function sanitizeSealed(input: unknown): Partial<HouseholdData> {
  const out: Record<string, unknown> = {}
  if (!input || typeof input !== 'object') return out
  const src = input as Record<string, unknown>
  for (const c of COLLECTIONS) {
    const raw = src[c]
    if (!raw || typeof raw !== 'object') continue
    const map: Record<string, Envelope> = {}
    for (const [id, item] of Object.entries(raw as Record<string, unknown>).slice(0, 2000)) {
      if (id.length > 64) continue
      const env = cleanEnvelope(id, item)
      if (env) map[id] = env
    }
    out[c] = map
  }
  const s = cleanEnvelope('settings', src.settings)
  if (s && !s.deleted) out.settings = s
  return out as Partial<HouseholdData>
}

/** The key epoch an envelope was sealed with ("groceries.3" -> 3), or null for "Just me" items and deletes. */
export function epochOf(env: Envelope): number | null {
  if (!env.k || env.k === 'me') return null
  const n = Number(env.k.split('.')[1])
  return Number.isFinite(n) ? n : null
}

/** True if any of these sealed changes used keys older than the household's current ones. */
export function usesOldKeys(changes: Partial<HouseholdData>, epoch: number): boolean {
  for (const c of COLLECTIONS) {
    for (const env of Object.values((changes[c] ?? {}) as Record<string, Envelope>)) {
      const e = epochOf(env)
      if (e !== null && e !== epoch) return true
    }
  }
  const s = changes.settings as unknown as Envelope | undefined
  const e = s ? epochOf(s) : null
  return e !== null && e !== epoch
}

export const isSealed = (item: unknown) => !!item && typeof item === 'object' && typeof (item as Envelope).e === 'string'

/** A household member's sealed copy of the key ring, as stored on the server. */
export interface Wrap {
  fp: string // fingerprint of the account key it was sealed to
  scope: string // see scopeOf
  box: string
  epoch: number
}

export interface KeyState {
  epoch: number
  wraps: Record<string, Wrap> // by userId
  /** Someone left, was removed, lost access to sections, or lost a phone: a household phone should swap in new keys. */
  rotate?: boolean
}

/** What a member's phone is told about the keys: its own sealed ring, and who else has one. */
export interface KeyView {
  epoch: number
  rotate?: boolean
  mine: Wrap | null
  have: Record<string, { fp: string; scope: string; epoch: number }>
}

export function keyViewFor(keys: KeyState, userId: string): KeyView {
  const have: KeyView['have'] = {}
  for (const [id, w] of Object.entries(keys.wraps)) have[id] = { fp: w.fp, scope: w.scope, epoch: w.epoch }
  return { epoch: keys.epoch, rotate: !!keys.rotate, mine: keys.wraps[userId] ?? null, have }
}

/** Members whose phones need the ring sealed for them, from a household member's point of view. */
export function needsKeys(members: Member[], view: KeyView, roleOf: (m: Member) => Role): Member[] {
  return members.filter((m) => {
    if (!m.pub || !m.fp) return false
    const h = view.have[m.userId]
    return !h || h.fp !== m.fp || h.scope !== scopeOf(roleOf(m), m.sections) || h.epoch !== view.epoch
  })
}

export function cleanWrap(v: unknown): Wrap | null {
  if (!v || typeof v !== 'object') return null
  const w = v as Record<string, unknown>
  if (typeof w.fp !== 'string' || w.fp.length > 64) return null
  if (typeof w.scope !== 'string' || w.scope.length > 120) return null
  if (typeof w.box !== 'string' || w.box.length > 8000 || !/^[A-Za-z0-9+/=]+$/.test(w.box)) return null
  if (typeof w.epoch !== 'number') return null
  return { fp: w.fp, scope: w.scope, box: w.box, epoch: w.epoch }
}

export type { Base }
