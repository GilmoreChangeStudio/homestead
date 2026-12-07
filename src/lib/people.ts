import { useMemo } from 'react'
import { roleOf } from '../shared/access'
import { live, useStore } from './store'
import { useAuth } from './sync'

/** Someone a to-do can be for: a grown-up in the household, or a kid. */
export interface Assignee {
  id: string // a userId, or "kid:<kid id>"
  name: string // first name as others see it ("Kelli", "Mia")
  label: string // how it reads on this phone ("Me" for yourself)
  me: boolean
  color?: string // kids carry their color
}

export const kidAssignee = (kidId: string) => `kid:${kidId}`

/**
 * Grown-ups first (you first of all), then kids. Helpers aren't listed:
 * they can't see to-dos, so a to-do for them would never reach them.
 */
export function useAssignees(): Assignee[] {
  const family = useStore((s) => s.family)
  const kids = useStore((s) => s.kids)
  const { user } = useAuth()
  return useMemo(() => {
    const out: Assignee[] = []
    const grownUps = (family?.members ?? []).filter((m) => roleOf(m) === 'household')
    grownUps.sort((a, b) => Number(b.userId === user?.id) - Number(a.userId === user?.id))
    for (const m of grownUps) {
      const name = (m.name || 'Someone').split(' ')[0]
      const me = m.userId === user?.id
      out.push({ id: m.userId, name, label: me ? 'Me' : name, me })
    }
    for (const k of live(kids).sort((a, b) => a.name.localeCompare(b.name))) {
      out.push({ id: kidAssignee(k.id), name: k.name, label: k.name, me: false, color: k.color })
    }
    return out
  }, [family, kids, user?.id])
}

/** The person a to-do is for, if they're still in the household. */
export function useAssignee(id?: string): Assignee | undefined {
  const all = useAssignees()
  return id ? all.find((a) => a.id === id) : undefined
}
