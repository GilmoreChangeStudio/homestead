import { describe, expect, it } from 'vitest'
import { guessAisle } from '../src/lib/aisles'
import { headsUp, outfitFor, summarize, type DayConditions } from '../src/lib/outfit'
import type { Hour } from '../src/lib/weather'
import { mergeHousehold, pruneTombstones, sanitizeIncoming, emptyCollections, defaultSettings } from '../src/shared/model'

const day = (f: (h: number) => Partial<Hour>): Hour[] =>
  Array.from({ length: 24 }, (_, h) => ({ time: `2026-12-03T${String(h).padStart(2, '0')}:00`, hour: h, temp: 50, feels: 50, precipProb: 0, code: 0, uv: 0, wind: 5, ...f(h) }))

const cond = (o: Partial<DayConditions>): DayConditions => ({ morningFeels: 50, afternoonFeels: 55, rainChance: 0, snow: false, uvMax: 0, windMax: 5, ...o })
const kid = { name: 'Mia', ageGroup: 'kid' as const, runsCold: false }

describe('outfit', () => {
  it('cold morning means a winter coat', () => {
    expect(outfitFor(kid, cond({ morningFeels: 28, afternoonFeels: 34 })).headline).toBe('Winter coat day')
  })
  it('runs-cold and babies get warmer picks', () => {
    expect(outfitFor({ ...kid, runsCold: true }, cond({ morningFeels: 52 })).headline).toBe('Warm jacket')
    expect(outfitFor({ ...kid, ageGroup: 'baby' }, cond({ morningFeels: 55 })).headline).toBe('Warm jacket')
  })
  it('big warm-up suggests layers', () => {
    const o = outfitFor(kid, cond({ morningFeels: 45, afternoonFeels: 68 }))
    expect(o.headline).toBe('Layers')
    expect(o.tips[0]).toMatch(/warms up 23°/)
  })
  it('rain adds rain gear', () => {
    const o = outfitFor(kid, cond({ rainChance: 70, rainStartHour: 15 }))
    expect(o.items.some((i) => /Rain/.test(i.label))).toBe(true)
    expect(o.tips.join(' ')).toMatch(/3 PM/)
  })
  it('summarize picks the school-day windows', () => {
    const c = summarize(day((h) => ({ feels: h < 10 ? 40 : 60, precipProb: h === 15 ? 60 : 0 })))!
    expect(c.morningFeels).toBe(40)
    expect(c.afternoonFeels).toBe(60)
    expect(c.rainStartHour).toBe(15)
    expect(headsUp(c, [])!.text).toMatch(/around pickup/)
  })
})

describe('aisles', () => {
  it('categorizes common items', () => {
    expect(guessAisle('2% milk')).toBe('Dairy & eggs')
    expect(guessAisle('Peanut butter')).toBe('Pantry')
    expect(guessAisle('bananas')).toBe('Produce')
    expect(guessAisle('diapers size 4')).toBe('Baby & kids')
    expect(guessAisle('mystery thing')).toBe('Other')
  })
})

describe('merge', () => {
  const base = () => ({ ...emptyCollections(), settings: defaultSettings() })
  it('keeps the newer edit per item and both sides’ new items', () => {
    const a = base()
    a.todos = { x: { id: 'x', updatedAt: 1, title: 'old', done: false }, y: { id: 'y', updatedAt: 1, title: 'y', done: false } }
    const m = mergeHousehold(a, { todos: { x: { id: 'x', updatedAt: 5, title: 'new', done: true }, z: { id: 'z', updatedAt: 2, title: 'z', done: false } } })
    expect(m.todos.x.title).toBe('new')
    expect(Object.keys(m.todos).sort()).toEqual(['x', 'y', 'z'])
    const stale = mergeHousehold(m, { todos: { x: { id: 'x', updatedAt: 3, title: 'stale', done: false } } })
    expect(stale.todos.x.title).toBe('new')
  })
  it('prunes old deletes only', () => {
    const a = base()
    a.notes = { old: { id: 'old', updatedAt: 0, deleted: true, text: '', createdAt: 0 }, fresh: { id: 'fresh', updatedAt: Date.now(), deleted: true, text: '', createdAt: 0 } }
    expect(Object.keys(pruneTombstones(a).notes)).toEqual(['fresh'])
  })
  it('sanitizes junk input', () => {
    const s = sanitizeIncoming({ todos: { a: { id: 'b', updatedAt: 1 }, c: { id: 'c', updatedAt: 'x' }, d: { id: 'd', updatedAt: 2 } }, evil: {} })
    expect(Object.keys(s.todos!)).toEqual(['d'])
    expect('evil' in s).toBe(false)
  })
})

import { completion, nextDue, phaseAt } from '../src/lib/day'
describe('day rhythm', () => {
  const sched = { enabled: true, days: [1, 2, 3, 4, 5], dropoff: '08:00', pickup: '15:00' }
  const at = (d: string, hm: string) => new Date(`${d}T${hm}:00`)
  it('follows drop-off and pickup on school days', () => {
    expect(phaseAt(at('2026-12-03', '07:00'), sched)).toBe('morning')
    expect(phaseAt(at('2026-12-03', '11:00'), sched)).toBe('midday')
    expect(phaseAt(at('2026-12-03', '14:30'), sched)).toBe('pickup')
    expect(phaseAt(at('2026-12-03', '19:00'), sched)).toBe('evening')
  })
  it('has no pickup on weekends or days off', () => {
    expect(phaseAt(at('2026-12-05', '14:30'), sched)).toBe('midday')
    expect(phaseAt(at('2026-12-03', '14:30'), { ...sched, offDates: ['2026-12-03'] })).toBe('midday')
  })
})
describe('recurring', () => {
  it('rolls forward', () => {
    expect(nextDue('2026-12-03', 'weekly', '2026-12-03')).toBe('2026-12-10')
    expect(nextDue('2026-12-04', 'weekdays', '2026-12-04')).toBe('2026-12-07')
    expect(nextDue('2026-01-31', 'monthly', '2026-01-31')).toBe('2026-02-28')
    expect(nextDue('2026-11-01', 'weekly', '2026-12-03')).toBe('2026-12-06')
  })
  it('checking a repeating to-do moves it instead of finishing it', () => {
    const c = completion({ id: 'a', updatedAt: 1, title: 'Trash', done: false, due: '2026-12-01', repeat: 'weekly' }, '2026-12-03')
    expect(c.done).toBeUndefined()
    expect(c.due).toBe('2026-12-10')
  })
})
