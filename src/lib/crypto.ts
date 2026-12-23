import { KEY_NAMES, keyNameFor, OPEN_FIELDS, type Envelope, type KeyName } from '../shared/envelope.ts'
import type { Base, CollectionName } from '../shared/model.ts'

// The locks. Only the browser's built-in WebCrypto, no third-party code:
// AES-256-GCM for items, P-256 ECDH + HKDF to seal keys to a person or a
// phone, and HKDF to turn a recovery code into a key.

const subtle = () => globalThis.crypto.subtle
const enc = new TextEncoder()
const dec = new TextDecoder()

export const b64 = (bytes: Uint8Array) => {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}
export const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))
/** URL-safe base64, for secrets that travel in a link. */
export const b64url = (bytes: Uint8Array) => b64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
export const unb64url = (s: string) => unb64(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4))
const rand = (n: number) => globalThis.crypto.getRandomValues(new Uint8Array(n))
const concat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let o = 0
  for (const p of parts) {
    out.set(p, o)
    o += p.length
  }
  return out
}

// ---- AES-GCM ----------------------------------------------------------------

export const newSecret = () => rand(32)
const aesKey = (raw: Uint8Array) => subtle().importKey('raw', raw as BufferSource, 'AES-GCM', false, ['encrypt', 'decrypt'])

async function seal(key: CryptoKey, data: Uint8Array, aad: string): Promise<string> {
  const iv = rand(12)
  const ct = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv: iv as BufferSource, additionalData: enc.encode(aad) }, key, data as BufferSource))
  return b64(concat(iv, ct))
}

async function open(key: CryptoKey, sealed: string, aad: string): Promise<Uint8Array> {
  const bytes = unb64(sealed)
  const pt = await subtle().decrypt({ name: 'AES-GCM', iv: bytes.subarray(0, 12) as BufferSource, additionalData: enc.encode(aad) }, key, bytes.subarray(12) as BufferSource)
  return new Uint8Array(pt)
}

export async function sealWith(raw: Uint8Array, data: Uint8Array, aad: string) {
  return seal(await aesKey(raw), data, aad)
}
export async function openWith(raw: Uint8Array, sealed: string, aad: string) {
  return open(await aesKey(raw), sealed, aad)
}

async function hkdf(ikm: Uint8Array, salt: Uint8Array, info: string): Promise<Uint8Array> {
  const base = await subtle().importKey('raw', ikm as BufferSource, 'HKDF', false, ['deriveBits'])
  return new Uint8Array(await subtle().deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: salt as BufferSource, info: enc.encode(info) }, base, 256))
}

/** "Just me" items use a key only this person's phones can make. */
export const personalKey = (accountSecret: Uint8Array) => hkdf(accountSecret, new Uint8Array(32), 'homestead personal v1')

// ---- Sealing to a public key (ECIES on P-256) -------------------------------

const EC = { name: 'ECDH', namedCurve: 'P-256' } as const

export async function newKeyPair() {
  const kp = (await subtle().generateKey(EC, true, ['deriveBits'])) as CryptoKeyPair
  const pub = await subtle().exportKey('jwk', kp.publicKey)
  const priv = new Uint8Array(await subtle().exportKey('pkcs8', kp.privateKey))
  return { pub: { kty: pub.kty, crv: pub.crv, x: pub.x, y: pub.y } as JsonWebKey, priv }
}

const importPub = (jwk: JsonWebKey) => subtle().importKey('jwk', { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y }, EC, true, [])
const importPriv = (pkcs8: Uint8Array) => subtle().importKey('pkcs8', pkcs8 as BufferSource, EC, false, ['deriveBits'])

/** Short, stable fingerprint of a public key. */
export async function fingerprint(jwk: JsonWebKey): Promise<string> {
  const h = new Uint8Array(await subtle().digest('SHA-256', enc.encode(`${jwk.x}.${jwk.y}`)))
  return b64(h.subarray(0, 12)).replace(/=+$/, '')
}

/** Six digits both phones show, so a person can check nobody swapped the key in between. */
export async function pairingCode(jwk: JsonWebKey): Promise<string> {
  const h = new Uint8Array(await subtle().digest('SHA-256', enc.encode(`pair.${jwk.x}.${jwk.y}`)))
  const n = ((h[0] << 16) | (h[1] << 8) | h[2]) % 1_000_000
  return String(n).padStart(6, '0')
}

export async function sealTo(pub: JsonWebKey, data: Uint8Array, aad: string): Promise<string> {
  const eph = (await subtle().generateKey(EC, true, ['deriveBits'])) as CryptoKeyPair
  const shared = new Uint8Array(await subtle().deriveBits({ name: 'ECDH', public: await importPub(pub) }, eph.privateKey, 256))
  const ephRaw = new Uint8Array(await subtle().exportKey('raw', eph.publicKey))
  const key = await hkdf(shared, ephRaw, 'homestead seal v1')
  return b64(concat(ephRaw, unb64(await sealWith(key, data, aad))))
}

export async function openFrom(privPkcs8: Uint8Array, box: string, aad: string): Promise<Uint8Array> {
  const bytes = unb64(box)
  const ephRaw = bytes.subarray(0, 65)
  const ephPub = await subtle().importKey('raw', ephRaw as BufferSource, EC, false, [])
  const shared = new Uint8Array(await subtle().deriveBits({ name: 'ECDH', public: ephPub }, await importPriv(privPkcs8), 256))
  const key = await hkdf(shared, ephRaw, 'homestead seal v1')
  return openWith(key, b64(bytes.subarray(65)), aad)
}

// ---- Recovery code ----------------------------------------------------------

// 24 characters from an alphabet without look-alikes (no 0, 1, I, L, O or U):
// about 118 bits, far too many to guess, so a fast key derivation is fine.
const SYMBOLS = '23456789ABCDEFGHJKMNPQRSTVWXYZ' // 30 symbols
export const RECOVERY_LENGTH = 24

export function newRecoveryCode(): string {
  const out: string[] = []
  while (out.length < RECOVERY_LENGTH) {
    // 240 is a multiple of 30, so every symbol is equally likely.
    for (const b of rand(32)) if (b < 240 && out.length < RECOVERY_LENGTH) out.push(SYMBOLS[b % 30])
  }
  return formatRecovery(out.join(''))
}

/** Tidy what someone typed: case, spaces and dashes. */
export const normalizeRecovery = (input: string) => input.toUpperCase().replace(/[^0-9A-Z]/g, '')

export const formatRecovery = (code: string) => code.match(/.{1,4}/g)!.join('-')
export const isRecoveryComplete = (input: string) => {
  const n = normalizeRecovery(input)
  return n.length === RECOVERY_LENGTH && [...n].every((c) => SYMBOLS.includes(c))
}

export const recoveryKey = (code: string, userId: string) => hkdf(enc.encode(normalizeRecovery(code)), enc.encode(`homestead recovery ${userId}`), 'homestead recovery v1')

/** What a passkey hands back, made into a key for this account only. */
export const passkeyKey = (prf: Uint8Array, userId: string) => hkdf(prf, enc.encode(`homestead passkey ${userId}`), 'homestead passkey v1')

// ---- Household key ring -----------------------------------------------------

export interface Ring {
  epoch: number
  keys: Record<string, string> // "groceries.1" -> base64 raw key
}

export function newRing(epoch = 1): Ring {
  const keys: Record<string, string> = {}
  for (const name of KEY_NAMES) keys[`${name}.${epoch}`] = b64(newSecret())
  return { epoch, keys }
}

/** The part of the ring a member may hold. */
export function ringSubset(ring: Ring, names: KeyName[]): Ring {
  const keys: Record<string, string> = {}
  for (const [id, k] of Object.entries(ring.keys)) if (names.includes(id.split('.')[0] as KeyName)) keys[id] = k
  return { epoch: ring.epoch, keys }
}

export const ringAad = (familyId: string, userId: string) => `ring:${familyId}:${userId}`
export const sealRing = (ring: Ring, pub: JsonWebKey, familyId: string, userId: string) => sealTo(pub, enc.encode(JSON.stringify(ring)), ringAad(familyId, userId))
export async function openRing(priv: Uint8Array, box: string, familyId: string, userId: string): Promise<Ring> {
  return JSON.parse(dec.decode(await openFrom(priv, box, ringAad(familyId, userId))))
}

// ---- Items ------------------------------------------------------------------

export interface Locks {
  ring: Ring | null
  personal: Uint8Array // "Just me" key
  userId: string
}

const itemAad = (c: CollectionName | 'settings', id: string, k: string) => `item:${c}:${id}:${k}`

/** Seal an item for the server. Returns null when this phone doesn't hold the right key. */
export async function sealItem(c: CollectionName | 'settings', item: Base & Record<string, unknown>, locks: Locks): Promise<Envelope | null> {
  const env: Envelope = { id: item.id, updatedAt: item.updatedAt }
  if (item.ownerOnly) env.ownerOnly = item.ownerOnly as string
  if (item.forHelpers) env.forHelpers = true
  if (item.deleted) return { ...env, deleted: true }
  const body: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(item)) if (!(OPEN_FIELDS as readonly string[]).includes(k)) body[k] = v
  let k: string
  let raw: Uint8Array
  if (item.ownerOnly) {
    if (item.ownerOnly !== locks.userId) return null
    k = 'me'
    raw = locks.personal
  } else {
    if (!locks.ring) return null
    k = `${keyNameFor(c, item)}.${locks.ring.epoch}`
    const r = locks.ring.keys[k]
    if (!r) return null
    raw = unb64(r)
  }
  env.k = k
  env.e = await sealWith(raw, enc.encode(JSON.stringify(body)), itemAad(c, item.id, k))
  return env
}

/** Open a sealed item. Returns null when this phone can't (wrong key, tampered, or not ours). */
export async function openItem<T extends Base>(c: CollectionName | 'settings', env: Envelope, locks: Locks): Promise<T | null> {
  const open: Record<string, unknown> = { id: env.id, updatedAt: env.updatedAt }
  if (env.ownerOnly) open.ownerOnly = env.ownerOnly
  if (env.forHelpers) open.forHelpers = true
  if (env.by) open.by = env.by
  if (env.deleted) return { ...open, deleted: true } as unknown as T
  if (!env.k || !env.e) return null
  const raw = env.k === 'me' ? (env.ownerOnly === locks.userId ? locks.personal : null) : locks.ring?.keys[env.k] ? unb64(locks.ring.keys[env.k]) : null
  if (!raw) return null
  try {
    const body = JSON.parse(dec.decode(await openWith(raw, env.e, itemAad(c, env.id, env.k))))
    return { ...body, ...open } as T
  } catch {
    return null
  }
}

/** The household's name (or, with `userId`, a member's name), sealed with the key every member holds. */
export async function sealName(name: string, ring: Ring, familyId: string, userId?: string) {
  const k = `common.${ring.epoch}`
  return `${k}|${await sealWith(unb64(ring.keys[k]), enc.encode(name), userId ? `member:${familyId}:${userId}` : `name:${familyId}`)}`
}
export async function openName(sealed: string | undefined, ring: Ring | null, familyId: string, userId?: string): Promise<string | null> {
  if (!sealed || !ring) return null
  const [k, body] = sealed.split('|')
  if (!ring.keys[k] || !body) return null
  try {
    return dec.decode(await openWith(unb64(ring.keys[k]), body, userId ? `member:${familyId}:${userId}` : `name:${familyId}`))
  } catch {
    return null
  }
}

export const utf8 = (s: string) => enc.encode(s)
export const fromUtf8 = (b: Uint8Array) => dec.decode(b)
