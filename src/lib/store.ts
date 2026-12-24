import { useSyncExternalStore } from 'react'
import type { KeyView } from '../shared/envelope'
import {
  COLLECTIONS,
  defaultSettings,
  emptyCollections,
  mergeHousehold,
  uid,
  type Base,
  type CollectionName,
  type Collections,
  type HouseholdData,
  type Member,
  type Settings,
} from '../shared/model'

// Local-first store: everything is saved on the device immediately, and synced
// to the household when someone is signed in. Works offline and without an account.

export interface FamilyMeta {
  id: string
  name: string
  members: Member[]
  encrypted?: boolean
  keys?: KeyView
  /** Items this phone can't open yet, because nobody has shared the keys with it. */
  locked?: number
}

export interface AppState extends HouseholdData {
  dirty: Record<string, true> // "collection:id" or "settings" waiting to sync
  /** Each waiting item as it was before this phone changed it (null if new), for notifications. */
  prev?: Record<string, Base | null>
  family?: FamilyMeta
  onboarded: boolean
  lastSyncAt?: number
}

const KEY = 'homestead:v1'

function load(): AppState {
  const fresh: AppState = { ...emptyCollections(), settings: defaultSettings(), dirty: {}, onboarded: false }
  try {
    const raw = localStorage.getItem(KEY)
    if (raw) return { ...fresh, ...JSON.parse(raw) }
  } catch {
    /* storage unavailable: run in memory */
  }
  // Sensible unit default from the device locale.
  try {
    const region = new Intl.Locale(navigator.language).maximize().region
    if (region && !['US', 'LR', 'MM', 'BS', 'BZ', 'KY', 'PW'].includes(region)) fresh.settings.units = 'C'
  } catch {
    /* ignore */
  }
  return fresh
}

let state: AppState = load()
const listeners = new Set<() => void>()
const changeHooks = new Set<() => void>()

function persist() {
  try {
    localStorage.setItem(KEY, JSON.stringify(state))
  } catch {
    /* quota or private mode */
  }
}

function emit(local: boolean) {
  persist()
  listeners.forEach((l) => l())
  if (local) changeHooks.forEach((h) => h())
}

export const store = {
  get: () => state,
  subscribe(l: () => void) {
    listeners.add(l)
    return () => listeners.delete(l)
  },
  /** Called after every local edit (used to schedule a sync). */
  onLocalChange(h: () => void) {
    changeHooks.add(h)
    return () => changeHooks.delete(h)
  },
  set(patch: Partial<AppState>) {
    state = { ...state, ...patch }
    emit(false)
  },
  upsert<C extends CollectionName>(c: C, item: Collections[C][string]) {
    const rec = { ...item, updatedAt: Math.max(Date.now(), (item as Base).updatedAt + 1) }
    const key = `${c}:${rec.id}`
    const prev = state.prev ?? {}
    state = {
      ...state,
      [c]: { ...state[c], [rec.id]: rec },
      dirty: { ...state.dirty, [key]: true },
      prev: key in prev ? prev : { ...prev, [key]: (state[c][rec.id] as Base | undefined) ?? null },
    }
    emit(true)
  },
  update<C extends CollectionName>(c: C, id: string, patch: Partial<Collections[C][string]>) {
    const cur = state[c][id]
    if (!cur) return
    store.upsert(c, { ...cur, ...patch } as Collections[C][string])
  },
  remove(c: CollectionName, id: string) {
    store.update(c, id, { deleted: true } as never)
  },
  updateSettings(patch: Partial<Settings>) {
    state = {
      ...state,
      settings: { ...state.settings, ...patch, updatedAt: Math.max(Date.now(), state.settings.updatedAt + 1) },
      dirty: { ...state.dirty, settings: true },
    }
    emit(true)
  },
  /** The waiting items as they were before this phone changed them. */
  before(): HouseholdData {
    const out = { ...emptyCollections(), settings: state.settings } as HouseholdData
    for (const [key, item] of Object.entries(state.prev ?? {})) {
      const [c, id] = key.split(':') as [CollectionName, string]
      if (item && out[c]) (out[c] as Record<string, Base>)[id] = item
    }
    return out
  },
  /** Everything that changed locally since the last successful sync. */
  pendingChanges(): Partial<HouseholdData> {
    const out: Partial<HouseholdData> = {}
    for (const key of Object.keys(state.dirty)) {
      if (key === 'settings') {
        out.settings = state.settings
        continue
      }
      const [c, id] = key.split(':') as [CollectionName, string]
      const item = state[c]?.[id]
      if (!item) continue
      ;((out[c] ??= {}) as Record<string, Base>)[id] = item
    }
    return out
  },
  /** Everything on this device, used the first time a device joins a household. */
  allData(): Partial<HouseholdData> {
    const out: Partial<HouseholdData> = { settings: state.settings }
    for (const c of COLLECTIONS) (out as Record<string, unknown>)[c] = state[c]
    return out
  },
  /** Fold the server's copy in, keeping any edit made while the request was in flight. */
  applyServer(server: HouseholdData, sent: Partial<HouseholdData>, family: AppState['family']) {
    // The server copy is the truth for what this person can see: start from it
    // (so anything hidden or removed disappears here too), then lay any
    // still-unsent local edits on top.
    const merged = { ...mergeHousehold(state, { settings: server.settings }) } as AppState
    for (const c of COLLECTIONS) {
      const map: Record<string, Base> = { ...(server[c] as Record<string, Base>) }
      for (const [id, item] of Object.entries(state[c] as Record<string, Base>)) {
        if (state.dirty[`${c}:${id}`] && (!map[id] || item.updatedAt > map[id].updatedAt)) map[id] = item
      }
      ;(merged as unknown as Record<string, unknown>)[c] = map
    }
    const dirty: Record<string, true> = {}
    for (const key of Object.keys(state.dirty)) {
      if (key === 'settings') {
        if (!sent.settings || state.settings.updatedAt > sent.settings.updatedAt) dirty.settings = true
        continue
      }
      const [c, id] = key.split(':') as [CollectionName, string]
      const sentItem = (sent[c] as Record<string, Base> | undefined)?.[id]
      if (!sentItem || state[c][id].updatedAt > sentItem.updatedAt) dirty[key] = true
    }
    const prev: Record<string, Base | null> = {}
    for (const key of Object.keys(dirty)) if (state.prev && key in state.prev) prev[key] = state.prev[key]
    state = { ...merged, dirty, prev, family, lastSyncAt: Date.now() }
    emit(false)
  },
  /** Mark everything on this phone as waiting to sync (joining a locked household). */
  markAllDirty() {
    const dirty: Record<string, true> = { ...state.dirty, settings: true }
    for (const c of COLLECTIONS) for (const id of Object.keys(state[c])) dirty[`${c}:${id}`] = true
    state = { ...state, dirty }
    emit(false)
  },
  /** Put back an item that needs sealing again, without changing it. */
  reseal(c: CollectionName, item: Base) {
    const key = `${c}:${item.id}`
    const prev = state.prev ?? {}
    // Remember it as it is, so nobody is told it was just added.
    state = { ...state, [c]: { ...state[c], [item.id]: item }, dirty: { ...state.dirty, [key]: true }, prev: key in prev ? prev : { ...prev, [key]: item } }
    emit(true)
  },
  /** Signing out keeps nothing from the household on this device. */
  reset() {
    state = { ...emptyCollections(), settings: { ...defaultSettings(), units: state.settings.units }, dirty: {}, onboarded: false }
    emit(false)
  },
}

export function useStore<T>(select: (s: AppState) => T): T {
  return useSyncExternalStore(store.subscribe, () => select(state))
}

export const live = <T extends Base>(map: Record<string, T>) => Object.values(map).filter((x) => !x.deleted)

export { uid }
