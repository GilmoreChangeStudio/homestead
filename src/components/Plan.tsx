import { useMemo, useState } from 'react'
import { useAccess } from '../lib/access'
import { nextDays } from '../lib/meals'
import { ComingUpCard } from './ComingUp'
import { Dinners, RecipeBox } from './Dinners'
import { PageHead } from './PageHead'
import type { Go } from './Today'
import { todayStr } from './ui'

/** The week ahead (dinners, what's on each day, what's further out, ideas), and the recipe box. */
export function Plan({ go }: { go: Go }) {
  const access = useAccess()
  const today = todayStr()
  const lastDay = useMemo(() => nextDays(new Date(`${today}T12:00:00`), 7).at(-1)!, [today])
  const [tab, setTab] = useState<'week' | 'recipes'>('week')
  const recipes = access.meals && access.manage
  return (
    <div className="page">
      <PageHead title="Plan" go={go} />
      {recipes && (
        <div className="tabs-inline" role="group" aria-label="Plan">
          <button aria-pressed={tab === 'week'} onClick={() => setTab('week')}>
            This week
          </button>
          <button aria-pressed={tab === 'recipes'} onClick={() => setTab('recipes')}>
            Recipes
          </button>
        </div>
      )}
      {recipes && tab === 'recipes' ? (
        <RecipeBox />
      ) : access.meals ? (
        <Dinners withEvents={access.events} between={access.events && <ComingUpCard emptyPrompt after={lastDay} title="Later on" />} />
      ) : (
        access.events && <ComingUpCard emptyPrompt limit={8} />
      )}
    </div>
  )
}
