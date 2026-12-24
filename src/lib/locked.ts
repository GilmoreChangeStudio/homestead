import type { Envelope } from '../shared/envelope'
import { COLLECTIONS, type Base, type CollectionName, type FamilyDoc, type HouseholdData, type Settings, type Todo } from '../shared/model'
import { openItem, sealItem, type Locks } from './crypto'
import { needsReminder, sealedReminderFor } from './remind'

// Turning household data into sealed envelopes and back, for locked households.

/**
 * Seal outgoing changes. Anything this phone can't seal yet (no key for it)
 * is left out of `sent`, so it stays waiting on the phone.
 */
export async function sealChanges(changes: Partial<HouseholdData>, locks: Locks, familyId: string) {
  const payload: Record<string, unknown> = {}
  const sent: Partial<HouseholdData> = {}
  for (const c of COLLECTIONS) {
    const map = changes[c] as Record<string, Base & Record<string, unknown>> | undefined
    if (!map) continue
    const out: Record<string, Envelope> = {}
    const ok: Record<string, Base> = {}
    for (const [id, item] of Object.entries(map)) {
      const env = await sealItem(c, item, locks)
      if (!env) continue
      if (c === 'todos') {
        const rem = await sealedReminderFor(item as unknown as Todo, locks, familyId)
        if (rem) env.rem = rem
      }
      out[id] = env
      ok[id] = item
    }
    payload[c] = out
    ;(sent as Record<string, unknown>)[c] = ok
  }
  if (changes.settings) {
    const env = await sealItem('settings', changes.settings as unknown as Base & Record<string, unknown>, locks)
    if (env) {
      payload.settings = env
      sent.settings = changes.settings
    }
  }
  return { payload, sent }
}

export interface Opened {
  data: HouseholdData
  /** My own items that need sealing again (left readable from before locking, or unreadable after starting over). */
  reseal: { c: CollectionName; item: Base }[]
  /** How many items this phone can't open yet (keys not shared with it). */
  locked: number
}

/**
 * Open what the server sent. Items already on this phone at the same version
 * are reused instead of being opened again.
 */
export async function openFamily(server: FamilyDoc, locks: Locks, current: HouseholdData & { dirty?: Record<string, true> }): Promise<Opened> {
  const data = { settings: current.settings } as HouseholdData
  const reseal: Opened['reseal'] = []
  let locked = 0
  for (const c of COLLECTIONS) {
    const map: Record<string, Base> = {}
    const mine = current[c] as Record<string, Base>
    /** Keep an opened item, or send it again if its reminder needs it. */
    const keep = (id: string, raw: Envelope, item: Base) => {
      map[id] = item
      if (c !== 'todos' || current.dirty?.[`todos:${id}`] || !needsReminder(raw, item as Todo, locks)) return
      map[id] = { ...item, updatedAt: item.updatedAt + 1 }
      reseal.push({ c, item: map[id] })
    }
    for (const [id, raw] of Object.entries(server[c] as Record<string, Envelope>)) {
      const have = mine[id]
      if (have && have.updatedAt === raw.updatedAt && !!have.deleted === !!raw.deleted) {
        keep(id, raw, raw.by ? ({ ...have, by: raw.by } as Base) : have)
        continue
      }
      if (!raw.e && !raw.deleted) {
        // Readable leftover from before the household was locked: only ever my own private item.
        if (raw.ownerOnly === locks.userId) {
          const item = { ...(raw as Base), updatedAt: raw.updatedAt + 1 }
          map[id] = item
          reseal.push({ c, item })
        }
        continue
      }
      const item = await openItem<Base>(c, raw, locks)
      if (item) {
        keep(id, raw, item)
        continue
      }
      locked++
      if (raw.k === 'me' && raw.ownerOnly === locks.userId && !current.dirty?.[`${c}:${id}`]) {
        // My own private item sealed with a key I no longer have (I started over): clear it away.
        const gone = { id, updatedAt: raw.updatedAt + 1, deleted: true, ownerOnly: locks.userId } as Base
        map[id] = gone
        reseal.push({ c, item: gone })
      }
    }
    ;(data as unknown as Record<string, unknown>)[c] = map
  }
  const s = server.settings as unknown as Envelope | undefined
  if (s?.e) {
    if (current.settings.updatedAt === s.updatedAt) data.settings = current.settings
    else {
      const opened = await openItem<Settings>('settings', s, locks)
      if (opened) data.settings = { ...opened, id: 'settings' }
    }
  }
  return { data, reseal, locked }
}
