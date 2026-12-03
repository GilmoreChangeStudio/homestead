import { roleOf } from '../shared/access'
import type { HelperSection } from '../shared/model'
import { useStore } from './store'
import { useAuth } from './sync'

export interface Access {
  userId?: string
  inFamily: boolean
  helper: boolean
  hasHelpers: boolean
  todos: boolean
  groceries: boolean
  notes: boolean
  outfits: boolean
  meals: boolean
  events: boolean
  /** Edit kids, school days, weather place, meals. */
  manage: boolean
}

/** What this person can see and change. Mirrors the server, which enforces it. */
export function useAccess(): Access {
  const family = useStore((s) => s.family)
  const { user } = useAuth()
  const me = family?.members.find((m) => m.userId === user?.id)
  const helper = !!me && roleOf(me) === 'helper'
  const has = (s: HelperSection) => !helper || !!me?.sections?.includes(s)
  return {
    userId: user?.id,
    inFamily: !!family && !!user,
    helper,
    hasHelpers: !!family?.members.some((m) => roleOf(m) === 'helper'),
    todos: !helper,
    groceries: has('groceries'),
    notes: has('notes'),
    outfits: has('outfits'),
    meals: has('meals'),
    events: has('events'),
    manage: !helper,
  }
}
