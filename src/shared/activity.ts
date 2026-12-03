import { canSeeItem, visibleCollections } from './access.ts'
import type { Base, CollectionName, FamilyDoc, Grocery, HomeEvent, HouseholdData, Member, Note, PlanDay, Todo } from './model.ts'

// What other people in the household changed, turned into one short summary.
// The server uses it for push notifications; the app uses it for the
// "Since you last looked" card.

export type ActivityKind = 'added' | 'got' | 'done' | 'planned'
export type NotifyType = 'groceries' | 'todos' | 'meals' | 'events' | 'notes'

export interface ActivityEntry {
  c: CollectionName
  id: string
  kind: ActivityKind
  by: string // userId
  at: number
}

export type NotifyPrefs = Record<NotifyType, boolean>

export const NOTIFY_TYPES: { id: NotifyType; label: string; hint: string }[] = [
  { id: 'groceries', label: 'Groceries', hint: 'Added to the list or picked up' },
  { id: 'todos', label: 'To-dos', hint: 'New ones, and ones checked off' },
  { id: 'meals', label: 'Dinner plan', hint: 'A dinner planned or changed' },
  { id: 'events', label: 'Coming up', hint: 'New appointments, meetings and trips' },
  { id: 'notes', label: 'Notes', hint: 'New notes' },
]

export const defaultPrefs = (): NotifyPrefs => ({ groceries: true, todos: true, meals: true, events: true, notes: true })

const TYPE_OF: Partial<Record<CollectionName, NotifyType>> = {
  groceries: 'groceries',
  todos: 'todos',
  plan: 'meals',
  events: 'events',
  notes: 'notes',
}

const onList = (g?: Grocery) => !!g && !g.deleted && !g.checked && !g.stocked

/** Work out what an accepted set of changes means, comparing with the household before it. */
export function activityFrom(before: HouseholdData, accepted: Partial<HouseholdData>, by: string, now = Date.now()): ActivityEntry[] {
  const out: ActivityEntry[] = []
  const push = (c: CollectionName, id: string, kind: ActivityKind) => out.push({ c, id, kind, by, at: now })
  for (const c of Object.keys(TYPE_OF) as CollectionName[]) {
    const incoming = accepted[c] as Record<string, Base> | undefined
    if (!incoming) continue
    for (const [id, item] of Object.entries(incoming)) {
      const prev = (before[c] as Record<string, Base>)[id]
      if (prev && prev.updatedAt >= item.updatedAt) continue // nothing new
      if (item.deleted) continue
      if (c === 'groceries') {
        const g = item as Grocery
        const p = prev as Grocery | undefined
        if (onList(g) && !onList(p)) push(c, id, 'added')
        else if (g.checked && p && onList(p)) push(c, id, 'got')
      } else if (c === 'todos') {
        const t = item as Todo
        const p = prev as Todo | undefined
        if (!p || p.deleted) push(c, id, 'added')
        else if ((t.done && !p.done) || (t.doneAt && t.doneAt !== p.doneAt)) push(c, id, 'done')
      } else if (c === 'plan') {
        const d = item as PlanDay
        const p = prev as PlanDay | undefined
        if ((d.mealId || d.text) && (d.mealId !== p?.mealId || d.text !== p?.text || p?.deleted)) push(c, id, 'planned')
      } else if (!prev || prev.deleted) {
        push(c, id, 'added')
      }
    }
  }
  return out.slice(0, 60)
}

const WEEKDAY = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const dayName = (ymd: string, today: string) => {
  if (ymd === today) return 'tonight'
  const [y, m, d] = ymd.split('-').map(Number)
  return WEEKDAY[new Date(y, m - 1, d).getDay()]
}

const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const shortDate = (ymd: string) => {
  const [, m, d] = ymd.split('-').map(Number)
  return `${MONTH[m - 1]} ${d}`
}

const clip = (s: string, n = 40) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s)

function list(names: string[], max = 3) {
  const uniq = [...new Set(names.filter(Boolean))]
  if (uniq.length <= max) return uniq.length > 1 ? uniq.slice(0, -1).join(', ') + ' and ' + uniq[uniq.length - 1] : uniq[0] ?? ''
  return `${uniq.slice(0, max).join(', ')} and ${uniq.length - max} more`
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

export interface Summary {
  title: string
  body: string
  lines: { type: NotifyType; text: string }[]
  by: string[]
  who: string // "Alex" or "Alex and Sam"
}

/**
 * One summary for `recipient`, using only what they may see, never their own
 * changes, and only the kinds of change they asked to hear about.
 */
export function summarize(
  entries: ActivityEntry[],
  doc: Pick<FamilyDoc, 'members' | 'meals'> & Partial<HouseholdData>,
  recipient: Member,
  prefs: NotifyPrefs = defaultPrefs(),
  today = '',
): Summary | null {
  // Latest entry per item wins (added then checked off = got).
  const latest = new Map<string, ActivityEntry>()
  for (const e of entries) if (e.by !== recipient.userId) latest.set(`${e.c}:${e.id}`, e)

  const groups = new Map<string, { type: NotifyType; names: string[] }>()
  const by = new Set<string>()
  const item = (e: ActivityEntry) => (doc[e.c] as Record<string, Base> | undefined)?.[e.id]
  const order: string[] = []
  const cols = visibleCollections(recipient)

  for (const e of latest.values()) {
    const type = TYPE_OF[e.c]
    if (!type || !prefs[type]) continue
    const it = item(e)
    if (!it || it.deleted || !cols.has(e.c) || !canSeeItem(recipient, e.c, it)) continue
    let name = ''
    if (e.c === 'groceries') name = (it as Grocery).name
    else if (e.c === 'todos') name = (it as Todo).title
    else if (e.c === 'events') {
      const ev = it as HomeEvent
      name = `${ev.title}, ${shortDate(ev.date)}`
    } else if (e.c === 'notes') name = `“${clip((it as Note).text.split('\n')[0], 50)}”`
    else if (e.c === 'plan') {
      const d = it as PlanDay
      const meal = d.mealId ? doc.meals[d.mealId] : undefined
      const what = meal && !meal.deleted ? meal.name : d.text || ''
      if (!what) continue
      name = `${what} ${dayName(e.id, today) === 'tonight' ? 'tonight' : 'on ' + dayName(e.id, today)}`
    }
    if (!name) continue
    const key = `${type}:${e.kind}`
    if (!groups.has(key)) {
      groups.set(key, { type, names: [] })
      order.push(key)
    }
    groups.get(key)!.names.push(clip(name))
    by.add(e.by)
  }
  if (!groups.size) return null

  const verb: Record<string, string> = {
    'groceries:added': 'added to groceries',
    'groceries:got': 'picked up',
    'todos:added': 'added a to-do',
    'todos:done': 'finished',
    'meals:planned': 'planned dinner',
    'events:added': 'added to Coming up',
    'notes:added': 'left a note',
  }
  const emoji: Record<NotifyType, string> = { groceries: '🛒', todos: '✅', meals: '🍽️', events: '📅', notes: '📝' }

  const lines = order.map((key) => {
    const g = groups.get(key)!
    return { type: g.type, key, text: list(g.names) }
  })
  const names = [...by].map((id) => doc.members.find((m) => m.userId === id)?.name.split(' ')[0] || 'Someone')
  const who = list(names, 2)

  let title: string
  let body: string
  if (lines.length === 1) {
    const v = verb[lines[0].key]
    title = `${who} ${v === 'added a to-do' && groups.get(lines[0].key)!.names.length > 1 ? 'added to-dos' : v}`
    body = cap(lines[0].text)
  } else {
    title = `${who} updated the household`
    body = lines.map((l) => `${emoji[l.type]} ${cap(l.text)}`).join('\n')
  }
  return { title, body, lines: lines.map(({ type, key, text }) => ({ type, text: `${cap(verb[key])}: ${text}` })), by: [...by], who }
}
