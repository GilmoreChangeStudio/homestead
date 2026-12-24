import { registerPlugin } from '@capacitor/core'
import { HOME } from './address'
import { b64, b64url, unb64, unb64url } from './crypto'
import { isNative, isTestCopy } from './native'
import { nativePushHere as iPhoneApp } from './nativePush'

// Face ID, a fingerprint or a device PIN as the key to an account.
//
// A passkey can hand back the same secret bytes every time its owner unlocks it
// (WebAuthn's "prf" extension). Those bytes never leave the device. keys.ts
// turns them into a key and seals the account secret with it, exactly as it
// does with the recovery code. Apple, Google and most password managers carry
// the passkey to the person's next phone, still locked to them.

/**
 * The address passkeys belong to. Never change it once a real household has
 * turned this on: every saved passkey would stop working. The app's old
 * address can use them too, because this one lists it in /.well-known/webauthn.
 * The iPhone app names the same address in App.entitlements (webcredentials),
 * and that address must serve /.well-known/apple-app-site-association.
 */
export const PASSKEY_ADDRESS = new URL(HOME).hostname
// Test copies and local builds use their own address, so they never mix with the real app.
const rpId = () => (!isNative() && (isTestCopy() || location.hostname === 'localhost') ? location.hostname : PASSKEY_ADDRESS)

export interface Passkey {
  id: string // base64url credential id
  /** Carried by Apple, Google or a password manager, so it survives losing this device. */
  synced: boolean
}

interface HomesteadPasskeyPlugin {
  supported(): Promise<{ supported: boolean }>
  create(o: { rpId: string; userId: string; name: string; challenge: string; salt: string; salt2: string; exclude: string[] }): Promise<{ id: string; prf?: string; prf2?: string }>
  get(o: { rpId: string; challenge: string; salt: string; salt2: string; allow: string[] }): Promise<{ id: string; userId?: string; prf?: string; prf2?: string }>
}
const Native = registerPlugin<HomesteadPasskeyPlugin>('HomesteadPasskey')

const enc = new TextEncoder()
const challenge = () => globalThis.crypto.getRandomValues(new Uint8Array(32))
/** What the passkey is asked to answer. Changing it would lock everyone out of their passkeys. */
const prfInput = (userId: string) => new Uint8Array(enc.encode(`homestead passkey v1 ${userId}`))
/** Asked at the same time, and the same for everyone, so a passkey can log in before we know whose it is. */
const loginInput = () => new Uint8Array(enc.encode('homestead passkey login v1'))
const questions = (userId: string) => ({ prf: { eval: { first: prfInput(userId), second: loginInput() } } })

/** What a passkey hands back. `prf2` is missing on devices that only answer one question. */
export interface Answer {
  prf: Uint8Array
  prf2?: Uint8Array
}

const ua = () => navigator.userAgent || ''
const isIPhone = () => /iPhone|iPod/.test(ua()) || iPhoneApp()
const isApple = () => isIPhone() || /iPad|Macintosh/.test(ua())

/** What this device calls it, to go after "Use". */
export const unlockName = () => (isIPhone() ? 'Face ID' : isApple() ? 'Touch ID' : /Windows/.test(ua()) ? 'Windows Hello' : 'a passkey')
/** Who carries the passkey to the next device. */
export const passkeyKeeper = () => (isApple() ? 'Apple account' : /Android/.test(ua()) ? 'Google account' : 'password manager')

/** Apple's browsers before 18.4 can't do this, or can lose it between devices. */
export function tooOldForPasskeys(agent: string): boolean {
  const ios = /(?:iPhone|CPU) OS (\d+)_(\d+)/.exec(agent)
  if (ios) return Number(ios[1]) < 18 || (Number(ios[1]) === 18 && Number(ios[2]) < 4)
  const mac = /Macintosh.*Version\/(\d+)\.(\d+).*Safari/.exec(agent)
  if (mac) return Number(mac[1]) < 18 || (Number(mac[1]) === 18 && Number(mac[2]) < 4)
  return false
}

/** Can this device unlock an account with a passkey? */
export async function passkeysHere(): Promise<boolean> {
  try {
    if (isNative()) return iPhoneApp() && (await Native.supported()).supported
    if (typeof PublicKeyCredential === 'undefined' || !navigator.credentials || tooOldForPasskeys(ua())) return false
    if (!(await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable())) return false
    const caps = await PublicKeyCredential.getClientCapabilities?.().catch(() => undefined)
    return (caps as Record<string, boolean> | undefined)?.['extension:prf'] !== false
  } catch {
    return false
  }
}

const NOT_ABLE = 'This device can’t unlock the app that way yet. Use a recovery code instead.'

/** They closed the question, it timed out, or this device had no passkey to offer: browsers don't say which. */
export const wasCancelled = (e: unknown) => {
  const c = (e as Error).cause as { name?: string; code?: string } | undefined
  return c?.code === 'NotAllowedError' || c?.name === 'NotAllowedError'
}

/** This device already has one of the passkeys we asked it not to make again. */
export const isAlreadyHere = (e: unknown) => {
  const c = (e as Error).cause as { name?: string; code?: string } | undefined
  return c?.code === 'InvalidStateError' || c?.name === 'InvalidStateError'
}

/** Turn a browser or iPhone error into something a person can act on. */
function plain(e: unknown): Error {
  const err = e as { name?: string; code?: string; message?: string }
  const kind = err.code || err.name
  if (kind === 'NotAllowedError' || kind === 'AbortError') return new Error('That was cancelled or timed out. Try again when you’re ready.', { cause: e })
  if (kind === 'InvalidStateError') return new Error('It’s already set up on this device.', { cause: e })
  if (kind === 'NotSupportedError' || kind === 'SecurityError') return new Error(NOT_ABLE, { cause: e })
  return new Error(err.message || 'That didn’t work. Try again.', { cause: e })
}

const bytes = (v: BufferSource) => (ArrayBuffer.isView(v) ? new Uint8Array(v.buffer, v.byteOffset, v.byteLength) : new Uint8Array(v))
const answerOf = (c: PublicKeyCredential): Answer | null => {
  const r = c.getClientExtensionResults().prf?.results
  return r?.first ? { prf: bytes(r.first), prf2: r.second && bytes(r.second) } : null
}
const nativeAnswer = (r: { prf?: string; prf2?: string }): Answer => {
  if (!r.prf) throw new Error(NOT_ABLE)
  return { prf: unb64(r.prf), prf2: r.prf2 ? unb64(r.prf2) : undefined }
}

/** Backup-eligible flag: the passkey can be on more than one device. */
const canSync = (authData: ArrayBuffer) => (new Uint8Array(authData)[32] & 0x08) !== 0

/** Make a passkey for this account. Call straight from a tap: browsers insist on it. */
export async function makePasskey(userId: string, name: string, exclude: string[]): Promise<Passkey & Answer> {
  try {
    if (isNative()) {
      const r = await Native.create({ rpId: rpId(), userId: b64(enc.encode(userId)), name, challenge: b64(challenge()), salt: b64(prfInput(userId)), salt2: b64(loginInput()), exclude })
      return { id: r.id, synced: true, ...nativeAnswer(r) } // iPhone passkeys always live in the Apple account
    }
    const cred = (await navigator.credentials.create({
      publicKey: {
        rp: { id: rpId(), name: 'The Homestead' },
        user: { id: enc.encode(userId) as BufferSource, name, displayName: name },
        challenge: challenge(),
        pubKeyCredParams: [
          { type: 'public-key', alg: -7 },
          { type: 'public-key', alg: -257 },
        ],
        authenticatorSelection: { authenticatorAttachment: 'platform', residentKey: 'required', userVerification: 'required' },
        excludeCredentials: exclude.map((id) => ({ type: 'public-key', id: unb64url(id) as BufferSource })),
        extensions: questions(userId),
      },
    })) as PublicKeyCredential | null
    if (!cred) throw new Error(NOT_ABLE)
    const id = b64url(new Uint8Array(cred.rawId))
    const synced = canSync((cred.response as AuthenticatorAttestationResponse).getAuthenticatorData())
    let answer = answerOf(cred)
    // Some devices only answer when the passkey is used, not when it's made.
    if (!answer && cred.getClientExtensionResults().prf?.enabled) answer = await usePasskey(userId, [id])
    if (!answer) {
      // A passkey that can't unlock anything would only confuse people later.
      await PublicKeyCredential.signalUnknownCredential?.({ rpId: rpId(), credentialId: id }).catch(() => undefined)
      throw new Error(NOT_ABLE)
    }
    return { ...answer, id, synced }
  } catch (e) {
    throw plain(e)
  }
}

/** Ask for one of this account's passkeys. Call straight from a tap. */
export const usePasskey = (userId: string, allow: string[]): Promise<{ id: string } & Answer> => ask(userId, allow)

/**
 * Logging in: ask for any Homestead passkey, before we know whose it is. The
 * passkey says who it belongs to. `guess` is who used this device last; if
 * it's wrong, only `prf2` is any use. Call straight from a tap.
 */
export async function findPasskey(guess: string): Promise<{ id: string; userId: string } & Answer> {
  const { userId, ...rest } = await ask(guess, [])
  if (!userId) throw new Error(NOT_ABLE)
  return { ...rest, userId }
}

async function ask(userId: string, allow: string[]): Promise<{ id: string; userId?: string } & Answer> {
  const dec = new TextDecoder()
  try {
    if (isNative()) {
      const r = await Native.get({ rpId: rpId(), challenge: b64(challenge()), salt: b64(prfInput(userId)), salt2: b64(loginInput()), allow })
      return { id: r.id, userId: r.userId && dec.decode(unb64(r.userId)), ...nativeAnswer(r) }
    }
    const cred = (await navigator.credentials.get({
      publicKey: {
        rpId: rpId(),
        challenge: challenge(),
        userVerification: 'required',
        allowCredentials: allow.map((id) => ({ type: 'public-key', id: unb64url(id) as BufferSource, transports: ['internal', 'hybrid'] })),
        extensions: questions(userId),
      },
    })) as PublicKeyCredential | null
    const answer = cred && answerOf(cred)
    if (!cred || !answer) throw new Error(NOT_ABLE)
    const who = (cred.response as AuthenticatorAssertionResponse).userHandle
    return { id: b64url(new Uint8Array(cred.rawId)), userId: who ? dec.decode(who) : undefined, ...answer }
  } catch (e) {
    throw plain(e)
  }
}
