import { expect, test } from 'vitest'
import { isNight } from '../src/lib/night'
import { defaultSchedule } from '../src/shared/model'

const at = (h: number, m = 0) => new Date(2026, 11, 23, h, m) // a Wednesday

test('day & night: light by day, dark from evening until 5 AM', () => {
  const s = { ...defaultSchedule(), enabled: false }
  expect([0, 4, 5, 7, 12, 16, 17, 21].map((h) => isNight(at(h), s))).toEqual([true, true, false, false, false, false, true, true])
})

test('a late pickup keeps the page light until the evening view starts', () => {
  const s = { ...defaultSchedule(), enabled: true, days: [3], pickup: '16:30' }
  expect(isNight(at(17, 30), s)).toBe(false)
  expect(isNight(at(18), s)).toBe(true)
})

test('always light and always dark ignore the clock', () => {
  expect([3, 12, 22].map((h) => isNight(at(h), undefined, 'light'))).toEqual([false, false, false])
  expect([3, 12, 22].map((h) => isNight(at(h), undefined, 'dark'))).toEqual([true, true, true])
})
