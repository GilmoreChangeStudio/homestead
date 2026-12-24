import { remindTimes } from '../src/lib/remind'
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
  it('heads-up for tomorrow says tomorrow, not today', () => {
    const snow = headsUp(cond({ snow: true }), [], 'tomorrow')!.text
    expect(snow).toMatch(/^Snow tomorrow\./)
    expect(snow).not.toMatch(/today/)
    expect(headsUp(cond({ snow: true }), [])!.text).toMatch(/^Snow today\./)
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

import { breakOn, completion, isFirstDayBack, isSchoolDay, nextDue, nextSchoolDay, partOfDay, phaseAt, withBreak, withoutBreak } from '../src/lib/day'
import { breakIdOf, onDay, withBreaks } from '../src/lib/events'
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
  it('treats a school break as days off, first and last day included', () => {
    const winter = { id: 'w', name: 'Winter break', from: '2026-12-23', to: '2027-01-03' }
    const s = withBreak(sched, winter, '2026-12-23')
    for (const d of ['2026-12-23', '2026-12-30', '2027-01-01']) expect(isSchoolDay(s, at(d, '09:00')), d).toBe(false)
    expect(isSchoolDay(s, at('2026-12-22', '09:00'))).toBe(true)
    expect(isSchoolDay(s, at('2027-01-04', '09:00'))).toBe(true)
    expect(phaseAt(at('2026-12-30', '14:30'), s)).toBe('midday')
    expect(nextSchoolDay(s, winter.to)).toBe('2027-01-04')
    expect(breakOn({ ...s, enabled: false }, '2026-12-30')).toBeUndefined()
  })
  it('knows the first day back, even with a weekend after the break', () => {
    const s = withBreak(sched, { id: 'w', name: 'Winter break', from: '2026-12-23', to: '2027-01-01' }, '2026-12-23')
    expect(isFirstDayBack(s, at('2027-01-04', '09:00'))).toBe(true)
    expect(isFirstDayBack(s, at('2027-01-05', '09:00'))).toBe(false)
    expect(isFirstDayBack(s, at('2027-01-11', '09:00'))).toBe(false)
    expect(isFirstDayBack(s, at('2026-12-30', '09:00'))).toBe(false)
  })
  it('changes a break in place, drops long-gone ones, and keeps the rest of the schedule', () => {
    const old = { id: 'o', name: 'Old', from: '2026-10-01', to: '2026-10-05' }
    const w = { id: 'w', name: 'Winter break', from: '2026-12-23', to: '2027-01-01' }
    const s = withBreak({ ...sched, offDates: ['2026-12-01'], breaks: [old, w] }, { ...w, to: '2027-01-05' }, '2026-12-23')
    expect(s.breaks).toEqual([{ ...w, to: '2027-01-05' }])
    expect(s.offDates).toEqual(['2026-12-01'])
    expect(withoutBreak(s, 'w').breaks).toEqual([])
  })
  it('shows breaks on the calendar without touching saved items', () => {
    const s = withBreak(sched, { id: 'w', name: 'Winter break', from: '2026-12-23', to: '2027-01-01' }, '2026-12-23')
    const all = Object.values(withBreaks({}, s))
    expect(onDay(all, '2027-01-01').map((e) => e.title)).toEqual(['Winter break'])
    expect(breakIdOf(all[0])).toBe('w')
    expect(withBreaks({}, { ...s, enabled: false })).toEqual({})
  })
  it('never says afternoon before noon, or morning after it', () => {
    for (const day of ['2026-12-03', '2026-12-05'])
      for (const s of [sched, { ...sched, pickup: '11:30' }, { ...sched, dropoff: '12:30' }])
        for (let m = 180; m < 17 * 60; m += 15) {
          const hm = `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
          expect(partOfDay(at(day, hm), s), `${day} ${hm}`).toBe(m < 720 ? 'morning' : 'afternoon')
        }
    expect(partOfDay(at('2026-12-03', '19:00'), sched)).toBe('evening')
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

// ---- helpers & private items ----
import { allowedChanges, viewFor } from '../src/shared/access'
import type { FamilyDoc, Member } from '../src/shared/model'
import { mealFits, nextDays, plannedMeal, recipeOf, shoppingFor } from '../src/lib/meals'

const parent: Member = { userId: 'p', name: 'Pat', email: 'p@x', joinedAt: 1, role: 'household' }
const partner: Member = { userId: 'q', name: 'Quinn', email: 'q@x', joinedAt: 2 } // pre-roles member = household
const grandma: Member = { userId: 'g', name: 'Gran', email: 'g@x', joinedAt: 3, role: 'helper', sections: ['groceries', 'notes', 'outfits'] }
const item = (id: string, extra = {}) => ({ id, updatedAt: 10, ...extra })
const doc = (): FamilyDoc => ({
  id: 'f',
  name: 'H',
  createdAt: 0,
  members: [parent, partner, grandma],
  ...emptyCollections(),
  settings: defaultSettings(),
  todos: { t1: { ...item('t1'), title: 'Call vet', done: false }, t2: { ...item('t2', { ownerOnly: 'p' }), title: 'Gift for Quinn', done: false } },
  groceries: { g1: { ...item('g1'), name: 'Milk', aisle: 'Dairy', checked: false } },
  notes: {
    n1: { ...item('n1'), text: 'Wifi password', createdAt: 1 },
    n2: { ...item('n2', { forHelpers: true }), text: 'Bedtime 8pm', createdAt: 1 },
    n3: { ...item('n3', { ownerOnly: 'p' }), text: 'Private', createdAt: 1 },
  },
  kids: { k1: { ...item('k1'), name: 'Kid 1', ageGroup: 'kid', runsCold: false, color: '#000' } },
})

describe('access', () => {
  it('household members see everything except other people’s private items', () => {
    const v = viewFor(doc(), partner)
    expect(Object.keys(v.todos)).toEqual(['t1'])
    expect(Object.keys(v.notes).sort()).toEqual(['n1', 'n2'])
    expect(Object.keys(viewFor(doc(), parent).todos).sort()).toEqual(['t1', 't2'])
  })
  it('helpers see only chosen sections and shared notes, never to-dos or emails', () => {
    const v = viewFor(doc(), grandma)
    expect(v.todos).toEqual({})
    expect(Object.keys(v.notes)).toEqual(['n2'])
    expect(Object.keys(v.groceries)).toEqual(['g1'])
    expect(Object.keys(v.kids)).toEqual(['k1'])
    expect(v.members.find((m) => m.userId === 'p')!.email).toBeUndefined()
    const noOutfits = viewFor(doc(), { ...grandma, sections: ['groceries'] })
    expect(noOutfits.kids).toEqual({})
    expect(noOutfits.notes).toEqual({})
  })
  it('helpers can only write groceries and shared notes', () => {
    const d = doc()
    const out = allowedChanges(d, grandma, {
      todos: { t9: { ...item('t9'), title: 'x', done: false } },
      kids: { k1: { ...d.kids.k1, name: 'Changed' } },
      groceries: { g2: { ...item('g2'), name: 'Eggs', aisle: 'Dairy', checked: false } },
      notes: { n1: { ...d.notes.n1, text: 'hacked' }, n9: { ...item('n9'), text: 'Picked up at 3', createdAt: 1 } },
      settings: { ...d.settings, units: 'C' },
    })
    expect(out.todos).toBeUndefined()
    expect(out.kids).toBeUndefined()
    expect(out.settings).toBeUndefined()
    expect(Object.keys(out.groceries!)).toEqual(['g2'])
    expect(Object.keys(out.notes!)).toEqual(['n9'])
    expect(out.notes!.n9.forHelpers).toBe(true)
  })
  it('nobody can edit or claim someone else’s private item', () => {
    const d = doc()
    const out = allowedChanges(d, partner, {
      todos: { t2: { ...d.todos.t2, title: 'peek', updatedAt: 99 }, t5: { ...item('t5', { ownerOnly: 'p' }), title: 'x', done: false } },
    })
    expect(out.todos).toEqual({})
  })
})

describe('meals', () => {
  it('collects ingredients for planned dinners, merged and flagged if already listed', () => {
    const meals = {
      m1: { id: 'm1', updatedAt: 1, name: 'Tacos', ingredients: ['Ground beef', 'Taco shells', 'Milk'] },
      m2: { id: 'm2', updatedAt: 1, name: 'Chili', ingredients: ['ground beef', 'Beans'] },
    }
    const plan = { '2026-12-03': { id: '2026-12-03', updatedAt: 1, mealId: 'm1' }, '2026-12-04': { id: '2026-12-04', updatedAt: 1, mealId: 'm2' } }
    const groceries = { g: { id: 'g', updatedAt: 1, name: 'milk', aisle: 'Dairy', checked: false } }
    const lines = shoppingFor(nextDays(new Date(2026, 11, 3), 7), plan, meals, groceries)
    expect(lines.map((l) => l.name)).toEqual(['Ground beef', 'Taco shells', 'Milk', 'Beans'])
    expect(lines[0].meals).toEqual(['Tacos', 'Chili'])
    expect(lines.find((l) => l.name === 'Milk')!.onList).toBe(true)
  })
})

describe('coming up', async () => {
  const { upcoming, whenLabel } = await import('../src/lib/events')
  const ev = (id: string, date: string, extra = {}) => ({ id, updatedAt: 1, title: id, kind: 'appointment' as const, date, ...extra })
  const events = {
    past: ev('past', '2026-12-01'),
    today: ev('today', '2026-12-03', { time: '09:30' }),
    soon: ev('soon', '2026-12-10'),
    later: ev('later', '2027-01-20'),
    trip: ev('trip', '2027-01-15', { kind: 'trip', endDate: '2027-01-19' }),
    ongoing: ev('ongoing', '2026-12-02', { kind: 'trip', endDate: '2026-12-05' }),
  }
  it('shows the next two weeks plus trips on the horizon', () => {
    expect(upcoming(events, '2026-12-03').map((e) => e.id)).toEqual(['ongoing', 'today', 'soon', 'trip'])
  })
  it('labels by how soon', () => {
    expect(whenLabel(events.today, '2026-12-03').text).toBe('Today · 9:30 AM')
    expect(whenLabel(events.ongoing, '2026-12-03').text).toBe('Day 2 of 4')
    // Far-off items show their real date, not a countdown.
    expect(whenLabel(events.trip, '2026-12-03').text).toBe('Fri, Jan 15')
  })
  it('rows say the weekday and how far off, and calendar days include multi-day items', async () => {
    const { whenDetail, onDay } = await import('../src/lib/events')
    expect(whenDetail(events.trip, '2026-12-03').text).toMatch(/^Friday · in 43 days · until /)
    expect(onDay([events.ongoing], '2026-12-03').length).toBe(1)
    expect(onDay([events.today], '2026-12-04').length).toBe(0)
  })
  it('helpers see only shared items, and only with the section on', () => {
    const d = { ...doc(), events: { a: ev('a', '2026-12-04'), b: ev('b', '2026-12-04', { forHelpers: true }) } }
    expect(Object.keys(viewFor(d, { ...grandma, sections: ['events'] }).events)).toEqual(['b'])
    expect(viewFor(d, grandma).events).toEqual({})
  })
})

describe('dinner ideas', async () => {
  const { suggestIdeas, notLately, moodFor, IDEAS } = await import('../src/lib/ideas')
  it('skips dinners already saved and leads with cozy food when cold', () => {
    const out = suggestIdeas({ mood: moodFor(40), saved: ['Tacos', 'chili'], seed: 3, count: 40 })
    expect(out.some((i) => i.name === 'Tacos' || i.name === 'Chili')).toBe(false)
    const firstNonCozy = out.findIndex((i) => !i.tags.includes('cozy'))
    expect(out.slice(firstNonCozy).every((i) => !i.tags.includes('cozy'))).toBe(true)
  })
  it('filters by tag and every idea has a shopping list', () => {
    expect(suggestIdeas({ tag: 'meatless', mood: 'mild', saved: [], seed: 1, count: 50 }).every((i) => i.tags.includes('meatless'))).toBe(true)
    expect(IDEAS.filter((i) => i.ingredients.length).length).toBeGreaterThanOrEqual(38)
  })
  it('finds favorites not planned lately', () => {
    const meals = [
      { id: 'a', updatedAt: 1, name: 'A', ingredients: [] },
      { id: 'b', updatedAt: 1, name: 'B', ingredients: [], favorite: true },
    ]
    const plan = { '2026-12-01': { id: '2026-12-01', updatedAt: 1, mealId: 'a' } }
    expect(notLately(meals, plan, '2026-12-03').map((m) => m.id)).toEqual(['b'])
  })
})

describe('household activity', async () => {
  const { activityFrom, summarize } = await import('../src/shared/activity')
  const alex: Member = { userId: 'a', name: 'Alex Smith', joinedAt: 1, role: 'household' }
  const sam: Member = { userId: 's', name: 'Sam', joinedAt: 2, role: 'household' }
  const nan: Member = { userId: 'n', name: 'Nana', joinedAt: 3, role: 'helper', sections: ['groceries'] }
  const base = (): FamilyDoc => ({ id: 'f', name: 'H', createdAt: 0, members: [alex, sam, nan], ...emptyCollections(), settings: defaultSettings() })
  const g = (id: string, name: string, extra = {}) => ({ id, name, aisle: 'Dairy', checked: false, updatedAt: 10, ...extra })

  it('bundles one person’s grocery adds into one line', () => {
    const before = base()
    const changes = { groceries: { m: g('m', 'Milk'), e: g('e', 'Eggs'), b: g('b', 'Bread'), c: g('c', 'Cheese') } }
    const entries = activityFrom(before, changes, 'a')
    const doc = mergeHousehold(before, changes)
    const s = summarize(entries, doc, sam)!
    expect(s.title).toBe('Alex added to groceries')
    expect(s.body).toBe('Milk, Eggs, Bread and 1 more')
  })

  it('never tells you about your own changes', () => {
    const before = base()
    const changes = { groceries: { m: g('m', 'Milk') } }
    expect(summarize(activityFrom(before, changes, 's'), mergeHousehold(before, changes), sam)).toBeNull()
  })

  it('respects what a helper can see and what each person turned off', () => {
    const before = base()
    const changes = {
      todos: { t: { id: 't', title: 'Call dentist', done: false, updatedAt: 10 } },
      groceries: { m: g('m', 'Milk') },
      notes: { p: { id: 'p', text: 'Secret', createdAt: 1, updatedAt: 10, ownerOnly: 'a' } },
    }
    const entries = activityFrom(before, changes, 'a')
    const doc = mergeHousehold(before, changes)
    const helperView = summarize(entries, doc, nan)!
    expect(helperView.lines.map((l) => l.type)).toEqual(['groceries'])
    expect(summarize(entries, doc, sam)!.body).not.toContain('Secret')
    const noGroceries = summarize(entries, doc, sam, { groceries: false, todos: true, meals: true, events: true, notes: true })!
    expect(noGroceries.title).toBe('Alex added a to-do')
  })

  it('reads checking off, finishing and planning dinner', () => {
    const before = base()
    before.groceries = { m: g('m', 'Milk') }
    before.todos = { t: { id: 't', title: 'Trash', done: false, updatedAt: 5 } }
    before.meals = { x: { id: 'x', name: 'Tacos', ingredients: [], updatedAt: 1 } }
    const changes = {
      groceries: { m: g('m', 'Milk', { checked: true, updatedAt: 20 }) },
      todos: { t: { id: 't', title: 'Trash', done: true, updatedAt: 20 } },
      plan: { '2026-12-04': { id: '2026-12-04', mealId: 'x', updatedAt: 20 } },
    }
    const entries = activityFrom(before, changes, 'a')
    expect(entries.map((e) => e.kind)).toEqual(['got', 'done', 'planned'])
    const s = summarize(entries, mergeHousehold(before, changes), sam, undefined, '2026-12-03')!
    expect(s.title).toBe('Alex updated the household')
    expect(s.body).toContain('Tacos on Friday')
    // An older copy arriving late is not news.
    expect(activityFrom(mergeHousehold(before, changes), { groceries: { m: g('m', 'Milk') } }, 'a')).toEqual([])
  })
})

import { listOf, moveTo } from '../src/lib/day'

describe('moving to-dos between lists', () => {
  const today = '2026-12-08'
  const tomorrow = '2026-12-09'
  const base = { id: 'a', updatedAt: 1, title: 'Water plants', done: false }
  it('Today into Repeats makes it repeat every day, starting today', () => {
    const p = moveTo({ ...base, due: today }, 'repeats', today, tomorrow)
    expect(p).toMatchObject({ repeat: 'daily', due: today, done: false })
    expect(listOf({ ...base, ...p }, today, tomorrow)).toBe('repeats')
  })
  it('keeps an existing schedule and a future date when moving into Repeats', () => {
    expect(moveTo({ ...base, due: '2026-12-20', repeat: 'weekly' }, 'repeats', today, tomorrow)).toMatchObject({ repeat: 'weekly', due: '2026-12-20' })
    expect(moveTo({ ...base, due: '2026-12-01' }, 'repeats', today, tomorrow).due).toBe(today)
  })
  it('out of Repeats is a one-off again', () => {
    const t = { ...base, due: today, repeat: 'daily' as const }
    expect(moveTo(t, 'tomorrow', today, tomorrow)).toMatchObject({ due: tomorrow, repeat: undefined })
    expect(moveTo(t, 'anytime', today, tomorrow)).toMatchObject({ due: undefined, repeat: undefined })
  })
  it('a done to-do comes back undone', () => {
    expect(moveTo({ ...base, done: true, doneAt: 5 }, 'today', today, tomorrow)).toMatchObject({ done: false, doneAt: undefined, due: today })
  })
  it('knows which list a to-do is on', () => {
    expect(listOf(base, today, tomorrow)).toBe('anytime')
    expect(listOf({ ...base, due: '2026-12-01' }, today, tomorrow)).toBe('today')
    expect(listOf({ ...base, due: tomorrow }, today, tomorrow)).toBe('tomorrow')
    expect(listOf({ ...base, due: '2026-12-25' }, today, tomorrow)).toBe('later')
  })
})

import { laterDays, nextWeekday, repeatLabel } from '../src/lib/day'

describe('to-dos for a day of the week', () => {
  const today = '2026-12-14' // a Monday
  const tomorrow = '2026-12-15'
  const base = { id: 'a', updatedAt: 1, title: 'Library books', done: false }
  it('offers the seven days after tomorrow, each weekday once', () => {
    const days = laterDays(today)
    expect(days).toEqual(['2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20', '2026-12-21', '2026-12-22'])
    expect(new Set(days.map((d) => new Date(`${d}T12:00:00`).getDay())).size).toBe(7)
  })
  it('across a month and a year end', () => {
    expect(laterDays('2026-12-30')[0]).toBe('2027-01-01')
  })
  it('moves a to-do to a chosen day, and it lands on the later list', () => {
    const p = moveTo({ ...base, repeat: 'daily', due: today }, 'later', today, tomorrow, '2026-12-18')
    expect(p).toMatchObject({ due: '2026-12-18', repeat: undefined, done: false })
    expect(listOf({ ...base, ...p }, today, tomorrow)).toBe('later')
  })
  it('a weekly repeat starts on the next chosen weekday (today counts)', () => {
    expect(nextWeekday(today, 1)).toBe(today)
    expect(nextWeekday(today, 4)).toBe('2026-12-17')
    expect(nextWeekday(today, 0)).toBe('2026-12-20')
  })
  it('names the day of a weekly repeat', () => {
    expect(repeatLabel({ repeat: 'weekly', due: '2026-12-17' })).toBe('Every Thu')
    expect(repeatLabel({ repeat: 'biweekly', due: '2026-12-17' })).toBe('Every other Thu')
    expect(repeatLabel({ repeat: 'daily', due: '2026-12-17' })).toBe('Every day')
  })
})

describe('recipes', () => {
  const chili = { id: 'c', updatedAt: 1, name: 'Chili', ingredients: ['Beans'] }
  const day = '2026-12-23'

  it('finds the saved dinner whether it was picked or typed', () => {
    expect(plannedMeal(day, { [day]: { id: day, updatedAt: 1, mealId: 'c' } }, { c: chili })).toBe(chili)
    expect(plannedMeal(day, { [day]: { id: day, updatedAt: 1, text: ' chili ' } }, { c: chili })).toBe(chili)
    expect(plannedMeal(day, { [day]: { id: day, updatedAt: 1, text: 'Leftovers' } }, { c: chili })).toBeUndefined()
    expect(plannedMeal(day, { [day]: { id: day, updatedAt: 1, text: 'Chili' } }, { c: { ...chili, deleted: true } })).toBeUndefined()
  })

  it('goes to the website for a link, and stays here for a written recipe', () => {
    expect(recipeOf({ recipeUrl: 'example.com/chili' })).toEqual({ kind: 'link', url: 'https://example.com/chili' })
    expect(recipeOf({ recipeUrl: 'https://example.com/', recipeText: 'Brown the beef.' }).kind).toBe('here')
    expect(recipeOf({ recipeUrl: 'javascript:alert(1)', recipeText: ' ' })).toEqual({ kind: 'none' })
  })

  it('refuses a recipe too long to be saved locked, counting bytes', () => {
    expect(mealFits({ ...chili, recipeText: 'a'.repeat(5000) })).toBe(true)
    expect(mealFits({ ...chili, recipeText: 'é'.repeat(5000) })).toBe(false)
  })
})

describe('when a reminder goes off', () => {
  const at = (s: string) => new Date(`${s}:00`).getTime()
  const todo = (extra: object) => ({ id: 'x', updatedAt: 1, title: 'x', done: false, due: '2026-12-24', remindAt: '16:30', ...extra })
  const times = (extra: object, now: string) => remindTimes(todo(extra), at(now)).map((m) => new Date(m * 60_000).getTime())
  it('is its day and time, once', () => {
    expect(times({}, '2026-12-24T09:00')).toEqual([at('2026-12-24T16:30')])
    expect(times({}, '2026-12-24T16:30')).toEqual([])
    expect(times({ done: true }, '2026-12-24T09:00')).toEqual([])
    expect(times({ due: undefined }, '2026-12-24T09:00')).toEqual([])
    expect(times({ remindAt: undefined }, '2026-12-24T09:00')).toEqual([])
  })
  it('follows the repeat, from the next day that counts', () => {
    expect(times({ repeat: 'weekdays' }, '2026-12-24T17:00').slice(0, 2)).toEqual([at('2026-12-25T16:30'), at('2026-12-28T16:30')])
    // Weeks overdue: carries on from today, not from way back.
    expect(times({ repeat: 'daily', due: '2026-12-01' }, '2026-12-24T09:00')[0]).toBe(at('2026-12-24T16:30'))
    expect(times({ repeat: 'daily' }, '2026-12-24T09:00')).toHaveLength(30)
  })
  it('stays at the same clock time when the clocks change', () => {
    const all = times({ repeat: 'daily', due: '2027-03-01' }, '2027-03-01T09:00')
    expect(new Set(all.map((ms) => new Date(ms).getHours()))).toEqual(new Set([16]))
  })
})
