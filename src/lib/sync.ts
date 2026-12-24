import * as identity from '@netlify/identity'
import { isNative } from './native'
import { faceLogin, forgetFaceLogin, forgetSignIn, hasSpareSignIn, keepFaceLogin, keepSignedIn, loginToken, rememberEmail, restoreSignIn, shareRefreshes } from './session'
import { useSyncExternalStore } from 'react'
import type { FamilyDoc, HelperSection, HouseholdData, Role } from '../shared/model'
import type { KeyView, Wrap } from '../shared/envelope'
import { store, uid, useStore, type FamilyMeta } from './store'
import { api } from './api'
import { serverUrl } from './native'
import { b64url, fromUtf8, newSecret, openName, openWith, ringSubset, sealName, sealWith, unb64, unb64url, utf8, type Ring } from './crypto'
import {
  createAccountKey,
  forgetKeys,
  initKeys,
  type NewPasskey,
  keysReady,
  keysState,
  loginWithPasskey,
  noteLastUser,
  resumeFaceLogin,
  locksFor,
  locksWith,
  myWrap,
  newRing,
  notePairAsk,
  ownAccountKey,
  reviewShares,
  ringFor,
  wrapsFor,
  type PairAsk,
} from './keys'
import { keyNameFor, keyNamesFor } from '../shared/envelope'
import { activityFrom, itemName, type ActivityEntry, type NoteBody } from '../shared/activity'
import { roleOf } from '../shared/access'
import { COLLECTIONS, type Base, type Settings } from '../shared/model'
import { openFamily, sealChanges } from './locked'
import { withReminders } from './remind'

// ---- Auth -----------------------------------------------------------------

/** Whoever is logged in, by password (Identity) or Face ID (ours). */
type Person = Pick<identity.User, 'id' | 'email' | 'name'>

export interface AuthState {
  ready: boolean
  user: Person | null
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
  // The apps have only one page, and their own networking.
  if (!isNative()) shareRefreshes()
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
  // Put back a login the phone dropped when the app was closed, before Identity looks.
  restoreSignIn()
  const byPassword = await identity.getUser()
  if (byPassword) forgetFaceLogin()
  const user = byPassword ?? faceLogin()?.user ?? null
  keepSignedIn()
  setAuth({ ready: true, user })
  identity.onAuthChange((event, u) => {
    // Another tab's refresh failed and Identity wiped the saved login. Nobody signed out, so put it back;
    // if it really is over, the server says so on the next call.
    if (event === 'logout' && hasSpareSignIn()) return restoreSignIn()
    if (event !== 'logout') keepSignedIn()
    setAuth({ user: u ?? faceLogin()?.user ?? null })
  })
  // Phones may close the app without warning once it's in the background.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && auth.user) keepSignedIn()
  })
  if (user) await afterSignIn(user.id)
}

// ---- My display name ---------------------------------------------------------
// In a locked household the name others see is sealed in the household, so it
// isn't kept with the login (Netlify) either. Before joining one, it's kept here.

const MY_NAME = 'hs:myname'
const localName = () => {
  try {
    return localStorage.getItem(MY_NAME) || ''
  } catch {
    return ''
  }
}
const saveLocalName = (n: string) => {
  try {
    localStorage.setItem(MY_NAME, n)
  } catch {
    /* ignore */
  }
}

/** The name I show as: from my household, else this phone, else the login. */
export function myName(): string {
  const me = store.get().family?.members.find((m) => m.userId === auth.user?.id)
  return me?.name || localName() || auth.user?.name || ''
}
export const useMyName = () => {
  useAuth()
  useStore((s) => s.family)
  return myName()
}

/** Every signed-in phone needs its keys first; then sync. */
async function afterSignIn(userId: string) {
  noteLastUser(userId)
  await initKeys(userId)
  if (store.get().family) void syncNow()
  else await keepHouseholdSettings(() => syncNow({ full: true }))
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
  // The name stays on the phone (and later sealed in the household), not with the login.
  if (name) saveLocalName(name)
  const user = await identity.signup(email, password)
  rememberEmail(email)
  // With email confirmation on, signup returns an unconfirmed user and no session.
  const confirmed = !!(await identity.getUser())
  if (confirmed) {
    forgetFaceLogin()
    noteLastUser(user.id)
    setAuth({ user })
    await initKeys(user.id)
  }
  return { needsConfirmation: !confirmed }
}

export async function signIn(email: string, password: string) {
  const user = await identity.login(email, password)
  rememberEmail(email)
  forgetFaceLogin()
  keepSignedIn()
  setAuth({ user })
  await afterSignIn(user.id)
}

/** One Face ID tap: logged in and unlocked. Call straight from the tap. */
export async function signInWithFace() {
  await loginWithPasskey((login) => {
    forgetSignIn()
    keepFaceLogin(login)
    if (login.user.email) rememberEmail(login.user.email)
    setAuth({ user: login.user })
  })
  await afterSignIn(auth.user!.id)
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
  if (faceLogin()) await api('/api/family/login-end', {}).catch(() => undefined)
  forgetFaceLogin()
  forgetSignIn()
  await identity.logout()
  setAuth({ user: null })
  await forgetKeys()
  store.reset()
  return { unsaved: 0 }
}

export const requestReset = (email: string) => identity.requestPasswordRecovery(email)
/**
 * Save a new password and log every other device out. Identity keeps old logins
 * going after a password change, so end them all and log this device in again.
 * `othersOut` is false when that part didn't go through; the password is saved either way.
 */
export async function setNewPassword(password: string): Promise<{ othersOut: boolean }> {
  const { email } = await identity.updateUser({ password })
  // Whoever else is logged in with Face ID has to do it again.
  await api('/api/family/logins-end', {}).catch(() => undefined)
  await resumeFaceLogin()
  const token = loginToken()
  const ended = await fetch(serverUrl('/.netlify/identity/logout'), { method: 'POST', headers: { authorization: `Bearer ${token}` } }).then((r) => r.ok, () => false)
  // This device's own login was ended with the rest. If this fails, it lasts up to an hour, then asks for the new password.
  if (ended && email) await identity.login(email, password).then(keepSignedIn, () => undefined)
  return { othersOut: ended }
}

// ---- API ------------------------------------------------------------------

export { api }

type ServerFamily = Omit<FamilyDoc, 'keys'> & { keys?: KeyView }
type FamilyResponse = {
  family: ServerFamily | null
  pair?: PairAsk | null
  /** The server refused changes sealed with keys the household has replaced. */
  rejected?: boolean
  /** Keys from an invite link, still sealed with the secret in the link. */
  inviteBox?: { box: string; epoch: number }
}

let myPairId: string | undefined
export const setMyPairId = (id?: string) => (myPairId = id)

/**
 * Take the server's answer and fold it into this phone. A locked household
 * arrives sealed: open what this phone can, using the keys it holds.
 */
async function receive(res: FamilyResponse, sent: Partial<HouseholdData>) {
  notePairAsk(res.pair, myPairId)
  if (res.rejected) {
    // Our changes used old keys. Keep them waiting, take the new keys, and send them again.
    sent = {}
    again = true
  }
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
  const known = new Map((store.get().family?.members ?? []).map((m) => [m.userId, m.name]))
  meta.members = await Promise.all(
    f.members.map(async (m) => ({ ...m, name: (await openName(m.nameEnc, locks.ring, f.id, m.userId)) || m.name || known.get(m.userId) || 'Someone' })),
  )
  meta.locked = locks.ring ? 0 : opened.locked
  store.applyServer(opened.data, sent, meta)
  for (const { c, item } of opened.reseal) store.reseal(c, item)
  const me = f.members.find((m) => m.userId === auth.user?.id)
  await reviewShares(f.id, f.members, f.keys, me).catch(() => undefined)
  if (f.keys?.rotate && me && roleOf(me) === 'household' && locks.ring) setTimeout(() => void rotateHousehold().catch(() => undefined), 0)
  // My name is still readable on the server (I just joined, or the household was just locked): seal it.
  if (me && locks.ring && (!me.nameEnc || me.name)) await sealMyName(f.id, locks.ring).catch(() => undefined)
}

async function sealMyName(familyId: string, ring: Ring) {
  const id = auth.user?.id
  const name = myName()
  if (!id || !name) return
  const res = await api<FamilyResponse>('/api/family/rename', { memberNameEnc: await sealName(name, ring, familyId, id) })
  saveLocalName(name)
  if (res.family?.members.find((m) => m.userId === id)?.nameEnc) {
    // Sealed in the household now, so the login doesn't need to keep it.
    if (auth.user?.name) await identity.updateUser({ data: { full_name: '' } }).then((u) => setAuth({ user: u })).catch(() => undefined)
  }
}

/** Every member's name, sealed with these keys (for creating, locking or changing keys). */
async function sealedNames(members: { userId: string; name: string }[], ring: Ring, familyId: string) {
  const out: Record<string, string> = {}
  for (const m of members) if (m.name) out[m.userId] = await sealName(m.name, ring, familyId, m.userId)
  return out
}

let rotating: Promise<void> | null = null
/** A key change in progress, if any (tests wait for it). */
export const pendingRotation = () => rotating ?? Promise.resolve()

/**
 * Swap in new household keys after someone leaves, is removed, loses access
 * to sections, or loses a phone. Everything is sealed again with the new keys,
 * and only people who still belong (and already had keys) get a copy.
 */
export function rotateHousehold(): Promise<void> {
  rotating ??= (async () => {
    try {
      for (let attempt = 0; attempt < 4; attempt++) {
        await syncNow({ full: true })
        const fam = store.get().family
        if (!fam?.encrypted || !fam.keys?.rotate) return
        const ring = newRing(fam.keys.epoch + 1)
        const keep = fam.members.filter((m) => m.userId === auth.user?.id || (m.fp && fam.keys!.have[m.userId]?.fp === m.fp))
        const all = store.allData()
        const { payload, sent } = await sealChanges(all, locksWith(ring), fam.id)
        try {
          const res = await api<FamilyResponse>('/api/family/rotate', {
            epoch: ring.epoch,
            wraps: await wrapsFor(ring, fam.id, keep),
            nameEnc: await sealName(fam.name, ring, fam.id),
            memberNames: await sealedNames(fam.members, ring, fam.id),
            changes: payload,
          })
          await receive(res, sent)
          return
        } catch (e) {
          if ((e as { status?: number }).status !== 409 || attempt === 3) throw e
        }
      }
    } finally {
      rotating = null
    }
  })()
  return rotating
}

/** Seal what's going out, if the household is locked, along with locked notification notes. */
async function prepare(changes: Partial<HouseholdData>): Promise<{ payload: unknown; sent: Partial<HouseholdData>; activity?: ActivityEntry[] }> {
  const fam = store.get().family
  if (!fam?.encrypted) return { payload: withReminders(changes) as unknown, sent: changes }
  const locks = await locksFor(fam.id, fam.keys)
  if (!locks) return { payload: {}, sent: {} }
  const out = await sealChanges(changes, locks, fam.id)
  const activity = fam.members.length > 1 && locks.ring ? await sealNotes(fam, out.sent, locks.ring) : []
  return { ...out, activity }
}

/**
 * The server can't read a locked household, so the phone that made a change
 * writes the notification text ("Oat milk"), sealed with the same key as the
 * item, so only people who can see the item can read the note.
 */
async function sealNotes(fam: FamilyMeta, sent: Partial<HouseholdData>, ring: Ring): Promise<ActivityEntry[]> {
  const me = auth.user?.id
  if (!me) return []
  const who = fam.members.find((m) => m.userId === me)?.name.split(' ')[0] || 'Someone'
  const d = new Date()
  const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  const out: ActivityEntry[] = []
  for (const e of activityFrom(store.before(), sent, me)) {
    const item = (sent[e.c] as Record<string, Base> | undefined)?.[e.id]
    if (!item || item.ownerOnly) continue
    const name = itemName(e, item, store.get().meals, today)
    if (!name) continue
    const k = `${keyNameFor(e.c, item)}.${ring.epoch}`
    if (!ring.keys[k]) continue
    const body: NoteBody = { name, who }
    out.push({ ...e, k, e: await sealWith(unb64(ring.keys[k]), utf8(JSON.stringify(body)), `note:${fam.id}:${k}`) })
  }
  return out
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
      const { payload, sent, activity } = await prepare(changes)
      await receive(await api<FamilyResponse>('/api/sync', { changes: payload, activity }), sent)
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
  const { payload, sent } = await sealChanges(all, locksWith(ring), id)
  const me = auth.user!.id
  const res = await api<FamilyResponse>('/api/family/create', {
    id,
    encrypted: true,
    wrap: await myWrap(ring, id),
    nameEnc: await sealName(name || 'Our household', ring, id),
    memberNames: await sealedNames([{ userId: me, name: myName() || 'Me' }], ring, id),
    changes: payload,
  })
  await receive(res, sent)
}

export const PENDING_JOIN_KEY = 'hs:joinkey'

export async function joinFamily(code: string) {
  await keepHouseholdSettings(async () => {
    store.markAllDirty()
    const res = await api<FamilyResponse>('/api/family/join', { code, changes: withReminders(store.allData()) })
    // A locked household can't take this phone's lists until it has the keys: keep them waiting.
    await receive(res, res.family?.encrypted ? {} : store.allData())
    // An invite link carries the keys (after the #): open them and keep a copy sealed to my account.
    const secret = sessionStorage.getItem(PENDING_JOIN_KEY)
    sessionStorage.removeItem(PENDING_JOIN_KEY)
    const f = res.family
    const me = f?.members.find((m) => m.userId === auth.user?.id)
    if (f?.encrypted && res.inviteBox && secret && me && !f.keys?.mine) {
      const ring = await openInviteBox(res.inviteBox.box, secret, f.id)
      if (ring) {
        await receive(await api<FamilyResponse>('/api/family/share', { wraps: await wrapsFor(ring, f.id, [me]) }), {})
        await syncNow()
      }
    }
  })
}

/**
 * Make an invite. For a locked household the link also carries the keys the
 * new person gets, sealed with a secret that's only in the link.
 */
export async function createInvite(role: Role = 'household', sections: HelperSection[] = []): Promise<{ code: string; expiresAt: number; key?: string }> {
  const fam = store.get().family
  const ring = fam?.encrypted ? await ringFor(fam.id, fam.keys) : null
  if (!fam || !ring) return api('/api/family/invite', { role, sections })
  const secret = newSecret()
  const box = await sealWith(secret, utf8(JSON.stringify(ringSubset(ring, keyNamesFor(role, sections)))), `invite:${fam.id}`)
  const res = await api<{ code: string; expiresAt: number }>('/api/family/invite', { role, sections, box, epoch: ring.epoch })
  return { ...res, key: b64url(secret) }
}

async function openInviteBox(box: string, secret: string, familyId: string): Promise<Ring | null> {
  try {
    return JSON.parse(fromUtf8(await openWith(unb64url(secret), box, `invite:${familyId}`)))
  } catch {
    return null
  }
}

/**
 * "I lost a phone": a new account key (with a new passkey or recovery code), so the lost phone
 * can't open anything new. My household keys move to the new account key, my
 * "Just me" items get sealed again, and the household swaps in new keys.
 */
export async function replaceAccountKey(passkey?: NewPasskey) {
  const fam = store.get().family
  const ring = fam?.encrypted ? await ringFor(fam.id, fam.keys) : null
  const s = store.get()
  for (const c of COLLECTIONS)
    for (const item of Object.values(s[c] as Record<string, Base>)) if (item.ownerOnly === auth.user?.id) store.reseal(c, { ...item, updatedAt: item.updatedAt + 1 })
  await createAccountKey(true, passkey)
  const me = fam?.members.find((m) => m.userId === auth.user?.id)
  if (fam && ring && me) {
    const mine = { ...me, ...ownAccountKey() }
    await receive(await api<FamilyResponse>('/api/family/share', { wraps: await wrapsFor(ring, fam.id, [mine]) }), {})
  }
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
    const { payload, sent } = await sealChanges(all, locksWith(ring), fam.id)
    try {
      const res = await api<FamilyResponse>('/api/family/lock', {
        wrap: await myWrap(ring, fam.id),
        nameEnc: await sealName(fam.name, ring, fam.id),
        memberNames: await sealedNames(store.get().family?.members ?? fam.members, ring, fam.id),
        changes: payload,
      })
      await receive(res, sent)
      return
    } catch (e) {
      if ((e as { status?: number }).status !== 409 || attempt === 3) throw e
    }
  }
}

export type { Wrap }


/** Change your own display name (login and household) and, for household members, the household's name. */
export async function renameHousehold(memberName: string, householdName?: string) {
  const fam = store.get().family
  if (memberName) saveLocalName(memberName)
  if (fam?.encrypted) {
    // Locked: both names travel sealed, and the login keeps no name.
    const ring = await ringFor(fam.id, fam.keys)
    if (!ring) throw new Error('This phone doesn’t have the household keys yet')
    const me = auth.user!.id
    await receive(
      await api<FamilyResponse>('/api/family/rename', {
        memberNameEnc: memberName ? await sealName(memberName, ring, fam.id, me) : undefined,
        nameEnc: householdName ? await sealName(householdName, ring, fam.id) : undefined,
      }),
      {},
    )
    return
  }
  if (memberName && !faceLogin() && memberName !== auth.user?.name) {
    const user = await identity.updateUser({ data: { full_name: memberName } })
    setAuth({ user })
  }
  if (fam) await receive(await api<FamilyResponse>('/api/family/rename', { memberName, householdName }), {})
}

export async function updateMember(userId: string, role: Role, sections: HelperSection[]) {
  await receive(await api<FamilyResponse>('/api/family/update-member', { userId, role, sections }), {})
}

export async function removeMember(userId: string) {
  await receive(await api<FamilyResponse>('/api/family/remove-member', { userId }), {})
}

export async function deleteAccount() {
  await api('/api/family/delete-account', {})
  forgetFaceLogin()
  forgetSignIn()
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
