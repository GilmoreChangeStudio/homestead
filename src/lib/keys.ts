import { useSyncExternalStore } from 'react'
import { keyNamesFor, needsKeys, scopeOf, type KeyView, type Wrap } from '../shared/envelope'
import { roleOf } from '../shared/access'
import type { Member } from '../shared/model'
import { api } from './api'
import { faceLogin } from './session'
import { clearRingsForNotifications, saveRingForNotifications } from './nativePush'
import {
  b64,
  fingerprint,
  newKeyPair,
  newRecoveryCode,
  newRing,
  newSecret,
  openFrom,
  openRing,
  openWith,
  pairingCode,
  passkeyKey,
  personalKey,
  recoveryKey,
  ringSubset,
  sealRing,
  sealTo,
  sealWith,
  unb64,
  type Locks,
  type Ring,
} from './crypto'
import { findPasskey, isAlreadyHere, makePasskey, passkeysHere, unlockName, usePasskey, type Answer } from './passkey'

// This phone's keys.
//
// Each person has an account secret. It lives only on their phones (IndexedDB
// here; the Keychain in the store app) and, sealed with their passkeys (Face ID)
// and recovery code, on the server. From it come their account key pair (household keys are sealed
// to its public half) and their "Just me" key. Nothing here ever leaves the
// phone readable.

export interface VaultRecord {
  pub: JsonWebKey
  fp: string
  privEnc: string
  recovery?: string // missing when they unlock with a passkey and never saved a code
  passkeys?: PasskeyRecord[]
  loginPaused?: true // since a new password: see resumeFaceLogin
}

type Boxes = { box: string; box2?: string }

/** The account secret, sealed so one passkey opens it. */
export interface PasskeyRecord {
  id: string
  box: string
  box2?: string // also opens for logging in; added the next time an older passkey is used
  more?: Boxes[] // for devices where this passkey answers differently: see DIFFERENT
  synced: boolean
  at: number
}

export type KeyStatus =
  | 'off' // signed out
  | 'loading'
  | 'setup' // no account key yet: make one and show the recovery code
  | 'confirm' // made, but the recovery code hasn't been confirmed as saved
  | 'phone' // the account has keys, this phone doesn't: approve from another phone or type the code
  | 'offer' // just let in with a code or another device: offer a passkey for next time
  | 'ready'
  | 'error'

export interface PairAsk {
  id: string
  pub: JsonWebKey
  at: number
}

interface KeysState {
  status: KeyStatus
  userId?: string
  fp?: string
  code?: string // only while waiting to be confirmed
  error?: string
  passkeys: { id: string; at: number; synced: boolean }[]
  hasCode: boolean
  pairAsk?: PairAsk | null // another phone of mine asking to be let in
  shareAsks: Member[] // people whose phones need the household keys, waiting for my OK
}

const OFF: KeysState = { status: 'off', shareAsks: [], passkeys: [], hasCode: false }
let state = OFF
const listeners = new Set<() => void>()
const set = (patch: Partial<KeysState>) => {
  state = { ...state, ...patch }
  listeners.forEach((l) => l())
}
export const keysState = () => state
export const useKeys = () =>
  useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => state,
  )

// Held in memory only while the app is open.
let secret: Uint8Array | null = null
let priv: Uint8Array | null = null
let pub: JsonWebKey | null = null
let personal: Uint8Array | null = null
let account: VaultRecord | null = null // the sealed copy from the server, as last seen
const rings = new Map<string, Ring>() // sealed box -> opened ring

// ---- Storage on this phone (IndexedDB) --------------------------------------

const DB = 'homestead-keys'
function idb<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1)
    req.onupgradeneeded = () => req.result.createObjectStore('k')
    req.onerror = () => reject(req.error)
    req.onsuccess = () => {
      const tx = req.result.transaction('k', mode)
      const r = fn(tx.objectStore('k'))
      r.onsuccess = () => resolve(r.result as T)
      r.onerror = () => reject(r.error)
    }
  })
}
const local = {
  get: <T>(k: string) => idb<T | undefined>('readonly', (s) => s.get(k)).catch(() => undefined),
  set: (k: string, v: unknown) => idb('readwrite', (s) => s.put(v, k)),
  del: (k: string) => idb('readwrite', (s) => s.delete(k)).catch(() => undefined),
}
const secretKey = (userId: string) => `secret:${userId}`
const codeKey = (userId: string) => `code:${userId}`

// ---- Account key ------------------------------------------------------------

const privAad = (userId: string) => `vault:priv:${userId}`
const recoveryAad = (userId: string) => `vault:recovery:${userId}`
const passkeyAad = (userId: string, id: string) => `vault:passkey:${userId}:${id}`
const passkeyLoginAad = (userId: string, id: string) => `vault:passkey-login:${userId}:${id}`
const pairAad = (userId: string) => `pair:${userId}`

/** Remember the server's sealed copy, and what ways back in it has. */
function noteVault(vault: VaultRecord | null) {
  account = vault
  set({ passkeys: (vault?.passkeys ?? []).map(({ id, at, synced }) => ({ id, at, synced })), hasCode: !!vault?.recovery })
  return vault
}
const fetchVault = async () => noteVault((await api<{ vault: VaultRecord | null }>('/api/family/vault', {})).vault)

/** Try an account secret against the account's sealed private key. */
async function unlock(userId: string, s: Uint8Array, vault: VaultRecord): Promise<boolean> {
  try {
    priv = await openWith(s, vault.privEnc, privAad(userId))
  } catch {
    return false
  }
  secret = s
  pub = vault.pub
  personal = await personalKey(s)
  set({ fp: vault.fp })
  if (vault.loginPaused) void resumeFaceLogin()
  return true
}

/** A new password pauses Face ID logins. This device has the password and opens the account key, so turn them back on. */
export async function resumeFaceLogin() {
  if (secret && account && !faceLogin()) await api('/api/family/login-resume', { fp: account.fp }).catch(() => undefined)
}

export async function initKeys(userId: string) {
  if (state.userId === userId && state.status !== 'off' && state.status !== 'error') return
  set({ status: 'loading', userId, error: undefined })
  try {
    const vault = await fetchVault()
    const saved = await local.get<Uint8Array>(secretKey(userId))
    if (!vault) return set({ status: 'setup' })
    if (saved && (await unlock(userId, saved, vault))) {
      const code = await local.get<string>(codeKey(userId))
      void settleRefused(userId)
      return set(code ? { status: 'confirm', code } : { status: 'ready' })
    }
    set({ status: 'phone' })
  } catch (e) {
    set({ status: 'error', error: (e as Error).message })
  }
}

export type NewPasskey = Awaited<ReturnType<typeof makePasskey>>

/** Make a passkey for a new account key. Must come first after a tap, before anything slow. */
export const newPasskey = (name: string) => makePasskey(state.userId!, name, [])

const sealForPasskey = async (userId: string, s: Uint8Array, p: { id: string; synced: boolean } & Answer) => ({
  id: p.id,
  synced: p.synced,
  box: await sealWith(await passkeyKey(p.prf, userId), s, passkeyAad(userId, p.id)),
  box2: p.prf2 && (await sealWith(await passkeyKey(p.prf2, userId), s, passkeyLoginAad(userId, p.id))),
})

// A synced passkey should answer the same everywhere, but Apple's don't always:
// one made on an iPhone can answer differently on a Mac (developer.apple.com/forums/thread/822523).
// Each device does stick to its own answer. So once such a device is in some
// other way, we seal the account secret for its answer too, next to the first.
const DIFFERENT = () => `${unlockName().replace(/^a p/, 'Your p')} isn’t set up on this device yet.`

/** This device's answer, when it opened nothing. Only in memory, until they're let in another way. */
let unmatched: ({ userId: string; id: string } & Answer) | null = null

/** Open the account secret with a passkey's answer, whichever device's box it fits. */
async function openBoxes(userId: string, id: string, boxes: Boxes[], answer: Answer, which: 'box' | 'box2'): Promise<Uint8Array | null> {
  const prf = which === 'box' ? answer.prf : answer.prf2
  if (!prf) return null
  const key = await passkeyKey(prf, userId)
  const aad = which === 'box' ? passkeyAad(userId, id) : passkeyLoginAad(userId, id)
  for (const b of boxes) {
    const s = b[which] && (await openWith(key, b[which], aad).catch(() => null))
    if (s) return s
  }
  return null
}

const opensWith = async (userId: string, rec: PasskeyRecord, answer: Answer) => {
  const boxes = [rec, ...(rec.more ?? [])]
  return (await openBoxes(userId, rec.id, boxes, answer, 'box')) ?? openBoxes(userId, rec.id, boxes, answer, 'box2')
}

/** Their passkey didn't open anything here. It will, once they're in some other way. */
export const passkeyRefused = () => !!unmatched && unmatched.userId === state.userId

/** This device just got its keys. If their passkey was refused here first, make it work from now on. */
async function settleRefused(userId: string) {
  const answer = unmatched
  if (answer?.userId !== userId) return
  await sealForThisDevice(answer).then(
    () => (unmatched = null),
    () => undefined, // no connection, say: Household > Getting back in still offers it
  )
}

/** Make this device's answer open the account too. False if it already did. */
async function sealForThisDevice(answer: { id: string } & Answer): Promise<boolean> {
  const userId = state.userId!
  const vault = await fetchVault()
  const rec = vault?.passkeys?.find((p) => p.id === answer.id)
  if (!secret || !vault || !rec) throw new Error('That one isn’t in use for this account any more.')
  if (await opensWith(userId, rec, answer)) return false
  const passkey = await sealForPasskey(userId, secret, { ...answer, synced: rec.synced })
  noteVault((await api<{ vault: VaultRecord }>('/api/family/passkey-add', { passkey, also: true, fp: vault.fp })).vault)
  return true
}

/**
 * Make this person's account key, opened by a passkey, a recovery code or both.
 * A passkey that stays on one device isn't enough by itself: lose the device
 * and it's gone, so that still comes with a code. `replace` starts over.
 */
export async function createAccountKey(replace = false, passkey?: NewPasskey) {
  const userId = state.userId!
  const s = newSecret()
  const kp = await newKeyPair()
  const code = passkey?.synced ? null : newRecoveryCode()
  const vault = {
    pub: kp.pub,
    privEnc: await sealWith(s, kp.priv, privAad(userId)),
    recovery: code ? await sealWith(await recoveryKey(code, userId), s, recoveryAad(userId)) : undefined,
    passkey: passkey ? await sealForPasskey(userId, s, passkey) : undefined,
    replace,
  }
  const res = await api<{ vault: VaultRecord }>('/api/family/vault-create', vault)
  // Keep the code on this phone until the person confirms they saved it.
  await local.set(secretKey(userId), s)
  if (code) await local.set(codeKey(userId), code)
  else await local.del(codeKey(userId))
  noteVault(res.vault)
  await unlock(userId, s, res.vault)
  set(code ? { status: 'confirm', code } : { status: 'ready', code: undefined })
}

// ---- Passkeys (Face ID) and a new recovery code, once this phone is in -------

let alreadyHere = false

/**
 * Let a passkey on this device open the account from now on. If one of theirs
 * is already here, make sure it really opens the account. Says whether anything
 * needed doing. Call straight from a tap.
 */
export async function addPasskey(name: string): Promise<'added' | 'worked already'> {
  const userId = state.userId!
  if (!secret || !account) throw new Error('This phone isn’t unlocked')
  const ids = state.passkeys.map((k) => k.id)
  let p: NewPasskey | null = null
  if (!alreadyHere || !ids.length) {
    try {
      p = await makePasskey(userId, name, ids)
    } catch (e) {
      if (!isAlreadyHere(e)) throw e
      // Remembered, so if the browser wants a fresh tap for the next question, that tap goes straight to it.
      alreadyHere = true
    }
  }
  if (!p) return (await sealForThisDevice(await usePasskey(userId, ids))) ? 'added' : 'worked already'
  const passkey = await sealForPasskey(userId, secret, p)
  noteVault((await api<{ vault: VaultRecord }>('/api/family/passkey-add', { passkey, fp: account.fp })).vault)
  return 'added'
}

export async function removePasskey(id: string) {
  noteVault((await api<{ vault: VaultRecord }>('/api/family/passkey-remove', { id })).vault)
}

/** Swap in a new recovery code, once the person has saved it. Any older code stops working. */
export async function saveNewCode(code: string) {
  const userId = state.userId!
  if (!secret || !account) throw new Error('This phone isn’t unlocked')
  const recovery = await sealWith(await recoveryKey(code, userId), secret, recoveryAad(userId))
  noteVault((await api<{ vault: VaultRecord }>('/api/family/code-set', { recovery, fp: account.fp })).vault)
}

export const endOffer = () => state.status === 'offer' && set({ status: 'ready' })

/** This phone was just let in. If a passkey would save them doing that again, offer one first. */
async function letIn(userId: string, s: Uint8Array) {
  await local.set(secretKey(userId), s)
  await settleRefused(userId)
  set({ status: !state.passkeys.length && (await passkeysHere()) ? 'offer' : 'ready' })
}

/** Let this phone in with a passkey. Call straight from a tap. */
export async function restoreWithPasskey(): Promise<boolean> {
  const userId = state.userId!
  // Ask first: some browsers refuse if anything slow comes between the tap and the question.
  const answer = await usePasskey(userId, state.passkeys.map((k) => k.id))
  const { id } = answer
  const vault = await fetchVault()
  const rec = vault?.passkeys?.find((p) => p.id === id)
  if (!vault || !rec) return false
  const s = await opensWith(userId, rec, answer)
  if (!s) {
    unmatched = { userId, ...answer }
    throw new OtherAnswer(DIFFERENT())
  }
  if (!(await unlock(userId, s, vault))) return false
  await local.set(secretKey(userId), s)
  set({ status: 'ready' })
  void readyForLogin(answer)
  return true
}

/** A passkey from before Face ID could log in: seal the second box now that we have both answers. */
async function readyForLogin(answer: { id: string } & Answer) {
  const userId = state.userId
  const rec = account?.passkeys?.find((p) => p.id === answer.id)
  if (!userId || !secret || !account || !rec || rec.box2 || !answer.prf2) return
  if (!(await openBoxes(userId, rec.id, [rec], answer, 'box'))) return // another device's answer: leave the first box alone
  const passkey = await sealForPasskey(userId, secret, { ...answer, synced: rec.synced })
  await api<{ vault: VaultRecord }>('/api/family/passkey-add', { passkey, fp: account.fp }).then((r) => noteVault(r.vault), () => undefined)
}

// Who used this device last. Not a secret; it only saves an older passkey from asking twice.
const LAST = 'hs:lastuser'
const lastUser = () => {
  try {
    return localStorage.getItem(LAST) || ''
  } catch {
    return ''
  }
}
export const noteLastUser = (userId: string) => {
  try {
    localStorage.setItem(LAST, userId)
  } catch {
    /* ignore */
  }
}

/** The passkey is theirs, but this device's answer doesn't open anything yet. */
export class OtherAnswer extends Error {}

export interface FaceSession {
  token: string
  user: { id: string; email?: string }
}

/**
 * Log in and unlock with one passkey, no email or password. The passkey opens
 * the account secret, the secret opens the private key, and opening the
 * server's sealed number with that proves it's them (netlify/lib/face-login.ts).
 * Call straight from a tap. `begin` stores the login; the keys follow.
 */
export async function loginWithPasskey(begin: (s: FaceSession) => void) {
  const guess = lastUser()
  let answer: { id: string } & Answer
  const found = (answer = await findPasskey(guess))
  const { userId, id } = found
  const start = await api<Boxes & { more?: Boxes[]; privEnc: string; ask: string }>('/api/login/start', { userId, id })
  const boxes: Boxes[] = [start, ...(start.more ?? [])]
  let s = await openBoxes(userId, id, boxes, found, 'box2')
  if (!s && (!found.prf2 || boxes.some((b) => !b.box2))) {
    if (guess !== userId) {
      // An older passkey on a device that hasn't seen this person: ask again, by name this time.
      noteLastUser(userId)
      answer = await usePasskey(userId, [id]).catch(() => {
        throw new Error('Nearly there. Tap it once more to finish.')
      })
    }
    s = await openBoxes(userId, id, boxes, answer, 'box')
  }
  if (!s) {
    unmatched = { ...answer, userId }
    noteLastUser(userId)
    // Logged out, but never signed out: this device still has the key, so the passkey only has to say who it is.
    const saved = await local.get<Uint8Array>(secretKey(userId))
    if (saved && (await openWith(saved, start.privEnc, privAad(userId)).catch(() => null))) s = saved
  }
  if (!s) throw new OtherAnswer(`${DIFFERENT()} Log in with your email this once, and we’ll set it up here for next time.`)
  const nonce = await openFrom(await openWith(s, start.privEnc, privAad(userId)), start.ask, `login:${userId}`)
  const session = await api<FaceSession>('/api/login/finish', { userId, nonce: b64(nonce) })
  if (session.user.id !== userId) throw new Error('That didn’t match. Try again.')
  await local.set(secretKey(userId), s)
  begin(session)
  await initKeys(userId)
  void readyForLogin(answer)
}

export async function confirmCodeSaved() {
  if (state.userId) await local.del(codeKey(state.userId))
  set({ status: 'ready', code: undefined })
}

/** Let this phone in with the recovery code. */
export async function restoreWithCode(code: string): Promise<boolean> {
  const userId = state.userId!
  const vault = await fetchVault()
  if (!vault?.recovery) return false
  let s: Uint8Array
  try {
    s = await openWith(await recoveryKey(code, userId), vault.recovery, recoveryAad(userId))
  } catch {
    return false
  }
  if (!(await unlock(userId, s, vault))) return false
  await letIn(userId, s)
  return true
}

// ---- Approving a new phone --------------------------------------------------

/** On the new phone: ask one of my other phones to let this one in. */
export async function startPairing(onCode: (code: string) => void, signal: AbortSignal): Promise<boolean> {
  const userId = state.userId!
  const kp = await newKeyPair()
  const { id } = await api<{ id: string }>('/api/family/pair-start', { pub: kp.pub })
  onCode(await pairingCode(kp.pub))
  while (!signal.aborted) {
    await new Promise((r) => setTimeout(r, 3000))
    if (signal.aborted) break
    const res = await api<{ state: string; box?: string }>('/api/family/pair-status', { id }).catch(() => ({ state: 'waiting' }) as { state: string; box?: string })
    if (res.state === 'gone') return false
    if (res.state === 'approved' && res.box) {
      const s = await openFrom(kp.priv, res.box, pairAad(userId))
      const vault = await fetchVault()
      if (!vault || !(await unlock(userId, s, vault))) return false
      await letIn(userId, s)
      return true
    }
  }
  await api('/api/family/pair-cancel', { id }).catch(() => undefined)
  return false
}

export const codeForAsk = (ask: PairAsk) => pairingCode(ask.pub)

/** On a phone that's already in: let the new phone in. */
export async function approvePairing(ask: PairAsk) {
  if (!secret || !state.userId) throw new Error('This phone isn’t unlocked')
  const box = await sealTo(ask.pub, secret, pairAad(state.userId))
  await api('/api/family/pair-approve', { id: ask.id, box })
  set({ pairAsk: null })
}

export async function denyPairing(ask: PairAsk) {
  await api('/api/family/pair-cancel', { id: ask.id }).catch(() => undefined)
  set({ pairAsk: null })
}

/** The server tells every sync about a pending request from a new phone. */
export function notePairAsk(ask: PairAsk | null | undefined, mine?: string) {
  const next = ask && ask.id !== mine ? ask : null
  if (state.status !== 'ready') return
  if ((next?.id ?? null) !== (state.pairAsk?.id ?? null)) set({ pairAsk: next })
}

// ---- Household keys ---------------------------------------------------------

export const keysReady = () => state.status === 'ready' && !!secret && !!priv

export async function ringFor(familyId: string, view?: KeyView): Promise<Ring | null> {
  const box = view?.mine?.box
  if (!box || !priv || !state.userId) return null
  const hit = rings.get(box)
  if (hit) return hit
  try {
    const ring = await openRing(priv, box, familyId, state.userId)
    rings.set(box, ring)
    void keepRingForNotifications(familyId, ring)
    return ring
  } catch {
    return null
  }
}

/**
 * The notification handler (public/sw.js) runs without the app open, so it
 * reads the household keys from this phone's storage to open notifications.
 * Older keys are kept so notes sealed just before a key change still open.
 */
async function keepRingForNotifications(familyId: string, ring: Ring) {
  const key = `ring:${familyId}`
  const prev = await local.get<Ring>(key)
  const keys = { ...(prev?.keys ?? {}), ...ring.keys }
  // Keep the last few epochs only.
  const keep = Object.keys(keys).filter((k) => Number(k.split('.')[1]) > ring.epoch - 3)
  const kept = { epoch: ring.epoch, keys: Object.fromEntries(keep.map((k) => [k, keys[k]])) }
  await local.set(key, kept).catch(() => undefined)
  // The iPhone app opens notifications outside this web view, from the Keychain.
  await saveRingForNotifications(familyId, kept)
}

export async function locksFor(familyId: string, view?: KeyView): Promise<Locks | null> {
  if (!personal || !state.userId) return null
  return { ring: await ringFor(familyId, view), personal, userId: state.userId }
}

/** Locks for a brand-new ring (creating or locking a household). */
export function locksWith(ring: Ring): Locks {
  return { ring, personal: personal!, userId: state.userId! }
}

export { newRing }

/** This phone's current account key (public half), e.g. right after replacing it. */
export const ownAccountKey = () => ({ pub: pub ?? undefined, fp: state.fp })

/** My own copy of a ring, sealed to my account key. */
export async function myWrap(ring: Ring, familyId: string): Promise<Wrap> {
  trust(familyId, [{ userId: state.userId!, fp: state.fp } as Member])
  return { fp: state.fp!, scope: 'household', epoch: ring.epoch, box: await sealRing(ring, pub!, familyId, state.userId!) }
}

/** Seal the right part of the ring for each of these members. */
export async function wrapsFor(ring: Ring, familyId: string, members: Member[]): Promise<Record<string, Wrap>> {
  const out: Record<string, Wrap> = {}
  for (const m of members) {
    if (!m.pub || !m.fp || (await fingerprint(m.pub)) !== m.fp) continue
    const role = roleOf(m)
    const part = ringSubset(ring, keyNamesFor(role, m.sections))
    out[m.userId] = { fp: m.fp, scope: scopeOf(role, m.sections), epoch: ring.epoch, box: await sealRing(part, m.pub, familyId, m.userId) }
  }
  return out
}

// Account keys this phone's person has said yes to, so a changed key always asks
// again. Kept on the phone, not taken from the server, so the server can't vouch for a key.
const trustKey = (familyId: string) => `hs:trusted:${familyId}`
function trusted(familyId: string): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(trustKey(familyId)) || '[]'))
  } catch {
    return new Set()
  }
}
function trust(familyId: string, members: Member[]) {
  const t = trusted(familyId)
  for (const m of members) if (m.fp) t.add(`${m.userId}:${m.fp}`)
  try {
    localStorage.setItem(trustKey(familyId), JSON.stringify([...t]))
  } catch {
    /* ignore */
  }
}

/**
 * After a sync, a household member's phone checks who still needs the keys.
 * Someone this phone already said yes to (same account key) whose access
 * changed is handled quietly. A new person, or a changed account key, needs a tap.
 */
export async function reviewShares(familyId: string, members: Member[], view: KeyView | undefined, me: Member | undefined) {
  if (!view || !me || roleOf(me) !== 'household' || !keysReady()) return
  const ring = await ringFor(familyId, view)
  if (!ring) return
  const need = needsKeys(members, view, roleOf).filter((m) => m.userId !== me.userId)
  const ok = trusted(familyId)
  const quiet = need.filter((m) => ok.has(`${m.userId}:${m.fp}`))
  const ask = need.filter((m) => !ok.has(`${m.userId}:${m.fp}`))
  if (quiet.length) await api('/api/family/share', { wraps: await wrapsFor(ring, familyId, quiet) }).catch(() => undefined)
  const same = ask.map((m) => `${m.userId}:${m.fp}`).join() === state.shareAsks.map((m) => `${m.userId}:${m.fp}`).join()
  if (!same) set({ shareAsks: ask })
}

export async function shareWith(familyId: string, view: KeyView | undefined, members: Member[]) {
  const ring = await ringFor(familyId, view)
  if (!ring) throw new Error('This phone doesn’t have the household keys')
  const res = await api('/api/family/share', { wraps: await wrapsFor(ring, familyId, members) })
  trust(familyId, members)
  set({ shareAsks: state.shareAsks.filter((m) => !members.some((x) => x.userId === m.userId)) })
  return res
}

export function dismissShare(m: Member) {
  set({ shareAsks: state.shareAsks.filter((x) => x.userId !== m.userId) })
}

/** Signing out takes this phone's keys with it. */
export async function forgetKeys() {
  if (state.userId) {
    await local.del(secretKey(state.userId))
    await local.del(codeKey(state.userId))
  }
  await idb('readwrite', (s) => s.clear()).catch(() => undefined)
  await clearRingsForNotifications()
  secret = priv = personal = null
  pub = null
  rings.clear()
  account = null
  unmatched = null
  alreadyHere = false
  state = OFF
  listeners.forEach((l) => l())
}

export { b64, unb64 }
