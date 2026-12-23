import { IDBFactory } from 'fake-indexeddb'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mealFits } from '../src/lib/meals'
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
  return { blobs, store, user: null as null | { id: string; email: string; name: string } }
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
  login: async () => env.user,
  logout: async () => undefined,
  refreshSession: async () => null,
  handleAuthCallback: async () => null,
  getSettings: async () => ({}),
  onAuthChange: () => () => undefined,
  updateUser: async () => env.user,
  admin: { deleteUser: async () => undefined },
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
  const m = path.match(/^\/api\/family\/([\w-]+)$/)
  const headers = new Headers(init?.headers)
  if (active?.oldClient) headers.delete('x-homestead-client')
  const req = new Request(`https://app.test${path}`, { ...init, headers })
  return handler(req, { params: m ? { action: m[1] } : {} })
}) as typeof fetch
Object.defineProperty(globalThis, 'navigator', { value: { onLine: true, language: 'en-US' }, configurable: true })
;(globalThis as Record<string, unknown>).location = { reload: () => undefined }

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

beforeEach(async () => {
  env.blobs.clear()
  vi.resetModules()
  handler = (await import('../netlify/functions/api.mts')).default as never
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
