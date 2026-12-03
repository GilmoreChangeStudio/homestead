import * as identity from '@netlify/identity'
import { useSyncExternalStore } from 'react'
import type { FamilyDoc, HelperSection, HouseholdData, Role } from '../shared/model'
import type { KeyView, Wrap } from '../shared/envelope'
import { store, uid, type FamilyMeta } from './store'
import { api } from './api'
import { sealName, openName, type Ring } from './crypto'
import { forgetKeys, initKeys, keysReady, keysState, locksFor, locksWith, myWrap, newRing, notePairAsk, reviewShares, ringFor, type PairAsk } from './keys'
import { openFamily, sealChanges } from './locked'

// ---- Auth -----------------------------------------------------------------

export interface AuthState {
  ready: boolean
  user: identity.User | null
  available: boolean // false when Identity isn't enabled on this deploy (e.g. local dev)
}

let auth: AuthState = { ready: false, user: null, available: true }
const authListeners = new Set<() => void>()
const setAuth = (patch: Partial<AuthState>) => {
  auth = { ...auth, ...patch }
  authListeners.forEach((l) => l())
}

export const useAuth = () =>
  useSyncExternalStore(
    (l) => (authListeners.add(l), () => authListeners.delete(l)),
    () => auth,
  )

export async function initAuth() {
  try {
    const cb = await identity.handleAuthCallback()
    if (cb?.type === 'recovery') sessionStorage.setItem('hs:recovery', '1')
  } catch {
    /* bad or expired link: ignore, user can sign in normally */
  }
  try {
    await identity.getSettings()
  } catch {
    setAuth({ available: false })
  }
  const user = await identity.getUser()
  setAuth({ ready: true, user })
  identity.onAuthChange((_event, u) => setAuth({ user: u ?? null }))
  if (user) await afterSignIn(user.id)
}

/** Every signed-in phone needs its keys first; then sync. */
async function afterSignIn(userId: string) {
  await initKeys(userId)
  void syncNow({ full: !store.get().family })
}

export async function signUp(name: string, email: string, password: string) {
  const user = await identity.signup(email, password, name ? { full_name: name } : undefined)
  // With email confirmation on, signup returns an unconfirmed user and no session.
  const confirmed = !!(await identity.getUser())
  if (confirmed) {
    setAuth({ user })
    await initKeys(user.id)
  }
  return { needsConfirmation: !confirmed }
}

export async function signIn(email: string, password: string) {
  const user = await identity.login(email, password)
  setAuth({ user })
  await afterSignIn(user.id)
}

export async function signOut() {
  await identity.logout()
  setAuth({ user: null })
  await forgetKeys()
  store.reset()
}

export const requestReset = (email: string) => identity.requestPasswordRecovery(email)
export const setNewPassword = (password: string) => identity.updateUser({ password })

// ---- API ------------------------------------------------------------------

export { api }

type ServerFamily = Omit<FamilyDoc, 'keys'> & { keys?: KeyView }
type FamilyResponse = { family: ServerFamily | null; pair?: PairAsk | null }

let myPairId: string | undefined
export const setMyPairId = (id?: string) => (myPairId = id)

/**
 * Take the server's answer and fold it into this phone. A locked household
 * arrives sealed: open what this phone can, using the keys it holds.
 */
async function receive(res: FamilyResponse, sent: Partial<HouseholdData>) {
  notePairAsk(res.pair, myPairId)
  const f = res.family
  if (!f) {
    store.set({ family: undefined })
    return
  }
  const meta: FamilyMeta = { id: f.id, name: f.name, members: f.members, encrypted: !!f.encrypted, keys: f.keys }
  if (!f.encrypted) {
    store.applyServer(f as FamilyDoc, sent, meta)
    return
  }
  const locks = await locksFor(f.id, f.keys)
  if (!locks) {
    // This phone isn't unlocked: keep what's here, change nothing.
    store.set({ family: { ...meta, name: store.get().family?.name ?? '', locked: undefined } })
    return
  }
  const opened = await openFamily(f as unknown as FamilyDoc, locks, store.get())
  meta.name = (await openName(f.nameEnc, locks.ring, f.id)) ?? store.get().family?.name ?? ''
  meta.locked = locks.ring ? 0 : opened.locked
  store.applyServer(opened.data, sent, meta)
  for (const { c, item } of opened.reseal) store.reseal(c, item)
  const me = f.members.find((m) => m.userId === auth.user?.id)
  await reviewShares(f.id, f.members, f.keys, me).catch(() => undefined)
}

/** Seal what's going out, if the household is locked. */
async function prepare(changes: Partial<HouseholdData>) {
  const fam = store.get().family
  if (!fam?.encrypted) return { payload: changes as unknown, sent: changes }
  const locks = await locksFor(fam.id, fam.keys)
  if (!locks) return { payload: {}, sent: {} }
  return sealChanges(changes, locks)
}

// ---- Sync -----------------------------------------------------------------

export type SyncStatus = 'idle' | 'syncing' | 'offline' | 'error'
let status: SyncStatus = 'idle'
const statusListeners = new Set<() => void>()
const setStatus = (s: SyncStatus) => {
  status = s
  statusListeners.forEach((l) => l())
}
export const useSyncStatus = () =>
  useSyncExternalStore(
    (l) => (statusListeners.add(l), () => statusListeners.delete(l)),
    () => status,
  )

let inFlight: Promise<void> | null = null
let again = false

export function syncNow(opts: { full?: boolean } = {}): Promise<void> {
  if (!auth.user) return Promise.resolve()
  // Not before this phone's keys are sorted out (made, confirmed, or let in).
  if (keysState().status !== 'ready') return Promise.resolve()
  if (inFlight) {
    again = true
    return inFlight
  }
  inFlight = (async () => {
    setStatus('syncing')
    try {
      const s = store.get()
      // First sync on this device sends everything; later syncs send only edits.
      const changes: Partial<HouseholdData> = opts.full || !s.family ? store.allData() : store.pendingChanges()
      const { payload, sent } = await prepare(changes)
      await receive(await api<FamilyResponse>('/api/sync', { changes: payload }), sent)
      setStatus('idle')
    } catch (e) {
      setStatus(navigator.onLine ? 'error' : 'offline')
      const code = (e as { status?: number }).status
      if (code === 401) setAuth({ user: null })
      if (code === 426) location.reload()
    } finally {
      inFlight = null
      if (again) {
        again = false
        void syncNow()
      }
    }
  })()
  return inFlight
}

/** A new household is locked from the start: this phone makes its keys. */
export async function createFamily(name: string) {
  if (!keysReady()) throw new Error('Set up this phone’s keys first')
  const id = uid()
  const ring = newRing()
  const all = store.allData()
  const { payload, sent } = await sealChanges(all, locksWith(ring))
  const res = await api<FamilyResponse>('/api/family/create', { id, encrypted: true, wrap: await myWrap(ring, id), nameEnc: await sealName(name || 'Our household', ring, id), changes: payload })
  await receive(res, sent)
}

export async function joinFamily(code: string) {
  store.markAllDirty()
  const res = await api<FamilyResponse>('/api/family/join', { code, changes: store.allData() })
  // A locked household can't take this phone's lists until the keys are shared with it: keep them waiting.
  await receive(res, res.family?.encrypted ? {} : store.allData())
}

/**
 * Lock an existing household: seal every item on this phone and replace the
 * readable copy on the server in one step. Retries if someone changed something meanwhile.
 */
export async function lockHousehold() {
  if (!keysReady()) throw new Error('Set up this phone’s keys first')
  const fam = store.get().family
  if (!fam || fam.encrypted) return
  const ring: Ring = newRing()
  for (let attempt = 0; attempt < 4; attempt++) {
    await syncNow({ full: true })
    if (store.get().family?.encrypted) return
    const all = store.allData()
    const { payload, sent } = await sealChanges(all, locksWith(ring))
    try {
      const res = await api<FamilyResponse>('/api/family/lock', { wrap: await myWrap(ring, fam.id), nameEnc: await sealName(fam.name, ring, fam.id), changes: payload })
      await receive(res, sent)
      return
    } catch (e) {
      if ((e as { status?: number }).status !== 409 || attempt === 3) throw e
    }
  }
}

export type { Wrap }

export async function createInvite(role: Role = 'household', sections: HelperSection[] = []): Promise<{ code: string; expiresAt: number }> {
  return api('/api/family/invite', { role, sections })
}

/** Change your own display name (login and household) and, for household members, the household's name. */
export async function renameHousehold(memberName: string, householdName?: string) {
  if (memberName && memberName !== auth.user?.name) {
    const user = await identity.updateUser({ data: { full_name: memberName } })
    setAuth({ user })
  }
  const fam = store.get().family
  if (fam) {
    let nameEnc: string | undefined
    if (fam.encrypted && householdName) {
      const ring = await ringFor(fam.id, fam.keys)
      if (ring) nameEnc = await sealName(householdName, ring, fam.id)
    }
    await receive(await api<FamilyResponse>('/api/family/rename', { memberName, householdName: fam.encrypted ? undefined : householdName, nameEnc }), {})
  }
}

export async function updateMember(userId: string, role: Role, sections: HelperSection[]) {
  await receive(await api<FamilyResponse>('/api/family/update-member', { userId, role, sections }), {})
}

export async function removeMember(userId: string) {
  await receive(await api<FamilyResponse>('/api/family/remove-member', { userId }), {})
}

export async function deleteAccount() {
  await api('/api/family/delete-account', {})
  await identity.logout().catch(() => undefined)
  setAuth({ user: null })
  await forgetKeys()
  store.reset()
  try {
    localStorage.clear()
  } catch {
    /* ignore */
  }
}

export async function leaveFamily() {
  await api('/api/family/leave', {})
  store.reset()
  store.set({ onboarded: true })
}

/** Debounced push after edits, poll every 20s while open, and refresh on focus. */
export function startSyncLoop() {
  let t: ReturnType<typeof setTimeout> | undefined
  store.onLocalChange(() => {
    clearTimeout(t)
    t = setTimeout(() => void syncNow(), 700)
  })
  setInterval(() => {
    if (document.visibilityState === 'visible') void syncNow()
  }, 20_000)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void syncNow()
  })
  window.addEventListener('online', () => void syncNow())
}
