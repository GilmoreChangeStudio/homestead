import { admin, getUser } from '@netlify/identity'
import type { Config, Context } from '@netlify/functions'
import {
  COLLECTIONS,
  defaultSettings,
  emptyCollections,
  mergeHousehold,
  pruneTombstones,
  sanitizeIncoming,
  uid,
  HELPER_SECTIONS,
  type FamilyDoc,
  type HelperSection,
  type HouseholdData,
  type Member,
  type Role,
} from '../../src/shared/model.ts'
import { allowedChanges, canManage, roleOf, viewFor } from '../../src/shared/access.ts'
import { activityFrom, type ActivityEntry } from '../../src/shared/activity.ts'
import { cleanPrefs, cleanSub, getPush, lastDeviceFailure, pushKey, recordActivity, savePush, sendTo, type Device } from '../lib/push.ts'
import { apnsReady, cleanDeviceToken } from '../lib/apns.ts'
import { cleanWrap, keyNamesFor, keyViewFor, sanitizeSealed, scopeOf, usesOldKeys, type Wrap } from '../../src/shared/envelope.ts'
import { withCors } from '../lib/cors.ts'
import { db } from '../lib/db.ts'
import { endFaceLogin, endFaceLogins, faceCaller, keepFaceLogin } from '../lib/face-login.ts'

// Household data lives in Netlify Blobs, one JSON document per family.
// Writes are guarded by ETag (compare-and-swap) and merged per item, so two
// phones editing at once both keep their changes.
//
// A household can be "locked" (end-to-end encrypted). Then every item is a
// sealed envelope: this server merges them by id and time but cannot read
// them, and it refuses anything readable. See src/shared/envelope.ts.

/** Clients that understand locked households send this header. */
const CLIENT_VERSION = 2

/** One person's account key, kept sealed: only their phones or recovery code open it. */
interface Vault {
  pub: JsonWebKey
  fp: string
  privEnc: string // their private key, sealed with their account secret
  recovery?: string // their account secret, sealed with their recovery code, if they saved one
  passkeys?: VaultPasskey[] // the same secret, sealed so a passkey (Face ID) opens it
  createdAt: number
  /** Set by a new password: no Face ID logins until someone who has the password and this account key turns them back on. */
  loginPaused?: true
}
/** The passkey itself stays on the person's devices. We hold its public id and a box we can't open. */
interface VaultPasskey {
  id: string
  box: string
  box2?: string // the same, opened by an answer that doesn't need to know who's asking (logging in)
  /** The same again, for devices where this passkey gives a different answer (an iPhone's passkey on a Mac). */
  more?: { box: string; box2?: string }[]
  synced: boolean // carried by Apple, Google or a password manager
  at: number
}
const MAX_PASSKEYS = 10
const MAX_MORE = 5
/** Something must get them back in after losing every device: a code, or a passkey that isn't stuck on one. */
const hasSpareKey = (v: Pick<Vault, 'recovery' | 'passkeys'>) => !!v.recovery || !!v.passkeys?.some((p) => p.synced)

/** A new phone asking one of the person's other phones for their account secret. */
interface PairRequest {
  id: string
  pub: JsonWebKey // the new phone's one-time key
  at: number
  box?: string // the account secret, sealed to `pub` by the approving phone
}
const PAIR_TTL = 10 * 60_000

const B64 = /^[A-Za-z0-9+/=]+$/
const B64URL = /^[A-Za-z0-9_-]+$/
function cleanPub(v: unknown): JsonWebKey | null {
  if (!v || typeof v !== 'object') return null
  const k = v as Record<string, unknown>
  if (typeof k.x !== 'string' || typeof k.y !== 'string' || k.x.length > 64 || k.y.length > 64 || !B64URL.test(k.x) || !B64URL.test(k.y)) return null
  return { kty: 'EC', crv: 'P-256', x: k.x, y: k.y }
}
const cleanB64 = (v: unknown, max: number) => (typeof v === 'string' && v.length <= max && B64.test(v) ? v : null)

function cleanPasskey(v: unknown): VaultPasskey | null {
  if (!v || typeof v !== 'object') return null
  const p = v as Record<string, unknown>
  const box = cleanB64(p.box, 500)
  if (typeof p.id !== 'string' || p.id.length > 1400 || !B64URL.test(p.id) || !box) return null
  return { id: p.id, box, box2: cleanB64(p.box2, 500) ?? undefined, synced: p.synced === true, at: Date.now() }
}

async function fingerprint(jwk: JsonWebKey): Promise<string> {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${jwk.x}.${jwk.y}`)))
  return btoa(String.fromCharCode(...h.subarray(0, 12))).replace(/=+$/, '')
}

interface UserLink {
  familyId: string
}
interface Invite {
  familyId: string
  createdBy: string
  expiresAt: number
  role?: Role
  sections?: HelperSection[]
  /** The keys this invite gives, sealed with a secret that's only in the link (after the #), never sent here. */
  box?: string
  epoch?: number
}

const cleanSections = (v: unknown): HelperSection[] =>
  Array.isArray(v) ? HELPER_SECTIONS.map((s) => s.id).filter((id) => v.includes(id)) : []

/** A household with no grown-up left in it is closed, so helpers aren't left holding it. */
const orphaned = (doc: FamilyDoc) => !doc.members.some((m) => roleOf(m) === 'household')

/** Mark every accepted item with who changed it, for "Since you last looked" and notifications. */
function stamp(changes: Partial<HouseholdData>, by: string): Partial<HouseholdData> {
  const out: Partial<HouseholdData> = { ...changes }
  for (const c of COLLECTIONS) {
    const map = changes[c] as Record<string, object> | undefined
    if (map) (out as Record<string, unknown>)[c] = Object.fromEntries(Object.entries(map).map(([id, item]) => [id, { ...item, by }]))
  }
  return out
}

const sealed = (v: unknown) => sanitizeSealed(v)

const KINDS = ['added', 'got', 'done', 'planned']
/** Locked notification notes from a phone: only their shape is checked, the words are sealed. */
function sealedNotes(input: unknown, accepted: Partial<HouseholdData>, by: string): ActivityEntry[] {
  if (!Array.isArray(input)) return []
  const now = Date.now()
  const out: ActivityEntry[] = []
  for (const raw of input.slice(0, 60)) {
    if (!raw || typeof raw !== 'object') continue
    const n = raw as Record<string, unknown>
    const c = n.c as (typeof COLLECTIONS)[number]
    if (!COLLECTIONS.includes(c) || typeof n.id !== 'string' || !(accepted[c] as Record<string, unknown> | undefined)?.[n.id]) continue
    if (typeof n.kind !== 'string' || !KINDS.includes(n.kind)) continue
    if (typeof n.k !== 'string' || !/^[a-zA-Z]+\.\d+$/.test(n.k)) continue
    const e = cleanB64(n.e, 800)
    if (!e) continue
    out.push({ c, id: n.id, kind: n.kind as ActivityEntry['kind'], by, at: now, k: n.k, e })
  }
  return out
}
const cleanSealedName = (v: unknown) => (typeof v === 'string' && v.length <= 600 && /^[a-zA-Z]+\.\d+\|[A-Za-z0-9+/=]+$/.test(v) ? v : null)

/** Put sealed display names on members (only for people in the household); their readable names go. */
function withSealedNames(doc: FamilyDoc, names: unknown, only?: string): FamilyDoc {
  if (!names || typeof names !== 'object') return doc
  const map = names as Record<string, unknown>
  return {
    ...doc,
    members: doc.members.map((m) => {
      if (only && m.userId !== only) return m
      const sealedName = cleanSealedName(map[m.userId])
      return sealedName ? { ...m, name: '', nameEnc: sealedName } : m
    }),
  }
}

/** Take someone out of a household, along with their copy of its keys. */
function dropMember(doc: FamilyDoc, userId: string): FamilyDoc {
  const next = { ...doc, members: doc.members.filter((m) => m.userId !== userId) }
  if (doc.keys) {
    const { [userId]: _gone, ...wraps } = doc.keys.wraps
    void _gone
    next.keys = { ...doc.keys, wraps, rotate: true }
  }
  return next
}

const json = (data: unknown, status = 200) => Response.json(data, { status, headers: { 'cache-control': 'no-store' } })
const fail = (error: string, status: number) => json({ error }, status)

async function readFamily(id: string) {
  const entry = await db().getWithMetadata(`families/${id}`, { type: 'json' })
  if (entry === null) return null
  return { doc: entry.data as FamilyDoc, etag: entry.etag }
}

/** Apply `fn` to the family document with optimistic concurrency, retrying on conflict. */
async function mutateFamily(id: string, fn: (doc: FamilyDoc) => FamilyDoc): Promise<FamilyDoc | null> {
  for (let attempt = 0; attempt < 6; attempt++) {
    const cur = await readFamily(id)
    if (!cur) return null
    const next = pruneTombstones(fn(cur.doc))
    const { modified } = await db().setJSON(`families/${id}`, next, { onlyIfMatch: cur.etag })
    if (modified) return next
    await new Promise((r) => setTimeout(r, 40 + Math.random() * 120))
  }
  throw new Error('Household is busy, try again')
}

/** Change someone's vault, if they have one, without losing a change made at the same moment. */
async function editVault(userId: string, fn: (v: Vault) => Vault | null) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const cur = await db().getWithMetadata(`vault/${userId}`, { type: 'json' })
    const next = cur && fn(cur.data as Vault)
    if (!cur || !next) return
    if ((await db().setJSON(`vault/${userId}`, next, { onlyIfMatch: cur.etag })).modified) return
  }
  throw new Error('Busy, please try again')
}

function newCode() {
  // Unambiguous characters only, easy to read aloud.
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  const bytes = new Uint8Array(8)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('')
}

/** Delete a household and unlink anyone still attached to it. */
async function closeFamily(doc: FamilyDoc) {
  await Promise.all(doc.members.map((m) => db().delete(`users/${m.userId}`)))
  await db().delete(`families/${doc.id}`)
}

/**
 * Who is calling. A browser on the site sends its login as a cookie, which
 * Netlify reads for us. The apps send it as "Authorization: Bearer"; if Netlify
 * hasn't already read that, ask Identity itself whether the token is good.
 */
type CallUser = { id: string; email?: string; name?: string; faceKey?: string }
async function callerOf(req: Request, context: Context): Promise<CallUser | null> {
  // Logged in with Face ID: our own login, which wins over any leftover cookie.
  const face = req.headers.get('x-homestead-login')
  if (face) {
    const who = await faceCaller(face)
    return who && { id: who.id, email: who.email, faceKey: who.key }
  }
  const user = await getUser()
  if (user) return user
  const token = /^Bearer ([A-Za-z0-9._-]{20,4096})$/.exec(req.headers.get('authorization') ?? '')?.[1]
  if (!token) return null
  try {
    const site = context.site?.url || process.env.URL || new URL(req.url).origin
    const res = await fetch(new URL('/.netlify/identity/user', site), { headers: { authorization: `Bearer ${token}` } })
    if (!res.ok) return null
    const u = (await res.json()) as { id?: string; email?: string; user_metadata?: { full_name?: string; name?: string } }
    if (typeof u.id !== 'string' || !u.id) return null
    const name = u.user_metadata?.full_name ?? u.user_metadata?.name
    return { id: u.id, email: u.email, name: typeof name === 'string' ? name : undefined }
  } catch {
    return null
  }
}

export default async (req: Request, context: Context) => {
  if (req.method === 'OPTIONS') return withCors(req, new Response(null, { status: 204 }))
  return withCors(req, await handle(req, context))
}

async function handle(req: Request, context: Context): Promise<Response> {
  if (req.method !== 'POST') return fail('Method not allowed', 405)
  let body: Record<string, unknown> = {}
  try {
    body = (await req.json()) ?? {}
  } catch {
    /* empty body */
  }
  const action = context.params.action ?? 'sync'

  const user = await callerOf(req, context)
  if (!user) return fail('Please sign in', 401)

  const changes: Partial<HouseholdData> = sanitizeIncoming(body.changes)
  const link = (await db().get(`users/${user.id}`, { type: 'json' })) as UserLink | null
  const memberName = (user.name || user.email?.split('@')[0] || 'Member').slice(0, 40)

  const me = (doc: FamilyDoc) => doc.members.find((m) => m.userId === user.id)
  const vaultOf = async (id: string) => (await db().get(`vault/${id}`, { type: 'json' })) as Vault | null
  const pending = async () => {
    const p = (await db().get(`pair/${user.id}`, { type: 'json' })) as PairRequest | null
    return p && !p.box && Date.now() - p.at < PAIR_TTL ? { id: p.id, pub: p.pub, at: p.at } : null
  }
  // Everything sent back is trimmed to what this person may see.
  const reply = async (doc: FamilyDoc | null, extra: Record<string, unknown> = {}) => {
    const m = doc && me(doc)
    if (!doc || !m) return json({ family: null, ...extra })
    const { keys, ...view } = viewFor(doc, m)
    return json({ family: { ...view, keys: keys ? keyViewFor(keys, user.id) : undefined }, pair: await pending(), ...extra })
  }
  // Phones from before locking can't read sealed items, so they're asked to update first.
  const modern = Number(req.headers.get('x-homestead-client') || 0) >= CLIENT_VERSION

  switch (action) {
    case 'sync': {
      if (!link) return json({ family: null, pair: await pending() })
      const cur = await readFamily(link.familyId)
      if (cur?.doc.encrypted && !modern) return fail('Please update the app (close it and open it again).', 426)
      const sealedChanges = sealed(body.changes)
      let activity: ActivityEntry[] = []
      let rejected = false
      const family = await mutateFamily(link.familyId, (doc) => {
        const m = me(doc)
        if (!m) return doc
        if (doc.encrypted) {
          // Sealed with keys the household has since replaced: send back the new keys, keep nothing.
          if (doc.keys && usesOldKeys(sealedChanges, doc.keys.epoch)) return ((rejected = true), doc)
          const ok = allowedChanges(doc, m, sealedChanges)
          // Notifications: the phone wrote them, sealed. Keep only notes about changes that were accepted.
          if (doc.members.length > 1) activity = sealedNotes(body.activity, ok, user.id)
          return mergeHousehold(doc, stamp(ok, user.id))
        }
        const ok = stamp(allowedChanges(doc, m, changes), user.id)
        activity = doc.members.length > 1 ? activityFrom(doc, ok, user.id) : []
        return mergeHousehold(doc, ok)
      })
      if (!family || !me(family)) {
        await db().delete(`users/${user.id}`)
        return json({ family: null })
      }
      if (activity.length) await recordActivity(link.familyId, activity).catch(() => undefined)
      return reply(family, rejected ? { rejected: true } : {})
    }

    case 'create': {
      if (link && (await readFamily(link.familyId))) return fail('You are already in a household', 409)
      const name = String(body.name || '').trim().slice(0, 60) || `${memberName}'s household`
      const id = typeof body.id === 'string' && /^[a-z0-9]{16}$/.test(body.id) ? body.id : uid()
      const vault = await vaultOf(user.id)
      const founder: Member = { userId: user.id, name: memberName, email: user.email, joinedAt: Date.now(), role: 'household' }
      if (vault) Object.assign(founder, { pub: vault.pub, fp: vault.fp })
      const base: FamilyDoc = {
        id,
        name,
        createdAt: Date.now(),
        members: [founder],
        ...emptyCollections(),
        settings: defaultSettings(),
      }
      let family: FamilyDoc
      if (body.encrypted) {
        // Locked from the start: the founder's phone made the keys and sealed everything.
        const wrap = cleanWrap(body.wrap)
        const nameEnc = cleanSealedName(body.nameEnc)
        if (!vault || !wrap || wrap.fp !== vault.fp || !nameEnc) return fail('Your phone’s keys aren’t set up yet', 400)
        family = mergeHousehold(
          withSealedNames({ ...base, name: '', encrypted: true, nameEnc, keys: { epoch: wrap.epoch, wraps: { [user.id]: wrap } } }, body.memberNames, user.id),
          sealed(body.changes),
        )
      } else family = mergeHousehold(base, changes)
      await db().setJSON(`families/${id}`, family, { onlyIfNew: true })
      await db().setJSON(`users/${user.id}`, { familyId: id } satisfies UserLink)
      return reply(family)
    }

    case 'invite': {
      if (!link) return fail('Create a household first', 400)
      const cur = await readFamily(link.familyId)
      if (!cur || !canManage(me(cur.doc))) return fail('Only household members can invite people', 403)
      const role: Role = body.role === 'helper' ? 'helper' : 'household'
      const code = newCode()
      const invite: Invite = {
        familyId: link.familyId,
        createdBy: user.id,
        expiresAt: Date.now() + 7 * 864e5,
        role,
        sections: role === 'helper' ? cleanSections(body.sections) : undefined,
      }
      const box = cleanB64(body.box, 8000)
      if (cur.doc.encrypted && box && body.epoch === cur.doc.keys?.epoch) Object.assign(invite, { box, epoch: body.epoch })
      await db().setJSON(`invites/${code}`, invite, { onlyIfNew: true })
      return json({ code, expiresAt: invite.expiresAt })
    }

    case 'join': {
      const code = String(body.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '')
      if (code.length !== 8) return fail('That invite code doesn’t look right', 400)
      const invite = (await db().get(`invites/${code}`, { type: 'json' })) as Invite | null
      if (!invite || invite.expiresAt < Date.now()) return fail('That invite has expired. Ask for a new link.', 410)
      if (link && link.familyId !== invite.familyId && (await readFamily(link.familyId)))
        return fail('Leave your current household before joining another', 409)
      const role: Role = invite.role ?? 'household'
      const vault = await vaultOf(user.id)
      const family = await mutateFamily(invite.familyId, (doc) => {
        if (me(doc)) return doc // already a member: keep their current role
        const member: Member = { userId: user.id, name: memberName, email: user.email, joinedAt: Date.now(), role }
        if (role === 'helper') member.sections = invite.sections ?? []
        if (vault) Object.assign(member, { pub: vault.pub, fp: vault.fp })
        const next = { ...doc, members: [...doc.members, member] }
        // Household members bring their lists and kids along. Helpers bring nothing.
        // In a locked household they can't seal anything yet: their phone sends it
        // once someone in the household shares the keys with them.
        if (role === 'helper' || doc.encrypted) return next
        const { settings: _ignored, ...lists } = changes
        void _ignored
        return mergeHousehold(next, lists)
      })
      if (!family) return fail('That household no longer exists', 404)
      await db().setJSON(`users/${user.id}`, { familyId: family.id } satisfies UserLink)
      return reply(family, invite.box ? { inviteBox: { box: invite.box, epoch: invite.epoch } } : {})
    }

    case 'leave': {
      if (!link) return json({ family: null })
      const family = await mutateFamily(link.familyId, (doc) => dropMember(doc, user.id))
      if (family && orphaned(family)) await closeFamily(family)
      await db().delete(`users/${user.id}`)
      return json({ family: null })
    }

    case 'rename': {
      // Anyone can change their own name; only household members can rename the household.
      if (!link) return fail('Not in a household', 400)
      const myName = typeof body.memberName === 'string' ? body.memberName.trim().slice(0, 40) : ''
      const houseName = typeof body.householdName === 'string' ? body.householdName.trim().slice(0, 60) : ''
      const family = await mutateFamily(link.familyId, (doc) => {
        const m = me(doc)
        if (!m) return doc
        const nameEnc = cleanSealedName(body.nameEnc)
        return {
          ...doc,
          name: doc.encrypted ? '' : houseName && canManage(m) ? houseName : doc.name,
          nameEnc: doc.encrypted && nameEnc && canManage(m) ? nameEnc : doc.nameEnc,
          // In a locked household names travel sealed; a readable one is never stored.
          members: doc.encrypted
            ? withSealedNames(doc, { [user.id]: body.memberNameEnc }, user.id).members
            : myName
              ? doc.members.map((x) => (x.userId === user.id ? { ...x, name: myName } : x))
              : doc.members,
        }
      })
      return reply(family)
    }

    case 'update-member':
    case 'remove-member': {
      if (!link) return fail('Not in a household', 400)
      const targetId = String(body.userId || '')
      if (!targetId || targetId === user.id) return fail('You can’t change your own access here', 400)
      let error = ''
      const family = await mutateFamily(link.familyId, (doc) => {
        if (!canManage(me(doc))) return ((error = 'Only household members can do that'), doc)
        const target = doc.members.find((m) => m.userId === targetId)
        if (!target) return ((error = 'That person isn’t in the household'), doc)
        if (action === 'remove-member') return dropMember(doc, targetId)
        const role: Role = body.role === 'household' ? 'household' : 'helper'
        const updated: Member = { ...target, role, sections: role === 'helper' ? cleanSections(body.sections) : undefined }
        const next = { ...doc, members: doc.members.map((m) => (m.userId === targetId ? updated : m)) }
        // Taking keys away means swapping in new ones, so the old ones stop working.
        const before = keyNamesFor(roleOf(target), target.sections)
        const after = keyNamesFor(role, updated.sections)
        if (next.keys && before.some((k) => !after.includes(k))) next.keys = { ...next.keys, rotate: true }
        return next
      })
      if (error) return fail(error, 403)
      if (action === 'remove-member') await db().delete(`users/${targetId}`)
      return reply(family)
    }

    // ---- Notifications ----
    case 'push-status': {
      const rec = await getPush(user.id)
      const endpoint = typeof body.endpoint === 'string' ? body.endpoint : ''
      const token = cleanDeviceToken(body.deviceToken)
      const thisDevice = token ? (rec.devices ?? []).some((d) => d.token === token) : !!endpoint && rec.subs.some((s) => s.endpoint === endpoint)
      return json({ publicKey: process.env.VAPID_PUBLIC_KEY ?? null, prefs: rec.prefs, thisDevice })
    }

    case 'push-subscribe': {
      // The iPhone app: an address from Apple instead of a browser subscription.
      const dev = body.device as { platform?: unknown; token?: unknown } | undefined
      if (dev && typeof dev === 'object') {
        const token = cleanDeviceToken(dev.token)
        if (!token || dev.platform !== 'ios') return fail('That device can’t receive notifications', 400)
        if (!apnsReady()) return fail('Notifications for the app aren’t switched on yet', 503)
        const rec = await getPush(user.id)
        const keep = (rec.devices ?? []).filter((d) => d.token !== token)
        const added: Device = { platform: 'ios', token, addedAt: Date.now() }
        const devices = [...keep, added].slice(-10)
        const prefs = cleanPrefs(body.prefs, rec.prefs)
        await savePush(user.id, { ...rec, devices, prefs })
        // Only say "on" once Apple has actually taken a notification for this phone.
        const sent = await sendTo(user.id, { title: 'Notifications are on', body: 'You’ll get a heads-up when someone in your household changes something.' }, token)
        if (!sent) {
          const now = await getPush(user.id)
          await savePush(user.id, { ...now, devices: (now.devices ?? []).filter((d) => d.token !== token) })
          return fail(`Apple couldn’t reach this phone. Try again in a minute.${lastDeviceFailure ? ` (Apple said: ${lastDeviceFailure})` : ''}`, 502)
        }
        return json({ prefs, thisDevice: true })
      }
      const sub = cleanSub(body.subscription)
      if (!sub) return fail('That device can’t receive notifications', 400)
      const rec = await getPush(user.id)
      const subs = [...rec.subs.filter((s) => s.endpoint !== sub.endpoint), sub].slice(-10)
      const prefs = cleanPrefs(body.prefs, rec.prefs)
      await savePush(user.id, { ...rec, subs, prefs })
      await sendTo(user.id, { title: 'Notifications are on', body: 'You’ll get a heads-up when someone in your household changes something.' }, sub.endpoint)
      return json({ prefs, thisDevice: true })
    }

    case 'push-unsubscribe': {
      const rec = await getPush(user.id)
      const token = cleanDeviceToken(body.deviceToken)
      await savePush(user.id, {
        ...rec,
        subs: rec.subs.filter((s) => s.endpoint !== body.endpoint),
        devices: (rec.devices ?? []).filter((d) => d.token !== token),
      })
      return json({ prefs: rec.prefs, thisDevice: false })
    }

    case 'push-prefs': {
      const rec = await getPush(user.id)
      const prefs = cleanPrefs(body.prefs, rec.prefs)
      await savePush(user.id, { ...rec, prefs })
      return json({ prefs })
    }

    case 'delete-account': {
      // Remove this person from their household (and the household itself if
      // no grown-up is left in it), then the login, then the rest. Any step
      // that fails stops here with the later ones untouched, so they can try
      // again: nobody is told they're gone while their details are still here.
      if (link) {
        const family = await mutateFamily(link.familyId, (doc) => dropMember(doc, user.id)).catch(() => undefined)
        if (family === undefined) return fail('We couldn’t delete your account just now. Please try again.', 503)
        if (family && orphaned(family)) await closeFamily(family)
        await db().delete(`users/${user.id}`)
      }
      try {
        await admin.deleteUser(user.id)
      } catch (e) {
        // Already gone from an earlier try: carry on and clear the rest.
        if ((e as { status?: number }).status !== 404) return fail('We couldn’t delete your account just now. Please try again.', 503)
      }
      await db().delete(pushKey(user.id))
      await db().delete(`pair/${user.id}`)
      await db().delete(`vault/${user.id}`)
      await endFaceLogins(user.id)
      return json({ deleted: true })
    }

    case 'login-end': {
      // Signing out of a Face ID login on this device.
      if (user.faceKey) await endFaceLogin(user.faceKey)
      return json({ ended: true })
    }

    case 'logins-end': {
      // A new password: end every other Face ID login, in case someone else is using one. Someone who
      // had the old password could also have swapped in their own account key, so new ones wait
      // until a device with the new password shows it can open this one (login-resume).
      await editVault(user.id, (v) => ({ ...v, loginPaused: true }))
      await endFaceLogins(user.id, user.faceKey)
      return json({ ended: true })
    }

    case 'login-resume': {
      if (user.faceKey) return fail('Log in with your email and password first', 403)
      await editVault(user.id, ({ loginPaused, ...v }) => (void loginPaused, v.fp === body.fp ? v : null))
      return json({ resumed: true })
    }

    // ---- End-to-end encryption ----
    case 'vault': {
      return json({ vault: await vaultOf(user.id) })
    }

    case 'vault-create': {
      // Make (or, after "start over", replace) this person's account key.
      const pub = cleanPub(body.pub)
      const privEnc = cleanB64(body.privEnc, 2000)
      const recovery = cleanB64(body.recovery, 500) ?? undefined
      const passkey = cleanPasskey(body.passkey)
      const ways = { recovery, passkeys: passkey ? [passkey] : [] }
      if (!pub || !privEnc || !hasSpareKey(ways)) return fail('Those keys don’t look right', 400)
      const vault: Vault = { pub, fp: await fingerprint(pub), privEnc, ...ways, createdAt: Date.now() }
      if (body.replace === true) {
        await keepFaceLogin(user.faceKey, { fp: vault.fp })
        await db().setJSON(`vault/${user.id}`, vault)
        await endFaceLogins(user.id, user.faceKey)
      } else {
        const { modified } = await db().setJSON(`vault/${user.id}`, vault, { onlyIfNew: true })
        if (!modified) return fail('This account already has keys', 409)
      }
      // A new account key means an old phone (lost, or with the old key) may still hold the household keys.
      if (link)
        await mutateFamily(link.familyId, (doc) => ({
          ...doc,
          members: doc.members.map((m) => (m.userId === user.id ? { ...m, pub, fp: vault.fp } : m)),
          keys: doc.keys && body.replace === true ? { ...doc.keys, rotate: true } : doc.keys,
        })).catch(() => null)
      const family = link ? await readFamily(link.familyId) : null
      return reply(family?.doc ?? null, { vault })
    }

    case 'passkey-add':
    case 'passkey-remove':
    case 'code-set': {
      // Change the ways into an account key, from a device that's already in.
      for (let attempt = 0; attempt < 4; attempt++) {
        const cur = await db().getWithMetadata(`vault/${user.id}`, { type: 'json' })
        const vault = cur?.data as Vault | undefined
        if (!cur || !vault) return fail('This account has no keys yet', 400)
        const next: Vault = { ...vault }
        if (action === 'passkey-remove') {
          next.passkeys = (vault.passkeys ?? []).filter((p) => p.id !== body.id)
          if (!hasSpareKey(next)) return fail('Save a recovery code first, so you still have a way back in', 409)
          if (typeof body.id === 'string') await keepFaceLogin(user.faceKey, { passkey: body.id })
        } else {
          // Sealed for a key that has since been replaced: it would open nothing.
          if (body.fp !== vault.fp) return fail('Your account key changed. Close the app and open it again.', 409)
          if (action === 'code-set') {
            const recovery = cleanB64(body.recovery, 500)
            if (!recovery) return fail('That code doesn’t look right', 400)
            next.recovery = recovery
          } else {
            const passkey = cleanPasskey(body.passkey)
            if (!passkey) return fail('That passkey doesn’t look right', 400)
            const had = vault.passkeys?.find((p) => p.id === passkey.id)
            if (body.also === true) {
              // The same passkey, answering differently on another device. Never touch the box that already works.
              if (!had) return fail('That passkey isn’t in use any more', 409)
              const more = [...(had.more ?? []), { box: passkey.box, box2: passkey.box2 }].slice(-MAX_MORE)
              next.passkeys = vault.passkeys!.map((p) => (p === had ? { ...had, more } : p))
            } else {
              // The same passkey again (sealed for logging in too): keep the day it was added.
              const kept = had ? { ...passkey, at: had.at, more: had.more } : passkey
              next.passkeys = [...(vault.passkeys ?? []).filter((p) => p !== had), kept]
            }
            if (next.passkeys.length > MAX_PASSKEYS) return fail('That’s as many as we can keep. Remove one first.', 409)
          }
        }
        const { modified } = await db().setJSON(`vault/${user.id}`, next, { onlyIfMatch: cur.etag })
        if (modified) return json({ vault: next })
      }
      return fail('Busy, please try again', 409)
    }

    case 'pair-start': {
      const pub = cleanPub(body.pub)
      if (!pub) return fail('That phone’s key doesn’t look right', 400)
      const p: PairRequest = { id: uid(), pub, at: Date.now() }
      await db().setJSON(`pair/${user.id}`, p)
      // Nudge my other phones: the request only shows once the app is open there.
      await sendTo(user.id, { title: 'Signing in somewhere new?', body: 'Open The Homestead to approve or deny it.', tag: 'pair' }).catch(() => 0)
      return json({ id: p.id })
    }

    case 'pair-status': {
      const p = (await db().get(`pair/${user.id}`, { type: 'json' })) as PairRequest | null
      if (!p || p.id !== body.id || Date.now() - p.at > PAIR_TTL) return json({ state: 'gone' })
      if (!p.box) return json({ state: 'waiting' })
      await db().delete(`pair/${user.id}`)
      return json({ state: 'approved', box: p.box })
    }

    case 'pair-approve':
    case 'pair-cancel': {
      const cur = await db().getWithMetadata(`pair/${user.id}`, { type: 'json' })
      const p = cur?.data as PairRequest | undefined
      if (!cur || !p || p.id !== body.id) return json({ ok: false })
      if (action === 'pair-cancel') {
        await db().delete(`pair/${user.id}`)
        return json({ ok: true })
      }
      const box = cleanB64(body.box, 1000)
      if (!box) return fail('That approval doesn’t look right', 400)
      await db().setJSON(`pair/${user.id}`, { ...p, box } satisfies PairRequest, { onlyIfMatch: cur.etag })
      return json({ ok: true })
    }

    case 'lock': {
      // Turn an existing household into a locked one. The phone sends every item
      // sealed; the readable copy is replaced in the same write. Other people's
      // "Just me" items stay as they are until their own phone seals them.
      if (!link) return fail('Not in a household', 400)
      const vault = await vaultOf(user.id)
      const wrap = cleanWrap(body.wrap)
      const nameEnc = cleanSealedName(body.nameEnc)
      if (!vault || !wrap || wrap.fp !== vault.fp || !nameEnc) return fail('Your phone’s keys aren’t set up yet', 400)
      const incoming = sealed(body.changes)
      let error = ''
      const family = await mutateFamily(link.familyId, (doc) => {
        const m = me(doc)
        if (!canManage(m)) return ((error = 'Only household members can lock the household'), doc)
        if (doc.encrypted) return ((error = 'Already locked'), doc)
        const next: FamilyDoc = { ...doc, encrypted: true, name: '', nameEnc, keys: { epoch: wrap.epoch, wraps: { [user.id]: wrap } } }
        for (const c of COLLECTIONS) {
          const have = doc[c] as Record<string, { updatedAt: number; ownerOnly?: string }>
          const got = (incoming[c] ?? {}) as Record<string, { updatedAt: number }>
          const map: Record<string, unknown> = {}
          for (const [id, item] of Object.entries(have)) {
            if (item.ownerOnly && item.ownerOnly !== user.id) {
              map[id] = item // someone else's private item: their phone seals it
              continue
            }
            // Something changed since this phone last synced: don't lose it, have the phone try again.
            if (!got[id] || got[id].updatedAt < item.updatedAt) return ((error = 'stale'), doc)
          }
          for (const [id, env] of Object.entries(got)) map[id] = env
          ;(next as unknown as Record<string, unknown>)[c] = map
        }
        if (!incoming.settings) return ((error = 'stale'), doc)
        next.settings = incoming.settings
        next.members = withSealedNames(doc, body.memberNames).members.map((x) => (x.userId === user.id ? { ...x, pub: vault.pub, fp: vault.fp } : x))
        return next
      })
      if (error === 'stale') return fail('Something changed while locking. Trying again…', 409)
      if (error) return fail(error, 403)
      await db().delete(`pending/${link.familyId}`).catch(() => undefined)
      return reply(family)
    }

    case 'rotate': {
      // A household phone swaps in new keys: everything sealed again, and a new
      // copy of the keys for everyone who still belongs. Old keys stop working.
      if (!link) return fail('Not in a household', 400)
      const incoming = sealed(body.changes)
      const nameEnc = cleanSealedName(body.nameEnc)
      const rawWraps = body.wraps && typeof body.wraps === 'object' ? (body.wraps as Record<string, unknown>) : {}
      let error = ''
      const family = await mutateFamily(link.familyId, (doc) => {
        const m = me(doc)
        if (!doc.encrypted || !doc.keys) return ((error = 'This household isn’t locked'), doc)
        if (!canManage(m)) return ((error = 'Only household members can change the keys'), doc)
        const epoch = doc.keys.epoch + 1
        if (body.epoch !== epoch) return ((error = 'stale'), doc)
        const wraps: Record<string, Wrap> = {}
        for (const t of doc.members) {
          const w = cleanWrap(rawWraps[t.userId])
          if (w && w.fp === t.fp && w.epoch === epoch && w.scope === scopeOf(roleOf(t), t.sections)) wraps[t.userId] = w
        }
        if (!wraps[user.id] || !nameEnc) return ((error = 'Your phone’s keys aren’t set up'), doc)
        const next: FamilyDoc = { ...doc, nameEnc, keys: { epoch, wraps } }
        for (const c of COLLECTIONS) {
          const have = doc[c] as Record<string, { updatedAt: number; ownerOnly?: string; k?: string }>
          const got = (incoming[c] ?? {}) as Record<string, { updatedAt: number }>
          const map: Record<string, unknown> = {}
          for (const [id, item] of Object.entries(have)) {
            // "Just me" items use each person's own key, which this doesn't change.
            if (item.ownerOnly) {
              map[id] = got[id] && item.ownerOnly === user.id && got[id].updatedAt >= item.updatedAt ? got[id] : item
              continue
            }
            if (!got[id] || got[id].updatedAt < item.updatedAt) return ((error = 'stale'), doc)
            map[id] = got[id]
          }
          for (const [id, env] of Object.entries(got)) if (!(id in map)) map[id] = env
          ;(next as unknown as Record<string, unknown>)[c] = map
        }
        if (!incoming.settings) return ((error = 'stale'), doc)
        next.settings = incoming.settings
        next.members = withSealedNames(next, body.memberNames).members
        return next
      })
      if (error === 'stale') return fail('Something changed while changing keys. Trying again…', 409)
      if (error) return fail(error, 403)
      return reply(family)
    }

    case 'share': {
      // A household member's phone hands the keys to other members (sealed to each person).
      if (!link) return fail('Not in a household', 400)
      const incoming = body.wraps && typeof body.wraps === 'object' ? (body.wraps as Record<string, unknown>) : {}
      let error = ''
      const family = await mutateFamily(link.familyId, (doc) => {
        if (!doc.encrypted || !doc.keys) return ((error = 'This household isn’t locked'), doc)
        // Household members share with anyone in it. Anyone may store their own copy
        // (opened from an invite link, or moved to a new account key).
        const manager = canManage(me(doc))
        if (!manager && !(user.id in incoming)) return ((error = 'Only household members can share keys'), doc)
        const wraps = { ...doc.keys.wraps }
        for (const [userId, raw] of Object.entries(incoming).slice(0, 20)) {
          if (!manager && userId !== user.id) continue
          const target = doc.members.find((m) => m.userId === userId)
          const w = cleanWrap(raw)
          if (!target || !w || w.fp !== target.fp || w.epoch !== doc.keys.epoch) continue
          if (w.scope !== scopeOf(roleOf(target), target.sections)) continue
          wraps[userId] = w
        }
        return { ...doc, keys: { ...doc.keys, wraps } }
      })
      if (error) return fail(error, 403)
      return reply(family)
    }

    default:
      return fail('Not found', 404)
  }
}

export const config: Config = {
  path: ['/api/sync', '/api/family/:action'],
}
