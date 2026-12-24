import { generateKeyPairSync, verify } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { b64, newRing, openWith, sealWith, unb64, utf8 } from '../src/lib/crypto'
import { composeOpened, type OpenedNote } from '../src/shared/activity'

// ---- The iPhone notification extension must word sealed notes like the web app ----
// tests/fixtures/sealed-notes.json holds real sealed notes and the words the
// web app shows for them. CI runs the iPhone's Swift copy (NoteOpener.swift)
// over the same file (tests/swift/main.swift).

const FIXTURE = new URL('./fixtures/sealed-notes.json', import.meta.url)

interface Case {
  fid: string
  ring: { epoch: number; keys: Record<string, string> }
  notes: { t: string; kind: string; k: string; e: string }[]
  more: number
  expected: { title: string; body: string } | null
}

async function makeCases(): Promise<Case[]> {
  const fid = 'fam-test-1'
  const ring = newRing(2)
  const other = newRing(2)
  const keyOf: Record<string, string> = { groceries: 'groceries.2', todos: 'house.2', meals: 'meals.2', notes: 'house.2', events: 'eventsShared.2' }
  const seal = async (t: string, kind: string, name: string, who: string, k = keyOf[t], r = ring) => ({
    t,
    kind,
    k,
    e: await sealWith(unb64(r.keys[k]), utf8(JSON.stringify({ name, who })), `note:${fid}:${k}`),
  })
  return [
    { fid, ring, notes: [await seal('groceries', 'added', 'Oat milk', 'Kelli')], more: 0, expected: null },
    {
      fid,
      ring,
      notes: [await seal('todos', 'added', 'Call the dentist', 'Kelli'), await seal('todos', 'added', 'Sign the permission slip', 'Kelli')],
      more: 3,
      expected: null,
    },
    {
      fid,
      ring,
      notes: [
        await seal('groceries', 'got', 'Eggs', 'Kelli'),
        await seal('meals', 'planned', 'Tacos tonight', 'James'),
        await seal('notes', 'added', 'A very long note title that keeps going well past forty letters', 'Kelli'),
        // Sealed with someone else's keys: must be skipped, not shown.
        await seal('events', 'added', 'Secret', 'Nobody', 'eventsShared.2', other),
      ],
      more: 0,
      expected: null,
    },
    // Nothing this phone can open: no words (the server's plain words show instead).
    { fid, ring, notes: [await seal('groceries', 'added', 'Bread', 'Kelli', 'groceries.2', other)], more: 0, expected: null },
    // A to-do's reminder.
    { fid, ring, notes: [await seal('todos', 'due', 'Call the dentist about moving the Thursday appointment to next week', '')], more: 0, expected: null },
  ]
}

async function openCase(c: Case): Promise<OpenedNote[]> {
  const out: OpenedNote[] = []
  for (const n of c.notes) {
    const raw = c.ring.keys[n.k]
    if (!raw) continue
    try {
      const body = JSON.parse(new TextDecoder().decode(await openWith(unb64(raw), n.e, `note:${c.fid}:${n.k}`)))
      out.push({ type: n.t as OpenedNote['type'], kind: n.kind as OpenedNote['kind'], name: String(body.name || ''), who: String(body.who || '') })
    } catch {
      /* not ours */
    }
  }
  return out
}

describe('sealed notes for the iPhone app', () => {
  it('the shared test file matches what the web app shows', async () => {
    if (!existsSync(FIXTURE)) {
      const cases = await makeCases()
      for (const c of cases) c.expected = composeOpened(await openCase(c), c.more)
      writeFileSync(FIXTURE, JSON.stringify({ cases }, null, 2) + '\n')
    }
    const { cases } = JSON.parse(readFileSync(FIXTURE, 'utf8')) as { cases: Case[] }
    expect(cases.length).toBeGreaterThanOrEqual(5)
    for (const c of cases) expect(composeOpened(await openCase(c), c.more)).toEqual(c.expected)
    expect(cases[2].expected?.body).not.toContain('Secret')
    expect(cases[3].expected).toBeNull()
  })
  it('the sealed format is nonce, then ciphertext, then tag (what the Swift code expects)', async () => {
    const raw = new Uint8Array(32).fill(7)
    const sealed = unb64(await sealWith(raw, utf8('{"name":"x"}'), 'aad'))
    expect(sealed.length).toBe(12 + 12 + 16)
    expect(b64(sealed)).toMatch(/^[A-Za-z0-9+/]+=*$/)
  })
})

// ---- Sending through Apple ----

const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
process.env.APNS_KEY_ID = 'ABCDE12345'
process.env.APNS_KEY = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()

describe('Apple sign-in token', async () => {
  const { providerToken, payloadFor, cleanDeviceToken } = await import('../netlify/lib/apns')
  it('is signed with our key, for our team', () => {
    const t = providerToken(Date.now())
    const [h, c, s] = t.split('.')
    expect(JSON.parse(Buffer.from(h, 'base64url').toString())).toEqual({ alg: 'ES256', kid: 'ABCDE12345' })
    expect(JSON.parse(Buffer.from(c, 'base64url').toString()).iss).toBe('QZX28QUNP9')
    expect(verify('sha256', Buffer.from(`${h}.${c}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(s, 'base64url'))).toBe(true)
  })
  it('lets the phone change the words (sealed notes ride along)', () => {
    const p = payloadFor({ title: 'The Homestead', body: 'Something changed in your household.', data: { fid: 'f', notes: [], more: 0 } })
    expect(p.aps['mutable-content']).toBe(1)
    expect(p).toMatchObject({ fid: 'f', notes: [], more: 0 })
  })
  it('only takes Apple-shaped device addresses', () => {
    expect(cleanDeviceToken('A'.repeat(64))).toBe('a'.repeat(64))
    expect(cleanDeviceToken('nope')).toBeNull()
    expect(cleanDeviceToken('a'.repeat(64) + '/../x')).toBeNull()
  })
})

// sendTo learns which Apple server (real or Xcode test) knows each iPhone.
const blobs = new Map<string, unknown>()
vi.mock('../netlify/lib/db.ts', () => ({
  db: () => ({
    get: async (k: string) => blobs.get(k) ?? null,
    setJSON: async (k: string, v: unknown) => (blobs.set(k, JSON.parse(JSON.stringify(v))), { modified: true }),
  }),
}))
const apple = vi.hoisted(() => ({ known: new Map<string, 'production' | 'sandbox'>(), calls: [] as string[], keyOnlyFor: null as null | 'production' | 'sandbox' }))
vi.mock('../netlify/lib/apns.ts', async (orig) => {
  const real = await orig<typeof import('../netlify/lib/apns')>()
  return {
    ...real,
    apnsReady: () => true,
    sendApns: async (env: 'production' | 'sandbox', tokens: string[]) => {
      const out = new Map<string, { status: number; reason?: string }>()
      for (const t of tokens) {
        apple.calls.push(`${env}:${t.slice(0, 4)}`)
        const home = apple.known.get(t)
        if (apple.keyOnlyFor && apple.keyOnlyFor !== env) {
          out.set(t, { status: 403, reason: 'InvalidProviderToken' })
          continue
        }
        out.set(t, home === env ? { status: 200 } : home ? { status: 400, reason: 'BadDeviceToken' } : { status: 410, reason: 'Unregistered' })
      }
      return out
    },
  }
})

describe('sending to iPhones', async () => {
  const { sendTo, getPush, savePush } = await import('../netlify/lib/push')
  const xcode = 'a'.repeat(64)
  const store = 'b'.repeat(64)
  const old = 'c'.repeat(64)
  beforeEach(async () => {
    blobs.clear()
    apple.calls.length = 0
    apple.keyOnlyFor = null
    apple.known = new Map([
      [xcode, 'sandbox'],
      [store, 'production'],
    ])
    await savePush('u1', {
      subs: [],
      devices: [xcode, store, old].map((token) => ({ platform: 'ios' as const, token, addedAt: 1 })),
      prefs: (await getPush('u1')).prefs,
    })
  })
  it('reaches a phone built from Xcode and one from the store, and forgets a deleted app', async () => {
    expect(await sendTo('u1', { title: 't', body: 'b' })).toBe(2)
    const rec = await getPush('u1')
    expect(rec.devices?.map((d) => [d.token.slice(0, 1), d.env])).toEqual([
      ['a', 'sandbox'],
      ['b', 'production'],
    ])
  })
  it('tries the test server when the real one turns down our key, and drops no phone over a key problem', async () => {
    apple.keyOnlyFor = 'sandbox'
    expect(await sendTo('u1', { title: 't', body: 'b' }, xcode)).toBe(1)
    expect((await getPush('u1')).devices?.find((d) => d.token === xcode)?.env).toBe('sandbox')
    apple.keyOnlyFor = 'production'
    expect(await sendTo('u1', { title: 't', body: 'b' }, xcode)).toBe(0)
    const { lastDeviceFailure } = await import('../netlify/lib/push')
    expect(lastDeviceFailure).toBe('403 InvalidProviderToken (sandbox)')
    expect((await getPush('u1')).devices?.some((d) => d.token === xcode)).toBe(true)
  })
  it('goes straight to the right server next time', async () => {
    await sendTo('u1', { title: 't', body: 'b' })
    apple.calls.length = 0
    expect(await sendTo('u1', { title: 't', body: 'b' })).toBe(2)
    expect(apple.calls.sort()).toEqual(['production:bbbb', 'sandbox:aaaa'])
  })
})
