import { useSyncExternalStore } from 'react'
import type { HomeEvent } from '../shared/model'
import { b64url } from './crypto'
import { store } from './store'

// Connected calendars (Google, Outlook), read-only.
//
// Everything here happens on this phone. The phone signs in to Google or
// Microsoft directly, keeps the sign-in pass in this phone's storage only, and
// reads events straight from their servers. Events then go into "Coming up" like
// any other item, so they're locked with the household's keys before they're
// synced. Our server never sees the sign-in pass or the calendar.

export type Provider = 'google' | 'microsoft'

export const PROVIDERS: { id: Provider; name: string; app: string }[] = [
  { id: 'google', name: 'Google Calendar', app: 'Google' },
  { id: 'microsoft', name: 'Outlook Calendar', app: 'Outlook' },
]
export const providerName = (p: Provider) => PROVIDERS.find((x) => x.id === p)!.name

// Client IDs are public (they identify the app, they're not secrets).
const CLIENT_ID: Record<Provider, string> = {
  google: import.meta.env.VITE_GOOGLE_CLIENT_ID ?? '',
  microsoft: import.meta.env.VITE_MS_CLIENT_ID ?? '',
}
export const isConfigured = (p: Provider) => !!CLIENT_ID[p]

const GOOGLE_SCOPE = 'https://www.googleapis.com/auth/calendar.readonly'
const MS_SCOPE = 'offline_access Calendars.Read'
const MS_BASE = 'https://login.microsoftonline.com/common/oauth2/v2.0'

/** How far ahead we bring events in, and the most we keep per calendar account. */
export const DAYS_AHEAD = 60
const MAX_EVENTS = 200

export interface CalChoice {
  id: string
  name: string
  color?: string
  primary?: boolean
  on: boolean
}

export interface Connection {
  provider: Provider
  account?: string
  token?: string
  expires?: number
  refresh?: string // Microsoft only: lets this phone stay connected for about a day without asking
  calendars: CalChoice[]
  /** Only the person who connected it sees the events. Off means the household sees them. */
  justMe?: boolean
  lastSync?: number
  needsSignIn?: boolean
  error?: string
}

type Saved = Partial<Record<Provider, Connection>>

const keyFor = (userId: string) => `homestead:calendars:${userId}`
const FLOW = 'hs:cal-flow'
export const OPEN_AFTER_CONNECT = 'hs:cal-open'

// ---- Saved connections (this phone only) ---------------------------------

let userId: string | undefined
let saved: Saved = {}
const listeners = new Set<() => void>()

function load(id: string): Saved {
  try {
    return JSON.parse(localStorage.getItem(keyFor(id)) ?? '{}') as Saved
  } catch {
    return {}
  }
}

function save(next: Saved) {
  saved = next
  if (userId)
    try {
      localStorage.setItem(keyFor(userId), JSON.stringify(saved))
    } catch {
      /* storage full or private mode */
    }
  listeners.forEach((l) => l())
}

function patch(p: Provider, change: Partial<Connection>) {
  const cur = saved[p]
  if (!cur) return
  save({ ...saved, [p]: { ...cur, ...change } })
}

/** Point the calendars at whoever is signed in on this phone. */
export function setCalendarUser(id: string | undefined) {
  if (id !== userId) {
    userId = id
    saved = id ? load(id) : {}
  }
}

export const useConnections = () =>
  useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => saved,
  )

/** Signing out: forget every calendar sign-in on this phone. */
export function forgetCalendars() {
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i)
      if (k?.startsWith('homestead:calendars:')) localStorage.removeItem(k)
    }
  } catch {
    /* ignore */
  }
  saved = {}
  userId = undefined
  listeners.forEach((l) => l())
}

// ---- Signing in ------------------------------------------------------------

const redirectUri = () => `${location.origin}/`
const randomString = (n = 32) => b64url(crypto.getRandomValues(new Uint8Array(n)))

async function challengeFor(verifier: string) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  return b64url(new Uint8Array(hash))
}

/** Leave for Google or Microsoft's sign-in page. They send the person back here. */
export async function connect(p: Provider, opts: { account?: string } = {}) {
  if (!userId) throw new Error('Sign in first')
  const state = `cal.${randomString(16)}`
  const flow: { state: string; provider: Provider; userId: string; verifier?: string } = { state, provider: p, userId }
  let url: URL
  if (p === 'google') {
    url = new URL('https://accounts.google.com/o/oauth2/v2/auth')
    url.search = new URLSearchParams({
      client_id: CLIENT_ID.google,
      redirect_uri: redirectUri(),
      response_type: 'token',
      scope: GOOGLE_SCOPE,
      include_granted_scopes: 'true',
      state,
      ...(opts.account ? { login_hint: opts.account } : { prompt: 'select_account consent' }),
    }).toString()
  } else {
    flow.verifier = randomString(48)
    url = new URL(`${MS_BASE}/authorize`)
    url.search = new URLSearchParams({
      client_id: CLIENT_ID.microsoft,
      redirect_uri: redirectUri(),
      response_type: 'code',
      // Back in the part of the address after #, which browsers never send to our server.
      response_mode: 'fragment',
      scope: MS_SCOPE,
      state,
      code_challenge: await challengeFor(flow.verifier),
      code_challenge_method: 'S256',
      ...(opts.account ? { login_hint: opts.account } : { prompt: 'select_account' }),
    }).toString()
  }
  sessionStorage.setItem(FLOW, JSON.stringify(flow))
  location.assign(url.toString())
}

/**
 * Coming back from a sign-in page. Runs before the app draws, and tidies the
 * address so the sign-in pass doesn't linger in it.
 */
export async function finishConnect(): Promise<void> {
  const hash = new URLSearchParams(location.hash.slice(1))
  const state = hash.get('state')
  if (!state?.startsWith('cal.')) return
  history.replaceState(null, '', location.pathname)
  let flow: { state: string; provider: Provider; userId: string; verifier?: string } | null = null
  try {
    flow = JSON.parse(sessionStorage.getItem(FLOW) ?? 'null')
  } catch {
    /* ignore */
  }
  sessionStorage.removeItem(FLOW)
  sessionStorage.setItem(OPEN_AFTER_CONNECT, '1')
  if (!flow || flow.state !== state) return
  setCalendarUser(flow.userId)
  const p = flow.provider
  const base: Connection = saved[p] ?? { provider: p, calendars: [] }
  if (hash.get('error')) {
    // They said no, or closed the page. Keep whatever was there before.
    if (saved[p]) patch(p, { error: hash.get('error') === 'access_denied' ? 'You didn’t allow access.' : 'Sign-in didn’t finish.' })
    return
  }
  try {
    let token: Pick<Connection, 'token' | 'expires' | 'refresh'>
    if (p === 'google') {
      const t = hash.get('access_token')
      if (!t) return
      // Google lets the person untick calendar access on its consent page.
      if (!(hash.get('scope') ?? '').includes(GOOGLE_SCOPE)) {
        save({ ...saved, google: { ...base, error: 'Calendar access wasn’t ticked on Google’s page. Try again and tick it.' } })
        return
      }
      token = { token: t, expires: Date.now() + Number(hash.get('expires_in') ?? 3600) * 1000 }
    } else {
      const code = hash.get('code')
      if (!code || !flow.verifier) return
      token = await msToken({ grant_type: 'authorization_code', code, code_verifier: flow.verifier })
    }
    save({ ...saved, [p]: { ...base, ...token, needsSignIn: false, error: undefined } })
    await refreshCalendarList(p)
  } catch (e) {
    save({ ...saved, [p]: { ...base, error: (e as Error).message || 'Couldn’t connect.' } })
  }
}

async function msToken(params: Record<string, string>): Promise<Pick<Connection, 'token' | 'expires' | 'refresh'>> {
  const res = await fetch(`${MS_BASE}/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: CLIENT_ID.microsoft, redirect_uri: redirectUri(), scope: MS_SCOPE, ...params }),
  })
  const body = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; refresh_token?: string }
  if (!res.ok || !body.access_token) throw new Error('Microsoft didn’t accept the sign-in.')
  return { token: body.access_token, expires: Date.now() + (body.expires_in ?? 3600) * 1000, refresh: body.refresh_token }
}

class NeedsSignIn extends Error {}

/** A working sign-in pass, renewing Outlook's quietly when it can. */
async function tokenFor(p: Provider): Promise<string> {
  const c = saved[p]
  if (!c?.token) throw new NeedsSignIn()
  if (c.expires && c.expires - 60_000 > Date.now()) return c.token
  if (p === 'microsoft' && c.refresh) {
    try {
      const t = await msToken({ grant_type: 'refresh_token', refresh_token: c.refresh })
      patch(p, t)
      return t.token!
    } catch {
      /* fall through: ask again */
    }
  }
  throw new NeedsSignIn()
}

async function getJson<T>(p: Provider, url: string, headers: Record<string, string> = {}): Promise<T> {
  const res = await fetch(url, { headers: { Authorization: `Bearer ${await tokenFor(p)}`, ...headers } })
  if (res.status === 401) throw new NeedsSignIn()
  if (!res.ok) throw new Error(`${providerName(p)} said no (${res.status}).`)
  return res.json() as Promise<T>
}

// ---- Calendars and events --------------------------------------------------

export async function refreshCalendarList(p: Provider) {
  const c = saved[p]
  if (!c) return
  const was = new Map(c.calendars.map((x) => [x.id, x.on]))
  let list: Omit<CalChoice, 'on'>[]
  let account: string | undefined
  if (p === 'google') {
    const r = await getJson<{ items?: { id: string; summary: string; summaryOverride?: string; backgroundColor?: string; primary?: boolean; hidden?: boolean }[] }>(
      p,
      'https://www.googleapis.com/calendar/v3/users/me/calendarList?minAccessRole=reader',
    )
    list = (r.items ?? []).filter((x) => !x.hidden).map((x) => ({ id: x.id, name: x.summaryOverride || x.summary, color: x.backgroundColor, primary: x.primary }))
    account = r.items?.find((x) => x.primary)?.id
  } else {
    const r = await getJson<{ value?: { id: string; name: string; hexColor?: string; isDefaultCalendar?: boolean; owner?: { address?: string } }[] }>(
      p,
      'https://graph.microsoft.com/v1.0/me/calendars?$select=id,name,hexColor,isDefaultCalendar,owner',
    )
    list = (r.value ?? []).map((x) => ({ id: x.id, name: x.name, color: x.hexColor || undefined, primary: x.isDefaultCalendar }))
    account = r.value?.find((x) => x.isDefaultCalendar)?.owner?.address
  }
  // New connections start with just the main calendar on. People turn others on themselves.
  const calendars = list
    .sort((a, b) => Number(!!b.primary) - Number(!!a.primary) || a.name.localeCompare(b.name))
    .map((x) => ({ ...x, on: was.get(x.id) ?? (c.calendars.length === 0 && !!x.primary) }))
  patch(p, { calendars, account: account ?? c.account })
}

const pad = (n: number) => String(n).padStart(2, '0')
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const hm = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`
const dayBefore = (s: string) => {
  const d = new Date(`${s}T12:00:00`)
  d.setDate(d.getDate() - 1)
  return ymd(d)
}

interface Found {
  key: string // calendar + event, hashed into the item's id
  title: string
  date: string
  endDate?: string
  time?: string
}

/** Turn a start and end into our date, end date and time. All-day ends are the day after, so step back one. */
function when(start: { date?: string; dateTime?: string }, end: { date?: string; dateTime?: string }, allDay: boolean): Pick<Found, 'date' | 'endDate' | 'time'> | null {
  if (allDay) {
    const s = (start.date ?? start.dateTime ?? '').slice(0, 10)
    const e = end.date ?? end.dateTime?.slice(0, 10)
    if (!s) return null
    const last = e ? dayBefore(e) : s
    return { date: s, endDate: last > s ? last : undefined }
  }
  if (!start.dateTime) return null
  const s = new Date(start.dateTime)
  const e = end.dateTime ? new Date(end.dateTime) : s
  if (isNaN(s.getTime())) return null
  const lastDay = ymd(new Date(e.getTime() - 1))
  return { date: ymd(s), time: hm(s), endDate: lastDay > ymd(s) ? lastDay : undefined }
}

async function fetchGoogle(cal: CalChoice, from: Date, to: Date): Promise<Found[]> {
  type GEvent = {
    id: string
    status?: string
    summary?: string
    start: { date?: string; dateTime?: string }
    end: { date?: string; dateTime?: string }
    attendees?: { self?: boolean; responseStatus?: string }[]
  }
  const url = new URL(`https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(cal.id)}/events`)
  url.search = new URLSearchParams({
    timeMin: from.toISOString(),
    timeMax: to.toISOString(),
    singleEvents: 'true',
    orderBy: 'startTime',
    maxResults: String(MAX_EVENTS),
    fields: 'items(id,status,summary,start,end,attendees(self,responseStatus))',
  }).toString()
  const r = await getJson<{ items?: GEvent[] }>('google', url.toString())
  const out: Found[] = []
  for (const e of r.items ?? []) {
    if (e.status === 'cancelled') continue
    if (e.attendees?.some((a) => a.self && a.responseStatus === 'declined')) continue
    const w = when(e.start, e.end, !!e.start.date)
    if (w) out.push({ key: `${cal.id}/${e.id}`, title: e.summary?.trim() || 'Busy', ...w })
  }
  return out
}

async function fetchMicrosoft(cal: CalChoice, from: Date, to: Date): Promise<Found[]> {
  type MEvent = {
    id: string
    subject?: string
    isAllDay?: boolean
    isCancelled?: boolean
    showAs?: string
    responseStatus?: { response?: string }
    start: { dateTime: string }
    end: { dateTime: string }
  }
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone
  const url = new URL(`https://graph.microsoft.com/v1.0/me/calendars/${encodeURIComponent(cal.id)}/calendarView`)
  url.search = new URLSearchParams({
    startDateTime: from.toISOString(),
    endDateTime: to.toISOString(),
    $select: 'id,subject,isAllDay,isCancelled,responseStatus,start,end',
    $orderby: 'start/dateTime',
    $top: String(MAX_EVENTS),
  }).toString()
  // Ask for times in this phone's time zone, so "9:00" means 9:00 here.
  const r = await getJson<{ value?: MEvent[] }>('microsoft', url.toString(), { Prefer: `outlook.timezone="${tz}"` })
  const out: Found[] = []
  for (const e of r.value ?? []) {
    if (e.isCancelled || e.responseStatus?.response === 'declined') continue
    // Times come back in this phone's zone, without an offset: read them as local.
    const local = (s: string) => s.replace(/\.\d+$/, '')
    const w = e.isAllDay
      ? when({ date: e.start.dateTime.slice(0, 10) }, { date: e.end.dateTime.slice(0, 10) }, true)
      : when({ dateTime: local(e.start.dateTime) }, { dateTime: local(e.end.dateTime) }, false)
    if (w) out.push({ key: `${cal.id}/${e.id}`, title: e.subject?.trim() || 'Busy', ...w })
  }
  return out
}

/** The item id is a hash, so even the id our server sees says nothing about the calendar. */
async function idFor(p: Provider, key: string) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${userId}|${p}|${key}`))
  return `cal-${p[0]}-${b64url(new Uint8Array(hash)).slice(0, 27)}`
}

const mineFrom = (p: Provider) => (e: HomeEvent) => !e.deleted && e.cal?.p === p && e.cal.by === userId

let running: Promise<void> | null = null

/** Bring each connected calendar's next few weeks into Coming up. */
export function syncCalendars(opts: { force?: boolean } = {}): Promise<void> {
  if (running) return running
  running = (async () => {
    for (const p of Object.keys(saved) as Provider[]) {
      const c = saved[p]
      if (!c || !userId) continue
      if (!opts.force && c.lastSync && Date.now() - c.lastSync < 15 * 60_000) continue
      try {
        await syncOne(p)
        patch(p, { lastSync: Date.now(), needsSignIn: false, error: undefined })
      } catch (e) {
        if (e instanceof NeedsSignIn) patch(p, { needsSignIn: true })
        else patch(p, { error: navigator.onLine ? (e as Error).message : 'Offline. We’ll try again.' })
      }
    }
  })().finally(() => (running = null))
  return running
}

async function syncOne(p: Provider) {
  const c = saved[p]!
  const from = new Date()
  from.setHours(0, 0, 0, 0)
  const to = new Date(from)
  to.setDate(to.getDate() + DAYS_AHEAD)
  const found: Found[] = []
  for (const cal of c.calendars.filter((x) => x.on)) {
    found.push(...(await (p === 'google' ? fetchGoogle(cal, from, to) : fetchMicrosoft(cal, from, to))))
  }
  found.sort((a, b) => a.date.localeCompare(b.date))
  const events = store.get().events
  const keep = new Set<string>()
  for (const f of found.slice(0, MAX_EVENTS)) {
    const id = await idFor(p, f.key)
    keep.add(id)
    const rec = {
      title: f.title.slice(0, 80),
      date: f.date,
      endDate: f.endDate,
      time: f.time,
      ownerOnly: c.justMe ? userId : undefined,
    }
    const cur = events[id]
    if (cur && !cur.deleted && cur.title === rec.title && cur.date === rec.date && cur.endDate === rec.endDate && cur.time === rec.time && cur.ownerOnly === rec.ownerOnly)
      continue
    store.upsert('events', { ...rec, id, kind: 'other', cal: { p, by: userId! }, updatedAt: cur?.updatedAt ?? 0 })
  }
  // Gone from the calendar (moved, cancelled, its calendar turned off, or over): take it out of Coming up too.
  for (const e of Object.values(events).filter(mineFrom(p))) {
    if (!keep.has(e.id)) store.remove('events', e.id)
  }
}

/** Turn one calendar on or off, or share the whole account with the household or keep it to yourself. */
export function setCalendarOn(p: Provider, id: string, on: boolean) {
  const c = saved[p]
  if (!c) return
  patch(p, { calendars: c.calendars.map((x) => (x.id === id ? { ...x, on } : x)) })
  void syncCalendars({ force: true })
}

export function setJustMe(p: Provider, justMe: boolean) {
  patch(p, { justMe })
  void syncCalendars({ force: true })
}

/** Stop bringing this account in, and take its events back out of Coming up. */
export function disconnect(p: Provider) {
  for (const e of Object.values(store.get().events).filter(mineFrom(p))) store.remove('events', e.id)
  const next = { ...saved }
  delete next[p]
  save(next)
}
