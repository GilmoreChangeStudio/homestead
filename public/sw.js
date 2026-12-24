// Minimal offline support: the app shell is cached, the network is preferred
// for pages, and API/weather calls always go to the network.
const CACHE = 'homestead-v2'

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(['/', '/manifest.webmanifest', '/icon.svg'])))
  self.skipWaiting()
})

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url)
  if (e.request.method !== 'GET' || url.origin !== location.origin) return
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/.netlify/')) return

  if (e.request.mode === 'navigate') {
    e.respondWith(
      fetch(e.request)
        .then((res) => {
          const copy = res.clone()
          caches.open(CACHE).then((c) => c.put('/', copy))
          return res
        })
        .catch(() => caches.match('/')),
    )
    return
  }
  // Hashed build assets never change, so cache-first is safe.
  e.respondWith(
    caches.match(e.request).then(
      (hit) =>
        hit ||
        fetch(e.request).then((res) => {
          if (res.ok && url.pathname.startsWith('/assets/')) {
            const copy = res.clone()
            caches.open(CACHE).then((c) => c.put(e.request, copy))
          }
          return res
        }),
    ),
  )
})

// ---- Locked households ------------------------------------------------------
// The server can't read a locked household, so it sends the notification
// notes sealed. They're opened here with the household keys the app keeps on
// this phone, and worded the same way as composeOpened() in
// src/shared/activity.ts (tests/notify.test.ts checks they agree).

const VERB = {
  'groceries:added': 'added to groceries',
  'groceries:got': 'picked up',
  'todos:added': 'added a to-do',
  'todos:done': 'finished',
  'meals:planned': 'planned dinner',
  'events:added': 'added to Coming up',
  'notes:added': 'left a note',
}
const EMOJI = { groceries: '🛒', todos: '✅', meals: '🍽️', events: '📅', notes: '📝' }
const clip = (s, n = 40) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s)
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1)
function list(names, max = 3) {
  const uniq = [...new Set(names.filter(Boolean))]
  if (uniq.length <= max) return uniq.length > 1 ? uniq.slice(0, -1).join(', ') + ' and ' + uniq[uniq.length - 1] : uniq[0] ?? ''
  return `${uniq.slice(0, max).join(', ')} and ${uniq.length - max} more`
}

function composeOpened(notes, more = 0) {
  // A reminder always comes on its own.
  if (notes.length === 1 && notes[0].kind === 'due') return notes[0].name ? { title: 'Reminder', body: clip(notes[0].name, 160) } : null
  const groups = new Map()
  const types = new Map()
  const who = []
  for (const n of notes) {
    const key = `${n.type}:${n.kind}`
    if (!VERB[key] || !n.name) continue
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(clip(n.name))
    types.set(key, n.type)
    who.push(n.who || 'Someone')
  }
  if (!groups.size) return null
  const people = list(who, 2)
  const keys = [...groups.keys()]
  const tail = more > 0 ? `\n…and ${more} more` : ''
  if (keys.length === 1) {
    const v = VERB[keys[0]]
    return { title: `${people} ${v === 'added a to-do' && groups.get(keys[0]).length > 1 ? 'added to-dos' : v}`, body: cap(list(groups.get(keys[0]))) + tail }
  }
  return { title: `${people} updated the household`, body: keys.map((k) => `${EMOJI[types.get(k)]} ${cap(list(groups.get(k)))}`).join('\n') + tail }
}
self.__composeOpened = composeOpened // for tests

function readRing(fid) {
  return new Promise((resolve) => {
    const req = indexedDB.open('homestead-keys', 1)
    req.onupgradeneeded = () => req.result.createObjectStore('k')
    req.onerror = () => resolve(null)
    req.onsuccess = () => {
      try {
        const get = req.result.transaction('k', 'readonly').objectStore('k').get(`ring:${fid}`)
        get.onsuccess = () => resolve(get.result || null)
        get.onerror = () => resolve(null)
      } catch {
        resolve(null)
      }
    }
  })
}

const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))

async function openNote(ring, fid, n) {
  const raw = ring && ring.keys[n.k]
  if (!raw) return null
  try {
    const key = await crypto.subtle.importKey('raw', unb64(raw), 'AES-GCM', false, ['decrypt'])
    const bytes = unb64(n.e)
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.subarray(0, 12), additionalData: new TextEncoder().encode(`note:${fid}:${n.k}`) }, key, bytes.subarray(12))
    const body = JSON.parse(new TextDecoder().decode(pt))
    return { type: n.t, kind: n.kind, name: String(body.name || ''), who: String(body.who || '') }
  } catch {
    return null
  }
}

async function openSealed(msg) {
  const ring = await readRing(msg.fid)
  const opened = (await Promise.all(msg.notes.map((n) => openNote(ring, msg.fid, n)))).filter(Boolean)
  return composeOpened(opened, msg.more || 0)
}
self.__openSealed = openSealed // for tests

// Notifications from the household (see netlify/lib/push.ts).
self.addEventListener('push', (e) => {
  let msg = { title: 'The Homestead', body: 'Something changed in your household.', url: '/' }
  try {
    msg = { ...msg, ...e.data.json() }
  } catch {
    /* plain or empty payload */
  }
  const show = async () => {
    // iPhones require a notification for every push, so if the notes can't be opened the plain words above are shown.
    if (msg.fid && Array.isArray(msg.notes)) {
      const words = await openSealed(msg).catch(() => null)
      if (words) msg = { ...msg, ...words }
    }
    await self.registration.showNotification(msg.title, {
      body: msg.body,
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      tag: msg.tag || 'household',
      renotify: true,
      data: { url: msg.url },
    })
  }
  e.waitUntil(show())
})

self.addEventListener('notificationclick', (e) => {
  e.notification.close()
  const url = (e.notification.data && e.notification.data.url) || '/'
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      const open = list.find((c) => new URL(c.url).origin === location.origin)
      if (open) return open.focus()
      return self.clients.openWindow(url)
    }),
  )
})
