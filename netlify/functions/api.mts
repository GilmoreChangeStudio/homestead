import { getStore } from '@netlify/blobs'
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
import { cleanPrefs, cleanSub, getPush, pushKey, recordActivity, savePush, sendTo } from '../lib/push.ts'

// Household data lives in Netlify Blobs, one JSON document per family.
// Writes are guarded by ETag (compare-and-swap) and merged per item, so two
// phones editing at once both keep their changes.

const db = () => getStore({ name: 'homestead', consistency: 'strong' })

interface UserLink {
  familyId: string
}
interface Invite {
  familyId: string
  createdBy: string
  expiresAt: number
  role?: Role
  sections?: HelperSection[]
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

export default async (req: Request, context: Context) => {
  if (req.method !== 'POST') return fail('Method not allowed', 405)
  const user = await getUser()
  if (!user) return fail('Please sign in', 401)

  let body: Record<string, unknown> = {}
  try {
    body = await req.json()
  } catch {
    /* empty body */
  }
  const action = context.params.action ?? 'sync'
  const changes: Partial<HouseholdData> = sanitizeIncoming(body.changes)
  const link = (await db().get(`users/${user.id}`, { type: 'json' })) as UserLink | null
  const memberName = (user.name || user.email?.split('@')[0] || 'Member').slice(0, 40)

  const me = (doc: FamilyDoc) => doc.members.find((m) => m.userId === user.id)
  // Everything sent back is trimmed to what this person may see.
  const reply = (doc: FamilyDoc | null) => {
    const m = doc && me(doc)
    return json({ family: doc && m ? viewFor(doc, m) : null })
  }

  switch (action) {
    case 'sync': {
      if (!link) return json({ family: null })
      let activity: ActivityEntry[] = []
      const family = await mutateFamily(link.familyId, (doc) => {
        const m = me(doc)
        if (!m) return doc
        const ok = stamp(allowedChanges(doc, m, changes), user.id)
        activity = doc.members.length > 1 ? activityFrom(doc, ok, user.id) : []
        return mergeHousehold(doc, ok)
      })
      if (!family || !me(family)) {
        await db().delete(`users/${user.id}`)
        return json({ family: null })
      }
      if (activity.length) await recordActivity(link.familyId, activity).catch(() => undefined)
      return reply(family)
    }

    case 'create': {
      if (link && (await readFamily(link.familyId))) return fail('You are already in a household', 409)
      const name = String(body.name || '').trim().slice(0, 60) || `${memberName}'s household`
      const id = uid()
      const base: FamilyDoc = {
        id,
        name,
        createdAt: Date.now(),
        members: [{ userId: user.id, name: memberName, email: user.email, joinedAt: Date.now(), role: 'household' }],
        ...emptyCollections(),
        settings: defaultSettings(),
      }
      const family = mergeHousehold(base, changes)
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
      const family = await mutateFamily(invite.familyId, (doc) => {
        if (me(doc)) return doc // already a member: keep their current role
        const member: Member = { userId: user.id, name: memberName, email: user.email, joinedAt: Date.now(), role }
        if (role === 'helper') member.sections = invite.sections ?? []
        const next = { ...doc, members: [...doc.members, member] }
        // Household members bring their lists and kids along. Helpers bring nothing.
        if (role === 'helper') return next
        const { settings: _ignored, ...lists } = changes
        void _ignored
        return mergeHousehold(next, lists)
      })
      if (!family) return fail('That household no longer exists', 404)
      await db().setJSON(`users/${user.id}`, { familyId: family.id } satisfies UserLink)
      return reply(family)
    }

    case 'leave': {
      if (!link) return json({ family: null })
      const family = await mutateFamily(link.familyId, (doc) => ({ ...doc, members: doc.members.filter((m) => m.userId !== user.id) }))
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
        return {
          ...doc,
          name: houseName && canManage(m) ? houseName : doc.name,
          members: myName ? doc.members.map((x) => (x.userId === user.id ? { ...x, name: myName } : x)) : doc.members,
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
        if (action === 'remove-member') return { ...doc, members: doc.members.filter((m) => m.userId !== targetId) }
        const role: Role = body.role === 'household' ? 'household' : 'helper'
        const updated: Member = { ...target, role, sections: role === 'helper' ? cleanSections(body.sections) : undefined }
        return { ...doc, members: doc.members.map((m) => (m.userId === targetId ? updated : m)) }
      })
      if (error) return fail(error, 403)
      if (action === 'remove-member') await db().delete(`users/${targetId}`)
      return reply(family)
    }

    // ---- Notifications ----
    case 'push-status': {
      const rec = await getPush(user.id)
      const endpoint = typeof body.endpoint === 'string' ? body.endpoint : ''
      return json({ publicKey: process.env.VAPID_PUBLIC_KEY ?? null, prefs: rec.prefs, thisDevice: !!endpoint && rec.subs.some((s) => s.endpoint === endpoint) })
    }

    case 'push-subscribe': {
      const sub = cleanSub(body.subscription)
      if (!sub) return fail('That device can’t receive notifications', 400)
      const rec = await getPush(user.id)
      const subs = [...rec.subs.filter((s) => s.endpoint !== sub.endpoint), sub].slice(-10)
      const prefs = cleanPrefs(body.prefs, rec.prefs)
      await savePush(user.id, { subs, prefs })
      await sendTo(user.id, { title: 'Notifications are on', body: 'You’ll get a heads-up when someone in your household changes something.' }, sub.endpoint)
      return json({ prefs, thisDevice: true })
    }

    case 'push-unsubscribe': {
      const rec = await getPush(user.id)
      await savePush(user.id, { ...rec, subs: rec.subs.filter((s) => s.endpoint !== body.endpoint) })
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
      // they were the last member), then delete the login.
      if (link) {
        const family = await mutateFamily(link.familyId, (doc) => ({
          ...doc,
          members: doc.members.filter((m) => m.userId !== user.id),
        })).catch(() => null)
        if (family && orphaned(family)) await closeFamily(family)
        await db().delete(`users/${user.id}`)
      }
      await db().delete(pushKey(user.id))
      await admin.deleteUser(user.id)
      return json({ deleted: true })
    }

    default:
      return fail('Not found', 404)
  }
}

export const config: Config = {
  path: ['/api/sync', '/api/family/:action'],
}
