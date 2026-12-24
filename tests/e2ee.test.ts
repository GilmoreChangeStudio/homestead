import { IDBFactory } from 'fake-indexeddb'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mealFits } from '../src/lib/meals'
import { b64url, unb64url } from '../src/lib/crypto'
import { OPEN_FIELDS } from '../src/shared/envelope'

// End-to-end tests for locked households: real app code on several "phones"
// talking to the real server function, with an in-memory Netlify Blobs store.
// The point is to prove the server only ever holds sealed data, and that
// each phone can open exactly what it should.

const env = vi.hoisted(() => {
  const blobs = new Map<string, { data: string; etag: string }>()
  let n = 0
  const store = {
    async get(key: string) {
      const b = blobs.get(key)
      return b ? JSON.parse(b.data) : null
    },
    async getWithMetadata(key: string) {
      const b = blobs.get(key)
      return b ? { data: JSON.parse(b.data), etag: b.etag } : null
    },
    async setJSON(key: string, value: unknown, opts: { onlyIfMatch?: string; onlyIfNew?: boolean } = {}) {
      const cur = blobs.get(key)
      if (opts.onlyIfNew && cur) return { modified: false }
      if (opts.onlyIfMatch && cur?.etag !== opts.onlyIfMatch) return { modified: false }
      blobs.set(key, { data: JSON.stringify(value), etag: `e${++n}` })
      return { modified: true }
    },
    async delete(key: string) {
      blobs.delete(key)
    },
    async list({ prefix }: { prefix: string }) {
      return { blobs: [...blobs.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })) }
    },
  }
  return { blobs, store, gone: new Set<string>(), logoutStatus: 204, logins: [] as string[], deleted: [] as string[], deleteFails: 0, user: null as null | { id: string; email: string; name: string } }
})

vi.mock('@netlify/blobs', () => ({ getStore: () => env.store }))
const pushed = vi.hoisted(() => [] as { endpoint: string; payload: Record<string, unknown> }[])
vi.mock('web-push', () => ({
  default: {
    setVapidDetails: () => undefined,
    sendNotification: async (sub: { endpoint: string }, body: string) => void pushed.push({ endpoint: sub.endpoint, payload: JSON.parse(body) }),
  },
}))
vi.mock('@netlify/identity', () => ({
  getUser: async () => env.user,
  login: async (_email: string, password: string) => (env.logins.push(password), env.user),
  logout: async () => undefined,
  refreshSession: async () => null,
  handleAuthCallback: async () => null,
  getSettings: async () => ({}),
  onAuthChange: () => () => undefined,
  updateUser: async () => env.user,
  admin: {
    deleteUser: async (id: string) => {
      if (env.deleteFails) throw Object.assign(new Error('x'), { status: env.deleteFails })
      env.deleted.push(id)
    },
    getUser: async (id: string) => {
      if (env.gone.has(id)) throw Object.assign(new Error('x'), { status: 404 })
      return { id, email: `${id}@test` }
    },
  },
}))

type Mods = {
  sync: typeof import('../src/lib/sync')
  keys: typeof import('../src/lib/keys')
  store: typeof import('../src/lib/store')
  crypto: typeof import('../src/lib/crypto')
}

class MemStorage {
  m = new Map<string, string>()
  getItem = (k: string) => this.m.get(k) ?? null
  setItem = (k: string, v: string) => void this.m.set(k, String(v))
  removeItem = (k: string) => void this.m.delete(k)
  clear = () => this.m.clear()
}

interface Phone {
  user: { id: string; email: string; name: string }
  ls: MemStorage
  ss: MemStorage
  idb: IDBFactory
  mods: Mods
  oldClient?: boolean
}

let handler: (req: Request, ctx: unknown) => Promise<Response>
let faceHandler: typeof handler
let active: Phone | null = null

function activate(p: Phone) {
  active = p
  env.user = p.user
  ;(globalThis as Record<string, unknown>).localStorage = p.ls
  ;(globalThis as Record<string, unknown>).sessionStorage = p.ss
  ;(globalThis as Record<string, unknown>).indexedDB = p.idb
}

globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const path = String(input)
  if (path === '/.netlify/identity/logout') return new Response(null, { status: env.logoutStatus })
  const m = path.match(/^\/api\/family\/([\w-]+)$/)
  const headers = new Headers(init?.headers)
  if (active?.oldClient) headers.delete('x-homestead-client')
  const req = new Request(`https://app.test${path}`, { ...init, headers })
  const login = path.match(/^\/api\/login\/(\w+)$/)
  if (login) return faceHandler(req, { params: { step: login[1] } })
  return handler(req, { params: m ? { action: m[1] } : {} })
}) as typeof fetch
Object.defineProperty(globalThis, 'navigator', { value: { onLine: true, language: 'en-US' }, configurable: true })
;(globalThis as Record<string, unknown>).location = { reload: () => undefined, hostname: 'localhost' }

async function phone(id: string, name: string): Promise<Phone> {
  const p = { user: { id, email: `${id}@test`, name }, ls: new MemStorage(), ss: new MemStorage(), idb: new IDBFactory() } as Phone
  activate(p)
  vi.resetModules()
  p.mods = {
    sync: await import('../src/lib/sync'),
    keys: await import('../src/lib/keys'),
    store: await import('../src/lib/store'),
    crypto: await import('../src/lib/crypto'),
  }
  return p
}

/** Close and reopen the app on a phone: same storage, fresh memory. */
async function restart(p: Phone) {
  activate(p)
  vi.resetModules()
  p.mods = {
    sync: await import('../src/lib/sync'),
    keys: await import('../src/lib/keys'),
    store: await import('../src/lib/store'),
    crypto: await import('../src/lib/crypto'),
  }
}

/** Run a step on one phone. */
async function on<T>(p: Phone, fn: (m: Mods) => Promise<T> | T): Promise<T> {
  activate(p)
  const out = await fn(p.mods)
  // Let any background work this phone started (like a key change) finish before another phone acts.
  await new Promise((r) => setTimeout(r, 5))
  await p.mods.sync.pendingRotation()
  return out
}

const family = (id = 'fam1') => JSON.parse(env.blobs.get(`families/${id}`)!.data)
const familyId = () => [...env.blobs.keys()].find((k) => k.startsWith('families/'))!.slice('families/'.length)

/** Sign in and make the account key, confirming the recovery code. Returns the code. */
async function setUp(p: Phone): Promise<string> {
  return on(p, async ({ sync, keys }) => {
    await sync.signIn(p.user.email, 'pw')
    expect(keys.keysState().status).toBe('setup')
    await keys.createAccountKey()
    const code = keys.keysState().code!
    await keys.confirmCodeSaved()
    await sync.syncNow({ full: true })
    return code
  })
}

/** Everything readable in the stored household, so tests can check nothing private leaked. */
const serverText = () => [...env.blobs.values()].map((b) => b.data).join('\n')

const t = (id: string, title: string, extra: Record<string, unknown> = {}) => ({ id, title, done: false, updatedAt: 1000, ...extra })
const g = (id: string, name: string) => ({ id, name, checked: false, updatedAt: 1000 })

function seedPlainHousehold() {
  const doc = {
    id: 'fam1',
    name: 'The Rivera household',
    createdAt: 1,
    members: [
      { userId: 'james', name: 'James', email: 'james@test', joinedAt: 1, role: 'household' },
      { userId: 'kelli', name: 'Kelli', email: 'kelli@test', joinedAt: 2, role: 'household' },
    ],
    todos: { t1: t('t1', 'Call the dentist'), t2: t('t2', 'Kelli secret gift', { ownerOnly: 'kelli' }) },
    groceries: { g1: g('g1', 'Oat milk') },
    notes: {},
    kids: { k1: { id: 'k1', name: 'Pip the kid', ageGroup: 'kid', updatedAt: 1000 } },
    meals: {},
    plan: {},
    events: {},
    settings: { id: 'settings', updatedAt: 1000, units: 'F', place: { name: 'Ann Arbor', lat: 42.28, lon: -83.74, timezone: 'America/Detroit' } },
  }
  env.store.setJSON('families/fam1', doc)
  env.store.setJSON('users/james', { familyId: 'fam1' })
  env.store.setJSON('users/kelli', { familyId: 'fam1' })
}

/**
 * A stand-in for passkeys: an account (Apple, Google) carries them between its
 * devices, and each always gives the same secret for the same question.
 */
class PasskeyAccount {
  kept = new Map<string, string>()
  owner = new Map<string, Uint8Array>()
  asked = 0
  /** Apple's passkeys can answer differently on a Mac. Set to be that other device. */
  differs = ''
  /** `answers`: some devices only answer the first question. */
  constructor(
    public synced = true,
    public answers = 2,
  ) {}
  async prf(id: string, q: { first: BufferSource; second?: BufferSource }) {
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(this.kept.get(id)! + this.differs), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
    const say = (input: BufferSource) => crypto.subtle.sign('HMAC', key, input)
    return { prf: { enabled: true, results: { first: await say(q.first), second: q.second && this.answers > 1 ? await say(q.second) : undefined } } }
  }
  credentials = {
    create: async ({ publicKey }: { publicKey: PublicKeyCredentialCreationOptions }) => {
      const id = b64url(crypto.getRandomValues(new Uint8Array(16)))
      if (publicKey.excludeCredentials?.some((c) => this.kept.has(b64url(new Uint8Array(c.id as ArrayBuffer))))) throw Object.assign(new Error('x'), { name: 'InvalidStateError' })
      this.kept.set(id, crypto.randomUUID())
      this.owner.set(id, publicKey.user.id as Uint8Array)
      const ext = await this.prf(id, publicKey.extensions!.prf!.eval!)
      const authData = new Uint8Array(37)
      authData[32] = this.synced ? 0x0d : 0x05
      return { rawId: unb64url(id).buffer, response: { getAuthenticatorData: () => authData.buffer }, getClientExtensionResults: () => ext }
    },
    get: async ({ publicKey }: { publicKey: PublicKeyCredentialRequestOptions }) => {
      this.asked++
      const allowed = publicKey.allowCredentials!.map((c) => b64url(new Uint8Array(c.id as Uint8Array<ArrayBuffer>)))
      const id = allowed.length ? allowed.find((i) => this.kept.has(i)) : [...this.kept.keys()].at(-1)
      if (!id) throw Object.assign(new Error('x'), { name: 'NotAllowedError' })
      const ext = await this.prf(id, publicKey.extensions!.prf!.eval!)
      return { rawId: unb64url(id).buffer, response: { userHandle: this.owner.get(id) }, getClientExtensionResults: () => ext }
    },
  }
}
function holdPasskeys(a: PasskeyAccount | null) {
  Object.defineProperty(globalThis, 'navigator', { value: { onLine: true, language: 'en-US', userAgent: 'test', credentials: a?.credentials }, configurable: true })
  ;(globalThis as Record<string, unknown>).PublicKeyCredential = a ? { isUserVerifyingPlatformAuthenticatorAvailable: async () => true } : undefined
}

beforeEach(async () => {
  holdPasskeys(null)
  env.blobs.clear()
  env.gone.clear()
  vi.resetModules()
  handler = (await import('../netlify/functions/api.mts')).default as never
  faceHandler = (await import('../netlify/functions/face-login.mts')).default as never
})

describe('locking an existing household', () => {
  it('replaces every readable item, keeps it working for each member, and leaves nothing readable behind', async () => {
    seedPlainHousehold()
    const james = await phone('james', 'James')
    await setUp(james)
    await on(james, async ({ store }) => {
      expect(store.store.get().todos.t1.title).toBe('Call the dentist')
      expect(store.store.get().todos.t2).toBeUndefined() // Kelli's private item was never his to see
    })

    await on(james, ({ sync }) => sync.lockHousehold())
    const doc = family()
    expect(doc.encrypted).toBe(true)
    expect(doc.name).toBe('')
    for (const secret of ['Call the dentist', 'Oat milk', 'Pip the kid', 'Ann Arbor', 'Rivera household']) expect(serverText()).not.toContain(secret)
    // Kelli's private item stays until her own phone seals it.
    expect(doc.todos.t2.title).toBe('Kelli secret gift')

    // James's phone still sees everything, including the household name.
    await on(james, async ({ store, sync }) => {
      await sync.syncNow()
      const s = store.store.get()
      expect(s.todos.t1.title).toBe('Call the dentist')
      expect(s.groceries.g1.name).toBe('Oat milk')
      expect(s.settings.place?.name).toBe('Ann Arbor')
      expect(s.family?.name).toBe('The Rivera household')
    })

    // Kelli updates her app, saves her code, and waits to be let in.
    const kelli = await phone('kelli', 'Kelli')
    await setUp(kelli)
    await on(kelli, ({ store }) => {
      expect(store.store.get().family?.encrypted).toBe(true)
      expect(store.store.get().family?.keys?.mine).toBeNull()
      expect(store.store.get().todos.t1).toBeUndefined()
    })

    // James's phone asks before sharing with someone new.
    await on(james, async ({ sync, keys, store }) => {
      await sync.syncNow()
      expect(keys.keysState().shareAsks.map((m) => m.userId)).toEqual(['kelli'])
      expect(family().keys.wraps.kelli).toBeUndefined() // nothing shared before the tap
      const f = store.store.get().family!
      await keys.shareWith(f.id, f.keys, keys.keysState().shareAsks)
    })

    await on(kelli, async ({ sync, store }) => {
      await sync.syncNow()
      const s = store.store.get()
      expect(s.todos.t1.title).toBe('Call the dentist')
      expect(s.todos.t2.title).toBe('Kelli secret gift')
      expect(s.family?.name).toBe('The Rivera household')
      await sync.syncNow() // her leftover private item goes back up sealed
    })
    expect(serverText()).not.toContain('Kelli secret gift')
    expect(family().todos.t2.k).toBe('me')
    // Names are sealed too: the server keeps no readable display name.
    for (const m of family().members) {
      expect(m.name).toBe('')
      expect(m.nameEnc).toMatch(/^common\.1\|/)
    }
    await on(james, async ({ store, sync }) => {
      await sync.syncNow()
      expect(store.store.get().family?.members.map((m) => m.name).sort()).toEqual(['James', 'Kelli'])
    })

    // An edit on one phone reaches the other, sealed in between.
    await on(kelli, async ({ store, sync }) => {
      store.store.upsert('groceries', { id: 'g2', name: 'Birthday candles', checked: false, updatedAt: 0 } as never)
      await sync.syncNow()
    })
    expect(serverText()).not.toContain('Birthday candles')
    await on(james, async ({ store, sync }) => {
      await sync.syncNow()
      expect(store.store.get().groceries.g2.name).toBe('Birthday candles')
    })
  })

  it('refuses readable items and old app versions once locked', async () => {
    seedPlainHousehold()
    const james = await phone('james', 'James')
    await setUp(james)
    await on(james, ({ sync }) => sync.lockHousehold())

    // A phone still on the old app is asked to update instead of getting sealed data.
    james.oldClient = true
    await expect(on(james, ({ sync }) => sync.api('/api/sync', { changes: {} }))).rejects.toMatchObject({ status: 426 })
    james.oldClient = false

    // Even a modern client can't slip a readable item in.
    await on(james, ({ sync }) => sync.api('/api/sync', { changes: { todos: { x1: { id: 'x1', title: 'Readable!', updatedAt: 5 } } } }))
    expect(serverText()).not.toContain('Readable!')
    expect(family().todos.x1).toBeUndefined()
  })
})

describe('new households', () => {
  it('are locked from the start', async () => {
    const ana = await phone('ana', 'Ana')
    await setUp(ana)
    await on(ana, async ({ store, sync }) => {
      store.store.upsert('todos', t('a1', 'Renew passport') as never)
      await sync.createFamily('The Okafor home')
      await sync.syncNow()
    })
    const doc = family(familyId())
    expect(doc.encrypted).toBe(true)
    expect(serverText()).not.toContain('Renew passport')
    expect(serverText()).not.toContain('Okafor')
    expect(doc.members[0].name).toBe('')
    await on(ana, ({ store }) => {
      expect(store.store.get().family?.members[0].name).toBe('Ana')
      expect(store.store.get().family?.name).toBe('The Okafor home')
      expect(store.store.get().todos.a1.title).toBe('Renew passport')
    })
  })
})

describe('helpers', () => {
  it('get only the keys for the sections they were given', async () => {
    const ana = await phone('ana', 'Ana')
    await setUp(ana)
    await on(ana, async ({ store, sync }) => {
      store.store.upsert('todos', t('a1', 'Private household task') as never)
      store.store.upsert('groceries', g('a2', 'Bananas') as never)
      await sync.createFamily('Home')
    })
    const { code } = await on(ana, ({ sync }) => sync.createInvite('helper', ['groceries']))

    const sitter = await phone('sitter', 'Sam')
    await setUp(sitter)
    await on(sitter, ({ sync }) => sync.joinFamily(code))

    await on(ana, async ({ sync, keys, store }) => {
      await sync.syncNow()
      const f = store.store.get().family!
      expect(keys.keysState().shareAsks.map((m) => m.userId)).toEqual(['sitter'])
      await keys.shareWith(f.id, f.keys, keys.keysState().shareAsks)
    })

    await on(sitter, async ({ sync, store, crypto, keys }) => {
      await sync.syncNow()
      const s = store.store.get()
      expect(s.groceries.a2.name).toBe('Bananas')
      expect(s.todos.a1).toBeUndefined()
      // Even if the server handed over the household-only item, the helper's keys can't open it.
      const leaked = family(familyId()).todos.a1
      const locks = await keys.locksFor(s.family!.id, s.family!.keys)
      expect(await crypto.openItem('todos', leaked, locks!)).toBeNull()
      expect(Object.keys(locks!.ring!.keys).sort()).toEqual(['common.1', 'groceries.1'])
    })
  })
})

describe('getting back in', () => {
  it('a new phone opens with the recovery code, and not with a wrong one', async () => {
    const ana = await phone('ana', 'Ana')
    const code = await setUp(ana)
    await on(ana, async ({ store, sync }) => {
      store.store.upsert('todos', t('a1', 'Secret thing', { ownerOnly: 'ana' }) as never)
      await sync.createFamily('Home')
    })

    const second = await phone('ana', 'Ana')
    await on(second, async ({ sync, keys, store }) => {
      await sync.signIn('ana@test', 'pw')
      expect(keys.keysState().status).toBe('phone')
      expect(await keys.restoreWithCode('ABCD-EFGH-JKMN-PQRS-TVWX-YZ23')).toBe(false)
      expect(await keys.restoreWithCode(code.toLowerCase().replace(/-/g, ' '))).toBe(true)
      await sync.syncNow({ full: true })
      expect(store.store.get().todos.a1.title).toBe('Secret thing')
    })
  })

  it('a new phone opens when another phone approves it, and the codes match', async () => {
    const ana = await phone('ana', 'Ana')
    await setUp(ana)
    await on(ana, async ({ store, sync }) => {
      store.store.upsert('groceries', g('a1', 'Eggs') as never)
      await sync.createFamily('Home')
    })

    const second = await phone('ana', 'Ana')
    await on(second, ({ sync }) => sync.signIn('ana@test', 'pw'))

    // Drive the pairing by hand so the two phones can take turns.
    const { crypto } = second.mods
    const kp = await on(second, () => crypto.newKeyPair())
    // Ana's first phone has notifications on, so it's nudged to open the app.
    process.env.VAPID_PUBLIC_KEY = 'pub'
    process.env.VAPID_PRIVATE_KEY = 'priv'
    const sub = { endpoint: 'https://web.push.apple.com/ana-phone', keys: { p256dh: 'x', auth: 'y' }, addedAt: 1 }
    env.blobs.set('push/ana', { data: JSON.stringify({ subs: [sub], prefs: {} }), etag: 'p1' })
    pushed.length = 0
    const { id } = await on(second, ({ sync }) => sync.api<{ id: string }>('/api/family/pair-start', { pub: kp.pub }))
    delete process.env.VAPID_PUBLIC_KEY
    delete process.env.VAPID_PRIVATE_KEY
    expect(pushed).toHaveLength(1)
    expect(pushed[0].endpoint).toBe(sub.endpoint)
    expect(pushed[0].payload).toMatchObject({ title: 'Signing in somewhere new?', tag: 'pair' })
    const newPhoneCode = await crypto.pairingCode(kp.pub)

    await on(ana, async ({ sync, keys }) => {
      await sync.syncNow()
      const ask = keys.keysState().pairAsk!
      expect(ask.id).toBe(id)
      expect(await keys.codeForAsk(ask)).toBe(newPhoneCode)
      await keys.approvePairing(ask)
    })

    await on(second, async ({ sync, crypto }) => {
      const res = await sync.api<{ state: string; box: string }>('/api/family/pair-status', { id })
      expect(res.state).toBe('approved')
      const secret = await crypto.openFrom(kp.priv, res.box, 'pair:ana')
      expect(secret.length).toBe(32)
    })
    // The approval is handed over once, then gone from the server.
    expect(env.blobs.has('pair/ana')).toBe(false)
  })

  it('starting over keeps shared lists once the household lets you back in, and clears old private items', async () => {
    const ana = await phone('ana', 'Ana')
    await setUp(ana)
    await on(ana, async ({ store, sync }) => {
      store.store.upsert('groceries', g('a1', 'Eggs') as never)
      await sync.createFamily('Home')
    })
    const { code } = await on(ana, ({ sync }) => sync.createInvite('household'))
    const ben = await phone('ben', 'Ben')
    await setUp(ben)
    await on(ben, ({ sync }) => sync.joinFamily(code))
    await on(ana, async ({ sync, keys, store }) => {
      await sync.syncNow()
      const f = store.store.get().family!
      await keys.shareWith(f.id, f.keys, keys.keysState().shareAsks)
    })
    await on(ben, async ({ store, sync }) => {
      await sync.syncNow()
      store.store.upsert('todos', t('b1', 'Ben private', { ownerOnly: 'ben' }) as never)
      await sync.syncNow()
    })

    // Ben loses everything and starts over on a new phone.
    const ben2 = await phone('ben', 'Ben')
    await on(ben2, async ({ sync, keys }) => {
      await sync.signIn('ben@test', 'pw')
      await keys.createAccountKey(true)
      await keys.confirmCodeSaved()
      await sync.syncNow({ full: true })
    })

    // Ana is asked again, because Ben's key changed.
    await on(ana, async ({ sync, keys, store }) => {
      await sync.syncNow()
      expect(keys.keysState().shareAsks.map((m) => m.userId)).toEqual(['ben'])
      const f = store.store.get().family!
      await keys.shareWith(f.id, f.keys, keys.keysState().shareAsks)
    })
    await on(ben2, async ({ sync, store }) => {
      await sync.syncNow()
      await sync.syncNow()
      expect(store.store.get().groceries.a1.name).toBe('Eggs')
      expect(store.store.get().todos.b1?.deleted ?? true).toBe(true)
    })
    expect(family(familyId()).todos.b1.deleted).toBe(true)
  })
})

describe('locks', () => {
  it('an item moved to a different slot will not open', async () => {
    const p = await phone('x', 'X')
    await on(p, async ({ crypto }) => {
      const ring = crypto.newRing()
      const locks = { ring, personal: crypto.newSecret(), userId: 'x' }
      const env1 = await crypto.sealItem('todos', { id: 'a', updatedAt: 1, title: 'hi' }, locks)
      expect(await crypto.openItem('todos', env1!, locks)).toMatchObject({ title: 'hi' })
      expect(await crypto.openItem('todos', { ...env1!, id: 'b' }, locks)).toBeNull()
      expect(await crypto.openItem('notes', env1!, locks)).toBeNull()
    })
  })

  it('recovery codes are 24 characters with no look-alikes', async () => {
    const p = await phone('x', 'X')
    await on(p, ({ crypto }) => {
      const codes = new Set(Array.from({ length: 50 }, () => crypto.newRecoveryCode()))
      expect(codes.size).toBe(50)
      for (const c of codes) {
        expect(crypto.normalizeRecovery(c)).toHaveLength(24)
        expect(c).not.toMatch(/[01ILOU]/)
        expect(crypto.isRecoveryComplete(c.toLowerCase())).toBe(true)
      }
    })
  })
})

describe('changing keys', () => {
  async function household() {
    const ana = await phone('ana', 'Ana')
    await setUp(ana)
    await on(ana, async ({ store, sync }) => {
      store.store.upsert('groceries', g('a1', 'Eggs') as never)
      store.store.upsert('todos', t('a2', 'Book flights') as never)
      await sync.createFamily('Home')
    })
    return ana
  }

  /** Join with the full invite link, the way a person tapping it would. */
  async function joinByLink(p: Phone, invite: { code: string; key?: string }) {
    await on(p, async ({ sync }) => {
      expect(invite.key).toBeTruthy()
      sessionStorage.setItem(sync.PENDING_JOIN_KEY, invite.key!)
      await sync.joinFamily(invite.code)
    })
  }

  it('a written recipe stays sealed, and the longest one allowed still reaches the other grown-up', async () => {
    const ana = await household()
    const invite = await on(ana, ({ sync }) => sync.createInvite('household'))
    const ben = await phone('ben', 'Ben')
    await setUp(ben)
    await joinByLink(ben, invite)
    const chili = { id: 'm9', updatedAt: 1000, name: 'Chili', ingredients: ['Beans'], recipeText: '' }
    const text = 'Grandma’s secret. '
    while (mealFits({ ...chili, recipeText: chili.recipeText + text })) chili.recipeText += text
    await on(ana, async ({ store, sync }) => {
      store.store.upsert('meals', chili)
      await sync.syncNow()
    })
    expect(serverText()).not.toContain('secret')
    expect(serverText()).not.toContain('recipeText')
    await on(ben, async ({ store, sync }) => {
      await sync.syncNow()
      expect(store.store.get().meals.m9.recipeText).toBe(chili.recipeText)
    })
  })

  it('who a to-do is for stays sealed, and reaches the other grown-up', async () => {
    const ana = await household()
    const invite = await on(ana, ({ sync }) => sync.createInvite('household'))
    const ben = await phone('ben', 'Ben')
    await setUp(ben)
    await joinByLink(ben, invite)
    await on(ana, async ({ store, sync }) => {
      store.store.upsert('todos', t('a3', 'Call the plumber', { assignee: 'ben' }) as never)
      store.store.upsert('todos', t('a4', 'Clean your room', { assignee: 'kid:k1' }) as never)
      await sync.syncNow()
    })
    // The server sees only the open envelope fields: nothing about who it's for.
    for (const id of ['a3', 'a4']) {
      const env = family(familyId()).todos[id]
      expect(Object.keys(env).every((k) => (OPEN_FIELDS as readonly string[]).includes(k))).toBe(true)
    }
    expect(serverText()).not.toContain('kid:k1')
    expect(serverText()).not.toContain('assignee')
    await on(ben, async ({ store, sync }) => {
      await sync.syncNow()
      expect(store.store.get().todos.a3.assignee).toBe('ben')
      expect(store.store.get().todos.a4.assignee).toBe('kid:k1')
    })
  })

  it('an invite link carries the keys, so nobody has to tap to let them in', async () => {
    const ana = await household()
    const invite = await on(ana, ({ sync }) => sync.createInvite('helper', ['groceries']))
    expect(JSON.stringify(env.blobs.get(`invites/${invite.code}`))).not.toContain(invite.key!)
    const sam = await phone('sam', 'Sam')
    await setUp(sam)
    await joinByLink(sam, invite)
    await on(sam, async ({ store, keys }) => {
      expect(store.store.get().groceries.a1.name).toBe('Eggs')
      expect(store.store.get().todos.a2).toBeUndefined()
      const f = store.store.get().family!
      const locks = await keys.locksFor(f.id, f.keys)
      expect(Object.keys(locks!.ring!.keys).sort()).toEqual(['common.1', 'groceries.1'])
    })
    await on(ana, async ({ sync, keys }) => {
      await sync.syncNow()
      expect(keys.keysState().shareAsks).toEqual([])
    })
  })

  it('removing a helper swaps in new keys, and their old keys open nothing new', async () => {
    const ana = await household()
    const invite = await on(ana, ({ sync }) => sync.createInvite('helper', ['groceries']))
    const sam = await phone('sam', 'Sam')
    await setUp(sam)
    await joinByLink(sam, invite)
    const samLocks = await on(sam, async ({ store, keys }) => {
      const f = store.store.get().family!
      return keys.locksFor(f.id, f.keys)
    })

    await on(ana, async ({ sync }) => {
      await sync.removeMember('sam')
      await sync.rotateHousehold()
    })
    const doc = family(familyId())
    expect(doc.keys.epoch).toBe(2)
    expect(doc.keys.rotate).toBeFalsy()
    expect(doc.keys.wraps.sam).toBeUndefined()
    expect(doc.members[0].nameEnc).toMatch(/^common\.2\|/)
    await on(ana, ({ store }) => expect(store.store.get().family?.members[0].name).toBe('Ana'))
    expect(doc.groceries.a1.k).toBe('groceries.2')
    await on(sam, async ({ crypto }) => {
      expect(await crypto.openItem('groceries', doc.groceries.a1, samLocks!)).toBeNull()
    })
    // Ana's phone carries on with the new keys.
    await on(ana, async ({ store, sync }) => {
      store.store.upsert('groceries', g('a3', 'Bread') as never)
      await sync.syncNow()
      expect(store.store.get().groceries.a1.name).toBe('Eggs')
    })
    expect(family(familyId()).groceries.a3.k).toBe('groceries.2')
  })

  it('taking a section away from a helper swaps in new keys', async () => {
    const ana = await household()
    const invite = await on(ana, ({ sync }) => sync.createInvite('helper', ['groceries', 'meals']))
    const sam = await phone('sam', 'Sam')
    await setUp(sam)
    await joinByLink(sam, invite)
    await on(ana, async ({ sync }) => {
      await sync.syncNow()
      await sync.updateMember('sam', 'helper', ['groceries'])
      await sync.rotateHousehold()
    })
    const doc = family(familyId())
    expect(doc.keys.epoch).toBe(2)
    expect(doc.keys.wraps.sam.scope).toBe('helper:groceries')
    await on(sam, async ({ store, sync, keys }) => {
      await sync.syncNow()
      const f = store.store.get().family!
      const locks = await keys.locksFor(f.id, f.keys)
      expect(Object.keys(locks!.ring!.keys).sort()).toEqual(['common.2', 'groceries.2'])
      expect(store.store.get().groceries.a1.name).toBe('Eggs')
    })
  })

  it('a phone that missed the key change keeps its edit and sends it again with the new keys', async () => {
    const ana = await household()
    const invite = await on(ana, ({ sync }) => sync.createInvite('household'))
    const ben = await phone('ben', 'Ben')
    await setUp(ben)
    await joinByLink(ben, invite)
    const sam = await phone('sam', 'Sam')
    await setUp(sam)
    await on(sam, ({ sync }) => sync.joinFamily(invite.code)) // code only: no keys

    // Ben edits while Ana removes Sam and changes the keys.
    await on(ben, ({ store }) => store.store.upsert('groceries', g('b1', 'Apples') as never))
    await on(ana, async ({ sync }) => {
      await sync.removeMember('sam')
      await sync.rotateHousehold()
    })
    await on(ben, async ({ sync, store }) => {
      await sync.syncNow() // refused: sealed with old keys
      await sync.syncNow()
      await sync.syncNow()
      expect(store.store.get().groceries.b1.name).toBe('Apples')
      expect(store.store.get().dirty['groceries:b1']).toBeUndefined()
    })
    expect(family(familyId()).groceries.b1.k).toBe('groceries.2')
    await on(ana, async ({ sync, store }) => {
      await sync.syncNow()
      expect(store.store.get().groceries.b1.name).toBe('Apples')
    })
  })

  it('"lost a phone" cuts the old phone off and keeps private items', async () => {
    const ana = await phone('ana', 'Ana')
    const code = await setUp(ana)
    await on(ana, async ({ store, sync }) => {
      store.store.upsert('groceries', g('a1', 'Eggs') as never)
      store.store.upsert('notes', { id: 'n1', text: 'Gift ideas', updatedAt: 0, ownerOnly: 'ana' } as never)
      await sync.createFamily('Home')
    })
    // A second phone, let in with the recovery code. This is the one that gets lost.
    const old = await phone('ana', 'Ana')
    await on(old, async ({ sync, keys }) => {
      await sync.signIn('ana@test', 'pw')
      expect(await keys.restoreWithCode(code)).toBe(true)
    })

    await on(ana, async ({ sync, keys, store }) => {
      await sync.replaceAccountKey()
      expect(keys.keysState().status).toBe('confirm')
      await keys.confirmCodeSaved()
      await sync.syncNow()
      await sync.rotateHousehold()
      await sync.syncNow()
      expect(store.store.get().notes.n1.text).toBe('Gift ideas')
      expect(store.store.get().groceries.a1.name).toBe('Eggs')
    })
    const doc = family(familyId())
    expect(doc.keys.epoch).toBe(2)
    expect(doc.notes.n1.k).toBe('me')
    // The lost phone's saved key no longer matches the account, and the old code is dead.
    await restart(old)
    await on(old, async ({ sync, keys }) => {
      await sync.signIn('ana@test', 'pw')
      expect(keys.keysState().status).toBe('phone')
      expect(await keys.restoreWithCode(code)).toBe(false)
    })
  })
})

describe('notifications for locked households', () => {
  it('carry item names that only the right phones can read', async () => {
    const { loadServiceWorker } = await import('./sw-harness')
    const ana = await phone('ana', 'Ana')
    await setUp(ana)
    await on(ana, ({ sync }) => sync.createFamily('Home'))
    const ben = await phone('ben', 'Ben')
    await setUp(ben)
    const household = await on(ana, ({ sync }) => sync.createInvite('household'))
    await on(ben, async ({ sync }) => {
      sessionStorage.setItem(sync.PENDING_JOIN_KEY, household.key!)
      await sync.joinFamily(household.code)
    })
    const sam = await phone('sam', 'Sam')
    await setUp(sam)
    const helper = await on(ana, ({ sync }) => sync.createInvite('helper', ['groceries']))
    await on(sam, async ({ sync }) => {
      sessionStorage.setItem(sync.PENDING_JOIN_KEY, helper.key!)
      await sync.joinFamily(helper.code)
    })
    // Everyone's phone has opened the keys once (that's when they're kept for notifications).
    for (const p of [ana, sam]) await on(p, ({ sync }) => sync.syncNow())

    await on(ben, async ({ store, sync }) => {
      store.store.upsert('groceries', g('n1', 'Oat milk') as never)
      store.store.upsert('groceries', g('n2', 'Eggs') as never)
      store.store.upsert('todos', t('n3', 'Call the plumber') as never)
      store.store.upsert('notes', { id: 'n4', text: 'Secret', updatedAt: 0, ownerOnly: 'ben' } as never)
      await sync.syncNow()
    })

    const pending = JSON.parse(env.blobs.get(`pending/${familyId()}`)!.data)
    expect(pending.entries).toHaveLength(3) // the private note makes no notification
    for (const word of ['Oat milk', 'Call the plumber', 'Secret']) expect(JSON.stringify(pending)).not.toContain(word)

    const { sealedFor } = await import('../netlify/functions/push-flush.mts')
    const { defaultPrefs } = await import('../src/shared/activity')
    const doc = family(familyId())
    const member = (id: string) => doc.members.find((m: { userId: string }) => m.userId === id)

    // Ana (household) sees everything.
    const forAna = sealedFor(pending.entries, member('ana'), defaultPrefs())!
    const anaSw = loadServiceWorker({ indexedDB: ana.idb })
    expect(await anaSw.__openSealed({ fid: doc.id, ...forAna })).toEqual({ title: 'Ben updated the household', body: '🛒 Oat milk and Eggs\n✅ Call the plumber' })

    // Sam (groceries helper) only gets the groceries, and couldn't open the to-do anyway.
    const forSam = sealedFor(pending.entries, member('sam'), defaultPrefs())!
    expect(forSam.notes.map((x) => x.t)).toEqual(['groceries', 'groceries'])
    const samSw = loadServiceWorker({ indexedDB: sam.idb })
    expect(await samSw.__openSealed({ fid: doc.id, ...forSam })).toEqual({ title: 'Ben added to groceries', body: 'Oat milk and Eggs' })
    const todoNote = forAna.notes.find((x) => x.t === 'todos')!
    expect(await samSw.__openSealed({ fid: doc.id, notes: [todoNote] })).toBeNull()

    // Ben doesn't hear about his own changes, and Ana's choices are respected.
    expect(sealedFor(pending.entries, member('ben'), defaultPrefs())).toBeNull()
    expect(sealedFor(pending.entries, member('ana'), { ...defaultPrefs(), groceries: false })!.notes.map((x) => x.t)).toEqual(['todos'])
  })
})

describe('to-do reminders', () => {
  /** Two grown-ups in a locked household, each with a phone that takes notifications. */
  async function couple() {
    process.env.VAPID_PUBLIC_KEY = 'x'
    process.env.VAPID_PRIVATE_KEY = 'x'
    pushed.length = 0
    const ana = await phone('ana', 'Ana')
    await setUp(ana)
    await on(ana, ({ sync }) => sync.createFamily('Home'))
    const ben = await phone('ben', 'Ben')
    await setUp(ben)
    const invite = await on(ana, ({ sync }) => sync.createInvite('household'))
    await on(ben, async ({ sync }) => {
      sessionStorage.setItem(sync.PENDING_JOIN_KEY, invite.key!)
      await sync.joinFamily(invite.code)
    })
    await on(ana, ({ sync }) => sync.syncNow())
    const { getPush, savePush } = await import('../netlify/lib/push')
    for (const id of ['ana', 'ben']) await savePush(id, { ...(await getPush(id)), subs: [{ endpoint: id, keys: { p256dh: 'p', auth: 'a' }, addedAt: 1 }] })
    const { sendDueReminders } = await import('../netlify/lib/reminders')
    return { ana, ben, run: sendDueReminders }
  }
  /** A time two hours from now, as the app would store it. */
  const soon = () => {
    const d = new Date(Math.ceil(Date.now() / 60_000) * 60_000 + 2 * 3600_000)
    const p = (n: number) => String(n).padStart(2, '0')
    return { minute: d.getTime() / 60_000, due: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`, remindAt: `${p(d.getHours())}:${p(d.getMinutes())}` }
  }
  const add = (p: Phone, id: string, title: string, extra: Record<string, unknown>) =>
    on(p, async ({ store, sync }) => {
      store.store.upsert('todos', t(id, title, extra) as never)
      await sync.syncNow()
    })
  const open = async (p: Phone, i = 0) => {
    const { loadServiceWorker } = await import('./sw-harness')
    return loadServiceWorker({ indexedDB: p.idb }).__openSealed(pushed[i].payload)
  }
  const markers = () => [...env.blobs.keys()].filter((k) => k.startsWith('remind/'))

  it('reach every grown-up on time, once, with words the server never saw', async () => {
    const { ana, ben, run } = await couple()
    const { minute, ...when } = soon()
    await add(ana, 'r1', 'Call the dentist', when)
    await run(minute - 1)
    expect(pushed).toHaveLength(0)
    await Promise.all([run(minute), run(minute)])
    await run(minute + 1)
    expect(pushed.map((x) => x.endpoint).sort()).toEqual(['ana', 'ben'])
    expect(JSON.stringify(pushed) + serverText()).not.toContain('dentist')
    expect(await open(ana)).toEqual({ title: 'Reminder', body: 'Call the dentist' })
    expect(await open(ben)).toEqual({ title: 'Reminder', body: 'Call the dentist' })
    expect(markers()).toEqual([])
  })

  it('go only to the person it is for, and "Just me" ones only to their owner', async () => {
    const { ana, run } = await couple()
    const { minute, ...when } = soon()
    await add(ana, 'r1', 'Pick up the cake', { ...when, assignee: 'ben' })
    await run(minute)
    expect(pushed.map((x) => x.endpoint)).toEqual(['ben'])
    pushed.length = 0
    await add(ana, 'r2', 'Hide the gift', { ...when, ownerOnly: 'ana', assignee: 'ben' })
    await run(minute)
    // r1's time is the same minute, so it comes round again here: only r2 matters.
    const r2 = pushed.filter((x) => x.payload.tag === 'todo-r2')
    expect(r2.map((x) => x.endpoint)).toEqual(['ana'])
    expect(serverText()).not.toContain('gift')
  })

  it('stop when someone else checks it off, or it is deleted or moved', async () => {
    const { ana, ben, run } = await couple()
    const { minute, ...when } = soon()
    for (const id of ['r1', 'r2', 'r3']) await add(ana, id, id, when)
    await on(ben, async ({ store, sync }) => {
      await sync.syncNow()
      store.store.update('todos', 'r1', { done: true })
      store.store.remove('todos', 'r2')
      store.store.update('todos', 'r3', { due: undefined })
      await sync.syncNow()
    })
    await run(minute)
    expect(pushed).toHaveLength(0)
    expect(markers()).toEqual([])
  })

  it('a daily one keeps going on days nobody checked it off', async () => {
    const { ana, run } = await couple()
    const { minute, ...when } = soon()
    await add(ana, 'r1', 'Feed the fish', { ...when, repeat: 'daily' })
    const { at } = family(familyId()).todos.r1.rem
    expect(at[0]).toBe(minute)
    for (const m of at.slice(0, 3)) await run(m)
    expect(pushed).toHaveLength(6)
    expect(markers()).toHaveLength(1)
    // Down for a day: the late one is skipped, and the next still comes.
    pushed.length = 0
    await run(at[3] + 600)
    expect(pushed).toHaveLength(0)
    await run(at[4])
    expect(pushed).toHaveLength(2)
  })

  it('still open after the household changes its keys', async () => {
    const { ana, ben, run } = await couple()
    const { minute, ...when } = soon()
    await add(ana, 'r1', 'Call the dentist', when)
    await add(ben, 'r2', 'Bens own', { ...when, ownerOnly: 'ben' })
    await on(ana, ({ sync }) => sync.syncNow())
    const doc = family(familyId())
    env.store.setJSON(`families/${doc.id}`, { ...doc, keys: { ...doc.keys, rotate: true } })
    await on(ana, ({ sync }) => sync.rotateHousehold())
    expect(family(familyId()).keys.epoch).toBe(2)
    await on(ben, async ({ sync }) => {
      await sync.syncNow()
      await sync.syncNow()
    })
    await run(minute)
    expect(pushed).toHaveLength(3)
    for (let i = 0; i < 3; i++) expect((await open(pushed[i].endpoint === 'ana' ? ana : ben, i))?.title).toBe('Reminder')
  })

  it('an iPhone with a new address from Apple swaps it for the old one, quietly', async () => {
    const { ana } = await couple()
    process.env.APNS_KEY_ID = 'x'
    process.env.APNS_KEY = 'x'
    const { getPush, savePush } = await import('../netlify/lib/push')
    const [old, now, other] = ['a', 'b', 'c'].map((c) => c.repeat(64))
    const dev = (token: string) => ({ platform: 'ios' as const, token, env: 'sandbox' as const, addedAt: 1 })
    await savePush('ana', { ...(await getPush('ana')), devices: [dev(old), dev(other)] })
    pushed.length = 0
    const r = await on(ana, ({ sync }) => sync.api<{ thisDevice: boolean }>('/api/family/push-subscribe', { device: { platform: 'ios', token: now, replaces: old }, refresh: true }))
    delete process.env.APNS_KEY_ID
    delete process.env.APNS_KEY
    expect(r.thisDevice).toBe(true)
    const devices = (await getPush('ana')).devices!
    expect(devices.map((d) => d.token)).toEqual([other, now])
    expect(devices[1].env).toBeUndefined() // so the next send works out which Apple server knows it
    expect(pushed).toHaveLength(0)
  })

  it('come back after an older app version saves the to-do, without saying it was just added', async () => {
    const { ana, ben, run } = await couple()
    const { minute, ...when } = soon()
    await add(ana, 'r1', 'Call the dentist', when)
    await on(ben, ({ sync }) => sync.syncNow())
    // An older version keeps the to-do but sends no reminder with it.
    const doc = family(familyId())
    const { rem: _rem, ...old } = doc.todos.r1
    void _rem
    env.store.setJSON(`families/${doc.id}`, { ...doc, todos: { ...doc.todos, r1: { ...old, updatedAt: old.updatedAt } } })
    env.blobs.delete(`pending/${doc.id}`)
    await on(ben, async ({ sync }) => {
      await sync.syncNow()
      await sync.syncNow()
    })
    expect(family(familyId()).todos.r1.rem.at).toEqual([minute])
    expect(env.blobs.has(`pending/${doc.id}`)).toBe(false)
    await run(minute)
    expect(pushed).toHaveLength(2)
  })
})

describe('getting back in with a passkey', () => {
  const vault = () => JSON.parse(env.blobs.get('vault/james')!.data)

  it('sets up with no recovery code, and opens a new phone on the same account', async () => {
    seedPlainHousehold()
    const apple = new PasskeyAccount()
    holdPasskeys(apple)
    const old = await phone('james', 'James')
    await on(old, async ({ sync, keys }) => {
      await sync.signIn('james@test', 'pw')
      await keys.createAccountKey(false, await keys.newPasskey('james@test'))
      expect(keys.keysState()).toMatchObject({ status: 'ready', hasCode: false })
      await sync.syncNow({ full: true })
      await sync.lockHousehold()
    })
    expect(vault().recovery).toBeUndefined()
    // The server never holds what the passkey hands back.
    for (const secret of apple.kept.values()) expect(serverText()).not.toContain(secret)

    const next = await phone('james', 'James')
    await on(next, async ({ sync, keys, store }) => {
      await sync.signIn('james@test', 'pw')
      expect(keys.keysState().status).toBe('phone')
      expect(await keys.restoreWithPasskey()).toBe(true)
      await sync.syncNow({ full: true })
      expect(store.store.get().todos.t1.title).toBe('Call the dentist')
    })
    // Still in after closing and reopening, without asking again.
    await restart(next)
    await on(next, async ({ keys }) => {
      await keys.initKeys('james')
      expect(keys.keysState().status).toBe('ready')
    })
  })

  it('gets a passkey working on a device where it answers differently, without breaking the first', async () => {
    seedPlainHousehold()
    const apple = new PasskeyAccount()
    holdPasskeys(apple)
    const iphone = await phone('james', 'James')
    let code = ''
    await on(iphone, async ({ sync, keys }) => {
      await sync.signIn('james@test', 'pw')
      await keys.createAccountKey(false, await keys.newPasskey('james@test'))
      code = (await import('../src/lib/crypto')).newRecoveryCode()
      await keys.saveNewCode(code)
    })
    const first = vault().passkeys[0]

    // Refused on the Mac, let in with the code, and it opens there from then on.
    apple.differs = 'mac'
    const mac = await phone('james', 'James')
    await on(mac, async ({ sync, keys }) => {
      await expect(sync.signInWithFace()).rejects.toThrow(/isn’t set up on this device yet. Log in with your email/)
      await sync.signIn('james@test', 'pw')
      expect(keys.keysState().status).toBe('phone')
      expect(keys.passkeyRefused()).toBe(true) // so the screen doesn't ask for it again
      expect(await keys.restoreWithCode(code)).toBe(true)
      expect(keys.keysState().status).toBe('ready')
    })
    expect(vault().passkeys).toEqual([{ ...first, more: [expect.any(Object)] }])
    const opens = async () => {
      const p = await phone('james', 'James')
      await on(p, async ({ sync, keys }) => {
        await sync.signIn('james@test', 'pw')
        expect(await keys.restoreWithPasskey()).toBe(true)
      })
      const q = await phone('james', 'James')
      await on(q, async ({ sync, keys }) => {
        await sync.signInWithFace()
        expect(keys.keysState().status).toBe('ready')
      })
    }
    await opens()
    apple.differs = ''
    await opens()

    // A device that got in without trying it first is put right from Household.
    apple.differs = 'other mac'
    const other = await phone('james', 'James')
    await on(other, async ({ sync, keys }) => {
      await sync.signIn('james@test', 'pw')
      expect(await keys.restoreWithCode(code)).toBe(true)
      expect(await keys.addPasskey('james@test')).toBe('added')
      expect(await keys.addPasskey('james@test')).toBe('worked already')
    })
    await opens()
    for (const d of ['', 'mac']) {
      apple.differs = d
      await opens()
    }
  })

  it('logs in and fixes itself where it was refused, if the device was only logged out', async () => {
    const apple = new PasskeyAccount()
    holdPasskeys(apple)
    const iphone = await phone('james', 'James')
    let code = ''
    await on(iphone, async ({ sync, keys }) => {
      await sync.signIn('james@test', 'pw')
      await keys.createAccountKey(false, await keys.newPasskey('james@test'))
      code = (await import('../src/lib/crypto')).newRecoveryCode()
      await keys.saveNewCode(code)
    })
    apple.differs = 'mac'
    const mac = await phone('james', 'James')
    await on(mac, async ({ sync, keys }) => {
      await sync.signIn('james@test', 'pw')
      expect(await keys.restoreWithCode(code)).toBe(true)
    })
    expect(vault().passkeys[0].more).toBeUndefined()
    // The login ran out. Nobody signed out, so the keys are still there.
    await restart(mac)
    await on(mac, async ({ sync, keys }) => {
      env.user = null
      await sync.signInWithFace()
      expect(keys.keysState().status).toBe('ready')
      await vi.waitFor(() => expect(vault().passkeys[0].more).toHaveLength(1))
    })
    // So it also works after a real sign-out, with nothing left on the device.
    const wiped = await phone('james', 'James')
    await on(wiped, async ({ sync, keys }) => {
      env.user = null
      await sync.signInWithFace()
      expect(keys.keysState().status).toBe('ready')
    })
    // Someone else's saved key on the device is no help.
    apple.differs = 'other'
    const other = await phone('james', 'James')
    await on(other, async ({ sync }) => {
      env.user = null
      await expect(sync.signInWithFace()).rejects.toThrow(/Log in with your email/)
    })
  })

  it('never lets a Mac\'s answer replace the box an older iPhone passkey opens', async () => {
    const apple = new PasskeyAccount()
    holdPasskeys(apple)
    const iphone = await phone('james', 'James')
    await on(iphone, async ({ sync, keys }) => {
      await sync.signIn('james@test', 'pw')
      await keys.createAccountKey(false, await keys.newPasskey('james@test'))
    })
    const v = vault()
    delete v.passkeys[0].box2
    await env.store.setJSON('vault/james', v)
    apple.differs = 'mac'
    await on(iphone, ({ keys }) => keys.addPasskey('james@test'))
    const mac = await phone('james', 'James')
    await on(mac, async ({ sync, keys }) => {
      await sync.signIn('james@test', 'pw')
      expect(await keys.restoreWithPasskey()).toBe(true)
    })
    await new Promise((r) => setTimeout(r, 50))
    expect(vault().passkeys[0].box).toBe(v.passkeys[0].box)
  })

  it('also gives a code when the passkey can\'t leave the device', async () => {
    holdPasskeys(new PasskeyAccount(false))
    const p = await phone('james', 'James')
    await on(p, async ({ sync, keys }) => {
      await sync.signIn('james@test', 'pw')
      await keys.createAccountKey(false, await keys.newPasskey('james@test'))
      expect(keys.keysState()).toMatchObject({ status: 'confirm', hasCode: true })
    })
  })

  it('is offered after typing a code, works from then on, and leaves the code working', async () => {
    const old = await phone('james', 'James')
    const code = await setUp(old)
    const apple = new PasskeyAccount()
    holdPasskeys(apple)
    const second = await phone('james', 'James')
    await on(second, async ({ sync, keys }) => {
      await sync.signIn('james@test', 'pw')
      expect(await keys.restoreWithCode(code)).toBe(true)
      expect(keys.keysState().status).toBe('offer')
      await keys.addPasskey('james@test')
      keys.endOffer()
      expect(keys.keysState().status).toBe('ready')
      expect(await keys.addPasskey('james@test')).toBe('worked already')
    })
    const third = await phone('james', 'James')
    await on(third, async ({ sync, keys }) => {
      await sync.signIn('james@test', 'pw')
      expect(await keys.restoreWithPasskey()).toBe(true)
    })
    const fourth = await phone('james', 'James')
    await on(fourth, async ({ sync, keys }) => {
      await sync.signIn('james@test', 'pw')
      expect(await keys.restoreWithCode(code)).toBe(true)
      expect(keys.keysState().status).toBe('ready') // already has one: don't ask again
    })
  })

  it('swaps in a new code, and won\'t remove the last way back', async () => {
    holdPasskeys(new PasskeyAccount())
    const p = await phone('james', 'James')
    const code = await on(p, async ({ sync, keys, crypto }) => {
      await sync.signIn('james@test', 'pw')
      await keys.createAccountKey(false, await keys.newPasskey('james@test'))
      const id = keys.keysState().passkeys[0].id
      await expect(keys.removePasskey(id)).rejects.toThrow(/recovery code first/)
      const first = crypto.newRecoveryCode()
      await keys.saveNewCode(first)
      const second = crypto.newRecoveryCode()
      await keys.saveNewCode(second)
      await keys.removePasskey(id)
      expect(keys.keysState()).toMatchObject({ passkeys: [], hasCode: true })
      return { first, second }
    })
    const next = await phone('james', 'James')
    await on(next, async ({ sync, keys }) => {
      await sync.signIn('james@test', 'pw')
      expect(await keys.restoreWithCode(code.first)).toBe(false)
      expect(await keys.restoreWithCode(code.second)).toBe(true)
    })
  })

  it('"Lost a phone?" stops the old passkey', async () => {
    seedPlainHousehold()
    const apple = new PasskeyAccount()
    holdPasskeys(apple)
    const p = await phone('james', 'James')
    await on(p, async ({ sync, keys }) => {
      await sync.signIn('james@test', 'pw')
      await keys.createAccountKey(false, await keys.newPasskey('james@test'))
      await sync.syncNow({ full: true })
      await sync.lockHousehold()
    })
    const before = vault().passkeys[0].id
    await on(p, async ({ sync, keys }) => {
      await sync.replaceAccountKey(await keys.newPasskey('james@test'))
      expect(keys.keysState().status).toBe('ready')
      await sync.syncNow({ full: true })
    })
    expect(vault().passkeys.map((k: { id: string }) => k.id)).not.toContain(before)
    const next = await phone('james', 'James')
    await on(next, async ({ sync, keys, store }) => {
      await sync.signIn('james@test', 'pw')
      expect(await keys.restoreWithPasskey()).toBe(true)
      await sync.syncNow({ full: true })
      expect(store.store.get().todos.t1.title).toBe('Call the dentist')
    })
  })

  it('refuses keys with no way back, and boxes sealed for an old key', async () => {
    const p = await phone('james', 'James')
    await setUp(p)
    const v = vault()
    const call = (action: string, body: unknown) => handler(new Request('https://app.test/', { method: 'POST', body: JSON.stringify(body) }), { params: { action } })
    expect((await call('vault-create', { pub: v.pub, privEnc: v.privEnc, replace: true })).status).toBe(400)
    expect((await call('vault-create', { pub: v.pub, privEnc: v.privEnc, replace: true, passkey: { id: 'abc', box: 'AAAA', synced: false } })).status).toBe(400)
    expect((await call('passkey-add', { fp: 'old', passkey: { id: 'abc', box: 'AAAA', synced: true } })).status).toBe(409)
    expect(vault()).toEqual(v)
  })
})

describe('logging in with a passkey', () => {
  const vault = () => JSON.parse(env.blobs.get('vault/james')!.data)
  const logins = () => [...env.blobs.keys()].filter((k) => k.startsWith('login/'))
  /** A step on a phone with no email-and-password login at all, so only the Face ID login can let it in. */
  const alone = <T>(p: Phone, fn: (m: Mods) => Promise<T>) =>
    on(p, (m) => {
      env.user = null
      return fn(m)
    })
  /** James, with a locked household, on a phone set up with a passkey. */
  async function household(apple: PasskeyAccount) {
    seedPlainHousehold()
    holdPasskeys(apple)
    const p = await phone('james', 'James')
    await on(p, async ({ sync, keys }) => {
      await sync.signIn('james@test', 'pw')
      await keys.createAccountKey(false, await keys.newPasskey('james@test'))
      await sync.syncNow({ full: true })
      await sync.lockHousehold()
    })
    return p
  }
  const sees = async ({ sync, store }: Mods) => {
    await sync.syncNow({ full: true })
    return store.store.get().todos.t1?.title
  }

  it('logs in and unlocks a new phone in one go, stays in, and ends when they sign out', async () => {
    const apple = new PasskeyAccount()
    await household(apple)
    const next = await phone('james', 'James')
    await alone(next, async (m) => {
      await m.sync.signInWithFace()
      expect(m.keys.keysState().status).toBe('ready')
      expect(await sees(m)).toBe('Call the dentist')
    })
    expect(apple.asked).toBe(1)
    // The server keeps neither the login itself nor anything the passkey said.
    const { token } = JSON.parse(next.ls.getItem('hs:face')!)
    expect(serverText()).not.toContain(token.split('.')[2])
    for (const secret of apple.kept.values()) expect(serverText()).not.toContain(secret)

    await restart(next)
    await alone(next, async (m) => {
      await m.keys.initKeys('james')
      expect(m.keys.keysState().status).toBe('ready')
      await m.sync.api('/api/family/vault', {})
      ;(globalThis as Record<string, unknown>).document = { addEventListener: () => undefined }
      location.hash = ''
      await m.sync.initAuth()
      await m.sync.signOut()
    })
    expect(logins()).toHaveLength(0)
    const stale = await handler(new Request('https://app.test/', { method: 'POST', headers: { 'x-homestead-login': token }, body: '{}' }), { params: {} })
    expect(stale.status).toBe(401)
  })

  it('works with a passkey saved before this existed: twice the first time, once after', async () => {
    const apple = new PasskeyAccount()
    await household(apple)
    const v = vault()
    delete v.passkeys[0].box2
    await env.store.setJSON('vault/james', v)
    const next = await phone('james', 'James')
    await alone(next, async (m) => {
      await m.sync.signInWithFace()
      expect(await sees(m)).toBe('Call the dentist')
    })
    expect(apple.asked).toBe(2)
    await vi.waitFor(() => expect(vault().passkeys[0].box2).toBeTruthy())
    expect(vault().passkeys[0].at).toBe(v.passkeys[0].at)
    const third = await phone('james', 'James')
    await alone(third, async (m) => {
      await m.sync.signInWithFace()
      expect(await sees(m)).toBe('Call the dentist')
    })
    expect(apple.asked).toBe(3)
  })

  it('works on a device that only answers one question', async () => {
    await household(new PasskeyAccount(true, 1))
    expect(vault().passkeys[0].box2).toBeUndefined()
    const next = await phone('james', 'James')
    await alone(next, async (m) => {
      await m.sync.signInWithFace()
      expect(await sees(m)).toBe('Call the dentist')
    })
  })

  it('needs the account key: knowing the passkey’s name isn’t enough, and an answer works once', async () => {
    await household(new PasskeyAccount())
    env.user = null
    const call = async (action: string, body: unknown) => {
      const r = await (['start', 'finish'].includes(action) ? faceHandler : handler)(new Request('https://app.test/', { method: 'POST', body: JSON.stringify(body) }), { params: { action, step: action } })
      return { status: r.status, body: await r.json() }
    }
    const id = vault().passkeys[0].id
    expect((await call('start', { userId: 'james', id: 'made-up' })).status).toBe(404)
    expect((await call('start', { userId: '../users/james', id })).status).toBe(404)
    expect((await call('start', null)).status).toBe(404)
    expect((await call('start', { userId: 'james', id })).status).toBe(200)
    expect((await call('finish', { userId: 'james', nonce: 'AAAA' })).status).toBe(403)
    expect((await call('finish', { userId: 'james' })).status).toBe(403)
    expect((await call('vault', {})).status).toBe(401)
    expect(logins()).toHaveLength(0)

    // Watch a real login go by, then try its answer again.
    let answer = ''
    const real = globalThis.fetch
    globalThis.fetch = ((i: string, init: RequestInit) => {
      if (String(i).endsWith('/login/finish')) answer = String(init.body)
      return real(i, init)
    }) as typeof fetch
    const next = await phone('james', 'James')
    await alone(next, ({ sync }) => sync.signInWithFace()).finally(() => (globalThis.fetch = real))
    expect((await call('finish', JSON.parse(answer))).status).toBe(403)
  })

  it('stops for other devices after a new password, a removed passkey or a lost phone, but not for this one', async () => {
    const apple = new PasskeyAccount()
    const first = await household(apple)
    const login = async () => {
      const p = await phone('james', 'James')
      await alone(p, ({ sync }) => sync.signInWithFace())
      return p
    }
    const isIn = (p: Phone) => alone(p, ({ sync }) => sync.api('/api/family/vault', {}).then(() => true, () => false))

    const lost = await login()
    expect(await isIn(lost)).toBe(true)
    await on(first, ({ sync }) => sync.setNewPassword('new password'))
    expect(await isIn(lost)).toBe(false)

    const [a, b] = [await login(), await login()]
    await alone(a, async ({ keys, crypto }) => {
      await keys.saveNewCode(crypto.newRecoveryCode())
      await keys.removePasskey(keys.keysState().passkeys[0].id)
    })
    expect([await isIn(a), await isIn(b)]).toEqual([true, false])
    await alone(a, ({ keys }) => keys.addPasskey('james@test').catch(() => undefined))

    const c = await login()
    await alone(a, async ({ sync, keys }) => sync.replaceAccountKey(await keys.newPasskey('james@test')))
    expect([await isIn(a), await isIn(c)]).toEqual([true, false])
  })

  it('someone with only a stolen password can’t stay in through Face ID after the owner resets it', async () => {
    const apple = new PasskeyAccount()
    const owner = await household(apple)
    // The thief logs in with the password and starts over, so the account key is now theirs.
    const theirs = new PasskeyAccount()
    holdPasskeys(theirs)
    const thief = await phone('james', 'James')
    await on(thief, async ({ sync, keys }) => {
      await sync.signIn('james@test', 'pw')
      await sync.replaceAccountKey(await keys.newPasskey('mine now'))
    })
    const tries = async (p: Phone) => alone(p, ({ sync }) => sync.signInWithFace().then(() => 'in', (e: Error) => e.message))
    expect(await tries(await phone('james', 'James'))).toBe('in')

    // The owner resets the password. Every way in through the thief's key stops, and stays stopped.
    await restart(owner)
    await on(owner, async ({ sync, keys }) => {
      await sync.setNewPassword('new password')
      await keys.initKeys('james')
      expect(keys.keysState().status).toBe('phone')
    })
    expect(logins()).toHaveLength(0)
    expect(await tries(await phone('james', 'James'))).toMatch(/password was changed/)
    // Starting over puts the owner's own key back.
    holdPasskeys(apple)
    await on(owner, async ({ sync, keys }) => sync.replaceAccountKey(await keys.newPasskey('james@test')))
    expect(await tries(await phone('james', 'James'))).toBe('in')
  })

  it('works again after the owner changes the password and opens their own key', async () => {
    const first = await household(new PasskeyAccount())
    await on(first, ({ sync }) => sync.setNewPassword('new password'))
    expect(vault().loginPaused).toBeUndefined()
    // Changed on a device that isn't unlocked yet: paused until it is.
    const other = await phone('james', 'James')
    await on(other, ({ sync }) => sync.setNewPassword('newer password'))
    expect(vault().loginPaused).toBe(true)
    await on(other, async ({ sync, keys }) => {
      await sync.signIn('james@test', 'pw')
      expect(await keys.restoreWithPasskey()).toBe(true)
    })
    await vi.waitFor(() => expect(vault().loginPaused).toBeUndefined())
  })

  it('a new password ends every other login and logs this device in again, or says it couldn’t', async () => {
    const p = await household(new PasskeyAccount())
    env.logins.length = 0
    expect(await on(p, ({ sync }) => sync.setNewPassword('new password'))).toEqual({ othersOut: true })
    expect(env.logins).toEqual(['new password'])
    env.logoutStatus = 500
    expect(await on(p, ({ sync }) => sync.setNewPassword('newer password'))).toEqual({ othersOut: false })
    env.logoutStatus = 204
    expect(env.logins).toEqual(['new password'])
  })

  it('ends when the account is gone, after 90 days unused, and for a token that’s a letter off', async () => {
    await household(new PasskeyAccount())
    const p = await phone('james', 'James')
    await alone(p, ({ sync }) => sync.signInWithFace())
    const { token } = JSON.parse(p.ls.getItem('hs:face')!)
    const call = async (login: string) => (await handler(new Request('https://app.test/', { method: 'POST', headers: { 'x-homestead-login': login }, body: '{}' }), { params: { action: 'vault' } })).status
    expect(await call(token)).toBe(200)
    expect(await call(`${token.slice(0, -1)}${token.endsWith('A') ? 'B' : 'A'}`)).toBe(401)
    const key = logins()[0]
    const old = JSON.parse(env.blobs.get(key)!.data)
    await env.store.setJSON(key, { ...old, at: Date.now() - 2 * 86_400_000 })
    env.gone.add('james')
    await expect(alone(p, ({ sync }) => sync.api('/api/family/vault', {}))).rejects.toMatchObject({ status: 401 })
    expect(logins()).toHaveLength(0)
    // Unused for 90 days.
    env.gone.clear()
    await env.store.setJSON(key, { ...old, at: Date.now() - 91 * 86_400_000 })
    await expect(call(token)).resolves.toBe(401)
  })

  it('goes with the account when it’s deleted, here or by the host', async () => {
    await household(new PasskeyAccount())
    const next = await phone('james', 'James')
    env.gone.add('james')
    await expect(alone(next, ({ sync }) => sync.signInWithFace())).rejects.toThrow()
    env.gone.clear()
    await alone(next, ({ sync }) => sync.signInWithFace())
    await alone(next, ({ sync }) => sync.deleteAccount())
    expect([...env.blobs.keys()].filter((k) => k.includes('james'))).toEqual([])
  })
})

describe('deleting an account', () => {
  const mine = () => [...env.blobs.keys()].filter((k) => k.includes('james'))
  const del = (p: Phone) => on(p, ({ sync }) => sync.deleteAccount())
  beforeEach(() => {
    env.deleted.length = 0
    env.deleteFails = 0
  })

  it('works before joining a household, with or without a key', async () => {
    const fresh = await phone('james', 'James')
    await on(fresh, ({ sync }) => sync.signIn('james@test', 'pw'))
    await del(fresh)
    expect(env.deleted).toEqual(['james'])
    const keyed = await phone('james', 'James')
    await setUp(keyed)
    expect(mine()).not.toEqual([])
    await del(keyed)
    expect(mine()).toEqual([])
  })

  it('leaves the household to the others, without their email', async () => {
    seedPlainHousehold()
    const p = await phone('james', 'James')
    await on(p, ({ sync }) => sync.signIn('james@test', 'pw'))
    await del(p)
    expect(family().members.map((m: { userId: string }) => m.userId)).toEqual(['kelli'])
    expect(serverText()).not.toContain('james@test')
    expect(mine()).toEqual([])
  })

  it('says so and can be tried again when the household can’t be changed', async () => {
    seedPlainHousehold()
    const p = await phone('james', 'James')
    await on(p, ({ sync }) => sync.signIn('james@test', 'pw'))
    const save = env.store.setJSON
    env.store.setJSON = (async (key: string, ...rest: unknown[]) =>
      key.startsWith('families/') ? { modified: false } : (save as (...a: unknown[]) => unknown)(key, ...rest)) as typeof save
    await expect(del(p)).rejects.toMatchObject({ status: 503 }).finally(() => (env.store.setJSON = save))
    expect(env.deleted).toEqual([])
    expect(env.blobs.has('users/james')).toBe(true)
    await del(p)
    expect(serverText()).not.toContain('james@test')
  })

  it('says so when the login can’t be deleted, and finishes if it’s already gone', async () => {
    const p = await phone('james', 'James')
    await setUp(p)
    env.deleteFails = 500
    await expect(del(p)).rejects.toMatchObject({ status: 503 })
    expect(env.blobs.has('vault/james')).toBe(true)
    env.deleteFails = 404
    await del(p)
    expect(mine()).toEqual([])
    env.deleteFails = 0
  })
})

describe('which Apple devices can use a passkey here', () => {
  it('leaves out versions that can lose the secret', async () => {
    const { tooOldForPasskeys } = await import('../src/lib/passkey')
    const ios = (v: string) => `Mozilla/5.0 (iPhone; CPU iPhone OS ${v} like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1`
    expect(tooOldForPasskeys(ios('17_6'))).toBe(true)
    expect(tooOldForPasskeys(ios('18_3'))).toBe(true)
    expect(tooOldForPasskeys(ios('18_6'))).toBe(false)
    expect(tooOldForPasskeys('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15')).toBe(true)
    expect(tooOldForPasskeys('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36')).toBe(false)
  })
})
