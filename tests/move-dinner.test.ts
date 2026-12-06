import { describe, expect, it } from 'vitest'
import { movedDinner } from '../src/lib/meals'
import type { PlanDay } from '../src/shared/model'

const plan: Record<string, PlanDay> = {
  '2026-12-06': { id: '2026-12-06', updatedAt: 5, mealId: 'tacos', cook: 'kelli' },
  '2026-12-07': { id: '2026-12-07', updatedAt: 6, text: 'Leftovers' },
  '2026-12-09': { id: '2026-12-09', updatedAt: 7, mealId: 'chili', deleted: true },
}

describe('moving a dinner to another day', () => {
  it('moves to an empty day and clears the old one, cook included', () => {
    const [to, from] = movedDinner(plan, '2026-12-06', '2026-12-08')!
    expect(to).toMatchObject({ id: '2026-12-08', mealId: 'tacos', cook: 'kelli' })
    expect(to.deleted).toBeUndefined()
    expect(from).toMatchObject({ id: '2026-12-06', deleted: true })
  })
  it('swaps when the other day already has a dinner', () => {
    const [to, from] = movedDinner(plan, '2026-12-06', '2026-12-07')!
    expect(to).toMatchObject({ id: '2026-12-07', mealId: 'tacos', cook: 'kelli', text: undefined })
    expect(from).toMatchObject({ id: '2026-12-06', text: 'Leftovers', mealId: undefined, cook: undefined })
    expect(from.deleted).toBeUndefined()
  })
  it('treats a cleared day as empty, and revives it', () => {
    const [to, from] = movedDinner(plan, '2026-12-07', '2026-12-09')!
    expect(to).toMatchObject({ id: '2026-12-09', text: 'Leftovers', mealId: undefined, updatedAt: 7 })
    expect(to.deleted).toBeUndefined()
    expect(from.deleted).toBe(true)
  })
  it('does nothing for the same day or an empty day', () => {
    expect(movedDinner(plan, '2026-12-06', '2026-12-06')).toBeNull()
    expect(movedDinner(plan, '2026-12-08', '2026-12-06')).toBeNull()
    expect(movedDinner(plan, '2026-12-09', '2026-12-06')).toBeNull()
  })
})
