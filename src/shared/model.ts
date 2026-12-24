// Shared between the browser app and the Netlify functions.
// Every record carries `updatedAt` (ms) so two devices can merge per item:
// the newer edit wins, and deletes are kept as tombstones so they sync too.

export interface Base {
  id: string
  updatedAt: number
  deleted?: boolean
  ownerOnly?: string // userId: a private item only its owner can see
  by?: string // userId of whoever changed it last (set by the server)
}

export type Repeat = 'daily' | 'weekdays' | 'weekly' | 'biweekly' | 'monthly'

export interface Todo extends Base {
  title: string
  done: boolean
  due?: string // YYYY-MM-DD
  doneAt?: number
  repeat?: Repeat // recurring: checking it off moves `due` to the next date
  /** Who it's for: a grown-up's userId, or "kid:<kid id>". Sealed with the rest of the to-do. */
  assignee?: string
  /** "HH:MM" on the day it's due: send a notification then. Sealed too; the server gets only the moment (see remind.ts). */
  remindAt?: string
}

export interface Grocery extends Base {
  name: string
  aisle: string
  checked: boolean
  staple?: boolean // one of the household's "usuals"
  stocked?: boolean // a staple that's off the list until it runs low again
}

export interface Note extends Base {
  text: string
  pinned?: boolean
  createdAt: number
  forHelpers?: boolean // visible to helpers who can see notes
}

export interface Meal extends Base {
  name: string
  emoji?: string
  ingredients: string[]
  favorite?: boolean
  recipeUrl?: string // a link to the recipe (Pinterest, a blog, anywhere)
  recipeText?: string // the recipe itself, typed or pasted in
}

/** One planned dinner. `id` is the date (YYYY-MM-DD). */
export interface PlanDay extends Base {
  mealId?: string
  text?: string // free text, e.g. "Leftovers" or "Pizza night out"
  cook?: string // userId of whoever is making it
}

export type EventKind = 'appointment' | 'meeting' | 'trip' | 'school' | 'birthday' | 'other'

/** Something coming up: an appointment, a meeting, a trip. Not a full calendar. */
export interface HomeEvent extends Base {
  title: string
  kind: EventKind
  date: string // YYYY-MM-DD
  endDate?: string // last day, for trips and other multi-day things
  time?: string // "HH:MM"
  forHelpers?: boolean // helpers who can see "Coming up" will see it
}

export type AgeGroup = 'baby' | 'little' | 'kid' | 'teen'

export interface Kid extends Base {
  name: string
  ageGroup: AgeGroup
  runsCold: boolean
  color: string
}

export interface Place {
  name: string
  lat: number
  lon: number
  timezone?: string
}

/** A stretch with no school: winter break, spring break, summer. Both days count. */
export interface SchoolBreak {
  id: string
  name: string
  from: string // first day off, YYYY-MM-DD
  to: string // last day off, YYYY-MM-DD
}

export interface Schedule {
  enabled: boolean
  days: number[] // 0 = Sunday
  dropoff: string // "HH:MM"
  pickup: string // "HH:MM"
  offDates?: string[] // one-off days with no school (YYYY-MM-DD)
  breaks?: SchoolBreak[]
}

export const defaultSchedule = (): Schedule => ({ enabled: true, days: [1, 2, 3, 4, 5], dropoff: '08:00', pickup: '15:00' })

export interface Settings extends Base {
  place?: Place
  units: 'F' | 'C'
  householdName?: string
  schedule?: Schedule
}

export interface Collections {
  todos: Record<string, Todo>
  groceries: Record<string, Grocery>
  notes: Record<string, Note>
  kids: Record<string, Kid>
  meals: Record<string, Meal>
  plan: Record<string, PlanDay>
  events: Record<string, HomeEvent>
}

export type CollectionName = keyof Collections

export const COLLECTIONS: CollectionName[] = ['todos', 'groceries', 'notes', 'kids', 'meals', 'plan', 'events']

export interface HouseholdData extends Collections {
  settings: Settings
}

export type Role = 'household' | 'helper'
export type HelperSection = 'outfits' | 'groceries' | 'notes' | 'meals' | 'events'

export const HELPER_SECTIONS: { id: HelperSection; label: string; hint: string }[] = [
  { id: 'outfits', label: 'What to wear & pickup', hint: 'Weather, outfit picks and school times' },
  { id: 'groceries', label: 'Grocery list', hint: 'They can add and check things off' },
  { id: 'meals', label: 'Dinner plan', hint: 'What’s for dinner this week' },
  { id: 'events', label: 'Coming up you share with helpers', hint: 'Only items you mark “Share with helpers”' },
  { id: 'notes', label: 'Notes you share with helpers', hint: 'Only notes you mark “Share with helpers”' },
]

export interface Member {
  userId: string
  name: string
  email?: string
  joinedAt: number
  role?: Role // missing means 'household' (members from before roles existed)
  sections?: HelperSection[]
  pub?: JsonWebKey // this person's account key (public half), for sealing the household keys to them
  fp?: string // short fingerprint of `pub`
  /** Locked households: the name others see, sealed with the "common" key. `name` is then empty. */
  nameEnc?: string
}

export interface FamilyDoc extends HouseholdData {
  id: string
  name: string
  members: Member[]
  createdAt: number
  /** Locked with end-to-end encryption: items are sealed envelopes (see envelope.ts). */
  encrypted?: boolean
  nameEnc?: string // the household's name, sealed with the "common" key
  keys?: { epoch: number; rotate?: boolean; wraps: Record<string, { fp: string; scope: string; box: string; epoch: number }> }
}

export const emptyCollections = (): Collections => ({
  todos: {},
  groceries: {},
  notes: {},
  kids: {},
  meals: {},
  plan: {},
  events: {},
})

export const defaultSettings = (): Settings => ({
  id: 'settings',
  updatedAt: 0,
  units: 'F',
})

function newer<T extends Base>(a: T | undefined, b: T | undefined): T | undefined {
  if (!a) return b
  if (!b) return a
  return b.updatedAt > a.updatedAt ? b : a
}

/** Merge two maps of records, keeping the newest version of each id. */
export function mergeMap<T extends Base>(a: Record<string, T>, b: Record<string, T>): Record<string, T> {
  const out: Record<string, T> = { ...a }
  for (const [id, item] of Object.entries(b)) {
    out[id] = newer(out[id], item)!
  }
  return out
}

export function mergeHousehold<T extends HouseholdData>(base: T, incoming: Partial<HouseholdData>): T {
  const out = { ...base }
  for (const c of COLLECTIONS) {
    if (incoming[c]) (out as HouseholdData)[c] = mergeMap(base[c] as never, incoming[c] as never) as never
  }
  if (incoming.settings) out.settings = newer(base.settings, incoming.settings)!
  return out
}

const TOMBSTONE_TTL = 30 * 24 * 60 * 60 * 1000

/** Drop deletes older than 30 days so the household doc doesn't grow forever. */
export function pruneTombstones<T extends HouseholdData>(doc: T, now = Date.now()): T {
  const out = { ...doc }
  for (const c of COLLECTIONS) {
    const map: Record<string, Base> = {}
    for (const [id, item] of Object.entries(doc[c] as Record<string, Base>)) {
      if (item.deleted && now - item.updatedAt > TOMBSTONE_TTL) continue
      map[id] = item
    }
    ;(out as HouseholdData)[c] = map as never
  }
  return out
}

/** Only accept records that look like ours; never trust shapes from the client blindly. */
export function sanitizeIncoming(input: unknown): Partial<HouseholdData> {
  const out: Partial<HouseholdData> = {}
  if (!input || typeof input !== 'object') return out
  const src = input as Record<string, unknown>
  for (const c of COLLECTIONS) {
    const raw = src[c]
    if (!raw || typeof raw !== 'object') continue
    const map: Record<string, Base> = {}
    for (const [id, item] of Object.entries(raw as Record<string, unknown>).slice(0, 2000)) {
      if (!item || typeof item !== 'object') continue
      const rec = item as Base
      if (typeof rec.id !== 'string' || rec.id !== id || id.length > 64) continue
      if (typeof rec.updatedAt !== 'number') continue
      const json = JSON.stringify(rec)
      if (json.length > 8000) continue
      map[id] = rec
    }
    ;(out as Record<string, unknown>)[c] = map
  }
  const s = src.settings as Settings | undefined
  if (s && typeof s === 'object' && typeof s.updatedAt === 'number' && JSON.stringify(s).length < 4000) {
    out.settings = { ...s, id: 'settings' }
  }
  return out
}

export function uid(): string {
  const bytes = new Uint8Array(10)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (b) => b.toString(36).padStart(2, '0')).join('').slice(0, 16)
}
