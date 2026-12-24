import { describe, expect, it } from 'vitest'
import { composeOpened, type OpenedNote } from '../src/shared/activity'
import { loadServiceWorker } from './sw-harness'

// public/sw.js can't import app code, so it carries its own copy of the
// notification wording. This keeps the two copies in step.

const n = (type: OpenedNote['type'], kind: OpenedNote['kind'], name: string, who = 'Ben'): OpenedNote => ({ type, kind, name, who })

describe('notification wording in the service worker', () => {
  const sw = loadServiceWorker()
  const cases: [OpenedNote[], number][] = [
    [[n('groceries', 'added', 'Oat milk')], 0],
    [[n('groceries', 'added', 'Oat milk'), n('groceries', 'added', 'Eggs'), n('groceries', 'added', 'Bread'), n('groceries', 'added', 'Rice')], 0],
    [[n('todos', 'added', 'Call the dentist'), n('todos', 'added', 'Sign the form')], 2],
    [[n('groceries', 'got', 'Eggs'), n('todos', 'done', 'Pay the water bill', 'Kelli'), n('meals', 'planned', 'Tacos tonight')], 0],
    [[n('notes', 'added', '“Pickup moved to 3:15”'), n('events', 'added', 'Dentist, Dec 9', 'Sam')], 5],
    [[n('groceries', 'added', 'A very long grocery item name that goes on and on and on')], 0],
    [[n('todos', 'due', 'Call the dentist', '')], 0],
    [[], 0],
  ]
  it.each(cases)('matches the app (%#)', (notes, more) => {
    expect(JSON.parse(JSON.stringify(sw.__composeOpened(notes, more)))).toEqual(composeOpened(notes, more))
  })
  it('reads naturally', () => {
    expect(composeOpened([n('groceries', 'added', 'Oat milk'), n('groceries', 'added', 'Eggs')])).toEqual({ title: 'Ben added to groceries', body: 'Oat milk and Eggs' })
  })
})
