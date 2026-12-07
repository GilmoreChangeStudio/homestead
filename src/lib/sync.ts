import * as identity from '@netlify/identity'
import { useSyncExternalStore } from 'react'
import type { FamilyDoc, HelperSection, HouseholdData, Role, Settings } from '../shared/model'
import { store } from './store'

// ---- Auth -----------------------------------------------------------------

export interface AuthState {
  ready: boolean
  user: identity.User | null
  available: boolean // false when Identity isn't enabled on this deploy (e.g. local dev)
  /** Arrived from a password-reset email: 'ready' to choose a new password, or the link was 'expired'. */
  recovery?: 'ready' | 'expired'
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
  // A reset link looks like /#recovery_token=…; note it before handling clears the hash.
  const fromReset = /recovery_token=/.test(location.hash)
  try {
    const cb = await identity.handleAuthCallback()
    if (cb?.type === 'recovery') setAuth({ recovery: 'ready' })
  } catch {
    // Bad, used or expired link. A reset link says so; anything else, sign in normally.
    if (fromReset) setAuth({ recovery: 'expired' })
    if (/_token=/.test(location.hash)) history.replaceState(null, '', location.pathname + location.search)
  }
  try {
    await identity.getSettings()
  } catch {
    setAuth({ available: false })
  }
  const user = await identity.getUser()
  setAuth({ ready: true, user })
  identity.onAuthChange((_event, u) => setAuth({ user: u ?? null }))
  if (user) void (store.get().family ? syncNow() : keepHouseholdSettings(() => syncNow({ full: true })))
}

export const endRecovery = () => setAuth({ recovery: undefined })

/**
 * Bring what's on this phone into an existing household without letting this
 * phone's settings (town, school days) replace the household's. Lists and
 * kids merge item by item as always; for settings the household wins and this
 * phone only fills in what the household hasn't set.
 */
async function keepHouseholdSettings(run: () => Promise<void>) {
  const local = store.get().settings
  store.set({ settings: { ...local, updatedAt: 0 } })
  try {
    await run()
  } finally {
    const s = store.get()
    if (!s.family) store.set({ settings: local })
    else {
      const fill = Object.fromEntries(
        Object.entries(local).filter(([k, v]) => k !== 'id' && k !== 'updatedAt' && v !== undefined && s.settings[k as keyof Settings] === undefined),
      )
      if (Object.keys(fill).length) store.updateSettings(fill)
    }
  }
}

export async function signUp(name: string, email: string, password: string) {
  const user = await identity.signup(email, password, name ? { full_name: name } : undefined)
  // With email confirmation on, signup returns an unconfirmed user and no session.
  const confirmed = !!(await identity.getUser())
  if (confirmed) setAuth({ user })
  return { needsConfirmation: !confirmed }
}

export async function signIn(email: string, password: string) {
  const user = await identity.login(email, password)
  setAuth({ user })
  await (store.get().family ? syncNow({ full: true }) : keepHouseholdSettings(() => syncNow({ full: true })))
}

/** Edits on this device that haven't reached the household yet. */
export const unsavedCount = () => (store.get().family ? Object.keys(store.get().dirty).length : 0)

/**
 * Save first, then sign out. Signing out clears this device, so if some edits
 * still haven't reached the household (offline, say), stop and report how many
 * unless `force` is set.
 */
export async function signOut(opts: { force?: boolean } = {}): Promise<{ unsaved: number }> {
  if (!opts.force && auth.user) {
    await syncNow()
    if (unsavedCount()) await syncNow() // an edit may have landed mid-request
    const unsaved = unsavedCount()
    if (unsaved) return { unsaved }
  }
  await identity.logout()
  setAuth({ user: null })
  store.reset()
  return { unsaved: 0 }
}

export const requestReset = (email: string) => identity.requestPasswordRecovery(email)
export const setNewPassword = (password: string) => identity.updateUser({ password })

// ---- API ------------------------------------------------------------------

export async function api<T>(path: string, body?: unknown): Promise<T> {
  await identity.refreshSession().catch(() => null)
  const res = await fetch(path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: 'same-origin',
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw Object.assign(new Error(data.error || `Request failed (${res.status})`), { status: res.status })
  return data as T
}

type FamilyResponse = { family: FamilyDoc | null }

const familyMeta = (f: FamilyDoc) => ({ id: f.id, name: f.name, members: f.members })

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
  if (inFlight) {
    again = true
    return inFlight
  }
  inFlight = (async () => {
    setStatus('syncing')
    try {
      const s = store.get()
      // First sync on this device sends everything; later syncs send only edits.
      const sent: Partial<HouseholdData> = opts.full || !s.family ? store.allData() : store.pendingChanges()
      const { family } = await api<FamilyResponse>('/api/sync', { changes: sent })
      if (family) store.applyServer(family, sent, familyMeta(family))
      else store.set({ family: undefined })
      setStatus('idle')
    } catch (e) {
      setStatus(navigator.onLine ? 'error' : 'offline')
      if ((e as { status?: number }).status === 401) setAuth({ user: null })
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

export async function createFamily(name: string) {
  const { family } = await api<FamilyResponse>('/api/family/create', { name, changes: store.allData() })
  if (family) store.applyServer(family, store.allData(), familyMeta(family))
}

export async function joinFamily(code: string) {
  await keepHouseholdSettings(async () => {
    const { family } = await api<FamilyResponse>('/api/family/join', { code, changes: store.allData() })
    if (family) store.applyServer(family, store.allData(), familyMeta(family))
  })
}

export async function createInvite(role: Role = 'household', sections: HelperSection[] = []): Promise<{ code: string; expiresAt: number }> {
  return api('/api/family/invite', { role, sections })
}

/** Change your own display name (login and household) and, for household members, the household's name. */
export async function renameHousehold(memberName: string, householdName?: string) {
  if (memberName && memberName !== auth.user?.name) {
    const user = await identity.updateUser({ data: { full_name: memberName } })
    setAuth({ user })
  }
  if (store.get().family) {
    const { family } = await api<FamilyResponse>('/api/family/rename', { memberName, householdName })
    if (family) store.set({ family: familyMeta(family) })
  }
}

export async function updateMember(userId: string, role: Role, sections: HelperSection[]) {
  const { family } = await api<FamilyResponse>('/api/family/update-member', { userId, role, sections })
  if (family) store.set({ family: familyMeta(family) })
}

export async function removeMember(userId: string) {
  const { family } = await api<FamilyResponse>('/api/family/remove-member', { userId })
  if (family) store.set({ family: familyMeta(family) })
}

export async function deleteAccount() {
  await api('/api/family/delete-account', {})
  await identity.logout().catch(() => undefined)
  setAuth({ user: null })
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
